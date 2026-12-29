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
const primary = (page, name) => button(page.locator('.agent-space .agent-composer'), name).and(page.locator('.agent-go'))

const thought = '先核对片头的留白，再看旁白从哪一拍进。'
const callsInOrder = [
  ['brief', 'read_file', { path: 'drafts/创意简报.md' }],
  ['script', 'read_file', { path: 'drafts/分镜脚本.md' }],
  ['lines', 'read_file', { path: 'captions/片头字幕.srt' }],
  ['waves', 'web_search', { query: '退潮时的海浪声' }],
  ['shore', 'web_search', { query: '清晨海岸的环境声' }],
].map(([callId, name, args], i) => ({ callId, name, arguments: JSON.stringify(args), textOffset: first.length, order: i + 1, done: false }))

// 重新订阅与审批变更都提供完整快照，保留相同的位置和调用编号。
function traceSnapshot(requestId, pendingApprovals = []) {
  return { type: 'snapshot', snapshot: {
    requestId, text: first + '\n\n**声音**　' + second, pendingApprovals,
    toolCalls: callsInOrder.map(call => ({ ...call, done: true })),
    reasoningSegments: [{ text: thought, order: 0, textOffset: first.length }],
  } }
}

async function checkToolTree(page, live, send, key, reduced) {
  const call = index => ({ type: 'tool_call', toolCall: callsInOrder[index] })
  const done = index => ({ type: 'tool_result', callId: callsInOrder[index].callId, isError: false })
  const toggle = live.locator('.cv3-process-toggle')
  const tree = live.locator('.tl-root')
  const rows = tree.locator('.tl-row')
  const search = live.locator('.wst')
  await send({ type: 'thinking', delta: thought, order: 0, textOffset: first.length })
  await live.locator('.rb-root[data-streaming] .rb-md').filter({ hasText: thought }).waitFor()
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true', '沿用自动展开执行过程偏好')
  await live.locator('.cv3-live-status').filter({ hasText: '正在思考' }).waitFor()
  await live.evaluate(el => {
    window.treeMotion = []
    el.addEventListener('animationstart', e => {
      if (e.animationName.startsWith('tl-')) window.treeMotion.push(e.animationName)
    })
  })
  await send(call(0))
  await rows.first().waitFor()
  assert.equal(await rows.count(), 1)
  await rows.first().evaluate(el => { window.firstRow = el })
  await send(done(0), call(1), call(1))
  await rows.nth(1).waitFor()
  assert.equal(await rows.first().getAttribute('data-running'), null)
  assert.equal(await rows.nth(1).getAttribute('data-running'), 'true')
  await send(done(1), call(2))
  await rows.nth(2).waitFor()
  assert.ok(await rows.first().evaluate(el => el === window.firstRow), '旧步骤保持原位，新事件只追加分枝')
  assert.equal(await tree.locator('.tl-task-head').count(), 1)
  assert.equal(await tree.locator('.tl-connector-hook').count(), 3, '同一调用重播不产生重复节点')
  assert.equal(await tree.locator('.tl-row[data-running]').count(), 1)
  assert.match(await tree.innerText(), /读取文件/)
  await page.waitForFunction(() => !document.querySelector('.agent-live-reply .tl-root').getAnimations({ subtree: true }).length)
  const motion = await page.evaluate(() => window.treeMotion)
  assert.equal(motion.filter(name => name === 'tl-draw').length, reduced ? 0 : 3, '每个弯钩只画一次，减弱动效直接显示')
  assert.equal(motion.filter(name => name === 'tl-extend').length, reduced ? 0 : 2, '仅在追加时延长主干')
  await page.mouse.move(1, 1)
  await capture(page, key + '-tree')
  const head = tree.locator('.tl-task-head')
  await head.click()
  await tree.locator('.tl-task-body[aria-hidden=true]').waitFor({ state: 'attached' })
  await head.click()
  assert.ok(await rows.first().evaluate(el => el === window.firstRow))
  await toggle.click()
  await tree.waitFor({ state: 'detached' })
  assert.match(await toggle.innerText(), /读取文件/)
  assert.doesNotMatch(await toggle.innerText(), /片头字幕/)
  await toggle.click()
  await rows.nth(2).waitFor()
  assert.equal(await tree.locator('[data-enter]').count(), 0, '重新展开不补播旧的工具动作')
  await send(done(2), call(3))
  await search.locator('.wst-step[data-state=running]').waitFor()
  await send(done(3), call(4))
  await search.locator('.wst-row').nth(1).waitFor()
  assert.equal(await tree.locator('.tl-row[data-running]').count(), 0)
  assert.deepEqual(await search.locator('.wst-query').allTextContents(), ['退潮时的海浪声', '清晨海岸的环境声'])
  await send(done(4))
  await live.locator('.wst[data-state=done]').waitFor()
  assert.ok(await live.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
}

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
  const event = traceSnapshot(requestId, pendingApprovals)
  await send(event, event)
  const approval = chat.locator('[data-round-id="approval:sound"]')
  await approval.waitFor()
  assert.ok(await primary(page, '停止').isEnabled(), '工具等待审批时仍可从输入框停止当前轮')
  assert.match(await chat.locator('.cv3-live-status').innerText(), /等待审批/)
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
  await send(traceSnapshot(requestId))
}

async function attachStream(page) {
  const { calls, snapshot, progress } = await dialogueApi(page, final)
  const root = '/api/projects/' + project.id
  let cancelled
  await page.route('**' + root + '/creation-jobs/*/cancel', route => {
    cancelled = { ...snapshot(), state: 'cancelled', phase: null }
    return route.fulfill({ json: cancelled })
  })
  await page.route('**' + root + '/creation-jobs/*', route => cancelled
    ? route.fulfill({ json: cancelled }) : route.fallback())
  await page.route('**' + root + '/creation-jobs', route => {
    if (route.request().method() !== 'GET' || !calls.jobs.length) return route.fallback()
    const job = cancelled ?? snapshot()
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

async function checkStopped(page, chat, live, send, requestId) {
  await send({ type: 'thinking', delta: thought, order: 0, textOffset: first.length })
  const toggle = chat.locator('.cv3-process-toggle')
  await toggle.waitFor()
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false', '未开启自动展开时，单独的思考段默认收起')
  await send({ type: 'tool_call', toolCall: callsInOrder[0] })
  await live.locator('.tl-row[data-running]').waitFor()
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true', '首次工具调用到达后自动展开执行树')
  const input = page.getByLabel('项目任务', { exact: true })
  const draft = '下一镜等海浪退去再切。'
  await input.fill(draft)
  const cancels = []
  page.on('request', req => {
    const path = new URL(req.url()).pathname
    if (req.method() === 'POST' && path.endsWith('/cancel')) cancels.push(path)
  })
  await primary(page, '停止').click()
  await toggle.filter({ hasText: '已停止' }).waitFor()
  await chat.locator('.tl-row').filter({ hasText: '已停止' }).waitFor()
  assert.deepEqual(cancels, ['/api/projects/' + project.id + '/creation-jobs/' + requestId + '/cancel'], '只停止本项目的当前请求')
  assert.equal(await input.inputValue(), draft, '停止时保留下一轮草稿')
  assert.ok(await primary(page, '发送委托').isEnabled(), '停止后可以继续发送')
  assert.equal(await chat.locator('.tl-row[data-running], .cv3-live-status').count(), 0)
  assert.equal(await button(chat, '采用到项目').count(), 0)
  assert.deepEqual(errors, [])
}

async function check(theme, width, stop = false) {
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
    if (!stop) await page.evaluate(() => {
      const prefs = JSON.parse(localStorage.getItem('fengmotion:settings'))
      localStorage.setItem('fengmotion:settings', JSON.stringify({ ...prefs, autoExpandThinking: true }))
    })
    const { calls, progress, connect } = await attachStream(page)
    await member('小羽')
    await input.fill(brief)
    await input.press('Enter')
    await Promise.all([
      page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith('/creation-jobs')),
      button(chat, '本次允许').click(),
    ])
    await primary(page, '停止').waitFor()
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
    if (stop) {
      await checkStopped(page, chat, live, send, requestId)
      console.log('已通过停止执行与历史回看', theme, width)
      return
    }
    if (width === 900) await page.evaluate(() => { document.documentElement.dataset.motion = 'reduce' })
    await checkToolTree(page, live, send, theme + '-' + width, width === 900 || width === 720)
    await send(
      { type: 'text', delta: '\n\n**声音**　' },
      { type: 'text', delta: second },
    )
    await live.filter({ hasText: second }).waitFor()
    await live.locator('.cv3-live-status [data-testid=live-run-elapsed]').waitFor()
    await live.locator('.cv3-live-status').filter({ hasText: '正在生成回复' }).waitFor()
    await page.locator('.fm-island-stage').filter({ hasText: '正在回复' }).first().waitFor()
    assert.deepEqual(await live.locator('.ai-answer-body, .rb-root, .tl-root, .wst').evaluateAll(nodes => nodes.map(n => n.classList[0])),
      ['ai-answer-body', 'rb-root', 'tl-root', 'wst', 'ai-answer-body'], '按正文偏移和事件顺序穿插展示')
    assert.equal(await live.locator('.ai-answer-body .md[data-streaming]').count(), 2)
    assert.equal(await live.locator('.ai-answer-body strong').innerText(), '声音')
    assert.equal((await live.innerText()).split(first).length, 2, '首帧没有重复')
    assert.doesNotMatch(await live.innerText(), /错会话内容|旧请求内容|错请求内容/)
    assert.doesNotMatch(await page.locator('.fm-island-stage').first().innerText(), /留白|创意简报|退潮时/, '详细过程不上传灵动岛')
    assert.equal(await button(chat, '采用到项目').count(), 0)
    assert.equal(await chat.locator('[data-run-id]').count(), 1)
    await page.mouse.move(1, 1)
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(280)
    await capture(page, theme + '-' + width + '-stream')
    if (width === 720 || width === 900) {
      await page.waitForFunction(() => {
        const heights = document.querySelectorAll('.agent-live-reply [data-slot="animated-height"]')
        const trees = document.querySelectorAll('.agent-live-reply :is(.tl-root, .wst)')
        return heights.length && [...heights].every(el => !el.style.height) &&
          [...trees].every(el => !el.getAnimations({ subtree: true }).length)
      })
    }
    await checkFollow(page, chat, send)
    await member('阿墨')
    assert.equal(await live.count(), 0)
    assert.ok(await primary(page, '发送委托').isVisible(), '其他搭档的运行不会抢占当前发送键')
    assert.ok(!(await chat.innerText()).includes(first))
    await member('小羽')
    await primary(page, '停止').waitFor()
    const resume = await connect()
    await resume(traceSnapshot(requestId))
    await live.filter({ hasText: second }).waitFor()
    await live.locator('.tl-row').nth(2).waitFor()
    await live.locator('.cv3-process-toggle').click()
    await live.locator('.tl-root').waitFor({ state: 'detached' })
    assert.equal(calls.jobs.length, 1, '返回搭档只重新订阅，不重新发起作业')
    await checkApproval(page, chat, resume, calls.jobs[0], theme + '-' + width)
    assert.equal(await button(chat, '采用到项目').count(), 0, '工具审批后仍须等待正式交付')
    progress(null)
    await resume({ type: 'done' })
    await button(chat, '采用到项目').waitFor()
    assert.equal(await live.count(), 0)
    assert.equal(await chat.locator('[data-run-id]').count(), 1)
    const toggle = chat.locator('.cv3-process-toggle')
    await toggle.waitFor()
    if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click()
    await chat.locator('.tl-row').nth(2).waitFor()
    assert.equal(await chat.locator('.wst-row').count(), 2)
    assert.equal(await chat.locator('.tl-root [data-enter], .wst [data-enter], .cv3-live-status').count(), 0, '回看终态不重复播放或继续计时')
    await toggle.click()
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

// 只有已落盘的消息提供这次读取、诊断和选择题。验证切换搭档后也能接回同一轮。
async function checkHistory(theme, width) {
  const { page, release } = await openStudio(theme, process.env.UI_BASE)
  const chat = page.locator('.agent-space .agent-dialogue')
  const input = page.getByLabel('项目任务', { exact: true })
  const reply = '前两秒只留海浪声，旁白从第三秒进入。'
  const draft = '下一镜给海平线多留一点空间。'
  const { calls, progress } = await dialogueApi(page, reply)
  const member = async name => {
    await page.locator('.fm-titlebar .agent-contact-trigger').click()
    await page.locator('.agent-contact-pop button[aria-pressed]').filter({ hasText: name }).click()
    await page.locator('.agent-contact-title').filter({ hasText: name }).waitFor()
  }
  try {
    await page.setViewportSize({ width, height: 900 })
    await page.route('**/chat-sessions/opening/messages*', route => {
      if (route.request().method() !== 'GET' || !calls.jobs.length) return route.fallback()
      const { userMessageId, sessionId, requestId } = calls.jobs[0]
      const actual = { id: 'a1', role: 'assistant', text: reply, sessionId, taskId: userMessageId,
        createdAt: new Date().toISOString(), render: { state: 'skipped', requestId },
        diagnostics: [{ kind: 'retry', detail: '连接已恢复' }],
        todos: [{ content: '核对片头环境声', status: 'completed' }],
        toolCalls: [
          { ...callsInOrder[0], done: true, textOffset: 0 },
          { name: 'request_user_input', callId: 'pace', textOffset: 0, order: 2, done: true,
            arguments: JSON.stringify({ questions: [{ id: 'voice', label: '旁白从哪里进？', options: ['第三秒', '等浪声退去'] }] }) },
        ] }
      return route.fulfill({ json: { items: [
        { ...actual, id: 'old', render: { state: 'skipped', requestId: 'old' }, diagnostics: [{ kind: 'retry', detail: '错请求' }] },
        { ...actual, id: 'other', sessionId: 'other', diagnostics: [{ kind: 'retry', detail: '错会话' }] },
        actual,
      ] } })
    })
    await member('小羽')
    await input.fill(brief)
    await input.press('Enter')
    await button(chat, '本次允许').click()
    await primary(page, '停止').waitFor()
    progress(null)
    const card = chat.locator('.qf[data-question-form-interactive]')
    await card.waitFor()
    await member('阿墨')
    assert.equal(await card.count(), 0)
    await member('小羽')
    await card.waitFor()
    await chat.locator('.cv3-process-toggle').click()
    await chat.locator('.tl-row').filter({ hasText: '创意简报.md' }).waitFor()
    assert.equal(await button(chat, '采用到项目').count(), 0, '不能把提问当作交付稿件')
    await chat.locator('.chk-drawer-head').click()
    await chat.getByText('核对片头环境声', { exact: true }).first().waitFor()
    await chat.locator('.chk-drawer-head').click()
    assert.match(await chat.innerText(), /连接已恢复/)
    assert.doesNotMatch(await chat.innerText(), /错请求|错会话|request_user_input/)
    await input.fill(draft)
    await card.getByText('等浪声退去', { exact: true }).click()
    await page.mouse.move(1, 1)
    await page.waitForTimeout(250)
    await capture(page, theme + '-' + width + '-history')
    await card.locator('.qf-submit').click()
    const approval = chat.locator('.agent-chat-approval .agent-approval')
    await approval.waitFor()
    assert.match(await chat.locator('.agent-question').last().innerText(), /等浪声退去/)
    assert.doesNotMatch(await chat.locator('.agent-question').last().innerText(), /下一镜|form answers/)
    assert.equal(calls.jobs.length, 1)
    await button(approval, '拒绝').click()
    await card.waitFor()
    assert.equal(await input.inputValue(), draft)
    await card.locator('.qf-submit').click()
    await button(approval, '本次允许').click()
    await chat.locator('.qf-answered').waitFor()
    assert.equal(calls.sessions.length, 1)
    assert.equal(calls.messages.length, 2)
    assert.match(calls.messages[1].text, /form answers.*\n.*等浪声退去/)
    assert.equal(await input.inputValue(), draft)
    assert.deepEqual(errors, [])
    console.log('已通过回读、提问和审批', theme, width)
  } finally {
    release()
    await page.close()
  }
}

try {
  for (const theme of themes) for (const width of widths) await check(theme, width)
  await check(themes[0], widths[0], true)
  await checkHistory(themes.at(-1), widths.at(-1))
} finally {
  await browser.close()
}
