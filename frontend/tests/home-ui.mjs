/**
 * 首页浏览器回归。先构建前端并准备 Playwright Chromium，再运行 node tests/home-ui.mjs。
 * 仅在浏览器进程中读取本地构建产物和夹具，不连接开发服务器或真实后端。
 */
import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium } = createRequire(import.meta.url)('playwright')
const dist = resolve(process.env.UI_DIST || fileURLToPath(new URL('../dist', import.meta.url)))
const output = process.env.UI_SHOTS
if (output) await mkdir(output, { recursive: true })
const origin = 'http://127.0.0.1:5173'
const models = Array.from({ length: 18 }, (_, i) => ({
  id: 'model-' + i, label: '模型 ' + i, isDefault: i === 2, reasoningEfforts: ['low', 'medium', 'high', 'max'],
}))
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 880 }, reducedMotion: 'reduce' })
  const errors = []
  let offline = true
  let emptyCatalog = true
  let failOther = false
  const optionReads = []
  let releaseCatalog
  const pendingCatalog = new Promise(resolve => { releaseCatalog = resolve })
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(10_000)
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (url.pathname.startsWith('/api/')) {
      if (url.pathname === '/api/skills') return route.fulfill({ json: [{ id: 'trip', name: '旅行剪辑', enabled: true }] })
      if (url.pathname.endsWith('/harnesses')) {
        if (offline) return route.abort()
        return route.fulfill({ json: { items: [
          { id: 'deepseek', name: 'DeepSeek', kind: 'sdk', status: 'available' },
          { id: 'opencode', name: 'OpenCode', kind: 'acp', status: 'available' },
          { id: 'claude', name: 'Claude Code', kind: 'headless', status: 'misconfigured', reasonCode: 'login_required' },
        ] } })
      }
      if (url.pathname.endsWith('/opencode/models')) {
        if (failOther) return route.abort()
        return route.fulfill({ json: { items: [{ id: 'model-17', label: '同 ID 的另一个模型' }] } })
      }
      if (url.pathname.endsWith('/opencode/options')) {
        optionReads.push(route.request().postDataJSON().model)
        return route.fulfill({ json: { items: [{ id: 'model-17', reasoningEfforts: ['medium', 'high'] }] } })
      }
      if (url.pathname.endsWith('/models')) {
        if (emptyCatalog) return route.fulfill({ json: { items: [] } })
        await pendingCatalog
        return route.fulfill({ json: { items: models } })
      }
      return route.fulfill({ json: url.pathname.endsWith('/local-documents') ? [] : { items: [] } })
    }
    if (url.origin !== origin) return route.abort()
    const path = resolve(dist, decodeURIComponent(url.pathname.slice(1)) || 'index.html')
    if (!path.startsWith(dist + sep)) return route.abort()
    await route.fulfill({ path })
  })
  const capture = async name => {
    if (output) await page.screenshot({ path: resolve(output, name + '.png') })
  }
  await page.goto(origin + '/?view=home')
  await page.locator('.hf-page[data-ready]').waitFor()
  await page.evaluate(() => document.fonts.ready)

  const draft = page.getByRole('textbox', { name: '描述你想做的视频' })
  await draft.fill('这条草稿需要保留')
  await page.getByRole('button', { name: '重新检测执行引擎' }).waitFor()
  await capture('offline')
  offline = false
  await page.getByRole('button', { name: '重新检测执行引擎' }).click()
  const picker = page.locator('.hf-send-group .wc-model-trigger')
  const triggerName = picker.locator('.wc-model-name')
  const popup = page.locator('.wc-model-dialog')
  const engines = popup.locator('button[data-harness]')
  const rows = popup.getByRole('option')
  const selected = rows.and(popup.locator('[aria-selected=true]'))
  const back = popup.getByRole('button', { name: '返回引擎列表' })
  const key = value => page.keyboard.press(value)
  const closeMenu = async () => {
    if (await back.isVisible()) await key('Escape')
    await key('Escape')
    await popup.waitFor({ state: 'detached' })
    await page.locator('.wc-model-trigger:focus').waitFor()
  }
  await triggerName.filter({ hasText: '暂无模型' }).waitFor()
  await picker.click()
  await engines.first().click()
  await popup.getByText('暂无可选模型').waitFor()
  assert.equal(await rows.count(), 0)
  await capture('empty-catalog')
  emptyCatalog = false
  const fetching = page.waitForRequest(request => new URL(request.url()).pathname.endsWith('/models'))
  await popup.getByRole('button', { name: /重新检测 DeepSeek/ }).click()
  await fetching
  assert.equal(await draft.inputValue(), '这条草稿需要保留')
  releaseCatalog()
  await selected.waitFor()
  assert.equal(await triggerName.textContent(), '模型 2')
  await closeMenu()
  assert.equal(await draft.inputValue(), '这条草稿需要保留')
  assert.ok(await page.locator('.hf-send').isEnabled())
  await draft.fill('')

  // 首页的操作提示应直接来自共享组件，不走原生 title 或全局转接。
  const checkHint = async (selector, label, detail, value) => {
    const trigger = page.locator('.hf-toolbar ' + selector)
    assert.equal(await trigger.getAttribute('title'), null)
    await trigger.hover()
    const tooltip = page.locator('.fm-tooltip[data-state$="open"]')
    await tooltip.locator('.fm-tooltip-label').filter({ hasText: label }).waitFor()
    assert.equal(await tooltip.getAttribute('data-side'), 'top')
    assert.equal(await tooltip.locator('.fm-tooltip-meta').count(), detail === 'meta' ? 1 : 0)
    if (detail) assert.equal(await tooltip.locator('.fm-tooltip-' + detail).textContent(), value)
    await page.mouse.move(0, 0)
    await tooltip.waitFor({ state: 'detached' })
  }
  await checkHint('.hf-ibtn', '添加附件', 'meta', '0 / 6')
  await checkHint('.hf-workdir-chip', '选择项目')
  await checkHint('.fm-skill-picker', '选择技能')
  await checkHint('.wc-model-trigger', '模型 2', 'meta', '全局模型 · 首页、工作台和工作流共用')
  await checkHint('.hf-send-wrap', '先输入制作要求或添加素材')
  await draft.fill('检查发送快捷键')
  await checkHint('.hf-send-wrap', '发送到工作台', 'kbd', 'Enter')
  await draft.fill('')

  const composer = page.locator('.hf-composer')
  const start = await composer.boundingBox()
  const starters = page.locator('.hf-starter')
  assert.equal(await starters.count(), 4)
  for (const button of await starters.all()) {
    await button.hover()
    const prompt = await button.getAttribute('aria-description')
    assert.equal(await page.locator('.hf-ph').textContent(), prompt)
    assert.equal(await draft.inputValue(), '')
    await button.click()
    assert.equal(await draft.inputValue(), prompt)
    assert.ok(Math.abs((await composer.boundingBox()).y - start.y) < 1, '采纳后输入卡应保持原位')
    await draft.fill('')
  }
  await page.mouse.move(0, 0)

  for (const [width, height, theme] of [[1440, 880, 'light'], [390, 560, 'dark'], [1440, 880, 'tactile']]) {
    await page.setViewportSize({ width, height })
    await page.evaluate(t => { document.documentElement.dataset.theme = t }, theme)
    await page.waitForFunction(() => {
      const title = document.querySelector('.hf-title').getBoundingClientRect()
      const kw = document.querySelector('.hf-kw').getBoundingClientRect()
      const under = document.querySelector('.hf-under')
      const len = under.getTotalLength()
      const p0 = under.getPointAtLength(0)
      const p1 = under.getPointAtLength(len)
      const page = document.querySelector('.hf-page')
      return page.scrollWidth <= page.clientWidth + 1 &&
        len > 0 &&
        Math.abs(p0.x + title.left - kw.left) < 1 &&
        Math.abs(p1.x + title.left - kw.right) < 1 &&
        p0.y + title.top >= kw.bottom
    })
    const overflow = await page.locator('.hf-page, .hf-toolbar, .hf-stage, .hf-composer, .hf-starter')
      .evaluateAll(nodes => nodes.filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.className))
    assert.deepEqual(overflow, [])
    await capture('home-' + theme)
    const active = popup.locator('[data-harness][aria-current=true]')
    await picker.press('ArrowDown')
    await active.waitFor()
    assert.ok(await active.evaluate(el => el === document.activeElement))
    await key('ArrowDown')
    assert.ok(await active.evaluate(el => el !== document.activeElement), '仅浏览不应更改选择')
    await key('Home')
    await key('ArrowRight')
    await selected.waitFor()
    assert.ok(await selected.evaluate(el => el === document.activeElement))
    if (theme === 'light') {
      await key('End')
      await key('Enter')
      await popup.waitFor({ state: 'detached' })
      assert.equal(await triggerName.textContent(), '模型 17')
      await picker.click()
      await active.press('ArrowRight')
    }
    await page.waitForFunction(() => {
      const rect = selector => document.querySelector(selector).getBoundingClientRect()
      const menu = rect('.wc-model-dialog')
      const selection = rect('.wc-model-row[aria-selected=true]')
      const list = rect('.wc-model-list')
      return menu.top >= 0 && menu.bottom <= innerHeight + 1 &&
        selection.top >= list.top - 1 && selection.bottom <= Math.min(list.bottom, menu.bottom) + 1
    })
    await capture('models-' + theme)
    const slider = popup.getByRole('slider', { name: '思考强度' })
    await slider.press('Home')
    await slider.press('ArrowRight')
    assert.equal(await slider.getAttribute('aria-valuetext'), '低')
    await slider.press('End')
    await selected.press('ArrowLeft')
    await active.waitFor()
    await closeMenu()
    assert.equal(await triggerName.textContent(), '模型 17')
  }

  // 进入其他引擎只浏览，不写全局选择。即使模型 ID 相同也不能错标选中或加载强度。
  const readSelection = () => page.evaluate(() => JSON.parse(localStorage.getItem('fengmotion:engine-selection')))
  const original = await readSelection()
  // 多行草稿与短窗口叠加时，弹层可翻转且保留可操作的滚动区。
  await draft.fill('海边的清晨，远处有一艘船。'.repeat(32))
  await picker.click()
  await popup.getByText('DeepSeek Harness').click()
  await page.setViewportSize({ width: 1280, height: 430 })
  await page.waitForFunction(() => {
    const rect = selector => document.querySelector(selector).getBoundingClientRect()
    const menu = rect('.wc-model-dialog')
    const list = rect('.wc-model-list')
    return menu.top >= 0 && menu.bottom <= innerHeight + 1 && list.height >= rect('.wc-model-row').height
  })
  await back.click()
  await closeMenu()
  await page.setViewportSize({ width: 1440, height: 880 })
  await draft.fill('')
  await picker.click()
  const offlineEngine = popup.locator('.wc-model-offline').filter({ hasText: 'Claude Code' })
  assert.ok(await offlineEngine.isDisabled())
  assert.match(await offlineEngine.innerText(), /登录/)
  assert.deepEqual(await readSelection(), original)
  await popup.getByText('OpenCode').click()
  assert.equal(await selected.count(), 0)
  assert.equal(await popup.getByRole('slider').count(), 0)
  assert.deepEqual(await readSelection(), original)
  assert.deepEqual(optionReads, [])
  failOther = true
  await page.getByRole('button', { name: '重新检测 OpenCode' }).click()
  await page.getByText(/仅供查看/).waitFor()
  assert.ok(await rows.isDisabled())
  await capture('last-catalog')
  failOther = false
  await page.getByRole('button', { name: '重新检测 OpenCode' }).click()
  await popup.locator('[role=option]:enabled').waitFor()
  await closeMenu()
  assert.deepEqual(await readSelection(), original)

  await picker.click()
  await popup.getByText('DeepSeek Harness').click()
  const search = page.getByRole('searchbox', { name: /搜索 DeepSeek/ })
  await search.fill('no-such-id')
  await popup.getByText('没有匹配的可用模型').waitFor()
  assert.ok(await search.evaluate(input => input === document.activeElement))
  await search.press('ArrowLeft')
  assert.equal(await search.evaluate(input => input.selectionStart), 9)
  await page.getByRole('button', { name: '清空搜索' }).click()
  assert.ok(await search.evaluate(input => input === document.activeElement))
  await search.fill('MODEL-12')
  await search.press('ArrowDown')
  assert.equal(await popup.locator('.wc-model-row:focus .wc-model-name').textContent(), '模型 12')
  assert.deepEqual(await readSelection(), original)
  await key('Escape')
  await back.click()
  await popup.getByText('OpenCode').click()
  await rows.click()
  await popup.waitFor({ state: 'detached' })
  await picker.click()
  await popup.getByRole('button', { name: '中', exact: true }).waitFor()
  assert.deepEqual(optionReads, ['model-17'])
  assert.deepEqual(await readSelection(), { harness: 'opencode', model: 'model-17' })
  await popup.getByRole('button', { name: '高', exact: true }).click()
  await draft.click({ position: { x: 10, y: 10 } })
  assert.equal(await picker.getAttribute('aria-expanded'), 'false')
  assert.deepEqual(await readSelection(), { harness: 'opencode', model: 'model-17', reasoningEffort: 'high' })

  assert.equal(await page.locator('.hf-reel-controls').count(), 0, '右侧文案区恢复原版，不再展示底部样片切换条')

  const video = { name: '同名片段.mp4', mimeType: 'video/mp4', buffer: await readFile(resolve(dist, 'media/home/reel-1.mp4')) }
  await page.locator('.hf-left-module input[type=file]').first().setInputFiles(Array(7).fill(video))
  await page.locator('.hf-chip-thumb[data-ready]').first().waitFor()
  assert.equal(await page.locator('.hf-chip').count(), 6)
  await page.locator('.hf-chip-del').first().click()
  assert.equal(await page.locator('.hf-chip').count(), 5)
  await capture('attachments')

  // 服务没有返回标准错误文案时也必须能重试，不能卡在骨架屏或误报已删除。
  let batchRequests = 0
  let listRequests = 0
  await page.route('**/api/assets**', route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path === '/api/assets') listRequests++
    if (path !== '/api/assets/batch-get') return route.fallback()
    assert.equal(request.method(), 'POST')
    assert.deepEqual(request.postDataJSON().ids.sort(), ['gone', 'late'])
    if (++batchRequests === 1) return route.fulfill({ status: 503, json: {} })
    return route.fulfill({ json: { items: [{
      id: 'late', name: '末页资料', mediaType: 'doc', sizeBytes: 1024,
      processingStatus: 'ready', availability: 'enabled',
    }] } })
  })
  await page.evaluate(() => {
    localStorage.setItem('fm-pending-assets-v1', JSON.stringify(['late', 'gone'].map((assetId, addedAt) =>
      ({ kind: 'asset', assetId, purpose: 'unspecified', addedAt }))))
  })
  await page.reload()
  await page.locator('.hm-pending').first().click()
  const drawer = page.locator('.fmp')
  await drawer.getByText('暂时读不到待发送素材').waitFor()
  assert.equal(await drawer.locator('.fmp-item').count(), 0)
  await capture('pending-retry')
  await drawer.getByRole('button', { name: '重试' }).click()
  await drawer.getByText('末页资料').waitFor()
  assert.equal(await drawer.locator('.fmp-item[data-missing]').count(), 1)
  assert.equal(await drawer.locator('.fmp-check').count(), 0)
  await drawer.locator('.fmp-note').fill('保留备注')
  await drawer.locator('.fmp-rm').first().click()
  await drawer.locator('.fmp-undo button').click()
  assert.equal(await drawer.locator('.fmp-note').inputValue(), '保留备注')
  assert.equal(batchRequests, 2)
  assert.equal(listRequests, 0)
  assert.deepEqual(errors, [])
  console.log('首页浏览器回归通过')
} finally {
  await browser.close()
}
