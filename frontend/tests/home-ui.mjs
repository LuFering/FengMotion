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
const models = Array.from({ length: 18 }, (_, i) => ({ id: 'model-' + i, label: '模型 ' + i, default: i === 2 }))
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 880 }, reducedMotion: 'reduce' })
  const errors = []
  let offline = true
  let emptyCatalog = true
  let releaseCatalog
  const pendingCatalog = new Promise(resolve => { releaseCatalog = resolve })
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(10_000)
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (url.pathname.startsWith('/api/')) {
      if (url.pathname.endsWith('/harnesses')) {
        if (offline) return route.abort()
        return route.fulfill({ json: { items: [{ id: 'deepseek', name: 'DeepSeek', kind: 'sdk', status: 'available' }] } })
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
  await page.locator('.hf-harness-model').waitFor()
  await page.locator('.hf-harness').click()
  await page.locator('.hf-hp-item').first().click()
  await page.getByText('引擎没有提供可选模型').waitFor()
  assert.equal(await page.locator('.hf-hp-model').count(), 0)
  await capture('empty-catalog')
  emptyCatalog = false
  const fetching = page.waitForRequest(request => new URL(request.url()).pathname.endsWith('/models'))
  await page.locator('.hf-hp-empty button').click()
  await fetching
  assert.equal(await draft.inputValue(), '这条草稿需要保留')
  releaseCatalog()
  await page.locator('.hf-hp-model[aria-selected="true"]').waitFor()
  assert.equal(await page.locator('.hf-harness-model').textContent(), '模型 2')
  await page.keyboard.press('Escape')
  assert.equal(await draft.inputValue(), '这条草稿需要保留')
  assert.ok(await page.locator('.hf-send').isEnabled())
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
      const left = selector => document.querySelector(selector).getBoundingClientRect().left
      const x = document.querySelector('.hf-under').getPointAtLength(0).x
      const page = document.querySelector('.hf-page')
      return page.scrollWidth <= page.clientWidth + 1 && Math.abs(x + left('.hf-title') - left('.hf-kw')) < 1
    })
    const overflow = await page.locator('.hf-page, .hf-toolbar, .hf-stage, .hf-composer, .hf-starter')
      .evaluateAll(nodes => nodes.filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.className))
    assert.deepEqual(overflow, [])
    await capture('home-' + theme)
    const selected = page.locator('.hf-hp-pane[data-active] [role="option"][aria-selected="true"]')
    const key = value => page.keyboard.press(value)
    await page.locator('.hf-harness').press('ArrowDown')
    assert.ok(await selected.evaluate(el => el === document.activeElement))
    await key('ArrowDown')
    assert.ok(await selected.evaluate(el => el !== document.activeElement), '仅浏览不应更改选择')
    await key('Home')
    await key('ArrowRight')
    await page.locator('.hf-hp-pane[data-active] .hf-hp-model').first().waitFor()
    assert.ok(await selected.evaluate(el => el === document.activeElement))
    if (theme === 'light') {
      await key('End')
      await key('Enter')
    }
    await page.waitForFunction(() => {
      const rect = selector => document.querySelector(selector).getBoundingClientRect()
      const menu = rect('.hf-harness-pop')
      const viewport = rect('.hf-page')
      const selection = rect('.hf-hp-modelwrap[data-open]')
      const header = rect('.hf-hp-pane[data-active] .hf-hp-head')
      return menu.top >= viewport.top && menu.bottom <= viewport.bottom &&
        selection.top >= header.bottom - 1 && selection.bottom <= menu.bottom
    })
    await capture('models-' + theme)
    await key('Enter')
    assert.equal(await selected.getAttribute('aria-expanded'), 'false')
    await key('Enter')
    assert.equal(await selected.getAttribute('aria-expanded'), 'true')
    await key('Tab')
    await key('ArrowRight')
    assert.ok(await page.locator('.hf-hp-seg [aria-checked="true"]:focus').count())
    await key('Shift+Tab')
    await key('ArrowLeft')
    assert.ok(await page.locator('.hf-hp-pane[data-active] [aria-label="引擎"]').count())
    await key('Escape')
    assert.ok(await page.locator('.hf-harness').evaluate(el => el === document.activeElement))
    assert.equal(await page.locator('.hf-harness-model').textContent(), '模型 17')
  }

  await page.locator('.hf-reel-select').nth(1).click()
  await page.waitForFunction(() => document.querySelector('.hf-reel-select progress')?.value > 0)
  await page.locator('.hf-reel-toggle').click()
  await page.waitForFunction(() => document.querySelector('.hf-reel').paused)
  await capture('reel-paused')
  await page.locator('.hf-reel-toggle').click()
  await page.waitForFunction(() => !document.querySelector('.hf-reel').paused)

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
  assert.equal(await drawer.locator('.fmp-check:disabled').count(), 1)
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
