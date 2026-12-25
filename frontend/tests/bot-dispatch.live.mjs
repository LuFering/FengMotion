// 显式启动的在线验收，普通 node --test tests/*.test.mjs 不会调用模型。
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createWriteStream, existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

const [, , flag, jar] = process.argv
assert(flag === '--live' && jar && existsSync(jar), '需显式指定 --live <后端 JAR>，会调用在线模型')
const frontend = fileURLToPath(new URL('..', import.meta.url))
const engine = { harness: 'codex', model: 'gpt-6.3-astra', reasoningEffort: 'medium' }
const output = mkdtempSync(join(tmpdir(), 'fm-dispatch-'))
console.log('隔离验收目录', output)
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
  '--fengmotion.harness.bin=' + join(output, 'disabled'),
  '--fengmotion.workflow.agent-timeout-seconds=150',
  ...['agy', 'opencode', 'claude'].map(id => '--fengmotion.harness.' + id + '-bin=' + join(output, 'disabled')),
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
  async function api(path, body) {
    const res = await fetch(origin + '/api' + path, body && {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    if (!res.ok) throw new Error(path + ' HTTP ' + res.status + ' ' + (await res.text()).slice(0, 250))
    return res.json()
  }
  const { items } = await api('/harnesses/codex/models')
  const model = items.find(item => item.id === engine.model)
  assert(model?.reasoningEfforts?.includes(engine.reasoningEffort), 'Codex 目录缺少指定模型或强度')
  console.log('已查验模型目录', engine)
  const project = await api('/projects', {
    name: '山谷茶园 · 春日短片', targetDurationMs: 15000, width: 1280, height: 720, fps: 30,
  })
  const root = '/projects/' + project.id
  assert(resolve(project.rootPath).startsWith(join(output, 'projects') + sep))
  await api(root + '/workflow/init', { prompt: '为山谷茶园写一条 15 秒的采茶短片，稍后检查字幕。' })
  const session = await api(root + '/chat-sessions', { projectId: project.id, title: '检查字幕' })
  const messages = '/chat-sessions/' + session.id + '/messages'
  const intent = '帮我看看下面这几行字幕，每行最多六个字，哪几行超了？告诉我每行有几个字就好，先别改视频。\n山风起\n茶山上的第一缕阳光\n采茶人出发了\n露水还挂在茶叶上'
  const { message } = await api(messages, { text: intent })
  const before = await api(root + '/source/state')
  const body = { ...engine, sessionId: session.id, userMessageId: message.id, requestId: message.id,
    intent, outputMode: 'draft', sourceHash: before.sourceHash, baseVersion: before.version, botDispatch: true }
  const url = root + '/creation-jobs'
  const job = await api(url, body)
  assert.equal((await api(url, body)).requestId, job.requestId)
  const deadline = Date.now() + 170000
  let current = job
  while (['accepted', 'queued', 'running', 'pending'].includes(current.state) && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 500))
    current = await api(url + '/' + job.requestId)
  }
  console.log(current.state, current.error, current.result?.reply)
  assert.deepEqual(current.selection, engine)
  assert.equal(current.state, 'awaiting_info')
  assert.equal((await api(root + '/source/state')).sourceHash, before.sourceHash)
  const last = (await api(messages)).items.at(-1)
  const tools = last.toolCalls || []
  console.log(tools.map(t => t.name))
  const successful = tools.filter(t => t.done && !t.isError)
  assert(successful.some(t => t.name === 'fm_bot_list'))
  const reports = join(project.rootPath, '.fengmotion/bot-reports')
  const files = readdirSync(reports)
  assert.equal(files.length, 1)
  const report = JSON.parse(readFileSync(join(reports, files[0])))
  assert.equal(report.projectId, project.id)
  assert.equal(report.sessionId, session.id)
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
  assert.equal(report.maxChars, 6)
  assert.deepEqual(report.lengths, [3, 9, 6, 8])
  assert.deepEqual(report.overLimitLines, [2, 4])
  console.log('派遣与报告核对已通过')
}

try {
  await verify(await ready())
} finally {
  if (server.pid && server.exitCode === null && server.signalCode === null) {
    const closed = once(server, 'close')
    server.kill()
    const timeout = setTimeout(() => server.kill('SIGKILL'), 20000)
    await closed
    clearTimeout(timeout)
  }
  log.end()
}
