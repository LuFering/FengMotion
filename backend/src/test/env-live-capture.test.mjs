import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import test from 'node:test'
import { capturePlan, isLoopbackUrl, recordPlan, resolveChromiumBinary } from '../../remotion/env-live-capture.mjs'

const SCRIPT = path.resolve(import.meta.dirname, '../../remotion/env-live-capture.mjs')

test('isLoopbackUrl 严格只放行本机回环地址', () => {
  assert.equal(isLoopbackUrl('http://127.0.0.1:5173'), true)
  assert.equal(isLoopbackUrl('http://localhost:8080/app'), true)
  assert.equal(isLoopbackUrl('http://[::1]:3000'), true)
  assert.equal(isLoopbackUrl('https://127.0.0.1:8443'), true)

  assert.equal(isLoopbackUrl('http://example.com'), false)
  assert.equal(isLoopbackUrl('http://192.168.1.10:8080'), false)
  assert.equal(isLoopbackUrl('file:///etc/passwd'), false)
  assert.equal(isLoopbackUrl('javascript:alert(1)'), false)
  assert.equal(isLoopbackUrl('not-a-url'), false)
})

test('CLI 拒绝抓拍非本机 URL 并返回 forbidden_url', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-env-cap-deny-'))
  try {
    const res = spawnSync(process.execPath, [
      SCRIPT,
      '--url', 'http://example.com',
      '--out-image', path.join(tmp, 'a.png'),
      '--out-dom', path.join(tmp, 'a.json'),
    ], { encoding: 'utf8' })
    assert.equal(res.status, 2)
    const parsed = JSON.parse(res.stdout.trim())
    assert.equal(parsed.ok, false)
    assert.equal(parsed.code, 'forbidden_url')
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('真实抓拍本机临时页面产出 PNG 与 DOM 几何树', { skip: !resolveChromiumBinary() }, async () => {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    res.end(`<!doctype html><html><head><title>Demo UI</title></head>
      <body style="margin:0;background:#101218;color:#fff;font-family:sans-serif">
        <header style="height:60px;padding:12px"><h1>FengMotion Demo</h1></header>
        <main><button aria-label="开始创作" style="width:120px;height:36px">开始</button></main>
      </body></html>`)
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const port = server.address().port
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-env-cap-ok-'))
  try {
    const outImg = path.join(tmp, 'shot.png')
    const outDom = path.join(tmp, 'dom.json')
    const res = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [
        SCRIPT,
        '--url', `http://127.0.0.1:${port}/`,
        '--out-image', outImg,
        '--out-dom', outDom,
        '--theme', 'dark',
        '--width', '800',
        '--height', '500',
        '--wait-ms', '500',
      ], { stdio: ['ignore', 'pipe', 'pipe'] })
      let stdout = ''
      let stderr = ''
      const timer = setTimeout(() => {
        child.kill('SIGKILL')
        reject(new Error('抓拍子进程超时'))
      }, 30000)
      child.stdout.on('data', (chunk) => { stdout += chunk.toString() })
      child.stderr.on('data', (chunk) => { stderr += chunk.toString() })
      child.once('error', (err) => { clearTimeout(timer); reject(err) })
      child.once('close', (status) => { clearTimeout(timer); resolve({ status, stdout, stderr }) })
    })
    assert.equal(res.status, 0, res.stdout + res.stderr)
    const meta = JSON.parse(res.stdout.trim())
    assert.equal(meta.ok, true)
    assert.equal(meta.title, 'Demo UI')
    assert.ok(meta.nodeCount >= 3)

    const png = fs.readFileSync(outImg)
    assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10])

    const dom = JSON.parse(fs.readFileSync(outDom, 'utf8'))
    assert.equal(dom.viewport.width, 800)
    assert.ok(dom.nodes.some((n) => n.label === '开始创作' && n.rect.w === 120))
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
    server.close()
  }
})

test('只接收有界声明式步骤，拒绝凭证与非标准回环地址', () => {
  for (const plan of [[], [{ action: 'eval' }], [{ action: 'click', selector: '#x', script: 'x' }],
    [{ action: 'wait', ms: 3001 }, { action: 'capture' }], Array(9).fill({ action: 'capture' }),
    [...Array(12).fill({ action: 'wait', ms: 1 }), { action: 'capture' }]]) {
    assert.throws(() => capturePlan(plan))
  }
  for (const url of ['http://a:b@localhost', 'http://127.1', 'http://2130706433', 'http://localhost/?token=example']) assert.equal(isLoopbackUrl(url), false)
})

test('同一页面连拍保留点击结果，阻止写请求并清洗 DOM', { skip: !resolveChromiumBinary() }, async () => {
  const requests = []
  const server = http.createServer((req, res) => {
    requests.push(req.method)
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    res.end(`<!doctype html><title>${os.homedir()}</title><h1>Before</h1><button id="show">Show</button>
      <script>show.onclick=async()=>{
        await Promise.allSettled(['POST','DELETE','PATCH','PUT','HEAD'].map(method=>fetch('/test',{method})))
        document.querySelector('h1').innerText='After'
      }</script>`)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-env-sequence-'))
  try {
    const steps = [{ action: 'capture' }, { action: 'hover', selector: '#show' }, { action: 'click', selector: '#show' },
      { action: 'theme', theme: 'light' }, { action: 'wait', ms: 150 }, { action: 'capture', label: '展开' }]
    const child = spawn(process.execPath, [SCRIPT, '--url', `http://127.0.0.1:${server.address().port}`,
      '--out-image', path.join(tmp, 'a.png'), '--out-dom', path.join(tmp, 'a.json'), '--steps', JSON.stringify(steps), '--wait-ms', '400'])
    let stdout = ''
    child.stdout.on('data', data => { stdout += data })
    assert.equal(await new Promise(resolve => child.once('close', resolve)), 0)
    assert.equal(JSON.parse(stdout).shots.length, 2)
    assert.ok(requests.includes('HEAD'))
    assert.ok(requests.every(method => ['GET', 'HEAD'].includes(method)))
    for (const [file, text] of [['a', 'Before'], ['a-2', 'After']]) {
      const raw = fs.readFileSync(path.join(tmp, file + '.json'), 'utf8')
      assert.ok(!raw.includes(os.homedir()) && !raw.includes(os.userInfo().username))
      const dom = JSON.parse(raw)
      assert.ok(dom.nodes.some(node => node.text === text && node.rect.w > 0))
      if (file === 'a-2') {
        assert.equal(dom.theme, 'light')
        assert.equal(dom.actions[1].name, 'Show')
      }
      assert.ok(fs.statSync(path.join(tmp, file + '.png')).size > 100)
    }
  } finally {
    server.close()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('scale=2 导出 2 倍物理像素高清截图，且 recordPlan 校验 type 步骤与上限', { skip: !resolveChromiumBinary() }, async () => {
  assert.throws(() => recordPlan([]))
  assert.throws(() => recordPlan([{ action: 'type', selector: '#a', text: 'x'.repeat(201) }]))
  assert.equal(recordPlan([{ action: 'type', selector: '#q', text: 'hello' }, { action: 'wait', ms: 200 }]).length, 2)

  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    res.end('<!doctype html><html><body style="margin:0;background:#fff"><h1>HiDPI</h1></body></html>')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-env-scale-'))
  try {
    const outImg = path.join(tmp, 'shot2x.png')
    const outDom = path.join(tmp, 'dom2x.json')
    const res = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [
        SCRIPT, '--url', `http://127.0.0.1:${server.address().port}/`,
        '--out-image', outImg, '--out-dom', outDom,
        '--width', '400', '--height', '250', '--scale', '2', '--wait-ms', '400',
      ], { stdio: ['ignore', 'pipe', 'pipe'] })
      let stdout = ''
      let stderr = ''
      const timer = setTimeout(() => {
        child.kill('SIGKILL')
        reject(new Error('2x 抓拍子进程超时'))
      }, 30000)
      child.stdout.on('data', (chunk) => { stdout += chunk.toString() })
      child.stderr.on('data', (chunk) => { stderr += chunk.toString() })
      child.once('error', (err) => { clearTimeout(timer); reject(err) })
      child.once('close', (status) => { clearTimeout(timer); resolve({ status, stdout, stderr }) })
    })
    assert.equal(res.status, 0, res.stdout + res.stderr)
    const png = fs.readFileSync(outImg)
    const imgWidth = png.readUInt32BE(16)
    const imgHeight = png.readUInt32BE(20)
    assert.equal(imgWidth, 800)
    assert.equal(imgHeight, 500)
  } finally {
    server.close()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})
