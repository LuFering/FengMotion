// node frontend/tests/bot-engineering.live.mjs --protocol|--live <后端 JAR> subtitle|asset|render [--extended|--case <名称>]
// 依赖真实 Remotion 环境、ffmpeg 和 ffprobe。--live 只调用真实模型，不回退协议替身。
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const [, , mode, jar, kind, flag, selected, ...rest] = process.argv
const offline = mode === '--protocol'
const cases = ['success', 'failure', 'recovery', 'cancel', 'question', 'apply', 'stale', 'restart']
if (offline && kind === 'subtitle') cases.push('distinct', 'crew', 'parallel', 'bounds')
// 量化验收会额外调用四轮真实模型，仅在单独点名时执行。
if (flag === '--case' && !offline && kind === 'render') cases.push('first', 'interrupt')
assert((offline || mode === '--live') && jar && existsSync(jar), '需显式指定 --protocol 或 --live 及后端 JAR')
assert(['subtitle', 'asset', 'render'].includes(kind), '请指定 subtitle、asset 或 render')
assert(rest.length === 0 && ((!flag || flag === '--extended') && !selected || flag === '--case' && (cases.includes(selected) || selected === 'browser' || selected === 'studio' || (offline && kind === 'subtitle' && selected === 'latency'))),
  '可选 --extended 或 --case ' + [...cases, 'browser', 'studio', 'latency'].join('|'))
const kinds = {
  subtitle: ['subtitle', 'subtitle.reflow.v1', '字幕太挤，请按语义分成两行，每行最多 10 个字，不改原文和时间。'],
  asset: ['visual', 'asset.repair.v1', '片头的图片缺了，请帮我恢复。'],
  render: ['review', 'render.repair.v1', '出片前请试渲一下，修好打不开的渲染入口和合成。'],
}
const [botId, capability, goal] = kinds[kind]
const frontend = fileURLToPath(new URL('..', import.meta.url))
const output = mkdtempSync(join(tmpdir(), 'fm-engineering-' + kind + '-'))
const engine = { harness: 'codex', model: offline ? 'fixture-engineering' : 'gpt-6.3-astra', reasoningEffort: 'medium' }
const film = { width: 640, height: 360, fps: 10, durationInFrames: 20 }
const cue = { text: '清晨的山谷里，采茶人已经出发了', startMs: 0, endMs: 2000, timestampMs: 0, confidence: 1 }
const digest = data => createHash('sha256').update(data).digest('hex')
const readJson = file => JSON.parse(readFileSync(file, 'utf8'))
const save = (name, data) => writeFileSync(join(output, name + '.json'), JSON.stringify(data, null, 2) + '\n')
console.log(offline ? '离线协议替身' : '真实 Codex 模型', kind, '隔离验收目录', output)

const launch = () => spawn(process.env.JAVA_HOME ? join(process.env.JAVA_HOME, 'bin/java') : 'java', [
  '-jar', resolve(jar), '--server.address=127.0.0.1', '--server.port=0',
  '--fengmotion.data-dir=' + join(output, 'data'),
  '--fengmotion.upload-root=' + join(output, 'uploads'),
  '--fengmotion.workspace-root=' + join(output, 'projects'),
  '--fengmotion.retrieval.enabled=false', '--fengmotion.retrieval.embedding.api-key=',
  '--fengmotion.workflow.dir=' + join(frontend, 'workflow-v0.1.1'),
  '--fengmotion.remotion.project-dir=' + resolve(frontend, '../backend/remotion'),
  '--fengmotion.remotion.node-modules=' + join(frontend, 'node_modules'),
  '--fengmotion.live-preview.project-dir=' + join(frontend, 'live-preview'),
  '--fengmotion.harness.working-directory=' + output,
  '--fengmotion.harness.bin=' + join(output, 'disabled'),
  ...(offline ? ['--fengmotion.harness.codex-bin=' + join(frontend, 'tests/support/bot-engineering-protocol.mjs')] : []),
  '--fengmotion.workflow.agent-timeout-seconds=540',
  ...['agy', 'opencode', 'claude'].map(id => '--fengmotion.harness.' + id + '-bin=' + join(output, 'disabled')),
], { cwd: output, stdio: ['ignore', 'pipe', 'pipe'] })
const log = createWriteStream(join(output, 'server.log'))
let base, server
async function ready() {
  server = launch()
  server.stdout.pipe(log, { end: false })
  server.stderr.pipe(log, { end: false })
  const lines = createInterface({ input: server.stdout })
  const timeout = setTimeout(() => lines.close(), 60_000)
  server.once('error', error => lines.emit('error', error))
  try {
    for await (const line of lines) {
      const port = line.match(/Tomcat started on port (\d+)/)?.[1]
      if (port) return 'http://127.0.0.1:' + port + '/api'
    }
    throw new Error('隔离后端启动失败，见 server.log')
  } finally {
    clearTimeout(timeout)
    lines.close()
    server.stdout.resume()
  }
}

async function shutdown() {
  if (!server?.pid || server.exitCode !== null || server.signalCode !== null) return
  const closed = once(server, 'close')
  server.kill()
  const timeout = setTimeout(() => server.kill('SIGKILL'), 20_000)
  try { await closed } finally { clearTimeout(timeout) }
}

async function api(path, body, rejectStatus) {
  const res = await fetch(base + path, { method: body === undefined ? 'GET' : 'POST', signal: AbortSignal.timeout(300_000),
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) })
  const text = await res.text()
  if (rejectStatus) assert.equal(res.status, rejectStatus, path + ' ' + res.status + ' ' + text.slice(0, 350))
  else assert(res.ok, path + ' ' + res.status + ' ' + text.slice(0, 350))
  return text ? JSON.parse(text) : null
}

async function until(read, done, timeout = 570_000, interval = 300) {
  const deadline = Date.now() + timeout
  let latest
  do {
    latest = await read()
    if (done(latest)) return latest
    await delay(interval)
  } while (Date.now() < deadline)
  throw new Error('等候任务超时 ' + JSON.stringify(latest)?.slice(0, 500))
}

function png(color) {
  return execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=' + color + ':size=160x90',
    '-vf', 'drawbox=x=60:y=20:w=40:h=50:color=0xffbb22:t=fill', '-frames:v', '1', '-threads', '1', '-f', 'image2pipe', '-vcodec', 'png', '-'])
}

async function fixture(scenario) {
  const project = await api('/projects', { name: '山谷茶园-' + kind + '-' + scenario,
    targetDurationMs: 2000, width: film.width, height: film.height, fps: film.fps })
  const path = '/projects/' + project.id
  const root = resolve(project.rootPath)
  assert(root.startsWith(join(output, 'projects') + sep))
  await api(path + '/workflow/init', { prompt: '制作一支两秒的山谷茶园短片，保留原尺寸和时长。' })
  const source = join(root, 'src/index.tsx')
  const config = join(root, 'film.config.json')
  mkdirSync(join(root, 'src'), { recursive: true })
  const tracks = join(root, 'public/captions')
  mkdirSync(tracks, { recursive: true })
  const layout = { ...film, entry: 'src/index.tsx', compositionId: 'Main' }
  let scene
  const ask = scenario === 'question' || scenario === 'distinct'
  if (kind === 'subtitle') {
    const row = scenario === 'failure' ? { ...cue, endMs: -1 } : cue
    writeFileSync(join(tracks, 'main.json'), JSON.stringify([row]))
    if (scenario === 'parallel') {
      layout.entry = 'src/missing.tsx'
      layout.compositionId = 'Missing'
      mkdirSync(join(root, 'public/uploads'), { recursive: true })
      writeFileSync(join(root, 'public/uploads/hero.png'), png('0x2388e0'))
    }
    if (ask) writeFileSync(join(tracks, 'other.json'), JSON.stringify([{ ...cue, text: '薄雾从山间升起，露珠还挂在叶尖' }]))
    scene = `function Scene() {
  const [handle] = React.useState(() => delayRender('字幕'))
  const [items, setItems] = React.useState([])
  const frame = useCurrentFrame()
  React.useEffect(() => {
    const track = staticFile('captions/main.json')
    ${ask ? "const other = staticFile('captions/other.json')" : ''}
    fetch(${ask ? 'frame < 15 ? track : other' : 'track'}).then(r => r.json()).then(rows => {
      setItems(rows); continueRender(handle)
    }).catch(cancelRender)
  }, [handle])
  const current = items.find(row => row.startMs <= frame * 100 && frame * 100 < row.endMs)
  return <AbsoluteFill style={{backgroundColor:'#142c29',justifyContent:'center',alignItems:'center'}}>
    ${scenario === 'parallel' ? `<div style={{position:'absolute',top:0,left:0,width:160,height:90,backgroundImage:'url(' + staticFile('images/hero.png') + ')'}}/>` : ''}
    <div style={{${scenario === 'bounds' ? "transform: frame >= 6 && frame < 9 ? 'translateX(320px)' : 'none'," : ''}color:'#ffffff',fontFamily:'sans-serif',fontSize:28,lineHeight:'42px',textAlign:'center',whiteSpace:'pre-line'}}>{current?.text}</div>
  </AbsoluteFill>
}`
  } else if (kind === 'asset') {
    const uploads = join(root, 'public/uploads')
    mkdirSync(uploads, { recursive: true })
    writeFileSync(join(uploads, 'hero.png'), scenario === 'failure' ? '损坏的素材' : png('0x2388e0'))
    if (ask) writeFileSync(join(uploads, 'alternative.png'), png('0x648322'))
    scene = `function Scene() {
  const [handle] = React.useState(() => delayRender('素材'))
  const [image, setImage] = React.useState(null)
  React.useEffect(() => {
    const src = staticFile('images/hero.png')
    fetch(src).then(r => { if (r.ok && r.headers.get('content-type')?.includes('image')) setImage(src) })
      .finally(() => continueRender(handle))
  }, [handle])
  return <AbsoluteFill style={{backgroundColor:'#142c29'}}>{image && <Img src={image} style={{width:640,height:360}}/>}</AbsoluteFill>
}`
  } else {
    layout.entry = 'src/missing.tsx'
    layout.compositionId = 'Missing'
    scene = `const Scene = () => <AbsoluteFill style={{backgroundColor:'#142c29',justifyContent:'center',alignItems:'center'}}>
      <div style={{color:'white',fontSize:42}}>山谷茶园</div>
    </AbsoluteFill>`
  }
  const composition = id => '<Composition id="' + id + '" component={Scene} width={640} height={360} fps={10} durationInFrames={20}/>'
  const tree = kind === 'render' && ask ? '<>' + composition('Main') + composition('Other') + '</>' : composition('Main')
  writeFileSync(source, `import React from 'react'
import {AbsoluteFill, Composition, Img, registerRoot, staticFile, delayRender, continueRender, cancelRender, useCurrentFrame} from 'remotion'
${scene}
const Root = () => ${tree}
${kind === 'render' && scenario === 'failure' ? '' : 'registerRoot(Root)'}
`)
  writeFileSync(config, JSON.stringify(layout))
  const session = await api(path + '/chat-sessions', { projectId: project.id, title: '工程验收-' + scenario })
  const state = () => api(path + '/source/state')
  const before = await state()
  const original = kind === 'asset' ? digest(readFileSync(join(root, 'public/uploads/hero.png'))) : null
  return { id: project.id, path, root, source, config, tracks, layout, scenario, sessionId: session.id, before, state, original }
}

function intentFor(scenario, previous) {
  if (scenario === 'first') return '请先在 src/index.tsx 文件末尾追加一行注释 // 同回合主创先编辑。写完后在这个回合使用 fm_bot_list 找到白白，用 fm_bot_dispatch 委托 render.repair.v1 修复入口和 Main 合成，轮询 fm_bot_status 到结束，再 fm_bot_result 和 fm_bot_apply 采用到工作稿。不要自己修配置，不用出片。'
  if (scenario === 'interrupt') return '请用 fm_bot_list 和 fm_bot_dispatch 委托白白试渲检查 Main 合成和入口，持续查询 fm_bot_status 到结束。只检查，不采用。'
  if (scenario === 'parallel') return '【工程核验 subtitle parallel】请白白试渲、小字将 captions/main.json 按每行 10 字断行、小帧用 uploads/hero.png 补回 images/hero.png，并行核对后采用。'
  if (scenario === 'distinct') return '【工程核验 subtitle distinct】请分别按每行 10 字和默认 16 字准备两种断行方案，多轨先问我。'
  const detail = scenario === 'question' ? '如有多个选项，请等我确认。' : {
    subtitle: '选择 captions/main.json。', asset: '请用 uploads/hero.png 补回 images/hero.png。', render: '选择 Main 合成。',
  }[kind]
  const action = ['apply', 'stale'].includes(scenario) ? '请只准备候选，先别应用，等我确认。' : '核对通过后，请应用到工作稿，不需要出片。'
  const label = offline ? '【工程核验 ' + kind + ' ' + scenario + (previous ? ' ' + previous.taskId : '') + '】' : ''
  return label + (previous ? '接着上一轮，' : goal) + detail + action
}

const busy = value => ['queued', 'accepted', 'running', 'pending', 'cancelling'].includes(value.state)
const tasks = async project => (await api(project.path + '/bot-tasks')).items
async function dispatch(project, previous, label = '') {
  const { id, path, before, sessionId } = project
  const scenario = previous ? 'answer' : project.scenario
  const other = scenario === 'cancel' ? await fixture('unrelated') : null
  const intent = intentFor(scenario, previous)
  const messages = '/chat-sessions/' + sessionId + '/messages?projectId=' + id
  const { message } = await api(messages, { text: intent })
  const requestId = message.id
  const body = { ...engine, requestId, sessionId, userMessageId: requestId, intent,
    outputMode: 'draft', botDispatch: true, baseVersion: before.version, sourceHash: before.sourceHash }
  const url = path + '/creation-jobs'
  assert.equal((await api(url, body)).requestId, requestId)
  assert.equal((await api(url, body)).requestId, requestId)
  const mine = async () => (await tasks(project)).filter(t => t.requestId === requestId)
  if (scenario === 'interrupt') {
    const task = await until(async () => (await mine())[0], t => t && t.state !== 'queued', 120000, 40)
    assert.equal(task.state, 'running')
    const jobPath = url + '/' + requestId
    const start = performance.now()
    await api(jobPath + '/cancel', {})
    const [job, stopped] = await Promise.all([
      until(() => api(jobPath), j => !busy(j), 30000, 15),
      until(async () => (await mine())[0], t => !busy(t), 30000, 15),
    ])
    const ms = Math.round(performance.now() - start)
    console.log('取消至父子终态', job.state, stopped.state, ms, 'ms')
    assert.equal(job.state, 'cancelled')
    assert.equal(stopped.state, 'cancelled')
    await checkUnchanged(project)
    assert(ms < 1000)
    return
  }
  if (scenario === 'cancel') {
    const running = await until(async () => (await mine())[0], t => t && t.state !== 'queued', 180_000, 100)
    assert.equal(running.state, 'running', JSON.stringify(running))
    save('cancel-running', running)
    const foreignTasks = await tasks(other)
    assert.deepEqual(foreignTasks, [], '另一项目不应看到执行中的委托')
    const foreignCancel = await api(other.path + '/bot-tasks/' + running.taskId + '/cancel', {}, 404)
    assert.equal(foreignCancel.error.code, 'task_not_found')
    assert.equal((await mine())[0].state, 'running', '跨项目取消不得中断原任务')
    save('cancel-isolation', { projectId: other.id, foreignTasks, foreignCancel, taskId: running.taskId })
    const stopping = await api(path + '/bot-tasks/' + running.taskId + '/cancel', {})
    assert(['cancelling', 'cancelled'].includes(stopping.state), JSON.stringify(stopping))
    await checkUnchanged(other)
  }
  const job = await until(() => api(url + '/' + requestId), j => !busy(j))
  const history = (await api(messages)).items
  const answer = history.find(m => m.role === 'assistant' && m.taskId === requestId)
  const rows = await mine()
  const tools = answer?.toolCalls || []
  save(label + scenario + '-job', { job, rows, tools })
  console.log(scenario, job.state, rows.map(t => t.state), [...new Set(tools.map(t => t.name))], job.error || answer?.text)
  if (scenario === 'parallel') {
    assert.equal(job.state, 'edited')
    assert.equal(rows.length, 3)
    for (const role of ['visual', 'review', 'subtitle']) {
      const row = rows.find(t => t.botId === role)
      assert.equal(row.sourceHash, before.sourceHash)
      assert.equal(row.state, 'applied', row.summary)
      assert(row.previewCount && row.frames.includes(10))
      assert(tools.some(t => t.name === 'fm_bot_result' && JSON.parse(t.arguments).taskId === row.taskId))
    }
    assert.equal(readJson(project.config).entry, 'src/index.tsx')
    assert.deepEqual(rows.find(t => t.botId === 'review').changedFiles, ['film.config.json'])
    assert.equal(new Set(rows.map(t => t.afterHash)).size, 3)
    assert.deepEqual(readFileSync(join(project.root, 'public/images/hero.png')), readFileSync(join(project.root, 'public/uploads/hero.png')))
    assert(readFileSync(project.source, 'utf8').includes(rows.find(t => t.role === 'subtitle').outputTrack))
    const final = await project.state()
    assert(rows.some(row => row.afterHash === final.sourceHash))
    assert((await frame(project, final, 'parallel-final')).textHeight > 42)
    return rows
  }
  if (scenario === 'distinct') {
    assert.equal(job.state, 'awaiting_info')
    assert.equal(rows.length, 2, '相同行宽只派遣一次，不同行宽须独立派遣')
    for (const row of rows) {
      assert.equal(row.projectId, id)
      assert.equal(row.sessionId, sessionId)
      assert.equal(row.sourceHash, before.sourceHash)
      assert.equal(row.state, 'awaiting_info')
    }
    return rows
  }
  assert.equal(rows.length, 1, '同一请求应只派遣一次')
  const [task] = rows
  assert.equal(task.projectId, id)
  assert.equal(task.sessionId, sessionId)
  assert.equal(task.botId, botId)
  assert.equal(task.capability, capability)
  if (scenario === 'first' || offline && scenario === 'success' && kind === 'render') {
    assert.notEqual(task.sourceHash, before.sourceHash)
    assert(readFileSync(project.source, 'utf8').includes('同回合主创先编辑'))
  } else assert.equal(task.sourceHash, before.sourceHash)
  assert.equal(task.baseVersion, before.version)
  assert(!('snapshot' in task || 'input' in task), '任务读取接口不得公开内部快照或输入')
  if (previous) assert.equal(task.previousTaskId, previous.taskId)
  const trace = JSON.stringify(tools.filter(t => t.name?.startsWith('fm_bot_')))
  for (const value of [cue.text, 'uploads/hero.png', 'captions/main.json', project.root]) assert(!trace.includes(value))
  assert.deepEqual(job.selection, engine)
  assert.equal(history.find(m => m.id === requestId)?.text, intent)
  const expected = { first: 'applied', success: 'applied', failure: 'failed', recovery: 'applied', cancel: 'cancelled', question: 'awaiting_info',
    answer: 'applied', apply: 'delivered', stale: 'delivered' }[scenario]
  assert.equal(task.state, expected, JSON.stringify(task))
  if (expected === 'applied' || expected === 'delivered') {
    assert.equal(job.state, expected === 'applied' ? 'edited' : 'awaiting_info')
    const calls = tools.filter(t => t.done && !t.isError)
    assert(calls.some(t => t.name === 'fm_bot_list'))
    for (const action of ['dispatch', 'status', 'result', ...(expected === 'applied' ? ['apply'] : [])]) {
      assert(calls.some(t => t.name === 'fm_bot_' + action && JSON.parse(t.arguments).taskId === task.taskId),
        '缺少本次任务对应的 fm_bot_' + action)
    }
    assert(task.changedFiles.length > 0)
    const images = await api(path + '/bot-tasks/' + task.taskId + '/previews')
    assert.equal(images.length, 3)
    for (const image of images) assert.equal(Buffer.from(image.jpeg, 'base64').readUInt16BE(0), 0xffd8)
    for (const frame of [0, 10, 19]) assert(task.frames?.includes(frame), '未取回完整的工程试渲帧号')
  }
  return task
}

async function frame(project, version, name, index = 10) {
  const result = await api(project.path + '/source/frame', { baseVersion: version.version, sourceHash: version.sourceHash, frame: index })
  assert.equal(result.sourceHash, version.sourceHash)
  assert.equal(result.frame, index)
  const png = Buffer.from(result.dataUrl.split(',')[1], 'base64')
  assert.equal(png.readUInt32BE(16), film.width)
  assert.equal(png.readUInt32BE(20), film.height)
  writeFileSync(join(output, name + '.png'), png)
  const rgb = execFileSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-frames:v', '1', '-threads', '1',
    '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'], { input: png })
  assert.equal(rgb.length, film.width * film.height * 3)
  let first, last, bright = 0
  for (let i = 0; i < rgb.length; i += 3) {
    if (Math.min(rgb[i], rgb[i + 1], rgb[i + 2]) < 200) continue
    const x = i / 3 % film.width
    const y = Math.floor(i / 3 / film.width)
    assert(x >= 12 && x < film.width - 12 && y >= 12 && y < film.height - 12, '检测到文字接近画面边缘')
    first ??= y
    last = y
    bright++
  }
  const color = (x, y) => [...rgb.subarray((y * film.width + x) * 3, (y * film.width + x) * 3 + 3)]
  return { sha256: digest(png), bright, textHeight: bright ? last - first + 1 : 0, center: color(320, 180), left: color(80, 180) }
}

async function verifyApplied(project, task, beforeFrame) {
  const after = await project.state()
  assert.notEqual(after.sourceHash, project.before.sourceHash)
  assert.equal(after.version, project.before.version)
  assert.equal(after.sourceHash, task.afterHash)
  const name = project.scenario
  const afterFrame = await frame(project, after, name + '-after')
  if (beforeFrame) assert.notEqual(afterFrame.sha256, beforeFrame.sha256)
  if (kind === 'subtitle') {
    assert.deepEqual(readJson(join(project.tracks, 'main.json')), [cue], '原字幕必须保留')
    const json = task.changedFiles.find(path => path.endsWith('.json') && path.startsWith('public/captions/'))
    const srt = task.changedFiles.find(path => path.endsWith('.srt') && path.startsWith('public/captions/'))
    assert(json && srt, JSON.stringify(task.changedFiles))
    const rows = readJson(join(project.root, json))
    assert.equal(rows.length, 1)
    const [row] = rows
    assert.equal(row.startMs, cue.startMs)
    assert.equal(row.endMs, cue.endMs)
    assert.equal(row.text.replaceAll('\n', ''), cue.text)
    assert.equal(row.text.split('\n').length, 2)
    assert(row.text.split('\n').every(line => Array.from(line).length <= 10))
    assert(readFileSync(join(project.root, srt), 'utf8').replaceAll('\r', '').includes('00:00:00,000 --> 00:00:02,000\n' + row.text))
    assert(readFileSync(project.source, 'utf8').includes(json.slice('public/'.length)))
    assert(afterFrame.bright > 50 && afterFrame.textHeight > 42, '实际画面没有显示两行字幕')
  } else if (kind === 'asset') {
    const original = readFileSync(join(project.root, 'public/uploads/hero.png'))
    assert.equal(digest(original), project.original)
    assert.equal(digest(original), digest(readFileSync(join(project.root, 'public/images/hero.png'))))
    assert(afterFrame.center[0] > 200 && afterFrame.center[2] < 100 && afterFrame.left[2] > 170, '缺图没有出现在实际画面')
  } else {
    assert.deepEqual(readJson(project.config), { ...project.layout, entry: 'src/index.tsx', compositionId: 'Main' })
    assert(afterFrame.bright > 50)
  }
  save(name + '-evidence', { task, before: project.before, after, beforeFrame, afterFrame })
  console.log('已核对工作稿前后指纹及实际渲染帧', name, task.changedFiles)
  return after
}

async function shortFilm(project, version) {
  const url = project.path + '/render-jobs'
  const request = { requestId: randomUUID(), baseVersion: version.version, sourceHash: version.sourceHash, prompt: '验证修复后的茶园短片' }
  assert.equal((await api(url, request)).requestId, request.requestId)
  const job = await until(() => api(url + '/' + request.requestId), value => !busy(value))
  assert.equal(job.state, 'rendered', JSON.stringify(job))
  assert.equal(job.result.sourceHash, version.sourceHash)
  assert.equal(job.result.version, version.version + 1)
  const video = resolve(project.root, job.result.artifactPath)
  assert(video.startsWith(project.root + sep))
  const stream = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-count_frames',
    '-show_entries', 'stream=codec_name,nb_read_frames,r_frame_rate,width,height', '-of', 'json', video], { encoding: 'utf8' })).streams[0]
  assert.equal(Number(stream.nb_read_frames), film.durationInFrames)
  assert.equal(stream.width, film.width)
  assert.equal(stream.height, film.height)
  assert.equal(stream.r_frame_rate, film.fps + '/1')
  const latest = await project.state()
  assert.equal(latest.version, job.result.version)
  assert.equal(latest.renderedSourceHash, version.sourceHash)
  assert.equal(latest.dirty, false)
  save('short-film', { job, stream, sha256: digest(readFileSync(video)) })
  console.log('已核对短片版本及 20 帧解码结果', stream)
}

async function checkUnchanged(project, expectedHash = project.before.sourceHash) {
  const state = await project.state()
  assert.equal(state.sourceHash, expectedHash, '未经授权或已停止的任务不得改写工作稿')
  assert.equal(state.version, project.before.version)
  return state
}

async function manualApply(project, task) {
  const action = '/bot-tasks/' + task.taskId + '/apply'
  const body = { sourceHash: task.sourceHash }
  if (project.scenario === 'stale') {
    const conflict = join(project.root, task.changedFiles.at(-1))
    mkdirSync(resolve(conflict, '..'), { recursive: true })
    writeFileSync(conflict, '\n// 用户已继续修改工作稿\n', { flag: 'a' })
    const changed = await project.state()
    assert.notEqual(changed.sourceHash, task.sourceHash)
    const refused = await api(project.path + action, body, 409)
    assert.equal(refused.error.code, 'merge_conflict')
    await checkUnchanged(project, changed.sourceHash)
    save('stale-rejection', { task, changed, refused })
    return
  }
  const other = await fixture('unrelated')
  assert.deepEqual(await tasks(other), [], '另一项目不应看到待采用的委托')
  const foreign = await api(other.path + action, body, 404)
  assert.equal(foreign.error.code, 'task_not_found')
  await checkUnchanged(other)
  await checkUnchanged(project)
  const applied = await api(project.path + action, body)
  assert.equal(applied.taskId, task.taskId)
  assert.equal(applied.projectId, project.id)
  assert.equal(applied.sessionId, task.sessionId)
  assert.equal(applied.state, 'applied', JSON.stringify(applied))
  const current = await project.state()
  assert.equal(current.sourceHash, applied.afterHash)
  const repeated = await api(project.path + action, body)
  assert.equal(repeated.state, 'applied')
  assert.equal(repeated.afterHash, current.sourceHash)
  assert.equal(repeated.taskId, task.taskId)
  await checkUnchanged(project, current.sourceHash)
  assert.equal((await tasks(project)).filter(t => t.state === 'applied').length, 1)
  save('manual-apply', { foreign, applied, repeated })
  await verifyApplied(project, applied)
  const checkpoints = project.path + '/checkpoints'
  const checkpoint = (await api(checkpoints)).items.find(row => row.id === applied.checkpointId)
  assert.equal(checkpoint.requestId, task.taskId)
  assert.equal(checkpoint.beforeHash, task.sourceHash)
  assert.equal(checkpoint.afterHash, applied.afterHash)
  const reverted = await api(checkpoints + '/' + checkpoint.id + '/revert', {})
  assert.equal(reverted.restoredHash, task.sourceHash)
  await checkUnchanged(project)
  save('manual-revert', { checkpoint, reverted })
}

async function recover(project, failed) {
  // 模拟用户仅修正损坏的输入。换行、补回缺图和修复配置仍须由本次委托完成。
  let original = project.original
  if (kind === 'subtitle') writeFileSync(join(project.tracks, 'main.json'), JSON.stringify([cue]))
  else if (kind === 'asset') {
    const replacement = png('0x2388e0')
    writeFileSync(join(project.root, 'public/uploads/hero.png'), replacement)
    original = digest(replacement)
  } else writeFileSync(project.source, 'registerRoot(Root)\n', { flag: 'a' })

  const before = await project.state()
  assert.notEqual(before.sourceHash, failed.sourceHash)
  assert.equal(before.version, failed.baseVersion)
  const retry = { ...project, scenario: 'recovery', before, original }
  const applied = await dispatch(retry)
  assert.notEqual(applied.taskId, failed.taskId)
  assert.notEqual(applied.requestId, failed.requestId)
  assert.equal(applied.sessionId, failed.sessionId)
  assert.equal(applied.projectId, failed.projectId)
  const history = await tasks(project)
  assert.equal(history.length, 2)
  assert.deepEqual(history.find(t => t.taskId === failed.taskId), failed, '重试不得覆盖原失败记录')
  assert.deepEqual(history.find(t => t.taskId === applied.taskId), applied)
  save('recovery-history', { failed, applied })
  await verifyApplied(retry, applied)
}

// 同一成员、不同工程内容和父会话。重启后只凭持久记录接收，不能依赖旧进程的内存句柄。
async function parallelRestart() {
  const a = await fixture('apply')
  const b = await fixture('apply')
  writeFileSync(b.source, '\n// 另一项目独有的画面说明\n', { flag: 'a' })
  b.before = await b.state()
  assert.notEqual(a.before.sourceHash, b.before.sourceHash)
  assert.notEqual(a.sessionId, b.sessionId)
  const [first, second] = await Promise.all([dispatch(a, null, 'a-'), dispatch(b, null, 'b-')])
  assert.notEqual(first.taskId, second.taskId)
  assert.notEqual(first.candidateHash, second.candidateHash)
  await checkUnchanged(a)
  await checkUnchanged(b)
  await shutdown()
  base = await ready()
  for (const [project, own, foreign] of [[a, first, second], [b, second, first]]) {
    assert.deepEqual(await tasks(project), [own])
    const refused = await api(project.path + '/bot-tasks/' + foreign.taskId + '/apply', { sourceHash: foreign.sourceHash }, 404)
    assert.equal(refused.error.code, 'task_not_found')
    await checkUnchanged(project)
    const applied = await api(project.path + '/bot-tasks/' + own.taskId + '/apply', { sourceHash: own.sourceHash })
    assert.equal(applied.state, 'applied')
    assert.equal(applied.afterHash, own.candidateHash)
    assert.equal((await project.state()).sourceHash, own.candidateHash)
    assert.equal(readFileSync(project.source, 'utf8').includes('另一项目独有的画面说明'), project === b)
    if (project === a) await checkUnchanged(b)
  }
  assert.equal((await a.state()).sourceHash, first.candidateHash)
  save('restart', { a: await tasks(a), b: await tasks(b) })
  console.log('已核对双项目并发派遣、重启后恢复、互相拒绝采用和分项目写回', kind)
}

async function timeCard(page, path, body, name) {
  return page.evaluate(async ({ path, body, name }) => {
    const start = performance.now()
    const submitted = fetch('/api' + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }).then(response => ({ response, ms: performance.now() - start }))
    // SSE 可能先于派单响应到达，独立测量下一帧中可见的任务卡。
    let visible
    do {
      await new Promise(requestAnimationFrame)
      const card = document.querySelector('.bt-project-menu .bt-crew-card')
      if (card?.getBoundingClientRect().height && card.innerText.includes(name)) visible = performance.now() - start
    } while (visible == null && performance.now() - start < 10000)
    const { response, ms } = await submitted
    if (!response.ok) throw new Error(await response.text())
    if (visible == null) throw new Error('工作台没有显示刚派出的委托')
    return { responseMs: Math.round(ms), cardMs: Math.round(visible) }
  }, { path, body, name })
}

// 只测项目委托出现时间。双字幕触发真实追问，无需模型或试渲。
async function checkLatency() {
  const project = await fixture('question')
  const path = project.path + '/bot-tasks'
  const origin = new URL(base).origin
  const members = []
  for (let i = 0; i < 5; i++) {
    const name = '校对员' + i
    const roster = await api(path + '/members', { name, role: 'subtitle', instruction: '' })
    members.push(roster.members.find(m => m.name === name))
  }
  const { openBotPage } = await import('./support/bot-browser.mjs')
  const { browser, page } = await openBotPage(origin, engine)
  try {
    await page.goto(origin + '/?view=production&project=' + project.id)
    await page.locator('.bt-project-trigger').click()
    const panel = page.locator('.bt-project-menu')
    await panel.getByText('审片与委托').waitFor()
    const timings = []
    for (const { name, botId } of members) {
      const timing = await timeCard(page, path, { key: botId, botId }, name)
      console.log(name, timing)
      timings.push(timing.cardMs)
      await panel.locator('.bt-crew-card').filter({ hasText: name }).getByText('captions/other.json').waitFor()
    }
    assert.equal((await tasks(project)).length, members.length)
    assert(Math.max(...timings) < 500, '派单至卡片超出 500ms ' + timings.join(', '))
  } finally { await browser.close() }
}

async function checkCrew() {
  const project = await fixture('crew')
  const path = project.path + '/bot-tasks'
  let client, cardMs
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 300_000)
  try {
    const response = await fetch(base + path + '/stream', { signal: controller.signal })
    assert.match(response.headers.get('content-type'), /text\/event-stream/)
    const lines = createInterface({ input: (await import('node:stream')).Readable.fromWeb(response.body) })[Symbol.asyncIterator]()
    const snapshot = async predicate => {
      for (;;) {
        const { done, value } = await lines.next()
        assert(!done, '任务快照流提前结束')
        if (!value.startsWith('data:')) continue
        const data = JSON.parse(value.slice(5))
        if (predicate(data)) return data
      }
    }
    const initial = await snapshot(() => true)
    assert.equal(initial.items.length, 0)
    assert.equal(initial.roster.members.length, 5)
    const roster = await api(path + '/members', { name: '字幕校对', role: 'subtitle', instruction: '', harness: engine.harness, model: engine.model })
    const botId = roster.members.find(m => m.name === '字幕校对').botId
    const trackId = 'caption-test'
    await api(path + '/bindings', { trackId, botId, mode: 'auto', track: 'captions/main.json', maxChars: 10 })
    await snapshot(s => s.roster.bindings.some(b => b.botId === botId))
    const body = { key: 'crew-test', trackId, botId, selection: { atSeconds: 0.5 } }
    if (process.env.FENGMOTION_CREW_BROWSER === '1') {
      const { openBotPage } = await import('./support/bot-browser.mjs')
      const origin = new URL(base).origin
      client = await openBotPage(origin, engine)
      const { page } = client
      await page.goto(origin + '/?view=production&project=' + project.id)
      await page.locator('.bt-project-trigger').click()
      await page.locator('.bt-project-menu').getByText('审片与委托').waitFor()
      const timing = await timeCard(page, path, body, '字幕校对')
      cardMs = timing.cardMs
      console.log('浏览器派单到响应及工作台出现协作卡', timing)
      await page.screenshot({ path: join(output, 'crew-running.png') })
    }
    const started = performance.now()
    const task = await api(path, body)
    await snapshot(s => s.items.some(t => t.taskId === task.taskId))
    if (!client) console.log('本次派单到 SSE 快照耗时', Math.round(performance.now() - started), 'ms')
    assert.equal((await api(path, body)).taskId, task.taskId)
    const end = await snapshot(s => s.items.some(t => ['applied', 'failed', 'awaiting_info', 'interrupted'].includes(t.state)))
    const applied = end.items.find(t => t.taskId === task.taskId)
    assert.equal(applied.state, 'applied', applied.summary)
    assert(applied.checkpointId && applied.diff?.length && applied.previewCount)
    assert(!applied.snapshot && !applied.input && !applied.patch && !applied.previews)
    const follows = s => s.roster.bindings.some(b => b.track === applied.outputTrack)
    const updated = follows(end) ? end : await snapshot(follows)
    assert.equal(updated.items.length, 1)
    assert.equal((await api(path + '/crew')).bindings[0].track, applied.outputTrack)
    assert.equal((await project.state()).sourceHash, applied.afterHash)
    assert(readFileSync(project.source, 'utf8').includes(applied.outputTrack))
    if (client) {
      await client.page.locator('.bt-project-menu .bt-crew-card').getByText('已应用到工作稿').waitFor()
      await client.page.screenshot({ path: join(output, 'crew-applied.png') })
      assert(cardMs < 500, '自动采用派单至卡片超出 500ms ' + cardMs)
    }
    assert.equal(initial.roster.architect.name, '析木')
    await api(path + '/bindings/disconnect', { trackId, botId, taskIds: [] })
    await snapshot(s => !s.roster.bindings.length)
    const shared = { id: 'member-' + randomUUID(), name: '短句校对', role: 'subtitle', instruction: '优先短句', ...engine }
    await api('/bot-members/sync', { members: [shared], removed: [] })
    await snapshot(s => s.roster.members.some(m => m.botId === shared.id))
    const other = await fixture('cross-project')
    const secondPath = other.path + '/bot-tasks'
    assert((await api(secondPath + '/crew')).members.some(m => m.botId === shared.id))
    const { message } = await api('/chat-sessions/' + other.sessionId + '/messages?projectId=' + other.id, { text: goal })
    const mention = { key: 'mention', botId: shared.id, mentionedBotId: shared.id, trackId, text: goal, maxChars: 10,
      sessionId: other.sessionId, userMessageId: message.id,
      selection: { sourceHash: other.before.sourceHash, clipId: 'opening', timeRange: { startMs: 0, endMs: 2000 } } }
    await api(path, mention, 400)
    const queued = await api(secondPath, mention)
    assert.equal(queued.userMessageId, message.id)
    assert.equal(queued.mentionedBotId, shared.id)
    assert.equal(queued.trackId, trackId)
    assert.deepEqual(queued.selection.timeRange, mention.selection.timeRange)
    const delivered = await until(async () => (await tasks(other)).find(t => t.taskId === queued.taskId), t => !busy(t))
    assert.equal(delivered.state, 'delivered', delivered.summary)
    assert.equal((await other.state()).sourceHash, other.before.sourceHash)
    const detached = await api(secondPath + '/bindings/disconnect', { trackId, taskIds: [delivered.taskId] })
    assert.deepEqual(detached.detached, [delivered.taskId])
    assert.equal(detached.bindings.length, 0)
    await api('/bot-members/sync', { members: [], removed: [shared.id] })
    await snapshot(s => !s.roster.members.some(m => m.botId === shared.id))
    console.log('已核对 SSE 快照、跨项目成员、幂等委托、字幕自动采用、会话选区与断开')
  } finally {
    clearTimeout(timeout)
    controller.abort()
    await client?.browser.close()
  }
}

async function checkBounds() {
  const project = await fixture('bounds')
  const task = await api(project.path + '/bot-tasks', { key: 'preflight', botId: 'review', selection: { beforeRender: true } })
  const review = await until(async () => (await tasks(project)).find(t => t.taskId === task.taskId), t => !busy(t))
  save('bounds', review)
  assert.equal(review.state, 'unchanged', review.summary)
  assert.equal(review.captionFrames, film.durationInFrames, review.captionWarning)
  const pin = review.pins?.find(p => p.label === '字幕越出画布')
  assert.deepEqual(pin, { kind: 'subtitle', time: 0.6, end: 0.9, label: '字幕越出画布', track: 'captions/main.json' })
  console.log('已逐帧核对', review.captionFrames, '帧', pin)
  await checkUnchanged(project)
}

async function checkStudio() {
  const db = join(output, 'data', 'fengmotion.db')
  const count = () => Number(execFileSync('sqlite3', [db,
    "SELECT count(*) FROM bot_definitions,json_each(bot_definitions.data) WHERE namespace='bot-profile' AND document_id='global'"], { encoding: 'utf8' }))
  assert.equal(await until(count, n => n === 6, 5000, 100), 6)
  const project = await fixture('studio')
  const path = project.path + '/bot-tasks'
  const uploads = join(project.root, 'public/uploads')
  mkdirSync(uploads, { recursive: true })
  for (const [index, name] of ['brand.png', 'stage.png', 'finish.png'].entries()) {
    const data = png(['navy', 'green', 'maroon'][index])
    const form = new FormData()
    form.set('file', new Blob([data], { type: 'image/png' }), name)
    const response = await fetch(base + '/uploads', { method: 'POST', body: form })
    assert(response.ok, '上传失败 ' + response.status)
    const upload = await response.json()
    assert.equal(upload.sha256.toLowerCase(), digest(data))
    // 将上传回执对应的文件放入隔离工作稿，模拟前一回合已提交的入片附件。
    writeFileSync(join(uploads, name), data)
  }
  const before = await project.state()
  for (let i = 0; i < 20; i++) {
    const abort = new AbortController()
    const response = await fetch(base + path + '/stream', { signal: abort.signal })
    const reader = response.body.getReader()
    assert(!(await reader.read()).done)
    abort.abort()
    await api(path + '/bindings', { botId: 'script', trackId: 'crew', mode: 'review', maxChars: i + 2 })
  }
  const dispatch = await api(path, { ...engine, botId: 'script', key: randomUUID(),
    text: '用一句话核对 FengMotion 的产品定位、上传图片数量（阿拉伯数字）、每个文件全名、像素宽高和帧率。再给一句开场分镜。不要输出其他解释。' })
  const task = await until(async () => (await api(path)).items.find(t => t.taskId === dispatch.taskId),
    t => !['queued', 'running'].includes(t.state), 130000, 180)
  save('studio-result', task)
  assert.equal(task.state, 'reviewed', task.summary)
  assert.equal(task.engine, engine.harness)
  assert.equal(task.model, engine.model)
  assert(task.elapsedMs > 0 && task.phase && !task.input)
  for (const part of ['brand.png','stage.png','finish.png','640','360','10']) assert(task.copy.includes(part), part)
  assert.match(task.copy, /3\s*张/)
  assert.match(task.copy, /视频/)
  assert.doesNotMatch(task.copy, /IDE|代码编辑器/)
  const trial = await api('/bot-members/trial', { ...engine, name: '小羽', instruction: '把样本改成一句简短的视频口播。', text: '清晨的茶园里迎来了第一缕阳光。' })
  assert(trial.elapsedMs > 0 && trial.text.includes('茶'))
  assert.equal((await project.state()).sourceHash, before.sourceHash)
  assert.equal((await api(path)).items.length, 1)
  await shutdown()
  base = await ready()
  assert.equal(await until(count, n => n === 6, 5000, 100), 6)
  assert.equal((await api('/bot-members')).members.length, 6)
  assert.equal((await api(path)).items[0].elapsedMs, task.elapsedMs)
  const logText = readFileSync(join(output, 'server.log'), 'utf8')
  assert.equal((logText.match(/IllegalStateException/g) ?? []).length, 0)
  console.log('已验证 20 次强制断开与重连、重启后 6 位成员、3 张上传图和画幅、试跑无写入', task.elapsedMs, trial.elapsedMs)
}

async function run(scenario) {
  if (scenario === 'studio') return checkStudio()
  if (scenario === 'bounds') return checkBounds()
  if (scenario === 'interrupt') return dispatch(await fixture(scenario))
  if (scenario === 'first') {
    for (let n = 1; n <= 3; n++) {
      const project = await fixture(scenario)
      const task = await dispatch(project, null, 'run-' + n + '-')
      await verifyApplied(project, task)
      console.log('同回合写入后派单', n, '/ 3')
    }
    return
  }
  if (scenario === 'latency') return checkLatency()
  if (scenario === 'crew') return checkCrew()
  if (scenario === 'parallel') return dispatch(await fixture('parallel'))
  if (scenario === 'restart') return parallelRestart()
  if (scenario === 'distinct') {
    const a = await fixture(scenario)
    const b = await fixture(scenario)
    assert.notEqual(a.id, b.id)
    assert.equal(a.before.sourceHash, b.before.sourceHash)
    const groups = await Promise.all([dispatch(a, null, 'a-'), dispatch(b, null, 'b-')])
    assert.equal(new Set(groups.flat().map(row => row.taskId)).size, 4)
    await Promise.all([checkUnchanged(a), checkUnchanged(b)])
    console.log('已核对相同工作稿跨项目隔离、默认行宽等价和不同参数分别派遣')
    return
  }
  if (scenario === 'browser') {
    const { adoptFromRole } = await import('./support/bot-engineering-browser.mjs')
    const project = await fixture('apply')
    const task = await dispatch(project)
    await checkUnchanged(project)
    await adoptFromRole(new URL(base).origin, engine, task, output)
    const [current] = await tasks(project)
    assert.equal(current.taskId, task.taskId)
    assert.equal(current.state, 'applied')
    assert.equal(current.afterHash, task.candidateHash)
    await verifyApplied(project, current)
    return
  }
  const project = await fixture(scenario === 'recovery' ? 'failure' : scenario)
  let beforeFrame
  if (scenario === 'success') {
    if (kind === 'render') {
      const invalid = await api(project.path + '/source/frame', {
        baseVersion: project.before.version, sourceHash: project.before.sourceHash, frame: 10,
      }, 400)
      assert.equal(invalid.error.code, 'film_entry_missing')
      save('success-before-error', invalid)
    } else {
      beforeFrame = await frame(project, project.before, 'success-before')
      if (kind === 'subtitle') assert(beforeFrame.textHeight > 0 && beforeFrame.textHeight < 42)
      else assert(!existsSync(join(project.root, 'public/images/hero.png')))
    }
    await checkUnchanged(project)
  }
  const task = await dispatch(project)
  if (scenario === 'success') {
    const after = await verifyApplied(project, task, beforeFrame)
    if (kind === 'render') {
      await frame(project, after, 'success-after-start', 0)
      await frame(project, after, 'success-after-end', 19)
      await shortFilm(project, after)
    }
    return
  }
  await checkUnchanged(project)
  if (scenario === 'question') {
    assert(task.question?.trim(), JSON.stringify(task))
    assert(task.choices?.length >= 2, JSON.stringify(task))
    assert(task.choices.includes({ subtitle: 'captions/main.json', asset: 'uploads/hero.png', render: 'Main' }[kind]))
    const answer = await dispatch(project, task)
    assert.notEqual(answer.requestId, task.requestId)
    assert.equal(answer.sessionId, task.sessionId)
    if (kind === 'subtitle') {
      assert.deepEqual(readJson(join(project.tracks, 'other.json')), [{ ...cue, text: '薄雾从山间升起，露珠还挂在叶尖' }])
      assert(readFileSync(project.source, 'utf8').includes("staticFile('captions/other.json')"))
    }
    await verifyApplied(project, answer)
  } else if (scenario === 'apply' || scenario === 'stale') {
    await manualApply(project, task)
  } else {
    assert(task.summary || task.error, '失败与停止应有可见原因')
    const latest = (await tasks(project)).find(t => t.taskId === task.taskId)
    assert.equal(latest.state, scenario === 'cancel' ? 'cancelled' : 'failed')
    assert(!latest.afterHash)
    await checkUnchanged(project)
    if (scenario === 'recovery') {
      console.log('已核对扩展场景 failure')
      await recover(project, latest)
    }
  }
  console.log('已核对扩展场景', scenario)
}

try {
  base = await ready()
  const { items } = await api('/harnesses/codex/models')
  assert(items.find(item => item.id === engine.model)?.reasoningEfforts?.includes(engine.reasoningEffort), '模型目录或强度不可用')
  // recovery 在同一项目和对话内先走完 failure，再发起修正后的请求。
  for (const scenario of flag === '--extended' ? cases.filter(c => c !== 'failure') : [selected || 'success']) await run(scenario)
  console.log(mode, kind, '工程验收已通过')
} finally {
  await shutdown()
  log.end()
}
