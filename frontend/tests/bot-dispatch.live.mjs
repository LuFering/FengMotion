// --protocol 使用本机协议替身，只有显式传入 --live 才调用真实模型。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { openBotPage } from './support/bot-browser.mjs'
import { once } from 'node:events'
import { createWriteStream, existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

const [, , flag, jar, entry, harness, modelId, effort, ...extra] = process.argv
const explicit = entry === '--engine'
assert(!extra.length && (explicit ? flag === '--live' && ['codex','claude','opencode','dsh-sdk'].includes(harness) && modelId && effort
  : (!entry || entry === '--browser') && !harness), '在线可选 --engine <引擎> <模型> <强度> 或 --browser')
let client
const offline = flag === '--protocol'
assert((offline || flag === '--live') && jar && existsSync(jar), '需指定 --protocol 或 --live 及后端 JAR 路径')
const frontend = fileURLToPath(new URL('..', import.meta.url))
const engine = explicit ? { harness, model: modelId, reasoningEffort: effort } : { harness: 'codex', model: offline ? 'fixture-subtitle' : 'gpt-6.3-astra', reasoningEffort: 'medium' }
const output = mkdtempSync(join(tmpdir(), 'fm-dispatch-'))
console.log(offline ? '离线协议替身' : '在线模型', '隔离验收目录', output)
const server = spawn(process.env.JAVA_HOME ? join(process.env.JAVA_HOME, 'bin/java') : 'java', [
  '-jar', resolve(jar), '--server.address=127.0.0.1', '--server.port=0',
  '--fengmotion.data-dir=' + join(output, 'data'),
  '--fengmotion.workspace-root=' + join(output, 'projects'),
  '--fengmotion.retrieval.enabled=false', '--fengmotion.retrieval.embedding.api-key=',
  '--fengmotion.workflow.dir=' + join(frontend, 'workflow-v0.1.1'),
  '--fengmotion.remotion.project-dir=' + resolve(frontend, '../backend/remotion'),
  '--fengmotion.remotion.node-modules=' + join(frontend, 'node_modules'),
  '--fengmotion.live-preview.project-dir=' + join(frontend, 'live-preview'),
  '--fengmotion.harness.working-directory=' + output,
  ...(engine.harness === 'dsh-sdk' ? [] : ['--fengmotion.harness.bin=' + join(output, 'disabled')]),
  ...(offline ? ['--fengmotion.harness.codex-bin=' + join(frontend, 'tests/support/codex-bot-protocol.mjs')] : []),
  '--fengmotion.workflow.agent-timeout-seconds=150',
  ...['opencode', 'claude'].filter(id => id !== engine.harness).map(id => '--fengmotion.harness.' + id + '-bin=' + join(output, 'disabled')),
], { cwd: output, stdio: ['ignore', 'pipe', 'pipe'] })
const log = createWriteStream(join(output, 'server.log'))
server.stdout.pipe(log, { end: false })
server.stderr.pipe(log, { end: false })

async function ready() {
  const lines = createInterface({ input: server.stdout })
  const timeout = setTimeout(() => lines.close(), 60000)
  server.once('error', error => lines.emit('error', error))
  try {
    for await (const line of lines) {
      const port = line.match(/Tomcat started on port (\d+)/)?.[1]
      if (port) return 'http://127.0.0.1:' + port
    }
    throw new Error('隔离后端启动失败，见 server.log')
  } finally {
    clearTimeout(timeout)
    lines.close()
    server.stdout.resume() // readline 关闭时会暂停原流，继续把后端日志写入验收目录。
  }
}

async function verify(origin) {
  async function api(path, body, rejection) {
    const res = await fetch(origin + '/api' + path, body && {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    if (rejection) {
      assert.equal(res.status, rejection[0], path)
      assert.equal((await res.json()).error.code, rejection[1], path)
      return
    }
    if (!res.ok) throw new Error(path + ' HTTP ' + res.status + ' ' + (await res.text()).slice(0, 250))
    return res.json()
  }
  const { items } = await api('/harnesses/' + engine.harness + '/models')
  assert(items.some(item => item.id === engine.model), '模型不在引擎目录中')
  const options = engine.harness === 'opencode'
    ? (await api('/harnesses/opencode/options', { model: engine.model })).items : items
  const model = options.find(item => item.id === engine.model)
  assert(model?.reasoningEfforts?.includes(engine.reasoningEffort), engine.harness + ' 目录缺少指定模型或强度')
  console.log('已查验模型目录', engine)
  const project = await api('/projects', {
    name: '山谷茶园 · 春日短片', targetDurationMs: 15000, width: 1280, height: 720, fps: 30,
  })
  const root = '/projects/' + project.id
  assert(resolve(project.rootPath).startsWith(join(output, 'projects') + sep))
  await api(root + '/workflow/init', { prompt: '为山谷茶园写一条 15 秒的采茶短片，稍后检查字幕。' })
  const intent = (explicit ? '请在本回合使用工作台 fm_bot_list、fm_bot_dispatch、fm_bot_status、fm_bot_result，委托小字 subtitle.line_length.v1。只核对下列四行，拿到报告再回复。' : '') + '帮我看看下面这几行字幕，每行最多六个字，哪几行超了？告诉我每行有几个字就好，先别改视频。\n山风起\n茶山上的第一缕阳光\n采茶人出发了\n露水还挂在茶叶上'
  const before = await api(root + '/source/state')
  const url = root + '/creation-jobs'
  let body, job
  const errors = []
  if (entry === '--browser') {
    client = await openBotPage(origin, engine)
    const { page } = client
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(origin + '/?view=production&project=' + project.id)
    const input = page.locator('.lbx-host textarea:visible').first()
    await input.fill(intent)
    const response = page.waitForResponse(res => res.url() === origin + '/api' + url && res.request().method() === 'POST')
    await input.press('Enter')
    const submitted = await response
    assert(submitted.ok(), '工作台提交失败 ' + submitted.status())
    body = submitted.request().postDataJSON()
    assert.equal(body.botDispatch, true)
    assert.equal(body.outputMode, 'draft')
    assert.equal(body.sourceHash, before.sourceHash)
    assert.equal(body.requestId, body.userMessageId)
    job = await submitted.json()
  } else {
    const session = await api(root + '/chat-sessions', { projectId: project.id, title: '检查字幕' })
    const { message } = await api('/chat-sessions/' + session.id + '/messages', { text: intent })
    body = { ...engine, sessionId: session.id, userMessageId: message.id, requestId: message.id,
      intent, outputMode: 'draft', sourceHash: before.sourceHash, baseVersion: before.version, botDispatch: true }
  }
  const messages = '/chat-sessions/' + body.sessionId + '/messages'
  if (offline && !client) {
    const bad = [400, 'validation_error']
    const unavailable = [422, 'capability_unavailable']
    await api(root + '/workflow/create', body, bad)
    await api(url, { ...body, outputMode: 'ask' }, bad)
    await api(url, { ...body, userMessageId: 'missing' }, bad)
    await api(url, { ...body, harness: 'unknown-engine' }, unavailable)
    await api(url, { ...body, sessionId: '', target: { file: 'src/Card.tsx', line: 1, column: 1, code: '<Title />' } }, bad)
  }
  job ??= await api(url, body)
  assert.equal((await api(url, body)).requestId, job.requestId)
  if (offline) await api(url, { ...body, botDispatch: false }, [409, 'task_idempotency_conflict'])
  const deadline = Date.now() + (explicit ? 420000 : 170000)
  let current = job
  while (['accepted', 'queued', 'running', 'pending'].includes(current.state) && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 500))
    current = await api(url + '/' + job.requestId)
  }
  console.log(current.state, current.error, current.result?.reply)
  assert.deepEqual(current.selection, engine)
  assert.equal(current.state, 'awaiting_info')
  assert.equal((await api(root + '/source/state')).sourceHash, before.sourceHash)
  const history = (await api(messages)).items
  assert.equal(history.find(m => m.id === body.userMessageId)?.text, intent)
  const last = history.at(-1)
  assert.equal(last.role, 'assistant')
  assert.equal(last.taskId, body.userMessageId)
  const tools = last.toolCalls || []
  console.log(tools.map(t => t.name))
  const successful = tools.filter(t => t.done && !t.isError)
  assert(successful.some(t => t.name === 'fm_bot_list'))
  const reports = join(project.rootPath, '.fengmotion/bot-reports')
  const files = readdirSync(reports)
  assert.equal(files.length, 1)
  const report = JSON.parse(readFileSync(join(reports, files[0])))
  assert.equal(report.projectId, project.id)
  assert.equal(report.sessionId, body.sessionId)
  assert.equal(report.requestId, job.requestId)
  assert.equal(report.botId, 'subtitle')
  assert.equal(report.capability, 'subtitle.line_length.v1')
  assert.equal(files[0], report.taskId + '.json')
  for (const action of ['dispatch', 'status', 'result']) {
    assert(successful.some(t => {
      if (t.name !== 'fm_bot_' + action) return false
      const { taskId, state } = JSON.parse(t.arguments)
      return taskId === report.taskId && (action !== 'result' || state === 'delivered')
    }), action + ' 需要对应同一份报告')
  }
  const botTrace = JSON.stringify(tools.filter(t => t.name.startsWith('fm_bot_') || t.name === 'dynamicToolCall'))
  for (const line of intent.split('\n').slice(1)) assert(!botTrace.includes(line))
  assert.equal(report.inputSha256, createHash('sha256').update(intent.split('\n').slice(1).join('\n')).digest('hex'))
  assert.equal(report.maxChars, 6)
  assert.deepEqual(report.lengths, [3, 9, 6, 8])
  assert.deepEqual(report.overLimitLines, [2, 4])
  if (client) {
    const { page } = client
    const summary = page.locator('.cv3-process-toggle').filter({ hasText: '小字 · 字幕检查' })
    await summary.waitFor()
    const answer = page.locator('.cv3-ai-block').filter({ has: summary })
    await answer.locator('.ai-answer-body').filter({ hasText: /超|过长|过多/ }).first().waitFor()
    await page.locator('.cv3-live-status').waitFor({ state: 'hidden' })
    await page.locator('.lbx-host textarea:visible:enabled').first().waitFor()
    await page.screenshot({ path: join(output, 'workbench.png') })
    await summary.click()
    await answer.locator('.tl-task-title').filter({ hasText: '取回检查报告' }).waitFor()
    const titles = await answer.locator('.tl-task-title').allInnerTexts()
    assert.doesNotMatch(titles.join(' '), /fm_bot_|taskId/)
    await page.screenshot({ path: join(output, 'workbench-steps.png') })
    console.log('已通过 工作台输入框提交与回复显示')
    if (offline) await checkWrongProject(page, origin, api, body.sessionId, history)
    assert.deepEqual(errors, [])
  }
  console.log(offline ? '离线协议与报告核对已通过' : '在线派遣与报告核对已通过')
}

// 模拟旧本机记录指向另一个项目的会话。使用真实消息接口，不拦截或改写响应。
async function checkWrongProject(page, origin, api, foreignSessionId, history) {
  const second = await api('/projects', {
    name: '海边灯塔 · 夏夜', targetDurationMs: 15000, width: 1280, height: 720, fps: 30,
  })
  const messages = '/chat-sessions/' + foreignSessionId + '/messages'
  await page.evaluate(id => localStorage.setItem('fengmotion:bots:project', id), second.id)
  await page.goto(origin + '/?view=bots')
  await page.locator('.bt-project-pick').filter({ hasText: second.name }).waitFor()
  await page.locator('.bt-assign').click()
  await page.evaluate(({ id, foreignSessionId }) => {
    const store = JSON.parse(localStorage.getItem('fengmotion:bots:v1'))
    store.bots[0].threads[id] = foreignSessionId
    localStorage.setItem('fengmotion:bots:v1', JSON.stringify(store))
  }, { id: second.id, foreignSessionId })
  const wrongRead = () => page.waitForResponse(res => {
    const url = new URL(res.url())
    return res.request().method() === 'GET' && url.pathname === '/api' + messages && url.searchParams.get('projectId') === second.id
  })
  const firstRead = wrongRead()
  await page.reload()
  assert.equal((await firstRead).status(), 404)
  const error = page.locator('.bt-thread-error')
  await error.waitFor()
  const retry = wrongRead()
  await error.getByRole('button', { name: '重新读取' }).click()
  assert.equal((await retry).status(), 404)
  await page.locator('.bt-lbx[data-blocked] textarea').first().waitFor()
  assert.doesNotMatch(await page.locator('.bt-convo').innerText(), /山风起|茶山上|超限行号/)
  await page.screenshot({ path: join(output, 'session-mismatch.png') })
  await page.getByRole('button', { name: '更多操作' }).click()
  await page.getByRole('menuitem', { name: '新对话', exact: true }).click()
  await page.locator('.bt-entry textarea').waitFor()
  assert.equal(await page.locator('.bt-entry textarea').inputValue(), '')
  assert.deepEqual((await api(messages)).items, history)
  console.log('已通过 跨项目错绑、重读拒绝与新对话恢复')
}

try {
  await verify(await ready())
} catch (error) {
  await client?.page.screenshot({ path: join(output, 'failure.png') }).catch(() => {})
  throw error
} finally {
  await client?.browser.close()
  if (server.pid && server.exitCode === null && server.signalCode === null) {
    const closed = once(server, 'close')
    server.kill()
    const timeout = setTimeout(() => server.kill('SIGKILL'), 20000)
    await closed
    clearTimeout(timeout)
  }
  log.end()
}
