/**
 * 构建后运行 node tests/bot-dialogue-stream.browser.mjs。
 * 仅接管浏览器的 HTTP 与 SSE 响应，生产版共享订阅、增量消费、Markdown 渲染和轮询均正常运行。
 */
import assert from 'node:assert/strict'
import { browser, capture, errors, project } from './workbench-fixture.mjs'
import { openStudio } from './support/bot-v3-fixture.mjs'
import { dialogueApi } from './support/bot-dialogue-fixture.mjs'

const themes = process.env.UI_THEME ? [process.env.UI_THEME] : ['light', 'dark', 'tactile']
const widths = process.env.UI_WIDTH ? [Number(process.env.UI_WIDTH)] : [1440, 900]
const brief = '给清晨的海岸线写一句开场白，先留两秒给海浪。'
const first = '我会让海浪先入场。'
const second = '潮水退下去时，再让人声靠近。'
const final = '天还没亮，海已经醒了。'
const button = (root, name) => root.getByRole('button', { name, exact: true })

async function checkFollow(page, chat, send) {
  const more = '\n\n海面泛起碎光，浪花慢慢退开。'
  const latest = button(page, '回到最新')
  const atBottom = () => page.waitForFunction(() => {
    const el = document.querySelector('.agent-dialogue')
    const range = el.scrollHeight - el.clientHeight
    return range > 200 && range - el.scrollTop < 2
  })
  await send({ type: 'text', delta: more.repeat(48) + '末行。' })
  await chat.getByText('末行。', { exact: false }).last().waitFor()
  await atBottom()
  await chat.hover()
  await page.mouse.wheel(0, -320)
  await latest.waitFor()
  const top = await chat.evaluate(el => el.scrollTop)
  await send({ type: 'text', delta: more.repeat(8) + '再下一行。' })
  await chat.getByText('再下一行。', { exact: false }).last().waitFor()
  await page.waitForTimeout(280)
  assert.equal(await chat.evaluate(el => el.scrollTop), top, '回看旧内容时增量不抢阅读位置')
  await latest.click()
  await atBottom()
  await latest.waitFor({ state: 'hidden' })
}

async function checkApproval(page, chat, send, job, key) {
  const { sessionId, requestId } = job
  const now = Date.now()
  const item = {
    projectId: project.id, sessionId, requestId, approvalId: 'sound', kind: 'tool', toolName: 'project.audio',
    title: '读取项目音频', summary: '核对第一段海浪声的时长。', paths: ['audio/tide.wav'],
    createdAt: new Date(now).toISOString(), expiresAt: new Date(now + 60000).toISOString(),
  }
  const pendingApprovals = [
    { ...item, approvalId: 'old', requestId: 'earlier' },
    { ...item, approvalId: 'foreign', projectId: 'spring' },
    { ...item, approvalId: 'different', sessionId: 'wave' },
    item,
  ]
  const responses = []
  await page.route('**/creation-jobs/*/approvals/*', route => {
    const req = route.request()
    responses.push([req.method(), new URL(req.url()).pathname, req.postDataJSON()])
    return route.fulfill({ status: 204 })
  })
  const event = { type: 'snapshot', snapshot: { requestId, text: first + second, pendingApprovals } }
  await send(event, event)
  const approval = chat.locator('[data-round-id="approval:sound"]')
  await approval.waitFor()
  assert.match(await chat.locator('.agent-process').innerText(), /等待审批/)
  await page.locator('.fm-island-stage').filter({ hasText: '等待审批' }).first().waitFor()
  assert.equal(await chat.locator('[data-round-id^="approval:"]').count(), 1, '忽略错项目、会话和请求，重放同一审批只出现一次')
  assert.deepEqual(responses, [])
  assert.ok(await button(approval, '本轮同类允许').isVisible())
  assert.ok(await button(approval, '拒绝').isVisible())
  assert.equal(await approval.locator('details').count(), 0)
  await button(approval, '查看详情').click()
  await approval.getByText(item.paths[0], { exact: true }).waitFor()
  await page.mouse.move(1, 1)
  await page.waitForTimeout(280)
  assert.ok(await approval.evaluate(el => {
    const feed = el.closest('.agent-dialogue')
    return el.scrollWidth <= el.clientWidth + 1 && feed.scrollWidth <= feed.clientWidth + 1 &&
      el.getBoundingClientRect().bottom <= feed.getBoundingClientRect().bottom + 1
  }), '展开详情后工具审批按钮应仍在对话内')
  await capture(page, key + '-stream-approval')
  await button(approval, '允许本次').click()
  await approval.waitFor({ state: 'hidden' })
  assert.deepEqual(responses, [['POST', '/api/projects/' + project.id + '/creation-jobs/' + requestId + '/approvals/sound', { decision: 'allow_once' }]])
  await send({ type: 'snapshot', snapshot: { requestId, text: first + second, pendingApprovals: [] } })
}

async function attachStream(page) {
  const { calls, snapshot, progress } = await dialogueApi(page, final)
  const root = '/api/projects/' + project.id
  await page.route('**' + root + '/creation-jobs', route => {
    if (route.request().method() !== 'GET' || !calls.jobs.length) return route.fallback()
    const job = snapshot()
    // 同项目的另一条消息和另一个会话，故意放在当前回合前后并在每次列表刷新时重播。
    return route.fulfill({ json: [
      { ...job, userMessageId: 'else', requestId: 'earlier', narration: '旧请求内容' },
      job,
      { ...job, sessionId: 'wave', requestId: 'other', narration: '错会话内容' },
    ] })
  })
  await page.route('**' + root + '/workflow/creation-progress?*', route =>
    route.fulfill({ json: { requestId: 'earlier', text: '旧请求内容' } }))
  await page.evaluate(() => {
    const http = window.fetch
    const streams = window.dialogueStreams = new Map()
    window.fetch = (resource, options) => {
      const url = new URL(resource.url || resource, location.href)
      if (!url.pathname.endsWith('/workflow/creation-progress/stream')) return http(resource, options)
      const key = url.pathname + '?' + url.searchParams
      const stream = new ReadableStream({ start(controller) {
        let seq = 0
        const send = event => controller.enqueue(new TextEncoder().encode(
          'id: ' + (++seq) + '\nevent: progress\ndata: ' + JSON.stringify(event) + '\n\n'))
        streams.set(key, send)
        options.signal.addEventListener('abort', () => {
          if (streams.get(key) === send) streams.delete(key)
          if (controller.desiredSize !== null) controller.close()
        })
      } })
      return Promise.resolve(new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } }))
    }
  })
  return { calls, progress, connect: async () => {
    const { sessionId, requestId } = snapshot()
    const key = root + '/workflow/creation-progress/stream?sessionId=' + encodeURIComponent(sessionId)
    await page.waitForFunction(key => window.dialogueStreams.has(key), key)
    return (...events) => page.evaluate(({ key, events }) => {
      const send = window.dialogueStreams.get(key)
      for (const event of events) send(event)
    }, { key, events: events.map(ev => ({ requestId, ...ev })) })
  } }
}

async function check(theme, width) {
  const { page, release } = await openStudio(theme, process.env.UI_BASE)
  const chat = page.locator('.agent-space .agent-dialogue')
  const live = chat.locator('.agent-live-reply')
  const input = page.getByLabel('项目任务', { exact: true })
  const member = async name => {
    await page.locator('.fm-titlebar .agent-contact-trigger').click()
    await page.locator('.agent-contact-pop button[aria-pressed]').filter({ hasText: name }).click()
    await page.locator('.agent-contact-title').filter({ hasText: name }).waitFor()
  }
  try {
    await page.setViewportSize({ width, height: 900 })
    if (width === 720) await page.emulateMedia({ reducedMotion: 'reduce' })
    const { calls, progress, connect } = await attachStream(page)
    await member('小羽')
    await input.fill(brief)
    await input.press('Enter')
    await Promise.all([
      page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith('/creation-jobs')),
      button(chat, '本次允许').click(),
    ])
    await button(chat, '停止').waitFor()
    assert.equal(calls.jobs.length, 1)
    const { requestId, sessionId } = calls.jobs[0]
    assert.equal(sessionId, 'opening')
    const send = await connect()
    const stale = { type: 'snapshot', requestId: 'stale', snapshot: { requestId: 'stale', text: '错请求内容' } }
    await send(stale, stale, { type: 'text', requestId: 'stale', delta: '旧请求内容' })
    await page.waitForTimeout(350)
    assert.doesNotMatch(await chat.innerText(), /错会话内容|旧请求内容|错请求内容/)
    const start = { type: 'snapshot', snapshot: { requestId, text: first } }
    await send(start, start)
    await live.filter({ hasText: first }).waitFor()
    assert.ok(!(await live.innerText()).includes(second))
    await send({ type: 'thinking', delta: '过程片段标记' })
    await chat.locator('.agent-process').filter({ hasText: '正在思考' }).waitFor()
    await send({ type: 'tool_call', toolCall: { callId: 'read', name: 'read_project', arguments: '{"id":"工具参数标记"}' } })
    await chat.locator('.agent-process').filter({ hasText: '正在调用工具' }).waitFor()
    await send(
      { type: 'tool_result', callId: 'read' },
      { type: 'text', delta: '\n\n**声音**　' },
      { type: 'text', delta: second },
    )
    await live.filter({ hasText: second }).waitFor()
    assert.match(await chat.locator('.agent-process').innerText(), /正在回复/)
    await page.locator('.fm-island-stage').filter({ hasText: '正在回复' }).first().waitFor()
    assert.equal(await live.locator('.md[data-streaming]').count(), 1)
    assert.equal(await live.locator('strong').innerText(), '声音')
    assert.equal((await live.innerText()).split(first).length, 2, '首帧没有重复')
    assert.doesNotMatch(await live.innerText(), /工具参数标记|过程片段标记|错会话内容|旧请求内容|错请求内容/)
    assert.equal(await button(chat, '采用到项目').count(), 0)
    assert.equal(await chat.locator('[data-run-id]').count(), 1)
    await page.mouse.move(1, 1)
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(280)
    await capture(page, theme + '-' + width + '-stream')
    if (width === 900) await page.evaluate(() => { document.documentElement.dataset.motion = 'reduce' })
    if (width === 720 || width === 900) {
      await page.waitForFunction(() => {
        const height = document.querySelector('.agent-live-reply [data-slot="animated-height"]')
        const activity = document.querySelector('.agent-process')
        return height && !height.style.height && !activity.getAnimations({ subtree: true }).length
      })
    }
    await checkFollow(page, chat, send)
    await member('阿墨')
    assert.equal(await live.count(), 0)
    assert.ok(!(await chat.innerText()).includes(first))
    await member('小羽')
    const resume = await connect()
    await resume({ type: 'snapshot', snapshot: { requestId, text: first + second } })
    await live.filter({ hasText: second }).waitFor()
    assert.equal(calls.jobs.length, 1, '返回搭档只重新订阅，不重新发起作业')
    await checkApproval(page, chat, resume, calls.jobs[0], theme + '-' + width)
    assert.equal(await button(chat, '采用到项目').count(), 0, '工具审批后仍须等待正式交付')
    progress(null)
    await resume({ type: 'done' })
    await button(chat, '采用到项目').waitFor()
    assert.equal(await live.count(), 0)
    assert.equal(await chat.locator('[data-run-id]').count(), 1)
    assert.ok((await chat.innerText()).includes(final))
    assert.ok(!(await chat.innerText()).includes(first))
    assert.deepEqual(calls.notes, [])
    assert.deepEqual(errors, [])
    console.log('已通过', theme, width)
  } catch (err) {
    console.error(theme, width, (await chat.innerText({ timeout: 1000 }).catch(() => '')).slice(-800))
    throw err
  } finally {
    release()
    await page.close()
  }
}

try {
  for (const theme of themes) for (const width of widths) await check(theme, width)
} finally {
  await browser.close()
}
