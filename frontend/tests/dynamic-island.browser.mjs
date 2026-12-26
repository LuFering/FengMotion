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
const vite = await createServer({ cacheDir: join(tmpdir(), 'fengmotion-vite-island'), server: { host: '127.0.0.1', port: 0 } })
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
  await swipe(recent, -48)
  assert.equal(await recent.getAttribute('aria-label'), '继续创作 ' + items[1].name)
  assert.equal(await page.locator('#pane-flow').count(), 0, '拖动不打开项目')
  await swipe(recent, 10)
  assert.equal(await recent.getAttribute('aria-label'), '继续创作 ' + items[1].name, '短拖回弹')
  await swipe(recent, 1, 45)
  await expanded(true)
  assert.equal(await page.locator('#pane-flow').count(), 0, '移出按钮再松手不打开项目')
  await recent.hover()
  await page.mouse.wheel(-45, 0)
  await page.mouse.wheel(-30, 0)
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
  assert.equal(samples.widths.at(-1), target)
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
  await checkBounds()
  await trigger.click()
  await expanded(false)
  await shot('minimized')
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
  await checkBounds()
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
  await page.keyboard.press('ArrowRight')
  await state('running')
  await shot('third')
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
  }
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.locator('.fm-island[data-reduced=true]').waitFor()
  await island.getByRole('button', { name: /隐藏动态 茶园/ }).click()
  await state('failed')
  await island.getByRole('button', { name: /隐藏动态 夜航/ }).click()
  await state('running')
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
  const workflow = await page.evaluate(async projectId => {
    const { workflowService } = await import('/src/features/workflow/services/workflow/store.ts')
    const wf = workflowService.createFromPath('prompt-first', 'general', '验证工作流', { projectId })
    return { id: wf.id, revision: wf.revision, nodeId: wf.nodes[0].id, runId: crypto.randomUUID() }
  }, projectId)
  const job = await start(0, 'editing', { requestId: 'workflow-step', workflow })
  await island.getByRole('button', { name: /看工作流/ }).click()
  await page.locator('.wfe-name').waitFor({ timeout: 60000 })
  assert.equal(await page.locator('.wfe-name').inputValue(), '验证工作流')
  await settle(job, 'cancelled')
  await state('idle')
  await island.locator('.fm-island-trigger').click()
  const crewButton = island.getByRole('button', { name: /选择项目成员/ })
  await crewButton.waitFor()
  await crewButton.click()
  const crew = island.locator('.fm-island-crew')
  await crew.waitFor()
  await shot('crew')
  assert.equal(await crew.locator('[data-member]').count(), 7, '五个内置成员加两个已保存自定义成员')
  assert.equal(await crew.locator('.fm-crew-project').textContent(), items[0].name)
  await page.evaluate(() => {
    const data = new DataTransfer()
    data.setData('text/plain', '茶园清晨的采摘记录')
    data.setData('text/html', '<p>茶园清晨的采摘记录</p>')
    const event = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data })
    document.querySelector('.fm-island')?.dispatchEvent(event)
  })
  assert.equal(await crew.locator('.fm-crew-count').textContent(), '9 字')
  await crew.locator('[data-member]').first().click()
  await page.locator('.bt-assignment').waitFor({ timeout: 60000 })
  assert.equal(await page.locator('.bt-assignment').getByRole('button', { name: '确认分配', exact: true }).isEnabled(), false, '必填项目资料缺失时保留任务卡但不发送')
  assert.equal(await page.locator('.bt-assignment').count(), 1, '预填进入 Bot 现有任务确认卡')
  console.log('横向成员点名、拖放预填和未发送确认卡已通过')
  console.log('工作台、Bot 同页切换与工作流定位已通过')
  empty = true
  await page.setViewportSize({ width: 375, height: 740 })
  await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: 90000 })
  await trigger.click()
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
