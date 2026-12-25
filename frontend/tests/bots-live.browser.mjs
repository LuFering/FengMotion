// 显式启动的在线验收，普通 node --test tests/*.test.mjs 不会调用模型。
// 在 frontend 完成生产构建后执行 node tests/bots-live.browser.mjs --live <后端 JAR>。
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createWriteStream, existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

const [, , flag, jar] = process.argv
assert(flag === '--live' && jar && existsSync(jar), '需显式指定 --live <后端 JAR>，会调用在线模型')
const { chromium } = createRequire(import.meta.url)('playwright')
const frontend = fileURLToPath(new URL('..', import.meta.url))
const dist = join(frontend, 'dist')
assert(existsSync(join(dist, 'index.html')), '请先执行 npm run build')
const engine = { harness: 'codex', model: 'gpt-6.3-astra', reasoningEffort: 'medium' }
const output = mkdtempSync(join(tmpdir(), 'fm-bots-live-'))
console.log('隔离验收目录', output)
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
page.setDefaultTimeout(25000)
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
    assert(res.ok, path + ' HTTP ' + res.status)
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
  await api(root + '/workflow/init', { prompt: '为山谷茶园写一条 15 秒的采茶短片，只需要文字分镜。' })
  const decisions = () => api(root + '/workflow/drafts/decisions')
  const before = await decisions()
  const errors = []
  const posts = []
  page.on('pageerror', error => errors.push(error.message))
  // 静态页面直接取本次构建，所有 API 只允许访问刚启动的隔离实例。
  await page.route('**/*', route => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.origin !== origin) return route.abort()
    if (url.pathname.startsWith('/api/')) {
      if (req.method() === 'POST') posts.push(url.pathname)
      return route.continue()
    }
    const file = join(dist, url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname))
    return file.startsWith(dist + sep) && existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404 })
  })
  await page.addInitScript(selection => {
    localStorage.setItem('fengmotion:api-config:v1', JSON.stringify({ mode: 'http', baseUrl: location.origin + '/api' }))
    localStorage.setItem('fengmotion:engine-selection', JSON.stringify(selection))
  }, engine)
  const button = name => page.getByRole('button', { name, exact: true })
  const screenshot = name => page.screenshot({ path: join(output, name + '.png') })
  const store = () => page.evaluate(() => JSON.parse(localStorage.getItem('fengmotion:bots:v1')))
  const send = async text => {
    const input = page.locator('.bt-composer-wrap textarea').first()
    await input.fill(text)
    await input.press('Enter')
  }
  let sessionId
  async function checkTurn(count, expected) {
    await page.waitForFunction(n => {
      const runs = JSON.parse(localStorage.getItem('fengmotion:bots:v1'))?.runs
      return runs?.length >= n && runs[0].finishedAt
    }, count, { timeout: 180000 })
    const { runs } = await store()
    assert.equal(runs.length, count)
    const run = runs[0]
    sessionId ??= run.sessionId
    assert.equal(run.sessionId, sessionId)
    assert.equal(run.projectId, project.id)
    assert.equal(run.turn, count === 1 ? 'brief' : 'followup')
    assert.equal(run.state, expected, run.error || 'Bot 状态不符')
    assert.equal(run.outputMode, 'ask')
    assert.deepEqual(run.engine, engine)
    const job = await api(root + '/creation-jobs/' + run.id)
    assert.equal(job.sessionId, sessionId)
    assert.equal(job.userMessageId, run.userMessageId)
    assert.deepEqual(job.selection, engine)
    assert.equal(job.state, expected === 'cancelled' ? 'cancelled' : 'awaiting_info')
    if (expected !== 'cancelled') {
      assert(run.reply?.trim())
      assert.equal(job.result.reply, run.reply)
      const { items } = await api('/chat-sessions/' + sessionId + '/messages')
      const last = items.at(-1)
      assert.equal(last.role, 'assistant')
      assert.equal(last.text.trim(), run.reply.trim())
      // Codex 不提供独立的模型回读。job.selection 是请求值，正文另从会话历史核对。
      assert(items.some(item => item.id === run.userMessageId && item.text === run.prompt))
    }
    await page.locator('.bt-identity:not([data-live]) .bt-flow-trigger').waitFor()
    console.log('已通过', count, run.turn, run.state)
    return run
  }

  await page.goto(origin + '/?view=production&project=' + project.id)
  await page.locator('.bt-project-trigger').click()
  await button('分配任务').click()
  await page.locator('.bt-task').filter({ hasText: '小羽' }).click()
  await page.locator('.bt-entry textarea').fill('想给山里的茶园拍条春天采茶的小视频，茶篮上那根蓝丝带要拍到。')
  await button('确认分配').click()
  const first = await checkTurn(1, 'completed')
  assert.match(first.reply, /蓝.{0,5}带/)
  await page.locator('.bt-delivery').waitFor()
  await screenshot('storyboard')
  await send('把茶篮上那个小细节也说进旁白里，发我改好的整版吧。')
  const revision = await checkTurn(2, 'completed')
  await page.locator('.bt-delivery').waitFor()
  assert(revision.reply.split('\n').some(line => /蓝.{0,5}带/.test(line.split('|')[3] ?? '')), '新版旁白没有沿用茶篮上的细节')
  assert.notEqual(revision.reply, first.reply)
  assert.equal((await decisions()).content, before.content)
  await button('采用分镜').click()
  await page.locator('.bt-adopted').waitFor()
  const saved = readFileSync(join(project.rootPath, 'decisions.md'), 'utf8')
  assert(saved.startsWith(before.content ?? ''))
  assert.equal(saved.split(revision.id).length, 2)
  assert(saved.includes(revision.reply))
  assert.equal((await store()).adoptions[0].runId, revision.id)
  console.log('已通过 手动采用新版及项目原文核对')
  await send('结尾用晨雾还是夕阳我拿不准，给我两个选项，等我点一个再帮我改最后一句旁白。')
  await checkTurn(3, 'awaiting_info')
  const choice = page.getByRole('radio', { name: /雾/ })
  await choice.click()
  await screenshot('question')
  await page.locator('.qf-submit').click()
  const answer = await checkTurn(4, 'completed')
  assert.match(answer.prompt, /form answers/)
  assert.match(answer.reply, /雾/)
  await send('我第一次拍，能不能从头到尾仔细讲一下，每个画面手机放哪儿、怎么拍？')
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('fengmotion:bots:v1')).runs.length === 5)
  await page.locator('.bt-identity[data-live] .bt-flow-trigger').click()
  const active = (await store()).runs[0]
  assert.equal(active.state, 'running')
  const jobUrl = origin + '/api' + root + '/creation-jobs/' + active.id
  await page.waitForResponse(async res => res.url() === jobUrl && res.request().method() === 'GET'
    && res.ok() && (await res.json()).state === 'running')
  await button('停止当前任务').click()
  const stopped = await checkTurn(5, 'cancelled')
  await page.locator('.bt-flow-trigger').filter({ hasText: '已停止' }).waitFor()
  await screenshot('stopped')
  assert.deepEqual(posts.filter(p => p.endsWith('/cancel')), ['/api' + root + '/creation-jobs/' + stopped.id + '/cancel'])
  assert.equal(posts.filter(p => p.endsWith('/creation-jobs')).length, 5)
  assert.equal(posts.filter(p => p.endsWith('/chat-sessions')).length, 1)
  assert.equal((await decisions()).content, saved)
  assert.deepEqual(errors, [])
}

try {
  await verify(await ready())
  console.log('Bot 在线验收已通过')
} catch (error) {
  await page.screenshot({ path: join(output, 'failure.png') }).catch(() => {})
  throw error
} finally {
  await browser.close()
  if (server.pid && server.exitCode === null && server.signalCode === null) {
    const closed = once(server, 'close')
    server.kill()
    const timeout = setTimeout(() => server.kill('SIGKILL'), 20000)
    await closed
    clearTimeout(timeout)
  }
  log.end()
}
