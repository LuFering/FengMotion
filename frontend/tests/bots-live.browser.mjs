// 显式启动的在线验收，普通 node --test tests/*.test.mjs 不会调用模型。
// 在 frontend 完成生产构建后执行 node tests/bots-live.browser.mjs --live <后端 JAR>，或用 --protocol 离线验证。
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createWriteStream, existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { openBotPage } from './support/bot-browser.mjs'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

const [, , flag, jar] = process.argv
const offline = flag === '--protocol'
assert((flag === '--live' || offline) && jar && existsSync(jar), '需指定 --live（调用在线模型）或 --protocol（协议替身）及后端 JAR')
const frontend = fileURLToPath(new URL('..', import.meta.url))
const engine = { harness: 'codex', model: offline ? 'fixture-role' : 'gpt-6.3-astra', reasoningEffort: 'medium' }
const output = mkdtempSync(join(tmpdir(), 'fm-bots-live-'))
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
  ...(offline ? ['--fengmotion.harness.codex-bin=' + join(frontend, 'tests/support/codex-bot-role-protocol.mjs')] : []),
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

async function verify(origin, page) {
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
  const second = await api('/projects', {
    name: '海边灯塔 · 夏夜', targetDurationMs: 15000, width: 1280, height: 720, fps: 30,
  })
  assert(resolve(second.rootPath).startsWith(join(output, 'projects') + sep))
  const secondRoot = '/projects/' + second.id
  await api(secondRoot + '/workflow/init', { prompt: '海边灯塔的夏夜，拍一条 15 秒短片。' })
  const secondBefore = await api(secondRoot + '/workflow/drafts/decisions')
  const root = '/projects/' + project.id
  assert(resolve(project.rootPath).startsWith(join(output, 'projects') + sep))
  await api(root + '/workflow/init', { prompt: '为山谷茶园写一条 15 秒的采茶短片，只需要文字分镜。' })
  const decisions = () => api(root + '/workflow/drafts/decisions')
  const before = await decisions()
  const errors = []
  const posts = []
  const messageRequests = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('request', req => {
    const url = new URL(req.url())
    if (url.origin !== origin || !url.pathname.startsWith('/api/')) return
    if (req.method() === 'POST') posts.push(url.pathname)
    if (url.pathname.endsWith('/messages')) {
      messageRequests.push({ method: req.method(), sessionId: url.pathname.split('/').at(-2), projectId: url.searchParams.get('projectId') })
    }
  })
  const button = name => page.getByRole('button', { name, exact: true })
  const screenshot = name => page.screenshot({ path: join(output, name + '.png') })
  async function captureThemes(scene, selector) {
    const seen = new Set()
    for (let i = 0; i < 3; i++) {
      const theme = await page.locator('html').getAttribute('data-theme')
      seen.add(theme)
      for (const [width, height] of [[1440, 900], [820, 720]]) {
        await page.setViewportSize({ width, height })
        await page.locator(selector).waitFor()
        await page.evaluate(() => document.fonts.ready)
        await page.mouse.move(1, 1)
        await page.waitForTimeout(420)
        const box = await page.locator(selector).boundingBox()
        assert(box && box.x >= 0 && box.x + box.width <= width + 1 && box.y < height, scene + ' ' + theme)
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        const panel = page.locator('.bt-side')
        if (await panel.count()) {
          assert.equal(await page.locator('.bt-convo').isVisible(), width > 960, '窄窗详情独占一栏')
          assert(await panel.evaluate(element => element.scrollWidth <= element.clientWidth + 1), scene + ' 详情横向溢出')
        }
        if (scene === 'execution') assert(await button('停止当前任务').isEnabled())
        if (scene === 'assignment' || scene === 'expanded') {
          const confirm = await button('确认分配').boundingBox()
          assert(confirm && confirm.y + confirm.height <= height - 8, scene + ' 的确认按钮必须在可视区内')
        }
        await screenshot([scene, theme, width].join('-'))
      }
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.locator('.fm-tb-theme-btn').click()
      await page.waitForFunction(previous => document.documentElement.dataset.theme !== previous, theme)
    }
    assert.deepEqual(seen, new Set(['light', 'dark', 'tactile']))
    console.log('已通过 三主题宽窄窗', scene)
  }
  async function selectProject(name) {
    await page.locator('.bt-project-pick').click()
    await page.getByRole('menuitemradio', { name }).click()
    await page.locator('.bt-project-pick').filter({ hasText: name }).waitFor()
  }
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
  await page.getByText('手动分配的任务', { exact: true }).waitFor()
  await screenshot('workbench-menu')
  await button('分配任务').click()
  await page.locator('.bt-task').filter({ hasText: '小羽' }).waitFor()
  await page.keyboard.press('Escape')
  await selectProject(second.name)
  await page.locator('.bt-task-trigger').click()
  await page.locator('.bt-task').filter({ hasText: '小羽' }).click()
  await page.locator('.bt-entry textarea').waitFor()
  assert.equal(await page.locator('.bt-assignment').count(), 0)
  await page.locator('.bt-entry textarea').fill('拍一座海边灯塔，保留红色灯光。')
  await selectProject(project.name)
  assert.equal(await page.locator('.bt-entry textarea').inputValue(), '')
  await captureThemes('conversation', '.bt-entry')
  await button('设计分镜').click()
  assert.equal(await page.locator('.bt-assignment textarea').inputValue(), project.name)
  await button('收起任务确认').click()
  assert.equal(await page.locator('.bt-entry textarea').inputValue(), project.name)
  await button('设计分镜').click()
  await page.locator('.bt-entry textarea').fill('')
  await page.locator('.bt-who').click()
  await captureThemes('profile', '.bt-portrait')
  await button('收起角色资料').click()
  await page.locator('.bt-assign').click()
  await page.locator('.bt-entry textarea').fill('想给山里的茶园拍条春天采茶的小视频，茶篮上那根蓝丝带要拍到。')
  assert.match(await page.locator('.bt-assignment').innerText(), /只回复/)
  assert.equal(await page.locator('.bt-entry').count(), 1)
  assert.equal(await page.locator('.bt-assignment textarea').count(), 1)
  assert.equal(await page.locator('.bt-send,.bt-preview').count(), 0)
  assert.equal(await button('确认分配').count(), 1)
  await captureThemes('assignment', '.bt-assignment')
  if (offline) {
    const editor = page.locator('.bt-assignment textarea').first()
    const text = await editor.inputValue()
    await editor.fill((text + '\n').repeat(12) + 'TeaGarden'.repeat(20))
    await page.locator('.bt-settings').click()
    await captureThemes('expanded', '.bt-assignment')
    await page.locator('.bt-settings').click()
    await editor.fill(text)
    assert.deepEqual(posts.filter(path => path.endsWith('/creation-jobs')), [])
  }
  await button('确认分配').click()
  const first = await checkTurn(1, 'completed')
  assert.match(first.reply, /蓝.{0,5}带/)
  await page.locator('.bt-delivery').waitFor()
  assert.doesNotMatch(await page.locator('.bt-delivery').innerText(), /\*\*[^*]+\*\*/)
  await screenshot('storyboard')
  await captureThemes('delivery', '.bt-delivery')
  await send('把茶篮上那个小细节也说进旁白里，发我改好的整版吧。')
  const revision = await checkTurn(2, 'completed')
  await page.locator('.bt-delivery').waitFor()
  assert(revision.reply.split('\n').some(line => /蓝.{0,5}带/.test(line.split('|')[3] ?? '')), '新版旁白没有沿用茶篮上的细节')
  assert.notEqual(revision.reply, first.reply)
  assert.equal((await decisions()).content, before.content)
  assert.match(await page.locator('.bt-adopt').last().innerText(), /写入项目方案/)
  await button('采用分镜').click()
  await page.locator('.bt-adopted').waitFor()
  assert.match(await page.locator('.bt-adopted').innerText(), /已写入项目方案/)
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
  assert.equal(await page.locator('.bt-flow .open-workbench-thread').count(), 0)
  await captureThemes('execution', '.bt-flow-summary')
  await button('停止当前任务').click()
  const stopped = await checkTurn(5, 'cancelled')
  await page.locator('.bt-flow-trigger').filter({ hasText: '已停止' }).waitFor()
  await screenshot('stopped')
  await page.locator('.bt-flow-state').filter({ hasText: '已停止' }).waitFor()
  await captureThemes('stopped', '.bt-flow-summary')
  await button('查看完整执行记录').click()
  await page.locator('.bt-flow .open-workbench-thread').waitFor()
  await button('返回本轮进度').click()
  await page.locator('.bt-flow-summary').waitFor()
  assert.deepEqual(posts.filter(p => p.endsWith('/cancel')), ['/api' + root + '/creation-jobs/' + stopped.id + '/cancel'])
  assert.equal(posts.filter(p => p.endsWith('/creation-jobs')).length, 5)
  assert.equal(posts.filter(p => p.endsWith('/chat-sessions')).length, 1)
  assert.equal((await decisions()).content, saved)
  await button('收起执行流').click()
  await selectProject(second.name)
  const secondInput = page.locator('.bt-entry textarea')
  assert.equal(await secondInput.inputValue(), '拍一座海边灯塔，保留红色灯光。')
  assert.doesNotMatch(await page.locator('.bt-convo').innerText(), /蓝丝带|茶篮/)
  await secondInput.press('Enter')
  await page.waitForFunction(() => {
    const runs = JSON.parse(localStorage.getItem('fengmotion:bots:v1')).runs
    return runs.length === 6 && runs[0].finishedAt
  }, undefined, { timeout: 180000 })
  const snapshot = await store()
  const other = snapshot.runs[0]
  assert.equal(other.botId, first.botId)
  assert.equal(other.projectId, second.id)
  assert.equal(other.turn, 'brief')
  assert.equal(other.state, 'completed', other.error)
  assert.notEqual(other.sessionId, sessionId)
  assert.deepEqual(snapshot.bots.find(b => b.id === first.botId).threads,
    { [project.id]: sessionId, [second.id]: other.sessionId })
  assert.equal((await api(secondRoot + '/creation-jobs/' + other.id)).sessionId, other.sessionId)
  for (const [id, expected, sends] of [[sessionId, project.id, 5], [other.sessionId, second.id, 1]]) {
    const requests = messageRequests.filter(r => r.sessionId === id)
    assert.equal(requests.filter(r => r.method === 'POST').length, sends)
    assert(requests.some(r => r.method === 'GET' && r.projectId === expected))
    assert(requests.every(r => r.projectId === expected))
  }
  assert.match(other.reply, /灯塔/)
  assert.doesNotMatch(other.reply, /蓝丝带|茶篮/)
  const history = id => api('/chat-sessions/' + id + '/messages')
  const otherHistory = await history(other.sessionId)
  assert.equal(otherHistory.items.length, 2)
  assert.equal(otherHistory.items[0].id, other.userMessageId)
  assert.equal(otherHistory.items[1].text.trim(), other.reply.trim())
  assert.equal((await api(secondRoot + '/workflow/drafts/decisions')).content, secondBefore.content)
  await selectProject(project.name)
  await page.locator('.bt-flow-trigger').filter({ hasText: '已停止' }).waitFor()
  await button('项目记录').click()
  await page.locator('.bt-record').filter({ hasText: '已采用' }).waitFor()
  assert.equal(await page.locator('.bt-record').count(), 5)
  const records = await page.locator('.bt-overview-scroll').innerText()
  assert.doesNotMatch(records, /form answers|灯塔/)
  assert.match(records, /已回答/)
  assert.match(records, /雾/)
  assert.doesNotMatch(JSON.stringify((await history(sessionId)).items), /灯塔/)
  assert.equal((await decisions()).content, saved)
  await screenshot('returned')
  await button('收起角色资料').click()
  await button('更多操作').click()
  await page.getByRole('menuitem', { name: /从所有项目删除成员/ }).click()
  await page.getByRole('dialog', { name: /从所有项目删除/ }).waitFor()
  await screenshot('delete-scope')
  await button('取消').click()
  assert.deepEqual((await store()).runs, snapshot.runs)
  console.log('已通过 两项目共享成员、草稿与会话分离、采用与停止状态还原、取消全局删除')
  if (offline) {
    // 固定的错误轮只在协议测试中运行，绝不把故障指令发送给在线模型。
    await button('更多操作').click()
    await page.getByRole('menuitem', { name: '新对话', exact: true }).click()
    await button('设计分镜').click()
    await page.locator('.bt-entry textarea').first().fill('【中断协议】为茶园设计片头。')
    await page.locator('.bt-settings').click()
    await page.locator('#bt-extra').fill('请保留早晨的鸟鸣。')
    await button('确认分配').click()
    const failedTurn = async count => {
      await page.waitForFunction(n => {
        const { runs } = JSON.parse(localStorage.getItem('fengmotion:bots:v1'))
        return runs.length === n && runs[0].finishedAt
      }, count, { timeout: 60000 })
      const run = (await store()).runs[0]
      const job = await api(root + '/creation-jobs/' + run.id)
      assert.equal(job.state, 'failed')
      assert.equal(run.state, 'failed')
      assert.equal(run.turn, 'brief')
      assert.equal(job.sessionId, run.sessionId)
      assert.match(run.prompt, /补充要求：设计分镜.*\n请保留早晨的鸟鸣。/)
      assert.equal((await decisions()).content, saved)
      return run
    }
    const failed = await failedTurn(7)
    await page.locator('.bt-flow-trigger').filter({ hasText: '没有完成' }).click()
    await page.locator('.bt-flow-summary .bt-err').waitFor()
    await captureThemes('failure', '.bt-flow-summary')
    await page.locator('.bt-flow-summary').getByRole('button', { name: '重新执行' }).click()
    const retried = await failedTurn(8)
    assert.notEqual(failed.sessionId, retried.sessionId)
    assert.notEqual(failed.id, retried.id)
    assert.equal(retried.prompt, failed.prompt)
    console.log('已通过 首轮失败、原要求完整重试与项目原文核对')
  }
  assert.deepEqual(errors, [])
}

let client
try {
  const origin = await ready()
  client = await openBotPage(origin, engine)
  await verify(origin, client.page)
  console.log(offline ? 'Bot 角色页离线协议验收已通过' : 'Bot 在线验收已通过')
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
