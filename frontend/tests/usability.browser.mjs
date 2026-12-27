/** npm run build 后用 Playwright 检查生产包。请求在浏览器内拦截，不接触本机项目或模型。 */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium } = createRequire(import.meta.url)('playwright')
const dist = resolve(process.env.UI_DIST || fileURLToPath(new URL('../dist', import.meta.url)))
const origin = 'http://127.0.0.1:5173'
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale: 'zh-CN', reducedMotion: 'reduce' })
const errors = [], requests = []
page.on('pageerror', e => errors.push(e.message))
page.setDefaultTimeout(25000)
const now = new Date().toISOString()
const project = {
  id: 'coffee', name: '从晨雾中的海边出发，沿着四季的公路寻找山海之间的渔村与灯塔｜城市系列第六集', tagline: '', stage: 'idea', durationMs: 0, targetDurationMs: 15000,
  createdAt: now, updatedAt: now, rootPath: 'projects/coffee', etag: 'v1',
  settings: { width: 1920, height: 1080, fps: 30, targetDurationMs: 15000 },
  counts: { scenes: 0, doneScenes: 0, storyboardSegments: 0, compositions: 0, timelineClips: 0 },
}
let assets = ['品牌故事', '镜头记录', '分镜草案'].map((name, i) => ({
  id: 'a' + i, name, mimeType: 'text/plain', mediaType: 'doc', sourceType: 'imported', sizeBytes: 512,
  availability: 'enabled', processingStatus: 'ready', reviewStatus: 'none', licenseStatus: 'unknown',
  tags: [], refs: i === 2 ? [{ kind: 'project', id: project.id, label: '拍摄方案' }] : [], createdAt: now, updatedAt: now,
}))
let releaseDelete
const pending = new Promise(resolve => { releaseDelete = resolve })
await page.addInitScript(() => {
  localStorage.clear()
  sessionStorage.clear()
  const params = new URLSearchParams(location.search)
  localStorage.setItem('fengmotion:settings', JSON.stringify({
    theme: params.get('theme') || 'light', fontScale: params.get('size') || 'normal',
  }))
})
await page.route('**/*', async route => {
  const req = route.request()
  const { pathname, origin: host } = new URL(req.url())
  if (!pathname.startsWith('/api/')) {
    if (pathname.startsWith('/editor-sources/')) return route.fulfill({ status: 404, body: '' })
    const path = resolve(dist, decodeURIComponent(pathname.slice(1)) || 'index.html')
    if (host !== origin || !path.startsWith(dist + sep) || req.method() !== 'GET') return route.abort()
    return route.fulfill({ path })
  }
  const json = (value, status = 200) => route.fulfill({ json: value, status })
  if (pathname === '/api/assets/batch-delete' && req.method() === 'POST') {
    const { ids } = req.postDataJSON()
    requests.push(ids)
    await pending
    const results = ids.map(id => id === 'a1' && requests.length === 1 ? { id, ok: false, error: '文件被占用' } : { id, ok: true })
    assets = assets.filter(a => !results.some(result => result.id === a.id && result.ok))
    return json({ results }, 207)
  }
  if (req.method() !== 'GET') return json({ error: { message: '测试拦截写入' } }, 503)
  if (pathname === '/api/projects') return json({ items: [project] })
  if (pathname === '/api/projects/coffee') return json(project)
  if (pathname === '/api/asset-folders') return json([])
  if (pathname === '/api/assets') return json({ items: assets, total: assets.length, libraryTotal: assets.length,
    page: 1, mediaCounts: { doc: assets.length, image: 0, audio: 0, video: 0, font: 0 } })
  if (pathname.endsWith('/workflow-binding')) return json(null)
  if (pathname.endsWith('/scene')) return json({ projectId: project.id, initialized: false, version: 0 })
  if (pathname.endsWith('/source/state')) return json({ projectId: project.id, version: 0, dirty: false, status: 'unrendered' })
  if (/\/(local-documents|creation-jobs|render-jobs|skill-films)$/.test(pathname)) return json([])
  return json({ items: [] })
})

const open = view => page.goto(origin + '/?view=' + view, { waitUntil: 'domcontentloaded' })
const key = name => page.keyboard.press(name)
const button = name => page.getByRole('button', { name, exact: true }).first()
const dialog = page.locator('.fm-delete-dialog')
const focusIs = async locator => {
  await locator.waitFor()
  await page.waitForFunction(el => el === document.activeElement, await locator.elementHandle())
}
const reachable = async locator => {
  await locator.waitFor()
  await page.waitForFunction(el => {
    const r = el.getBoundingClientRect()
    return r.left >= 0 && r.top >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1
      && el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
  }, await locator.elementHandle())
}
const contrast = async target => target.evaluate(el => {
  const luminance = rgb => {
    const channels = rgb.match(/[\d.]+/g).map(v => Number(v) / 255)
    const [r, g, b] = channels.map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
    return .2126 * r + .7152 * g + .0722 * b
  }
  const style = getComputedStyle(el)
  const l1 = luminance(style.color), l2 = luminance(style.backgroundColor)
  return (Math.max(l1, l2) + .05) / (Math.min(l1, l2) + .05)
})
const dimensions = [[1440, 900], [1280, 720], [1024, 680], [1023, 680], [960, 720]]
const resize = (width, height) => page.setViewportSize({ width, height })
const directory = async (theme, size) => {
  await open('conversation&theme=' + theme + '&size=' + size)
  await page.getByRole('button', { name: /目录管理/ }).first().click()
  await page.locator('.pj-create-btn').waitFor()
}
const sizeOf = locator => locator.evaluate(el => parseFloat(getComputedStyle(el).fontSize))

async function checkDeletion() {
  await resize(1024, 680)
  await directory('light', 'normal')
  const trigger = button('更多操作：' + project.name)
  await trigger.press('Enter')
  await page.getByText('彻底删除…').click()
  await focusIs(dialog.getByText('取消', { exact: true }))
  await key('Escape')
  await focusIs(trigger)
  console.log('✓ 取消删除后回到当前项目菜单入口')

  for (const width of [1440, 1024]) {
    await resize(width, 720)
    await open('assets')
    await button('列表视图').click()
    for (const i of [0, 2]) {
      await page.locator('.mya-row').nth(i).click()
      const more = page.locator('.mya-inspector [aria-label="更多操作"]').first()
      await more.click()
      await page.getByText('删除', { exact: true }).first().click()
      await focusIs(dialog.getByText(i === 2 ? '知道了' : '取消', { exact: true }))
      assert.equal(await dialog.locator('[data-variant="destructive"]').count(), i === 2 ? 0 : 1)
      if (i === 2) assert.match(await dialog.innerText(), /拍摄方案/)
      await key('Escape')
      await focusIs(more)
      await key('Escape')
      await page.locator('.mya-inspector').waitFor({ state: 'hidden' })
    }
  }
  console.log('✓ 素材侧栏和窄窗详情分层退出，引用中的素材没有删除动作')

  for (const index of [0, 1, 2]) await page.locator('.mya-row input').nth(index).check()
  await page.locator('.mya-pickbar').getByText('删除', { exact: true }).click()
  await focusIs(dialog.getByText('取消', { exact: true }))
  assert.match(await dialog.innerText(), /分镜草案/)
  await dialog.getByText('确认删除 2 项').evaluate(el => { el.click(); el.click() })
  await dialog.getByText('删除中…').waitFor()
  await key('Escape')
  assert.ok(await dialog.isVisible())
  releaseDelete()
  await focusIs(dialog.getByRole('alert'))
  assert.deepEqual(requests, [['a0', 'a1']])
  assert.match(await dialog.innerText(), /已删除 1 项，1 项未删除.*文件被占用/)
  await dialog.getByText('确认删除 1 项').click()
  await dialog.waitFor({ state: 'hidden' })
  assert.deepEqual(requests, [['a0', 'a1'], ['a1']])
  await page.locator('.mya-pickbar').getByText('已选 1 项').waitFor()
  console.log('✓ 防止重复提交，207 部分失败只重试失败项，保留引用项')
}

async function checkTypography() {
  await resize(1024, 680)
  const create = page.locator('.pj-create-btn')
  for (const theme of ['light', 'dark', 'tactile']) {
    await directory(theme, 'normal')
    const values = [await contrast(create)]
    await create.hover()
    await page.waitForTimeout(350)
    values.push(await contrast(create))
    await page.mouse.move(0, 0)
    await create.focus()
    await page.waitForTimeout(350)
    values.push(await contrast(create))
    assert.ok(values.every(n => n >= 4.5), theme + ' ' + values)
    await open('production&project=coffee&edit=1&theme=' + theme)
    const scene = button('新建图层场景')
    await reachable(scene)
    const ratio = await contrast(scene)
    assert.ok(ratio >= 4.5, theme + ' 新建场景 ' + ratio)
    console.log('✓', theme, '新建项目默认、悬停、焦点对比度', values.map(n => n.toFixed(2)), '新建场景', ratio.toFixed(2))
  }
  let previous
  for (const size of ['compact', 'normal', 'large']) {
    await directory('dark', size)
    const title = page.locator('.pj-vf-label').first()
    assert.ok(await title.evaluate(el => {
      const rect = el.getBoundingClientRect()
      const cover = el.closest('.pj-thumb').getBoundingClientRect()
      return rect.left >= cover.left && rect.right <= cover.right
        && Math.abs(rect.height - 2 * parseFloat(getComputedStyle(el).lineHeight)) < 1
    }))
    await title.hover()
    await page.locator('.fm-tooltip-label').filter({ hasText: project.name }).first().waitFor()
    const sizes = [await sizeOf(title), await sizeOf(create)]
    await create.click()
    await page.locator('#new-project-name').fill('！！')
    await page.locator('#new-project-error').waitFor()
    for (const selector of ['label[for="new-project-name"]', '#new-project-error']) sizes.push(await sizeOf(page.locator(selector)))
    assert.ok(sizes.every((n, i) => n >= 10.5 && (!previous || n > previous[i])), String(sizes))
    previous = sizes
    console.log('✓', size, '封面、操作、表单、校验字号', sizes)
  }
}

async function checkWindows() {
  for (const view of ['assets', 'reference', 'knowledge', 'bots', 'production&project=coffee', 'production&project=coffee&edit=1']) {
    await resize(1440, 900)
    await open(view + '&size=large')
    if (view.endsWith('edit=1')) await button('新建图层场景').click()
    for (const [width, height] of dimensions) {
      await resize(width, height)
      if (width <= 1024) await page.locator('body.hm-nav-hidden').waitFor()
      if (view === 'bots') {
        await reachable(page.locator('.bt-task-trigger').first())
        await reachable(page.locator('.bt-main-input').first())
      } else if (view.endsWith('edit=1')) {
        for (const target of [button('返回工作台'), button('新建场景'), button('导入场景文档或工程包'),
          button('立即保存场景'), button('直接编辑场景 JSON'), ...await page.locator('.se-add-tools button').all()]) {
          await reachable(target)
          const box = await target.boundingBox()
          assert.ok(box.width >= 32 && box.height >= 32, JSON.stringify(box))
        }
      } else if (view.startsWith('production')) {
        if (width === 960 && !await page.locator('.wc-text').first().isVisible()) await button('打开对话').click()
        await reachable(page.locator('.wc-text').first())
      } else {
        await reachable(page.locator('.lib-tab[aria-current="page"]'))
        await reachable(page.locator('.lib-pending-btn'))
        await reachable(page.getByRole('button', { name: /导入素材|选择视频|导入参考片|导入来源/ }).first())
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    }
  }
  console.log('✓ 三库、Bot、工作台和场景工具在五种窗口可达')
}

try {
  await checkDeletion()
  await checkTypography()
  await checkWindows()
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
