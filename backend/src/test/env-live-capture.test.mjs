import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import test from 'node:test'
import { isLoopbackUrl, resolveChromiumBinary } from '../../remotion/env-live-capture.mjs'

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
