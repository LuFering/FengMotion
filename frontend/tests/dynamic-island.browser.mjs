// 从 frontend 执行 node tests/dynamic-island.browser.mjs。需 Playwright 和 Chromium，可通过 NODE_PATH 使用外部安装。
// 只用隔离的接口数据，不访问本机项目或在线模型。
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'vite'

const { chromium } = createRequire(import.meta.url)('playwright')
const dir = mkdtempSync(join(tmpdir(), 'fm-island-'))
console.log('验收截图', dir)
const vite = await createServer({ cacheDir: join(tmpdir(), 'fengmotion-vite-island'), server: { host: '127.0.0.1', port: 0, watch: null, hmr: false } })
await vite.listen()
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1340, height: 780 }, locale: 'zh-CN' })
  const origin = new URL(vite.resolvedUrls.local[0]).origin
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const items = ['沿海公路的夏天', '夜航 · 城市光影', '茶园春日预告'].map((name, i) => ({
    name, id: 'project-' + i, updatedAt: new Date(Date.now() - 60000 * (i + 1)).toISOString(),
    stage: 'draft', counts: { storyboardSegments: 0, compositions: 0 }, durationMs: 0,
  }))
  const jobs = new Map()
  let empty = false
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (!url.pathname.startsWith('/api/')) return url.origin === origin ? route.continue() : route.abort()
    if (url.pathname === '/api/local-documents') return route.fulfill({ json: [] })
    if (url.pathname.startsWith('/api/local-documents/') && route.request().method() === 'PUT') {
      const { projectId, expectedRevision, data, deleted } = route.request().postDataJSON()
      const [, , , namespace, id] = url.pathname.split('/')
      return route.fulfill({ json: { namespace, id: decodeURIComponent(id), projectId, revision: expectedRevision + 1, data, deleted, updatedAt: new Date().toISOString() } })
    }
    if (url.pathname === '/api/projects') return route.fulfill({ json: { items: empty ? [] : items } })
    const job = jobs.get(url.pathname.split('/').at(-1))
    if (job) return route.fulfill({ json: job })
    return route.fulfill({ status: 503, json: {} })
  })
  const island = page.locator('.fm-island')
  const stage = island.locator('.fm-island-stage')
  const checkShimmer = async expected => {
    const active = await stage.evaluate(el => el.getAnimations().some(a => a.animationName === 'fm-island-shimmer'))
    assert.equal(active, expected, '阶段流光：' + await stage.textContent())
  }
  const trigger = island.locator('.fm-island-trigger')
  const satellite = island.locator('.fm-island-satellite')
  const expanded = async value => page.locator('.fm-island[data-expanded="' + value + '"]').waitFor()
  const state = async value => page.locator('.fm-island[data-state="' + value + '"]').waitFor()
  const shot = async name => {
    await page.waitForTimeout(510)
    const { width } = page.viewportSize()
    await page.screenshot({ path: join(dir, name + '.png'), clip: { x: Math.max(0, width / 2 - 250), y: 0, width: Math.min(500, width), height: 48 } })
  }
  const start = async (i, phase, input = {}) => {
    const job = { projectId: items[i].id, requestId: 'request-' + i, state: 'running', phase, sessionId: null, userMessageId: null,
      result: null, error: null, createdAt: new Date(Date.now() - 17000).toISOString(), ...input }
    jobs.set(job.requestId, job)
    await page.evaluate(async job => {
      const { pollCreationJob } = await import('/src/features/creation/services/creationClient.ts')
      void pollCreationJob(job, undefined, job)
    }, job)
    return job
  }
  const settle = async (job, state) => {
    job.state = state
    job.result = { state, reply: '仅用于验证，不应展示在岛上' }
    await page.evaluate(async id => (await import('/src/features/creation/services/creationClient.ts')).notifyCreationJobSignal(id), job.projectId)
  }
  await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: 120000 })
  await trigger.waitFor({ timeout: 90000 })
  await island.locator('.fm-island-recent').waitFor({ state: 'attached' })
  await shot('idle')
  assert.equal((await island.boundingBox()).width, 30)
  const checkBounds = async () => {
    await page.waitForFunction(() => {
      const el = document.querySelector('.fm-island')
      return el.querySelector('.fm-island-orbit').offsetWidth === (el.dataset.split === 'true' ? 36 : 0)
    })
    const box = await island.boundingBox()
    const left = await page.locator('.fm-tb-leading').boundingBox()
    const right = await page.locator('.fm-tb-trailing').boundingBox()
    assert.equal(box.height, 30)
    assert.equal(box.y, 5)
    assert(box.x >= left.x + left.width && box.x + box.width <= right.x, '保留两侧窗口操作空间')
    assert.equal(await island.locator('.fm-island-line').evaluate(el => el.scrollHeight), 30)
    const core = await island.locator('.fm-island-core').boundingBox()
    const bead = await satellite.evaluate(el => el.getBoundingClientRect().toJSON())
    assert.equal(core.y, bead.y)
    assert.equal(bead.height, 30)
    assert.equal(bead.width, 30)
    if (await island.getAttribute('data-split') === 'true') {
      assert(Math.abs(bead.x - core.x - core.width - 6) < 1, '小岛在主岛右侧分离')
    } else {
      assert.equal(await satellite.isDisabled(), true)
      assert(Math.abs(bead.x + bead.width - core.x - core.width) < 1, '小岛收回主岛')
    }
  }
  await trigger.hover()
  await page.waitForTimeout(500)
  await expanded(false)
  await trigger.click()
  await expanded(true)
  await shot('recent')
  await checkBounds()
  assert.equal(await satellite.getAttribute('aria-label'), '新建创作')
  const recent = island.locator('.fm-island-recent')
  const swipe = async (locator, dx, dy = 0) => {
    const { x, y, width, height } = await locator.boundingBox()
    await page.mouse.move(x + width / 2, y + height / 2)
    await page.mouse.down()
    await page.mouse.move(x + width / 2 + dx, y + height / 2 + dy, { steps: 7 })
    await page.mouse.up()
  }
  const dragPreview = async (locator, check) => {
    const { x, y, width, height } = await locator.boundingBox()
    const start = x + width * .65, mid = y + height / 2
    await page.mouse.move(start, mid)
    await page.mouse.down()
    await page.mouse.move(start - 40, mid, { steps: 5 })
    assert.equal(await island.getAttribute('data-preview'), 'true')
    await check()
    await page.mouse.move(start - 4, mid, { steps: 4 })
    assert.equal(await island.getAttribute('data-preview'), 'false')
    await page.mouse.up()
  }
  await dragPreview(recent, async () => {
    assert.equal(await recent.getAttribute('aria-label'), '继续创作 ' + items[1].name)
  })
  assert.equal(await recent.getAttribute('aria-label'), '继续创作 ' + items[0].name, '最近项目拖回原位取消')
  await swipe(recent, -48)
  assert.equal(await recent.getAttribute('aria-label'), '继续创作 ' + items[1].name)
  assert.equal(await page.locator('#pane-flow').count(), 0, '拖动不打开项目')
  await swipe(recent, 10)
  assert.equal(await recent.getAttribute('aria-label'), '继续创作 ' + items[1].name, '短拖回弹')
  await swipe(recent, 1, 45)
  await expanded(true)
  assert.equal(await page.locator('#pane-flow').count(), 0, '移出按钮再松手不打开项目')
  await recent.hover()
  // 两帧属于同一次惯性滑动，避免跨进程调度把帧间隔拉长到 160ms 以上。
  await recent.evaluate(el => {
    for (const deltaX of [-45, -30]) el.dispatchEvent(new WheelEvent('wheel', { deltaX, bubbles: true, cancelable: true }))
  })
  await page.waitForTimeout(180)
  assert.equal(await recent.getAttribute('aria-label'), '继续创作 ' + items[0].name, '惯性不重复触发')
  const target = Math.round((await island.boundingBox()).width)
  await page.keyboard.press('Escape')
  await expanded(false)
  assert.equal(await trigger.evaluate(el => document.activeElement === el), true)
  await page.waitForTimeout(550)
  const samples = await island.evaluate(async el => {
    const face = el.querySelector('.eyt')
    const toggle = el.querySelector('button')
    const widths = [], distances = []
    const sample = async delay => {
      toggle.click()
      const end = performance.now() + delay
      do {
        await new Promise(resolve => requestAnimationFrame(resolve))
        const box = el.getBoundingClientRect()
        if (el.querySelector('.eyt') !== face || Math.abs(box.x + box.width / 2 - innerWidth / 2) > 1) throw new Error('岛屿跳动')
        if (box.height !== 30 || box.y !== 5) throw new Error('不允许纵向展开')
        const bead = el.querySelector('.fm-island-satellite').getBoundingClientRect()
        if (bead.height !== 30 || bead.y !== 5) throw new Error('右岛偏离顶栏')
        distances.push(el.querySelector('.fm-island-orbit').offsetWidth)
        widths.push(Math.round(box.width))
      } while (performance.now() < end)
    }
    for (const delay of [140, 110, 570]) await sample(delay)
    // 繁忙的测试机可能整段跳帧。补采收拢与展开，仍要求捕捉到分合中间态。
    if (!distances.some(w => w > 0 && w < 36)) {
      await sample(450)
      await sample(570)
    }
    return { widths, distances }
  })
  console.log('快速反向时采样宽度', samples.widths.join(', '))
  console.log('右岛位移', samples.distances.join(', '))
  assert(samples.widths.some(w => w > 30 && w < target))
  assert(samples.distances.some(w => w > 0 && w < 36))
  // 后台并发构建会让 rAF 少采最后几帧。保留中间态断言，最终宽度按实际弹簧落点校验。
  await page.waitForFunction(width => Math.round(document.querySelector('.fm-island').getBoundingClientRect().width) === width, target)
  assert.equal(Math.round((await island.boundingBox()).width), target)
  await checkBounds()
  await page.keyboard.press('ArrowRight')
  await page.waitForFunction(() => document.activeElement?.classList.contains('fm-island-recent'))
  await island.getByRole('button', { name: '全局搜索' }).click()
  await page.locator('.hm-kcmd-dialog').waitFor()
  await expanded(false)
  await page.keyboard.press('Escape')
  await page.locator('.hm-kcmd-dialog').waitFor({ state: 'hidden' })
  await page.mouse.move(30, 480)
  const running = await start(0, 'rendering')
  await state('running')
  await shot('running')
  await checkShimmer(true)
  const originalTheme = await page.evaluate(() => document.documentElement.dataset.theme)
  for (const theme of ['light', 'dark', 'tactile']) {
    await page.evaluate(t => { document.documentElement.dataset.theme = t }, theme)
    await shot('running-' + theme)
    const style = await stage.evaluate(el => {
      const css = getComputedStyle(el)
      return { color: css.color, mask: css.maskImage }
    })
    assert.equal(style.color, 'rgb(255, 255, 255)', '流光使用中性白色')
    assert.notEqual(style.mask, 'none')
  }
  await page.evaluate(t => { document.documentElement.dataset.theme = t }, originalTheme)
  await checkBounds()
  await trigger.click()
  await expanded(false)
  await shot('minimized')
  await checkShimmer(false)
  assert.equal((await island.boundingBox()).width, 30)
  await settle(await start(1, 'editing'), 'failed')
  await state('failed')
  await expanded(true)
  await settle(await start(2, 'working'), 'awaiting_info')
  await state('waiting')
  assert.equal(await island.locator('.fm-island-pager span').textContent(), '1/3')
  assert.doesNotMatch(await island.textContent(), /仅用于验证/)
  await page.mouse.move(200, 310)
  await shot('multiple')
  await checkShimmer(false)
  await checkBounds()
  await dragPreview(island.locator('.fm-island-link'), async () => {
    await state('failed')
    await shot('swipe-preview')
  })
  await state('waiting')
  assert.equal(await island.locator('.fm-island-pager span').textContent(), '1/3', '预览回撤后保留原任务')
  assert.equal(await page.locator('#pane-flow').count(), 0, '回撤不误开项目')
  await satellite.hover()
  await state('failed')
  assert.equal(await island.getAttribute('data-preview'), 'true')
  await shot('peek')
  await page.mouse.move(250, 310)
  await state('waiting')
  await satellite.hover()
  await state('failed')
  await satellite.click()
  await page.mouse.move(250, 310)
  assert.equal(await island.getAttribute('data-preview'), 'false')
  await state('failed')
  await swipe(island.locator('.fm-island-link'), 60)
  await state('waiting')
  const next = island.getByRole('button', { name: '下一项', exact: true })
  const nextPosition = await next.boundingBox()
  await next.click()
  await state('failed')
  await shot('failed')
  await checkShimmer(false)
  await page.keyboard.press('ArrowRight')
  await state('running')
  await shot('third')
  await checkShimmer(true)
  assert.deepEqual(await next.boundingBox(), nextPosition, '翻页键保持原位')
  await island.getByRole('button', { name: '上一项' }).click()
  await state('failed')
  await page.keyboard.press('ArrowLeft')
  await state('waiting')
  for (const status of ['failed', 'running', 'waiting']) {
    await page.mouse.click(nextPosition.x + 5, nextPosition.y + 8)
    await state(status)
    assert.deepEqual(await next.boundingBox(), nextPosition, '连续点击时保持翻页位置')
  }
  await island.locator('.fm-island-link').click()
  await page.waitForURL(url => url.searchParams.get('project') === items[2].id)
  await page.locator('.open-workbench-layout').waitFor({ timeout: 90000 })
  await page.mouse.click(250, 300)
  for (const t of ['light', 'dark', 'tactile']) {
    await page.evaluate(t => { document.documentElement.dataset.theme = t }, t)
    await shot(t)
    await checkBounds()
  }
  for (const width of [1081, 761, 606, 501, 410, 320, 375]) {
    await page.setViewportSize({ width, height: 740 })
    await shot('width-' + width)
    await checkBounds()
    assert.equal(await stage.textContent(), '等你补充')
    assert(await stage.evaluate(el => el.clientWidth >= el.scrollWidth && el.clientWidth > 0), width + 'px 窗口保留完整状态')
  }
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.locator('.fm-island[data-reduced=true]').waitFor()
  await island.getByRole('button', { name: /隐藏动态 茶园/ }).click()
  await state('failed')
  await island.getByRole('button', { name: /隐藏动态 夜航/ }).click()
  await state('running')
  await checkShimmer(false)
  assert.equal(await stage.evaluate(el => getComputedStyle(el).maskImage), 'none')
  assert.equal(await island.locator('.fm-island-eq i').first().evaluate(el => getComputedStyle(el).animationName), 'none')
  await island.locator('.fm-island-link').hover()
  await settle(running, 'edited')
  await state('done')
  await shot('done')
  await page.waitForTimeout(5600)
  assert.equal(await island.getAttribute('data-state'), 'done')
  await page.mouse.move(150, 300)
  await page.mouse.click(150, 300)
  await state('idle')
  await trigger.click()
  await shot('recent-narrow')
  await checkBounds()
  await island.locator('.fm-island-recent').click()
  await page.waitForURL(url => url.searchParams.get('project') === items[0].id)
  await expanded(false)
  await page.setViewportSize({ width: 1340, height: 780 })
  const projectId = items[0].id
  for (const name of ['小光', '远帆']) {
    const input = await page.evaluate(async ({ name, projectId }) => {
      const store = await import('/src/features/bots/model/botStore.ts')
      const botId = store.createBot(null).id
      const requestId = crypto.randomUUID(), sessionId = crypto.randomUUID(), userMessageId = crypto.randomUUID()
      store.updateBot(botId, { name })
      store.setBotThread(botId, projectId, sessionId)
      const at = new Date().toISOString()
      store.upsertRun({ id: requestId, projectId, botId, sessionId, userMessageId, outputMode: 'ask', state: 'completed',
        turn: 'brief', phases: [], phase: null, inputs: {}, userText: '', prompt: '', engine: null, reply: '测试回复',
        startedAt: at, finishedAt: at, error: null })
      return { requestId, sessionId, userMessageId }
    }, { name, projectId })
    const job = await start(0, 'working', input)
    await state('running')
    await island.getByRole('button', { name: new RegExp('看对话.*' + name) }).click()
    await page.locator('.bt-chat[aria-label="' + name + '"]').waitFor({ timeout: 60000 })
    await settle(job, 'cancelled')
    await state('idle')
  }
  await island.locator('.fm-island-trigger').click()
  const crewButton = island.getByRole('button', { name: /选择项目成员/ })
  await crewButton.waitFor()
  await crewButton.click()
  const crew = island.locator('.fm-island-crew')
  await crew.waitFor()
  await shot('crew')
  assert.equal(await crew.locator('[data-member]').count(), 8, '六个内置成员加两个已保存自定义成员')
  assert.equal(await crew.locator('.fm-crew-project').textContent(), items[0].name)
  const faces = crew.locator('[data-member]')
  const rail = crew.locator('.fm-crew-rail')
  const selected = crew.locator('[aria-pressed=true]')
  const checkMember = async index => {
    assert.equal(await faces.nth(index).getAttribute('aria-pressed'), 'true')
    assert(await selected.evaluate(el => {
      const row = el.parentElement.getBoundingClientRect()
      const box = el.getBoundingClientRect()
      return box.left >= row.left - .5 && box.right <= row.right + .5
    }), '选中的头像在窗口内完整显示')
    assert.equal(await rail.evaluate(el => Math.round(el.scrollLeft) % el.firstElementChild.offsetWidth), 0)
  }
  await checkMember(0)
  assert.equal(await satellite.getAttribute('aria-label'), '下一组成员')
  await satellite.click()
  await checkMember(5)
  await shot('crew-next')
  await satellite.click()
  await checkMember(0)
  for (const width of [320, 375, 410, 501, 606, 761, 1340]) {
    await page.setViewportSize({ width, height: 740 })
    await shot('crew-' + width)
    await checkBounds()
    assert.equal(await rail.evaluate(el => el.clientWidth % el.firstElementChild.offsetWidth), 0)
    await page.keyboard.press('End')
    await checkMember(7)
    await page.keyboard.press('Home')
    await checkMember(0)
  }
  await page.keyboard.press('Escape')
  await crew.waitFor({ state: 'hidden' })
  await trigger.focus()
  await page.keyboard.press('Shift+Enter')
  await crew.waitFor()
  await page.keyboard.press('Escape')
  const clipboard = async text => trigger.evaluate((el, text) => {
    const data = new DataTransfer()
    data.setData('text/plain', text)
    data.setData('text/html', '<p>' + text + '</p>')
    el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
  }, text)
  await clipboard('茶园清晨的采摘记录')
  await crew.waitFor()
  assert.equal(await crew.locator('.fm-crew-count').textContent(), '9 字')
  assert.doesNotMatch(await island.textContent(), /茶园清晨的采摘记录/)
  await page.keyboard.press('ArrowRight')
  await checkMember(1)
  await page.keyboard.press('Escape')
  assert.equal(await trigger.evaluate(el => document.activeElement === el), true)
  // 用浏览器原生拖放，验证头像恰好出现在鼠标下时不会误选，拖出和忙碌也不丢失原状态。
  await page.evaluate(() => {
    const source = document.createElement('div')
    source.id = 'island-text-source'
    source.draggable = true
    source.style.cssText = 'position:fixed;top:180px;left:620px;width:100px;height:30px;z-index:9999'
    source.textContent = '测试文稿'
    source.ondragstart = e => e.dataTransfer.setData('text/plain', '茶园清晨的采摘记录')
    document.body.append(source)
  })
  const startDrag = async () => {
    await page.locator('#island-text-source').hover()
    await page.mouse.down()
    await page.mouse.move(670, 145, { steps: 4 })
    await page.mouse.move(670, 20, { steps: 6 })
    await page.mouse.move(671, 20)
    await crew.waitFor()
    await page.waitForTimeout(360)
    assert.equal(await crew.locator('[data-recipient=true]').count(), 0)
  }
  const hoverFace = async index => {
    const face = faces.nth(index)
    const box = await face.boundingBox()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 8 })
    await page.mouse.move(box.x + box.width / 2 + 1, box.y + box.height / 2)
    await checkMember(index)
    assert.equal(await face.getAttribute('data-recipient'), 'true')
  }
  if (await island.getAttribute('data-expanded') === 'true') await trigger.click()
  await startDrag()
  const hoverPage = async () => {
    const { x, y } = await satellite.boundingBox()
    await page.mouse.move(x + 14, y + 15, { steps: 6 })
    await page.mouse.move(x + 15, y + 15)
    await satellite.locator('.fm-island-ring').waitFor()
  }
  await hoverPage()
  await page.mouse.move(700, 20)
  await page.mouse.move(701, 20)
  await satellite.locator('.fm-island-ring').waitFor({ state: 'detached' })
  await page.waitForTimeout(550)
  assert.equal(await rail.evaluate(el => el.scrollLeft), 0, '拖稿经过右岛后移开，取消翻组')
  await hoverPage()
  await faces.nth(5).and(selected).waitFor()
  await shot('crew-drag-next')
  await checkMember(5)
  await hoverFace(6)
  await page.mouse.move(640, 140, { steps: 6 })
  await page.mouse.up()
  await crew.waitFor({ state: 'hidden' })
  await expanded(false)
  await startDrag()
  await page.mouse.up()
  await crew.getByText('9 字').waitFor({ timeout: 6000 })
  assert.equal(await page.locator('.bt-assignment').count(), 0, '原地松手只保留待选文稿')
  await page.keyboard.press('Escape')
  await startDrag()
  await hoverFace(0)
  await shot('crew-drop')
  assert.equal(await crew.locator('.fm-crew-caption strong').textContent(), '小羽')
  assert.equal(await crew.locator('.fm-crew-caption span').textContent(), '松手预填')
  await page.mouse.up()
  const assignment = page.locator('.bt-assignment')
  await assignment.waitFor({ timeout: 15000 })
  assert.equal(await page.getByRole('textbox', { name: '主题', exact: true }).inputValue(), '茶园清晨的采摘记录', '文稿进入 Bot 主输入字段')
  assert.equal(await assignment.getByRole('button', { name: '确认分配', exact: true }).isEnabled(), false, '必填项目资料缺失时保留任务卡但不发送')
  assert.equal(await assignment.getByRole('textbox', { name: '主题', exact: true }).count(), 1, '任务确认保留单一编辑器')
  assert.match(await assignment.textContent(), /小羽 负责/)
  await page.evaluate(async projectId => {
    const store = await import('/src/features/bots/model/botStore.ts')
    const drafts = await import('/src/features/bots/model/botDrafts.ts')
    const bot = store.getBotStoreSnapshot().bots.find(b => b.templateId === 'script')
    window.finishIslandSend = drafts.beginBotSend(drafts.taskKey(projectId, bot.id), false)
  }, projectId)
  await startDrag()
  await hoverFace(0)
  assert.equal(await faces.first().getAttribute('aria-disabled'), 'true')
  await page.mouse.up()
  await crew.getByText('9 字').waitFor({ timeout: 6000 })
  await shot('crew-busy')
  await page.setViewportSize({ width: 320, height: 740 })
  await shot('crew-busy-320')
  await checkBounds()
  assert(await faces.first().locator('.fm-crew-busy').isVisible(), '窄窗仍保留忙碌标记')
  assert(await faces.first().evaluate(el => el === document.activeElement), '松手后保留忙碌成员的焦点')
  await page.setViewportSize({ width: 1340, height: 740 })
  await page.keyboard.press('Enter')
  assert.equal(await crew.locator('.fm-crew-count').textContent(), '9 字', '回车不能向忙碌成员投递，也不丢失文稿')
  await faces.nth(1).click()
  await page.locator('.bt-assignment').filter({ hasText: '阿墨 负责' }).waitFor()
  assert(await assignment.getByRole('textbox').evaluateAll(fields => fields.some(field => field.value.includes('茶园清晨的采摘记录'))), '改投后原文仍在确认编辑器')
  await page.evaluate(() => { window.finishIslandSend(null); document.getElementById('island-text-source').remove() })
  console.log('滑动预览回撤、成员翻组、键盘与拖放点名、忙碌改投已通过')
  console.log('横向成员点名、拖放预填和未发送确认卡已通过')
  const workflow = await page.evaluate(async projectId => {
    const { workflowService } = await import('/src/features/workflow/services/workflow/store.ts')
    const wf = workflowService.createFromPath('prompt-first', 'general', '验证工作流', { projectId })
    return { id: wf.id, revision: wf.revision, nodeId: wf.nodes[0].id, runId: crypto.randomUUID() }
  }, projectId)
  const job = await start(0, 'editing', { requestId: 'workflow-step', workflow })
  await island.getByRole('button', { name: /看工作流/ }).click()
  await page.locator('.wfe-name').waitFor({ timeout: 90000 })
  assert.equal(await page.locator('.wfe-name').inputValue(), '验证工作流')
  await settle(job, 'cancelled')
  await state('idle')
  console.log('工作台、Bot 同页切换与工作流定位已通过')
  empty = true
  await page.setViewportSize({ width: 375, height: 740 })
  await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: 90000 })
  await island.locator('.fm-island-new').waitFor({ state: 'attached' })
  await trigger.click()
  await expanded(true)
  await shot('empty')
  await checkBounds()
  assert.equal(await island.locator('.fm-island-recent').count(), 0)
  assert.equal(await island.getByRole('button').count(), 3)
  assert.equal(await satellite.getAttribute('aria-label'), '全局搜索')
  await page.keyboard.press('ArrowRight')
  assert.equal(await island.locator('.fm-island-new').evaluate(el => document.activeElement === el), true)
  await page.keyboard.press('ArrowLeft')
  assert.equal(await trigger.evaluate(el => document.activeElement === el), true)
  assert.deepEqual(errors, [])
  console.log('灵动岛横向交互与窄窗检查已通过')
} finally {
  await browser.close()
  await vite.close()
}
