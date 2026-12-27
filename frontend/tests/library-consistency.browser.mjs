/** npm run build 后用 Playwright 检查生产包。请求在浏览器内拦截，不接触本机项目或模型。 */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium } = createRequire(import.meta.url)('playwright')
const dist = resolve(process.env.UI_DIST || fileURLToPath(new URL('../dist', import.meta.url)))
const origin = 'http://127.0.0.1:5173'
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', reducedMotion: 'reduce' })
const errors = [],
  requests = [],
  updates = []
page.on('pageerror', (e) => errors.push(e.message))
page.setDefaultTimeout(12000)
const now = new Date().toISOString()
const project = {
  id: 'coffee',
  name: '向海而行 · 城市影像志',
  tagline: '',
  stage: 'idea',
  durationMs: 0,
  targetDurationMs: 15000,
  createdAt: now,
  updatedAt: now,
  rootPath: 'projects/coffee',
  etag: 'v1',
  settings: { width: 1920, height: 1080, fps: 30, targetDurationMs: 15000 },
  counts: { scenes: 0, doneScenes: 0, storyboardSegments: 0, compositions: 0, timelineClips: 0 },
}
const posters = [
  'teal-orange',
  'volumetric-rays',
  'light-leak',
  'ember-particles',
  'double-exposure',
  'orbit-shot',
  'parallax-slide',
  'glitch-transition',
  'rain-overlay',
  'film-grain',
  'dolly-zoom',
  'title-reveal',
]
const poster = (i) => './fx/poster/fx-' + posters[i % posters.length] + '.webp'
const fx = [
  '青橙电影色调',
  '林间光束',
  '暖色漏光',
  '漂浮余烬',
  '双重曝光',
  '环绕镜头',
  '视差滑动',
  '故障转场',
  '雨幕叠加',
  '胶片颗粒',
  '滑动变焦',
  '标题揭幕',
].map((name, i) => ({
  id: 'f' + i,
  name,
  nameEn: posters[i],
  intent: '用于城市纪实短片',
  category: ['lighting', 'camera', 'transition', 'particles'][i % 4],
  categoryLabel: ['光影', '镜头', '转场', '粒子'][i % 4],
  kind: i < 7 ? 'component' : i < 10 ? 'shot' : 'style',
  execType: 'reference',
  execLabel: '参考',
  impl: 'offline',
  implLabel: '离线',
  complexity: (i % 4) + 1,
  inputKinds: ['video'],
  updatedAt: now,
  featured: i < 3,
  previewImageUrl: poster(i),
  sourceProject: 'Studio',
  version: 1,
}))
const assets = [
  '午后的城市.jpg',
  '林间光影.jpg',
  '沿海公路.jpg',
  '金色时刻.jpg',
  '窗前剪影.jpg',
  '暮色下的车站.jpg',
  '晨光.mp4',
  '黄昏.mp4',
  '雨夜.mp4',
  '片头配乐.wav',
  '环境声.wav',
  '标题字体.woff2',
  '拍摄清单.pdf',
  '分镜脚本.pdf',
].map((name, i) => {
  const mediaType = i < 6 ? 'image' : i < 9 ? 'video' : i < 11 ? 'audio' : i < 12 ? 'font' : 'doc'
  return {
    id: 'a' + i,
    name,
    mediaType,
    mimeType: { image: 'image/jpeg', video: 'video/mp4', audio: 'audio/wav', font: 'font/woff2', doc: 'application/pdf' }[
      mediaType
    ],
    sourceType: 'imported',
    sizeBytes: 1258291,
    availability: 'enabled',
    processingStatus: 'ready',
    reviewStatus: 'none',
    licenseStatus: 'unknown',
    tags: [],
    refs: [],
    createdAt: now,
    updatedAt: now,
    width: 1920,
    height: 1080,
    thumbnailUrl: poster(i),
    durationMs: mediaType === 'video' || mediaType === 'audio' ? 16500 : null,
  }
})
const videos = ['沿海公路', '散步到日落', '城市的一天', '听见雨声'].map((title, i) => ({
  id: 'v' + i,
  title,
  durationMs: 20000,
  tags: [],
  status: 'pending',
  createdAt: now,
  segmentCount: 5,
  source: 'local',
  description: '',
  fileUrl: null,
  thumbnailUrl: '/api/cover/' + i,
}))
const clips = videos.flatMap((v, i) =>
  Array.from({ length: 5 }, (_, j) => ({
    id: v.id + 's' + j,
    videoId: v.id,
    index: j,
    startMs: j * 4000,
    endMs: (j + 1) * 4000,
    status: 'pending',
    tags: [],
    analysis: {},
    thumbnailUrl: '/api/cover/' + (i * 5 + j),
  })),
)
await page.addInitScript(() => {
  localStorage.clear()
  sessionStorage.clear()
  const params = new URLSearchParams(location.search)
  localStorage.setItem(
    'fengmotion:settings',
    JSON.stringify({
      theme: params.get('theme') || 'light',
      fontScale: params.get('size') || 'normal',
    }),
  )
})
await page.route('**/*', async (route) => {
  const req = route.request()
  const { pathname, origin: host } = new URL(req.url())
  if (!pathname.startsWith('/api/')) {
    if (pathname.startsWith('/reference/shots'))
      return route.fulfill({ path: resolve(dist, poster(Number(pathname.match(/s(\d+)/)?.[1] || 0))) })
    if (pathname.startsWith('/editor-sources/')) return route.fulfill({ status: 404, body: '' })
    const path = resolve(dist, decodeURIComponent(pathname.slice(1)) || 'index.html')
    if (host !== origin || !path.startsWith(dist + sep) || req.method() !== 'GET') return route.abort()
    return route.fulfill({ path }).catch(() => route.abort())
  }
  const json = (value, status = 200) => route.fulfill({ json: value, status })
  if (pathname === '/api/assets/batch-update' && req.method() === 'POST') {
    const body = req.postDataJSON()
    updates.push(body)
    return json({ results: body.ids.map((id) => ({ id, ok: true, asset: assets.find((a) => a.id === id) })) })
  }
  if (req.method() !== 'GET') {
    requests.push(pathname)
    return json({}, 503)
  }
  if (pathname.startsWith('/api/cover/'))
    return route.fulfill({ path: resolve(dist, poster(Number(pathname.split('/').pop()))) })
  if (pathname === '/api/projects') return json({ items: [project] })
  if (pathname === '/api/projects/coffee') return json(project)
  if (pathname === '/api/asset-folders') return json([])
  const term = new URL(req.url()).searchParams.get('term') || ''
  if (pathname === '/api/assets') {
    const matches = assets.filter((a) => a.name.includes(term))
    const mediaCounts = { image: 0, video: 0, audio: 0, font: 0, doc: 0 }
    for (const a of matches) mediaCounts[a.mediaType]++
    const type = new URL(req.url()).searchParams.get('type')
    const items = matches.filter((a) => !type || type === 'all' || type === a.mediaType)
    return json({ items, page: 1, total: items.length, libraryTotal: assets.length, mediaCounts })
  }
  if (pathname === '/api/fx-techniques/previews')
    return json({ available: true, total: fx.length, items: [], cachedCount: 0, cachedBytes: 0 })
  if (pathname === '/api/fx-techniques') return json({ items: fx })
  if (pathname.endsWith('/reference-videos')) return json({ items: videos })
  if (pathname.endsWith('/reference-segments')) return json({ items: clips })
  if (pathname.endsWith('/segments')) return json(clips.filter((c) => pathname.includes(c.videoId)))
  if (pathname.endsWith('/workflow-binding')) return json(null)
  if (/\/(local-documents|creation-jobs|render-jobs|skill-films)$/.test(pathname)) return json([])
  return json({ items: [] })
})
const button = (name) => page.getByRole('button', { name, exact: true })
const search = page.getByRole('searchbox').first()
const focused = async (locator) => {
  await locator.waitFor()
  await page.waitForFunction((el) => el === document.activeElement, await locator.elementHandle())
}
const open = async (view, theme = 'light', size = 'normal') => {
  await page.setViewportSize({ width: 1024, height: 680 })
  await page.goto(origin + '/?view=' + view + '&theme=' + theme + '&size=' + size)
  await page.locator('.lib-tools').waitFor()
  await page.evaluate(() => document.fonts.ready)
}
const ime = async (target, key) => {
  for (const event of [{ isComposing: true }, { keyCode: 229 }]) {
    await target.dispatchEvent('keydown', { key, bubbles: true, cancelable: true, ...event })
  }
}
const boxAt = new Map()
const layouts = [
  ['light', 'normal'],
  ['dark', 'compact'],
  ['tactile', 'large'],
]
const views = { assets: '.mya-card', reference: '.rf-poster', knowledge: '.fxc-hit' }
try {
  for (const [theme, size] of layouts) {
    for (const [view, selector] of Object.entries(views)) {
      await open(view, theme, size)
      const first = page.locator(selector).first()
      await first.waitFor()
      if (view === 'knowledge') await button('后台渲染预览').waitFor()
      for (const width of [1440, 1024, 960, 390]) {
        await page.setViewportSize({ width, height: width === 390 ? 844 : 680 })
        if (width <= 1024) await page.locator('body.hm-nav-hidden').waitFor()
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
        const { x, y, width: fieldWidth } = await page.locator('.lib-tools .fm-searchfield').boundingBox()
        const key = theme + width
        const bounds = [x, y, fieldWidth].map(Math.round)
        if (!boxAt.has(key)) boxAt.set(key, bounds)
        assert.deepEqual(bounds, boxAt.get(key), view + ' ' + key)
        const clipped = await page
          .locator('.lib-top button, .lib-tools-row button, .lib-tools-row input')
          .evaluateAll((nodes) =>
            nodes
              .filter((el) => {
                const r = el.getBoundingClientRect()
                return r.width && (r.x < 0 || r.right > innerWidth || r.bottom > innerHeight)
              })
              .map((el) => el.outerHTML.slice(0, 120)),
          )
        assert.deepEqual(clipped, [], view + ' ' + key)
        if (width >= 960) {
          const last = await page.locator('.lib-tools-row button').last().boundingBox()
          assert.ok(Math.abs(last.y - y) < 6, view + ' ' + key + ' 工具栏换行')
        }
      }
      await page.setViewportSize({ width: 1024, height: 680 })
      await first.focus()
      await ime(first, '/')
      await focused(first)
      await page.keyboard.press('/')
      await focused(search)
      await search.press('/')
      assert.equal(await search.inputValue(), '/')
      await ime(search, 'Escape')
      await ime(search, 'Enter')
      assert.equal(await search.inputValue(), '/')
      await focused(search)
      await search.press('Escape')
      assert.equal(await search.inputValue(), '')
      await focused(search)
      if (view === 'assets') await page.locator('.mya-scroll[aria-busy="false"]').waitFor()
      for (const key of ['Enter', 'ArrowDown']) {
        await first.waitFor()
        await search.press(key)
        await focused(first)
        assert.equal(await page.getByRole('dialog').count(), 0)
      }
    }
    console.log('✓', theme, size, '三库搜索对齐、控件可见、中文输入保护、快捷键与结果焦点')
  }

  await open('assets')
  const nav = page.locator('.nav-library').first()
  assert.equal(await nav.getAttribute('aria-haspopup'), null)
  assert.equal(await nav.getAttribute('aria-expanded'), null)
  await page.setViewportSize({ width: 390, height: 844 })
  const scope = page.locator('.mya-scope-btn')
  await scope.click()
  await button('收起素材分类').waitFor()
  await page.keyboard.press('Escape')
  await focused(scope)
  await page.setViewportSize({ width: 1024, height: 680 })
  await button('选择').click()
  const cards = page.locator('.mya-card')
  await cards.nth(0).click()
  await cards.nth(1).click()
  await search.fill('午后')
  await page.getByText('其中 1 项不在本页').waitFor()
  await button('整理').click()
  const menu = page.getByRole('dialog', { name: '整理已选素材' })
  await menu.getByText('包含 1 项不在本页的素材').waitFor()
  await menu.getByRole('button', { name: /^移至项目/ }).click()
  await page.getByRole('menu').waitFor()
  await page.keyboard.press('Escape')
  const tag = menu.getByLabel('批量添加标签')
  await tag.fill('标签')
  await ime(tag, 'Enter')
  await tag.press('/')
  assert.equal(await tag.inputValue(), '标签/')
  await page.keyboard.press('Escape')
  await focused(button('整理'))
  assert.deepEqual(updates, [])
  await button('整理').click()
  await tag.fill('城市')
  await tag.press('Enter')
  await menu.waitFor({ state: 'hidden' })
  await page.locator('.mya-scroll[aria-busy="false"]').waitFor()
  await button('取消本页全选').click()
  await page.getByText('已选 1 项', { exact: true }).waitFor()
  await button('取消').click()
  await search.fill('未收录')
  await page.locator('.mya-scroll').getByRole('button', { name: '清空搜索' }).click()
  assert.equal(await search.inputValue(), '')
  console.log('✓ 素材筛选外选择、整理菜单与清空搜索')

  await open('knowledge', 'tactile')
  const filterButton = button('筛选')
  await filterButton.click()
  const filters = page.getByRole('dialog', { name: '筛选条件' })
  assert.ok(!(await filters.evaluate((el) => getComputedStyle(el).backgroundColor.endsWith(', 0)'))))
  await page.keyboard.press('Escape')
  await focused(filterButton)
  await button('对比').click()
  await page.locator('.fxc-hit').first().click()
  await search.fill('暖色漏光')
  const bar = page.getByRole('region', { name: '选择模式' })
  await bar.getByText('其中 1 项不在当前结果').waitFor()
  await bar.getByText('全选当前 1 项').click()
  assert.match(await bar.innerText(), /已选 2/)
  await bar.getByText('取消当前全选').click()
  assert.match(await bar.innerText(), /已选 1/)
  await search.press('Escape')
  await bar.getByText('全选当前 12 项').waitFor()
  await bar.getByText('取消', { exact: true }).click()
  console.log('✓ 特效筛选浮层、焦点归还、切换结果后全选与取消范围')

  await open('reference', 'dark')
  await page.locator('.rf-poster').first().click()
  await button('片库').click()
  await button('选择片段').click()
  const clip = page.locator('.rfc-card').first()
  await clip.click()
  await page.keyboard.press('/')
  const field = page.getByLabel('搜索片段', { exact: true })
  await focused(field)
  await field.fill('散步到日落')
  await bar.getByText('其中 1 项不在当前结果').waitFor()
  await field.press('ArrowDown')
  await focused(clip)
  await bar.getByText('全选当前 5 项').click()
  assert.match(await bar.innerText(), /已选 6/)
  await bar.getByText('取消当前全选').click()
  assert.match(await bar.innerText(), /已选 1/)
  await field.press('Escape')
  await focused(field)
  assert.equal(await field.inputValue(), '')
  await bar.getByText('全选当前 20 项').waitFor()
  console.log('✓ 参考片库内搜索、筛选外已选数量与批量范围')
  assert.deepEqual(updates, [{ ids: ['a0', 'a1'], addTags: ['城市'] }])
  assert.deepEqual(requests, [])

  const receipt = page.locator('.fm-toast[data-placement="top-center"]')
  const undo = page.locator('.fm-toast[data-placement="bottom-right"]')
  await open('reference')
  await page.locator('.rf-poster').first().click()
  await button('收藏这个片段').click()
  await receipt.getByRole('status').filter({ hasText: '收藏失败，请稍后重试' }).waitFor()
  await receipt.getByLabel('关闭提示').click()
  await receipt.waitFor({ state: 'hidden' })
  await open('knowledge', 'dark')
  await page.locator('.fxc-hit').first().hover()
  await button('把 青橙电影色调 加入待发送').click()
  await button('收藏 青橙电影色调').click()
  await receipt.getByText('收藏失败，请稍后重试').waitFor()
  assert.deepEqual(requests, ['/api/reference-preferences', '/api/fx-techniques/f0/state'])
  await receipt.getByLabel('关闭提示').focus()
  await page.mouse.move(0, 0)
  await page.waitForTimeout(3400)
  assert.ok(await receipt.isVisible(), '焦点停留时不自动关闭')
  const a = await receipt.boundingBox()
  const b = await undo.boundingBox()
  assert.ok(a && b && a.y + a.height < b.y)
  await undo.getByText('撤销').click()
  await button('把 青橙电影色调 加入待发送').waitFor()
  assert.ok(await receipt.isVisible())
  console.log('✓ 参考片和特效收藏失败共用顶部提示，聚焦暂停计时，右下撤销独立有效')
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
