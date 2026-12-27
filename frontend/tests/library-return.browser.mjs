/** 生产构建、隔离存储和本地接口夹具。可选 UI_DIST / UI_SHOTS，UI_BASELINE=1 仅回放改动前的截图路径。 */
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium } = createRequire(import.meta.url)('playwright')
const dist = resolve(process.env.UI_DIST || fileURLToPath(new URL('../dist', import.meta.url)))
const output = process.env.UI_SHOTS
const baseline = process.env.UI_BASELINE === '1'
if (output) await mkdir(output, { recursive: true })
const origin = 'http://127.0.0.1:5173'
const now = new Date().toISOString()
const project = {
  id: 'coast', name: '向海而行 · 城市影像志', stage: 'idea', createdAt: now, updatedAt: now, rootPath: 'projects/coast',
  counts: { storyboardSegments: 0, compositions: 0 }, durationMs: 0,
  settings: { width: 1920, height: 1080, fps: 30, targetDurationMs: 15000 },
}
const session = { id: 'dawn', projectId: project.id, title: '海上日出与晨雾的转场', createdAt: now, updatedAt: now, messageCount: 0 }
const draftKey = 'fengmotion:session-draft:v1:coast:dawn'
const posters = ['volumetric-rays', 'teal-orange', 'light-leak', 'orbit-shot', 'rain-overlay', 'double-exposure']
const assets = ['林间晨光.jpg', '沿海公路.jpg', '金色时刻.jpg', '海岸航拍.jpg', '雨后的街道.jpg', '城市剪影.jpg'].map((name, i) => ({
  id: 'a' + i, name, mediaType: 'image', mimeType: 'image/jpeg', sourceType: 'imported', sizeBytes: 1258291, availability: 'enabled',
  processingStatus: 'ready', reviewStatus: 'none', licenseStatus: 'unknown', tags: [], refs: [], createdAt: now, updatedAt: now,
  width: 1920, height: 1080, thumbnailUrl: '/api/assets/a' + i + '/thumbnail',
}))
const browser = await chromium.launch()
const page = await browser.newPage({ reducedMotion: 'reduce', locale: 'zh-CN' })
const errors = [], writes = []
page.on('pageerror', e => errors.push(e.message))
page.setDefaultTimeout(15000)
await page.addInitScript(key => {
  localStorage.clear()
  const query = new URLSearchParams(location.search)
  localStorage.setItem('fengmotion:settings', JSON.stringify({ theme: query.get('theme'), reduceMotion: true }))
  const ids = query.get('items')?.split(',').filter(Boolean) ?? []
  localStorage.setItem('fm-pending-assets-v1', JSON.stringify(ids.map((assetId, addedAt) => ({ assetId, addedAt, purpose: 'reference' }))))
  const attachments = Array.from({ length: Number(query.get('used')) }, (_, i) => ({
    assetId: i === 0 && query.has('duplicate') ? 'a0' : 'old' + i, kind: 'image', name: '原图' + i + '.jpg', size: 128, source: 'asset',
  }))
  localStorage.setItem(key, JSON.stringify({ text: '保留这段草稿', attachments }))
}, draftKey)
let failed = false
await page.route('**/*', async route => {
  const request = route.request()
  const url = new URL(request.url())
  if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') return route.abort()
  if (!url.pathname.startsWith('/api/')) {
    const path = resolve(dist, decodeURIComponent(url.pathname.slice(1)) || 'index.html')
    if (!path.startsWith(dist + sep) || url.origin !== origin) return route.abort()
    return route.fulfill({ path }).catch(() => route.abort())
  }
  const path = url.pathname.slice(4)
  const reply = json => route.fulfill({ json })
  if (path === '/assets/batch-get') {
    if (failed) return route.fulfill({ status: 503, json: {} })
    return reply({ items: assets.filter(a => request.postDataJSON().ids.includes(a.id)) })
  }
  if (request.method() !== 'GET') {
    writes.push(path)
    return route.fulfill({ status: 503, json: {} })
  }
  if (path === '/projects') return reply({ items: [project] })
  if (path === '/projects/coast') return reply(project)
  if (path === '/projects/coast/chat-sessions') return reply({ items: [session] })
  if (path === '/assets') return reply({ items: assets, page: 1, total: assets.length, libraryTotal: assets.length, mediaCounts: { image: assets.length, video: 0, audio: 0, doc: 0, font: 0 } })
  const cover = path.match(/^\/assets\/a(\d)\/thumbnail/)
  if (cover) return route.fulfill({ path: resolve(dist, 'fx/poster/fx-' + posters[Number(cover[1])] + '.webp') })
  if (path.endsWith('/workflow-binding')) return reply(null)
  if (path.endsWith('/scene')) return reply({ projectId: project.id, initialized: false, version: 0 })
  if (path.endsWith('/source/state')) return reply({ projectId: project.id, version: 0, status: 'empty' })
  if (path.endsWith('/timeline/tracks')) return reply({ source: 'fixture', tracks: [] })
  if (path.endsWith('/harnesses')) return reply({ items: [{ id: 'codex', kind: 'headless', name: 'Codex', status: 'available', capabilities: { readOnlyPlan: true } }] })
  if (path.endsWith('/models')) return reply({ items: [{ id: 'gpt-5.5', label: 'GPT-5.5', isDefault: true }] })
  if (path.endsWith('/capabilities')) return reply({ agent: { status: 'available' } })
  if (path.endsWith('/creation-jobs') || ['/skills', '/asset-folders', '/workflow-presets', '/skill-packages', '/local-documents'].includes(path)) return reply([])
  return reply({ items: [] })
})

const header = page.locator('.lib-top')
const drawer = page.locator('.fmp')
const send = drawer.locator('.fmp-send')
const rail = page.locator('.nav-return')
const pending = () => page.evaluate(() => JSON.parse(localStorage.getItem('fm-pending-assets-v1')).map(item => item.assetId))
async function visit(view, theme = 'light', query = '', width = 1440, height = 900) {
  await page.setViewportSize({ width, height })
  await page.goto(origin + '/?view=' + view + '&theme=' + theme + '&' + query)
  await page.evaluate(() => document.fonts.ready)
  if (view === 'production') await page.locator('.fw-compose').waitFor()
  if (view === 'render') await page.locator('.pj-bar-name').waitFor()
  if (view === 'assets') await page.locator('.mya-card').first().waitFor()
}
async function shot(name) {
  if (!output) return
  await page.mouse.move(1, 1)
  await page.evaluate(async () => {
    await document.fonts.ready
    await Promise.all([...document.images].map(img => img.decode().catch(() => {})))
  })
  await page.waitForTimeout(300)
  console.log(name, await drawer.isVisible() ? await drawer.boundingBox() : await header.isVisible() ? await back.innerText() : '项目条')
  await page.screenshot({ path: resolve(output, name + '.png'), animations: 'disabled' })
}
async function openPending() {
  await page.locator('.lib-pending-btn').click()
  if (failed) await drawer.getByText('暂时读不到待发送素材').waitFor()
  else await drawer.locator('.fmp-list, .fmp-empty').first().waitFor()
  if (!baseline) assert.equal(await drawer.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight + 1), true)
}
async function library() {
  await page.locator('.nav-library').click()
  await page.locator('.mya-card').first().waitFor()
}
const back = header.locator('.lib-back-btn')
const draft = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)), draftKey)
const expectView = view => page.waitForURL(url => url.searchParams.get('view') === view)
async function expectReturn(label) {
  assert.equal(await back.getAttribute('aria-label'), label)
  assert.equal(await rail.getAttribute('aria-label'), label)
}
async function expectDraft() {
  await expectView('production')
  await page.locator('.fw-compose').waitFor()
  await page.waitForURL(url => url.searchParams.get('project') === 'coast' && url.searchParams.get('session') === 'dawn')
  await page.waitForFunction(() => {
    const el = document.activeElement?.shadowRoot?.activeElement ?? document.activeElement
    return el?.tagName === 'TEXTAREA'
  })
  assert.equal((await draft()).text, '保留这段草稿')
}

try {
  if (!baseline) {
    // 故意让两个资源库模块和项目会话落后于项目条，覆盖跨页面加载时的返回与投递目标。
    const scripts = Promise.withResolvers()
    const sessions = Promise.withResolvers()
    const list = Promise.withResolvers()
    let listReads = 0
    await page.route(/\/PendingList-.*\.js$/, async route => {
      listReads++
      if (listReads > 1) return route.fallback()
      await list.promise
      return route.abort()
    })
    await page.route(/\/Assets-.*\.js$/, async route => { await scripts.promise; await route.fallback() }, { times: 1 })
    await page.route('**/projects/coast/chat-sessions*', async route => { await sessions.promise; await route.fallback() })
    await visit('render', 'light', 'project=coast&items=a0')
    await page.locator('.pj-tabs button').first().click()
    await page.locator('.lib-wait .lib-back-btn').waitFor()
    await expectReturn('回成片交付 · ' + project.name)
    const headerState = () => header.evaluate(el => ({
      selected: getComputedStyle(el.querySelector('[aria-current]')).backgroundColor,
      controls: [...el.querySelectorAll('.lib-back-btn, .lib-pending-btn')].map(btn => btn.getBoundingClientRect().x),
    }))
    await page.evaluate(() => document.fonts.ready)
    const waiting = await headerState()
    await shot('delivery-loading')
    scripts.resolve()
    await page.locator('.mya-card').first().waitFor()
    await expectReturn('回成片交付 · ' + project.name)
    assert.deepEqual(await headerState(), waiting)
    await shot('delivery-ready')
    assert.equal(listReads, 0, '进入资源库不提前下载清单')
    await header.locator('.lib-pending-btn').click()
    await drawer.getByRole('status', { name: '正在打开待发送清单' }).waitFor()
    await drawer.getByRole('button', { name: '关闭' }).click()
    await page.waitForFunction(() => document.activeElement?.matches('.lib-pending-btn'))
    await header.locator('.lib-pending-btn').click()
    await drawer.getByRole('status', { name: '正在打开待发送清单' }).waitFor()
    await shot('list-wait')
    list.resolve()
    await drawer.getByText('待发送清单未能打开').waitFor()
    await shot('list-failed')
    assert.deepEqual(await pending(), ['a0'])
    await drawer.getByRole('button', { name: '重试', exact: true }).click()
    await drawer.locator('.fmp-list').waitFor()
    assert.equal(listReads, 2, '重复打开复用在途请求，只有重试才重新下载')
    assert.equal(await drawer.locator('dd').count(), 0)
    sessions.resolve()
    await drawer.getByText(session.title, { exact: true }).waitFor()
    assert.deepEqual(await drawer.locator('dd').allTextContents(), [project.name, session.title])
    await page.keyboard.press('Escape')
    const reference = Promise.withResolvers()
    await page.route(/\/RefLibrary-.*\.js$/, async route => { await reference.promise; await route.fallback() }, { times: 1 })
    await header.getByRole('button', { name: '参考片库' }).click()
    await page.locator('.lib-wait .lib-back-btn').waitFor()
    await expectReturn('回成片交付 · ' + project.name)
    await back.click()
    await expectView('render')
    reference.resolve()
    await page.locator('.pj-bar-name').waitFor()
    assert.equal(await page.locator('.pj-bar-name').innerText(), project.name)
  }
  await visit('render', 'light', 'project=coast')
  await shot('delivery')
  await page.locator('.pj-tabs button').first().click()
  await page.locator('.mya-card').first().waitFor()
  await shot('return-delivery')
  if (!baseline) {
    for (const tab of ['参考片库', '特效库', '我的素材']) {
      await header.getByRole('button', { name: tab }).click()
      await header.locator('[aria-current=page]').filter({ hasText: tab }).waitFor()
      await expectReturn('回成片交付 · ' + project.name)
    }
    await back.click()
    await expectView('render')
    assert.equal(await page.locator('.pj-bar-name').innerText(), project.name)
    assert.equal(await page.locator('.pj-tabs [aria-current=page]').innerText(), '成片交付')
  }
  await visit('render', 'tactile', 'project=coast', 390, 780)
  await shot('delivery-narrow')
  if (!baseline) assert.ok(await page.locator('.pj-bar').evaluate(el => el.scrollWidth <= el.clientWidth))
  await visit('conversation', 'dark')
  await page.getByText(project.name, { exact: true }).first().waitFor()
  await library()
  await shot('return-list')
  if (!baseline) {
    await expectReturn('返回我的创作')
    await rail.click()
    await expectView('conversation')
    assert.equal(new URL(page.url()).searchParams.get('project'), null)
  }
  await visit('home', 'light', 'items=a0,a1')
  await library()
  await openPending()
  await shot('choose')
  if (!baseline) {
    await expectReturn('返回首页')
    assert.equal(await drawer.locator('.fmp-check').count(), 0)
    await send.click()
    await expectView('conversation')
    assert.deepEqual(await pending(), ['a0', 'a1'])
  }
  await visit('assets', 'light', 'project=coast&items=a0,a1&used=2')
  await openPending()
  await shot('draft')
  if (!baseline) {
    assert.deepEqual(await drawer.locator('dd').allTextContents(), [project.name, session.title])
    assert.equal(await drawer.locator('.fmp-slots [data-used]').count(), 2)
    assert.match(await drawer.innerText(), /还可添加 4 项/)
    assert.equal(await drawer.locator('.fmp-thumb[draggable=true]').count(), 0)
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => document.activeElement?.matches('.lib-pending-btn'))
  }
  await visit('assets', 'dark', 'project=coast&items=a0,a1,a2&used=5')
  await openPending()
  await shot('overflow')
  assert.equal(await send.isDisabled(), true)
  if (!baseline) assert.match(await drawer.innerText(), /请少选 2 项/)
  await drawer.locator('.fmp-check').first().click()
  await drawer.locator('.fmp-selection button').click()
  await shot('fit')
  if (!baseline) {
    assert.deepEqual(await drawer.locator('.fmp-check').evaluateAll(nodes => nodes.map(n => n.getAttribute('aria-checked'))), ['false', 'true', 'false'])
    await drawer.locator('.fmp-note').nth(1).fill('只取远处的色调')
    await send.click()
    await expectDraft()
    const attachments = (await draft()).attachments
    assert.equal(attachments.length, 6)
    assert.equal(attachments[5].assetId, 'a1')
    assert.equal(attachments[5].note, '只取远处的色调')
    assert.deepEqual(await pending(), ['a0', 'a2'])
  }
  await visit('assets', 'tactile', 'project=coast&items=a0,a1&used=5&duplicate')
  await openPending()
  await shot('duplicate')
  if (!baseline) {
    assert.match(await send.innerText(), /添加到输入框\s*1/)
    assert.equal(await drawer.locator('.fmp-note').count(), 1)
    await send.click()
    await expectDraft()
    assert.deepEqual((await draft()).attachments.map(item => item.assetId), ['a0', 'old1', 'old2', 'old3', 'old4', 'a1'])
    assert.deepEqual(await pending(), [])
  }
  await visit('assets', 'light', 'project=coast&items=a0,a1&used=6', 390, 780)
  await openPending()
  await shot('full')
  if (!baseline) {
    assert.match(await send.innerText(), /查看草稿/)
    await send.click()
    await expectDraft()
    assert.deepEqual(await pending(), ['a0', 'a1'])
    assert.equal((await draft()).attachments.length, 6)
  }
  await visit('production', 'dark', 'project=coast&session=dawn&items=a0,a1')
  await page.locator('.hm-pending').first().click()
  await drawer.locator('.fmp-list').waitFor()
  await shot('workbench')
  if (!baseline) {
    assert.equal(await drawer.locator('.fmp-capacity').count(), 0)
    assert.equal(await drawer.locator('.fmp-thumb[draggable=true]').count(), 2)
    await send.click()
    await drawer.waitFor({ state: 'hidden' })
    await expectDraft()
    assert.deepEqual(await pending(), [])
    assert.equal((await draft()).attachments.length, 0)
    await library()
    await expectReturn('回工作台 · ' + project.name)
    await back.click()
    await expectView('production')
    await page.waitForURL(url => url.searchParams.get('session') === session.id)
  }
  await visit('assets', 'dark', 'project=coast', 1024, 680)
  await openPending()
  await shot('empty')
  await visit('assets', 'light', 'project=coast&items=a0,gone', 1024, 680)
  failed = true
  await openPending()
  await shot('retry')
  failed = false
  await drawer.getByRole('button', { name: '重试' }).click()
  await drawer.locator('.fmp-check:disabled').waitFor()
  await shot('unavailable')
  assert.equal(await drawer.locator('.fmp-check:disabled').count(), 1)
  if (!baseline) {
    await visit('assets', 'dark', 'project=coast&items=a0,a1&used=6&duplicate')
    await openPending()
    await drawer.getByRole('button', { name: '只选草稿已有项' }).click()
    assert.equal(await send.innerText(), '确认并查看草稿')
    await send.click()
    await expectDraft()
    assert.deepEqual(await pending(), ['a1'])
    assert.equal((await draft()).attachments.length, 6)
    await visit('assets', 'light', 'items=a0')
    await expectReturn('返回首页')
    await openPending()
    assert.equal(new URL(page.url()).searchParams.get('project'), null)
    assert.equal(await send.innerText(), '打开我的创作')
    await page.keyboard.press('Escape')
    await back.click()
    await expectView('home')
  }
  assert.deepEqual(errors, [])
  assert.deepEqual(writes, [])
  console.log('资源库与待发送浏览器检查通过')
} catch (err) {
  console.error(page.url(), await page.locator('body').innerText().then(text => text.slice(-350)), errors, writes)
  throw err
} finally {
  await browser.close()
}
