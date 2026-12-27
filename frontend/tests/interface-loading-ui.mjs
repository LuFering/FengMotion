/**
 * 先构建，再用 Playwright 运行。只提供 dist 静态资源，所有业务请求在浏览器内拦截。
 * 设置 SHOT_DIR 可保留同视口的加载、失败和恢复截图。
 */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium } = createRequire(import.meta.url)('playwright')
const dist = resolve(process.env.UI_DIST || fileURLToPath(new URL('../dist/', import.meta.url)))
const base = 'http://127.0.0.1:18721'
const api = base + '/api'
const browser = await chromium.launch()
const shots = process.env.SHOT_DIR
if (shots) await mkdir(shots, { recursive: true })
const projects = Array.from({ length: 8 }, (_, index) => ({
  id: 'sample-' + index, name: '测试项目 ' + index, tagline: '', stage: 'idea', durationMs: 0,
  rootPath: 'sample-' + index, updatedAt: '2026-12-20T00:00:00Z',
  counts: { storyboardSegments: 0, compositions: 0 },
}))

async function open(theme, width = 1280) {
  const page = await browser.newPage({ viewport: { width, height: width <= 1024 ? 680 : 800 }, reducedMotion: 'reduce' })
  page.setDefaultTimeout(15000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.addInitScript(({ theme, api }) => {
    localStorage.setItem('fengmotion:settings', JSON.stringify({ theme, reduceMotion: true }))
    localStorage.setItem('fengmotion:api-config:v1', JSON.stringify({ baseUrl: api }))
  }, { theme, api })
  const calls = []
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (url.origin !== base) return route.abort()
    if (!url.pathname.startsWith('/api/')) {
      const path = resolve(dist, url.pathname === '/' ? 'index.html' : '.' + url.pathname)
      if (!path.startsWith(dist + sep)) return route.abort()
      return route.fulfill({ path })
    }
    const path = url.pathname.slice(4)
    calls.push(path)
    const list = { items: [], nextCursor: null }
    const json = path === '/projects' ? { ...list, items: projects }
      : path.endsWith('/scene') ? { initialized: false }
      : /\/(local-documents|creation-jobs|reference-collections)$/.test(path) ? []
      : path === '/reference-preferences' ? { favorites: [], recent: [] }
      : list
    await route.fulfill({ json })
  })
  async function shot(name) {
    assert.equal(await page.locator('html').getAttribute('data-theme'), theme)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0)
    assert.deepEqual(errors, [])
    if (shots) {
      await page.waitForTimeout(300)
      await page.screenshot({ path: join(shots, name + '.png') })
    }
  }
  return { page, calls, shot }
}

async function hold(page, pattern) {
  const gate = Promise.withResolvers()
  await page.route(pattern, async route => {
    await gate.promise
    await route.fallback()
  })
  return { release: gate.resolve }
}

try {
  {
    const { page, shot } = await open('dark')
    const version = {
      version: 1, artifactPath: 'renders/sample.mp4', createdAt: '2026-12-20T00:00:00Z',
      taskId: null, source: 'task', fromVersion: null, prompt: '', editSummary: '',
      film: { kind: 'project-render', entry: 'src/index.ts', compositionId: 'Sample',
        output: { durationInFrames: 300, width: 1920, height: 1080, fps: 30, renderMs: 1000 } },
    }
    await page.route('**/sample-0/scene/versions', route => route.fulfill({ json: { items: [version] } }))
    await page.route('**/sample-0/scene', route => route.fulfill({ json: {
      projectId: 'sample-0', initialized: true, version: 1, film: version.film,
    } }))
    let offline = true
    await page.route(/\/WorkbenchTimeline-.*\.js$/, route => offline ? route.abort() : route.fallback())
    await page.goto(base + '/?view=production&project=sample-0')
    await page.waitForSelector('.fw-tl-slot .fm-state-error')
    const draft = page.getByLabel('工作台对话输入框', { exact: true })
    await draft.fill('保留这条未发送的想法')
    await shot('timeline-error')
    offline = false
    await page.locator('.fw-tl-slot').getByRole('button', { name: '重试', exact: true }).click()
    await page.waitForSelector('.fw-tl-slot .wb-tl')
    assert.equal(await draft.inputValue(), '保留这条未发送的想法')
    await page.close()
    console.log('重试时间线时对话区可输入，恢复后保留草稿')
  }
  {
    const { page, calls, shot } = await open('dark', 1024)
    await page.addInitScript(api => {
      window.fengmotion = { isDesktop: true, runtimeConfig: () => new Promise(resolve => {
        window.finishStartup = () => resolve({ apiBaseUrl: api })
      }) }
    }, api)
    await page.goto(base + '/?view=home')
    await page.waitForSelector('#fm-boot [data-starting]')
    await shot('boot')
    assert.deepEqual(calls, [])
    await page.evaluate(() => window.finishStartup())
    await page.waitForSelector('#pane-home')
    await page.waitForSelector('#fm-boot', { state: 'detached' })
    await page.close()
    console.log('桌面地址返回前没有发出业务请求，启动主题正确')
  }
  {
    const { page, calls, shot } = await open('light')
    await page.addInitScript(() => {
      window.fengmotion = { isDesktop: true, runtimeConfig: async () => { throw new Error('offline') } }
    })
    await page.goto(base + '/?view=home')
    await page.waitForSelector('#fm-boot [data-failure]')
    assert.equal(await page.locator('#fm-boot a').isVisible(), true)
    assert.deepEqual(calls, [])
    await shot('boot-config-error')
    await page.close()
    console.log('桌面地址读取失败时保留重载入口，未向默认端口请求业务数据')
  }
  {
    const { page, shot } = await open('dark')
    await page.route(/\/index-.*\.js$/, route => route.abort(), { times: 1 })
    await page.goto(base + '/?view=conversation')
    await page.waitForSelector('#fm-boot a')
    await shot('boot-error')
    await page.locator('#fm-boot a').click()
    await page.waitForSelector('.pj-page')
    await page.close()
    console.log('入口文件失败后可重载原页面')
  }
  {
    const { page, shot, calls } = await open('light', 1024)
    const gate = await hold(page, /\/api\/projects\?/)
    await page.goto(base + '/?view=render&project=sample-0')
    await page.waitForSelector('#pane-render .fm-loading-caption')
    assert.doesNotMatch(await page.locator('#pane-render').innerText(), /还没有打开的项目/)
    await shot('delivery-loading')
    await page.waitForSelector('.fm-loading-hint')
    await page.route(/\/api\/projects\?/, route => route.abort(), { times: 1 })
    gate.release()
    // 已挂起的请求完成后，单独核验初次读取失败与点击重试。
    await page.waitForSelector('.delivery-main')
    await page.reload()
    await page.waitForSelector('#pane-render .fm-state-error')
    await shot('delivery-error')
    await page.locator('#pane-render').getByRole('button', { name: '重试', exact: true }).click()
    await page.waitForSelector('.delivery-main .fm-state-empty')
    await shot('delivery-empty')
    assert.ok(!calls.some(path => path.includes('/sample-1/chat-sessions')))
    await page.close()
    console.log('项目慢读、失败、重试与真实空交付分开呈现')
  }
  {
    const { page, shot, calls } = await open('tactile', 960)
    let offline = true
    await page.route(/\/Workflow-.*\.js$/, route => offline ? route.abort() : route.fallback())
    await page.goto(base + '/?view=methods')
    await page.waitForSelector('#pane-methods .fm-state-error')
    await shot('workflow-error')
    offline = false
    await page.locator('#pane-methods').getByRole('button', { name: '重试', exact: true }).press('Enter')
    await page.waitForSelector('.wfl')
    await page.waitForFunction(() => Boolean(document.activeElement?.closest('.wfl')))
    await shot('workflow-empty')
    assert.equal(calls.filter(path => path === '/projects').length, 1)
    assert.equal(calls.filter(path => path.endsWith('/chat-sessions')).length, 0)
    await page.close()
    console.log('工作流分包原地重试，只读取一次项目列表')
  }
  {
    const { page, shot } = await open('light')
    const gate = await hold(page, /\/SettingsScreen-.*\.js$/)
    await page.goto(base + '/?view=home')
    const settings = page.locator('.hm-rail-settings-btn')
    await Promise.all([page.waitForRequest(/\/SettingsScreen-.*\.js$/), settings.focus()])
    assert.equal(await page.locator('[role=dialog]').count(), 0)
    await settings.press('Enter')
    await page.waitForSelector('[role=dialog] .fm-loading-caption')
    await shot('settings-loading')
    const waiting = await page.locator('[role=dialog]').boundingBox()
    await page.keyboard.press('Escape')
    await page.waitForSelector('[role=dialog]', { state: 'detached' })
    await page.waitForFunction(() => document.activeElement?.classList.contains('hm-rail-settings-btn'))
    gate.release()
    await page.waitForLoadState('networkidle')
    assert.equal(await page.locator('.set-dlg').count(), 0)
    await settings.click()
    await page.waitForSelector('.set-dlg')
    await shot('settings-ready')
    const ready = await page.locator('.set-dlg').boundingBox()
    assert.ok(Math.abs(ready.width - waiting.width) < 2 && Math.abs(ready.height - waiting.height) < 2)
    await page.close()
    console.log('聚焦预取不打开设置，Esc 取消等待后焦点回到入口')
  }
  {
    const { page, shot } = await open('dark')
    const gate = await hold(page, /\/RightPanel-.*\.js$/)
    await page.goto(base + '/?view=production&project=sample-0')
    await page.waitForSelector('#wb-console .fm-loading-caption')
    await page.waitForSelector('.fw-canvas')
    await page.waitForSelector('.fw-tl-slot')
    assert.ok(await page.locator('.cs-line').first().evaluate(el => el.clientWidth > 0))
    await shot('conversation-loading')
    gate.release()
    await page.waitForSelector('#wb-console .wc-input')
    await shot('conversation-ready')
    await page.close()
    console.log('对话分包等待期间预览和时间线持续可见')
  }
  {
    const { page, shot } = await open('dark', 960)
    await page.route(/\/api\/projects\?/, route => route.abort(), { times: 1 })
    await page.goto(base + '/?view=assets&project=sample-0')
    await page.waitForSelector('.lib-wait .fm-state-error')
    assert.equal(await page.locator('.mya-library').count(), 0)
    await shot('library-scope-error')
    await page.locator('.lib-wait').getByRole('button', { name: '重试', exact: true }).click()
    await page.waitForSelector('.mya-library')
    assert.equal(new URL(page.url()).searchParams.get('project'), 'sample-0')
    await page.goto(base + '/?view=assets&project=removed')
    await page.waitForSelector('.lib-wait .fm-state-empty')
    await page.locator('.lib-wait').getByRole('button', { name: '打开全局素材库' }).click()
    await page.waitForSelector('.mya-library')
    assert.equal(new URL(page.url()).searchParams.has('project'), false)
    await page.close()
    console.log('项目素材读取失败可原地重试，项目消失后须主动选择全局库')
  }
  {
    const { page, shot } = await open('light')
    let offline = true
    await page.route(/\/RightPanel-.*\.js$/, route => offline ? route.abort() : route.fallback())
    await page.goto(base + '/?view=production&project=sample-0')
    await page.waitForSelector('#wb-console .fm-state-error')
    const canvas = await page.waitForSelector('.fw-canvas')
    await shot('conversation-error')
    offline = false
    await page.locator('#wb-console').getByRole('button', { name: '重试', exact: true }).click()
    await page.waitForSelector('#wb-console .wc-input')
    assert.ok(await canvas.evaluate(el => el.isConnected))
    await page.close()
    console.log('对话分包失败后原地重试，画布保持挂载')
  }
  {
    const { page, calls, shot } = await open('light')
    const firstGroup = await hold(page, /\/sample-[0-2]\/scene$/)
    await Promise.all([
      ...[0, 1, 2].map(id => page.waitForRequest('**/sample-' + id + '/scene')),
      page.goto(base + '/?view=conversation'),
    ])
    await page.getByText('正在读取制作记录 · 0 / 8').waitFor()
    assert.ok(!calls.includes('/projects/sample-3/scene'))
    firstGroup.release()
    await page.waitForSelector('.pj-board[aria-busy=false]')
    const gate = await hold(page, /\/sample-0\/scene$/)
    await page.reload()
    await page.getByText('正在读取制作记录 · 7 / 8').waitFor()
    await shot('partial-projects')
    gate.release()
    await page.waitForSelector('.pj-board[aria-busy=false]')
    await page.locator('.pj-dir-toggle').click()
    await page.getByLabel('搜索项目', { exact: true }).fill('项目 2')
    await page.route(/\/api\/projects\?/, route => route.abort(), { times: 1 })
    await page.locator('.pj-refresh').click()
    await page.getByText('刷新项目失败').waitFor()
    assert.equal(await page.locator('.pj-open').count(), 1)
    assert.equal(await page.getByLabel('搜索项目', { exact: true }).inputValue(), '项目 2')
    assert.ok(calls.includes('/projects/sample-7/scene'))
    await shot('refresh-error')
    await page.close()
    console.log('慢项目不阻塞其他项目，刷新失败保留筛选和结果')
  }
  {
    const { page, shot } = await open('tactile', 960)
    const gate = await hold(page, /\/RefLibrary-.*\.js$/)
    await page.goto(base + '/?view=reference')
    await page.waitForSelector('.lib-wait .fm-loading-caption')
    await shot('library-loading')
    await page.locator('.lib-wait').getByRole('button', { name: '特效库', exact: true }).click()
    gate.release()
    await page.waitForSelector('.fxlib')
    assert.equal(await page.locator('.rf-page').count(), 0)
    await page.close()
    console.log('资源分包未到达时仍能切库，旧请求不会切回原页面')
  }
  {
    const { page, shot, calls } = await open('dark', 1024)
    const gate = await hold(page, /\/index-.*\.css$/)
    await page.goto(base + '/?view=home', { waitUntil: 'commit' })
    await page.waitForSelector('#fm-boot [data-starting]')
    await shot('entry-css-slow')
    assert.deepEqual(calls, [])
    gate.release()
    await page.waitForSelector('#pane-home')
    await page.route(/\/index-.*\.css$/, r => r.abort(), { times: 1 })
    await page.reload()
    await page.waitForSelector('#fm-boot [data-failure]')
    assert.equal(await page.locator('#pane-home').count(), 0)
    await shot('entry-css-error')
    await page.locator('#fm-boot a').click()
    await page.waitForSelector('#pane-home')
    assert.ok(await page.evaluate(() => getComputedStyle(document.body).getPropertyValue('--fg')))
    await page.close()
    console.log('入口样式慢读有首屏，失败保留重载，恢复后主题变量生效')
  }
  for (const prefetch of [false, true]) {
    const { page, shot } = await open('light')
    let css = 0
    await page.route(/\/ProjectsHome-.*\.css$/, r => ++css === 1 ? r.abort() : r.fallback())
    if (prefetch) {
      await page.goto(base + '/?view=home')
      const link = page.locator('.nav-leaf[href="#conversation"]')
      await Promise.all([page.waitForEvent('requestfailed', r => /ProjectsHome-.*\.css$/.test(r.url())), link.focus()])
      await page.waitForLoadState('networkidle')
      await link.press('Enter')
    } else {
      await page.goto(base + '/?view=conversation')
      await page.locator('#pane-conversation .fm-state-error button').click()
    }
    await page.waitForSelector('.pj-page')
    assert.equal(css, 2)
    assert.ok(await page.locator('.pj-page').evaluate(el => getComputedStyle(el).getPropertyValue('--pj-column')))
    await shot(prefetch ? 'css-preload-recovered' : 'css-retry-recovered')
    await page.close()
    console.log('项目页样式恢复并生效', prefetch ? '聚焦预取失败' : '直接打开失败')
  }
  {
    const { page, shot, calls } = await open('light')
    const updatedAt = projects[0].updatedAt
    const flow = { id: 'w', projectId: 'sample-0', name: '测试工作流', revision: 1, nodes: [], edges: [], schemaVersion: 2, createdAt: updatedAt, updatedAt }
    const run = { id: 'r', workflowId: flow.id, projectId: flow.projectId, revision: 1, status: 'completed',
      startedAt: updatedAt, finishedAt: updatedAt, events: [], nodeStatus: {},
      artifacts: [{ id: 'video', kind: 'delivery', demo: false, nodeId: 'a', content: JSON.stringify({ video: '/api/final.mp4' }) }] }
    const docs = [flow, run].map((data, i) => ({ namespace: i ? 'workflow-run' : 'workflow', id: data.id, data, projectId: flow.projectId, updatedAt, revision: 1, deleted: false }))
    await page.route('**/api/local-documents', r => r.fulfill({ json: docs }))
    const gate = await hold(page, /\/local-documents$/)
    await page.goto(base + '/?view=render&project=sample-0')
    await page.waitForSelector('.delivery-main .fm-loading-caption')
    await page.waitForLoadState('domcontentloaded')
    assert.equal(await page.locator('.delivery-main .fm-state-empty').count(), 0)
    gate.release()
    await page.waitForSelector('.delivery-export')
    assert.match(await page.locator('.delivery-export').innerText(), /工作流产物/)
    assert.equal(calls.filter(path => path.endsWith('/scene/versions')).length, 1)
    await shot('delivery-late-ready')
    await page.close()
    console.log('工作流晚到自动补入整片，不误报空态也不重读场景')
  }
  {
    const { page, shot } = await open('dark', 1024)
    const gate = await hold(page, /\/sample-0\/artifacts(?:\?|$)/)
    await page.route('**/sample-0/scene/versions', r => r.fulfill({ json: { items: [{ version: 2, artifactPath: 'sample.mp4', createdAt: projects[0].updatedAt }] } }))
    await page.goto(base + '/?view=render&project=sample-0')
    await page.waitForSelector('.delivery-export')
    await shot('delivery-size-pending')
    gate.release()
    await page.close()
    console.log('文件大小未返回时，版本已可导出')
  }
  {
    const { page, shot } = await open('light')
    let scenes = 0, jobs = 0
    await page.addInitScript(() => sessionStorage.setItem('fm-projects-state-v1', JSON.stringify({ filter: 'rendered' })))
    await page.route('**/sample-0/scene', r => {
      scenes++
      return r.fulfill({ json: { projectId: 'sample-0', initialized: true, version: 3 } })
    })
    await page.route('**/sample-0/creation-jobs', r => ++jobs === 2 ? r.abort() : r.fallback())
    await page.goto(base + '/?view=conversation')
    await page.waitForSelector('.pj-open')
    await page.locator('.pj-refresh').click()
    await page.getByText(/制作记录未更新/).first().waitFor()
    assert.equal(await page.locator('.pj-open').count(), 1)
    assert.match(await page.locator('.pj-open').innerText(), /v3/)
    await shot('version-jobs-failed')
    const before = scenes
    await page.getByRole('button', { name: '重试读取' }).click()
    await page.getByText(/制作记录未更新/).first().waitFor({ state: 'detached' })
    assert.equal(scenes, before)
    assert.equal(jobs, 3)
    await page.close()
    console.log('制作记录异常保留场景版本和筛选，重试只补失败项')
  }
  {
    const { page, shot } = await open('light')
    const requests = []
    page.on('request', request => {
      const path = new URL(request.url()).pathname
      if (path.startsWith('/api/')) requests.push(path)
    })
    const items = Array.from({ length: 100 }, (_, n) => ({ ...projects[0], id: 'sample-' + n, name: '测试项目 ' + n,
      workState: { state: 'idle', latestRenderVersion: 0, lastActivityAt: projects[0].updatedAt, hasWorktree: false } }))
    await page.route(/\/api\/projects\?/, r => r.fulfill({ json: { items, nextCursor: null } }))
    await page.addInitScript(() => sessionStorage.setItem('fm-projects-state-v1', JSON.stringify({ q: '测试项目 99' })))
    await page.goto(base + '/?view=conversation')
    await page.waitForSelector('.pj-open')
    await page.waitForLoadState('networkidle')
    assert.deepEqual(requests.sort(), ['/api/local-documents', '/api/projects'])
    await shot('directory-100')
    await page.close()
    console.log('100 个项目只命中 1 项且摘要完整，目录仅请求两次')
  }
  {
    const { page, shot, calls } = await open('dark', 1024)
    const items = Array.from({ length: 200 }, (_, n) => ({ ...projects[0], id: 'sample-' + n }))
    await page.route(/\/api\/projects\?/, r => r.request().url().includes('cursor=') ? r.abort() : r.fulfill({ json: { items, nextCursor: 'next' } }))
    await page.goto(base + '/?view=production&project=sample-0')
    await page.waitForSelector('#wb-console .wc-input')
    assert.equal(calls.filter(path => path.endsWith('/creation-jobs')).length, 1)
    await shot('workbench-later-page-failed')
    await page.close()
    console.log('后续分页失败不阻断直达项目，多面板复用在途制作记录')
  }
  {
    const { page, shot } = await open('light')
    await page.route('**/asset-folders', r => r.fulfill({ json: [] }))
    const item = { id: 'a', name: '日落脚本.txt', fileUrl: '/api/assets/a/content', mimeType: 'text/plain', sizeBytes: 880, mediaType: 'doc',
      tags: [], createdAt: projects[0].updatedAt, availability: 'available', processingStatus: 'ready', sourceType: 'imported' }
    const gate = Promise.withResolvers()
    await page.route(/\/api\/assets\?/, async r => {
      if (new URL(r.request().url()).searchParams.get('term')) { await gate.promise; return r.abort() }
      return r.fulfill({ json: { page: 1, total: 1, libraryTotal: 1, items: [item], mediaCounts: { doc: 1, audio: 0, video: 0, image: 0, font: 0 } } })
    })
    await page.goto(base + '/?view=assets')
    await page.waitForSelector('.mya-file-row')
    const search = page.getByLabel('搜索素材', { exact: true })
    await search.fill('海边')
    await page.getByText('正在搜索「海边」').waitFor()
    assert.equal(await page.locator('.mya-file-row').count(), 0)
    await shot('asset-changing-query')
    gate.resolve()
    await page.waitForSelector('.mya-scroll .fm-state-error')
    assert.equal(await search.inputValue(), '海边')
    await search.fill('')
    await page.waitForSelector('.mya-file-row')
    await page.close()
    console.log('新搜索等待或失败均不展示旧素材，仍可继续搜索')
  }
  {
    const { page, shot } = await open('light')
    const video = { id: 'v1', title: '摄影参考 · 日落', durationMs: 30000, source: 'local', tags: [], status: 'ready', segmentCount: 0, createdAt: projects[0].updatedAt }
    let reads = 0, prefs = 0
    await page.route(/\/reference-videos\?/, r => {
      reads++
      return r.fulfill({ json: { items: [video], nextCursor: null } })
    })
    await page.route('**/reference-preferences', r => ++prefs === 1 ? r.abort() : r.fallback())
    await page.goto(base + '/?view=reference')
    await page.getByText('收藏和最近浏览暂未同步').waitFor()
    await page.waitForSelector('.rf-film')
    const favorites = page.getByRole('group', { name: '范围', exact: true }).getByRole('button', { name: /^收藏/ })
    assert.ok(await favorites.isDisabled())
    await shot('reference-partial')
    await page.getByRole('button', { name: '重试', exact: true }).click()
    await page.getByText('收藏和最近浏览暂未同步').waitFor({ state: 'detached' })
    await favorites.click()
    assert.equal(await favorites.getAttribute('aria-pressed'), 'true')
    assert.equal(reads, 1)
    assert.equal(prefs, 2)
    const segments = await hold(page, /\/reference-segments\?/)
    await page.goto(base + '/?view=reference')
    await page.waitForSelector('.rf-film')
    const status = page.getByRole('button', { name: /^分析状态/ })
    assert.ok(await status.isDisabled())
    assert.ok(await favorites.isDisabled())
    assert.match(await page.locator('.rf-scope').innerText(), /— 段/)
    segments.release()
    await status.click()
    await page.getByRole('menu').waitFor()
    await page.close()
    console.log('参考片偏好失败仅重试偏好，片段未就绪时仍可浏览且不显示假空结果')
  }
  {
    const { page, shot } = await open('tactile', 960)
    const fx = { id: 'fx-trans', kind: 'component', name: '淡入淡出', nameEn: 'Fade', intent: '淡入淡出', category: 'transition',
      categoryLabel: '转场', impl: 'realtime', execType: 'reference', execLabel: '参考', complexity: 1, userState: { favorited: true }, updatedAt: projects[0].updatedAt }
    let pages = 0
    await page.route(/\/fx-techniques\?/, r => {
      pages++
      const second = r.request().url().includes('cursor=')
      return r.fulfill({ json: { items: second ? [{ ...fx, id: 'fx-other', name: '转场' }] : [fx], nextCursor: second ? null : 'next' } })
    })
    await page.goto(base + '/?view=knowledge')
    await page.getByText('淡入淡出', { exact: true }).first().waitFor()
    assert.match(await page.locator('.fxlib').innerText(), /收藏\s*2/)
    assert.equal(pages, 2)
    await shot('fx-two-pages')
    await page.close()
    console.log('特效和收藏来自同一次分页读取')
  }
  {
    const { page } = await open('light')
    await page.goto(base + '/?view=home')
    await page.waitForLoadState('networkidle')
    const files = []
    page.on('request', r => { if (/\.(js|css)$/.test(r.url())) files.push(r.url()) })
    const link = page.locator('.nav-leaf[href="#conversation"]')
    await link.evaluate(el => {
      el.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }))
      el.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, pointerType: 'mouse' }))
    })
    await page.waitForTimeout(250)
    assert.deepEqual(files, [])
    await Promise.all([page.waitForRequest(/\/ProjectsHome-.*\.js$/), link.hover()])
    assert.equal(await page.locator('.pj-page').count(), 0)
    await page.close()
    console.log('快速掠过取消预取，停留后仅加载页面代码')
  }
  {
    const { page, calls } = await open('dark')
    let ticks = 0
    await page.route('**/sample-1/creation-jobs', r => r.fulfill({ json: ++ticks === 1
      ? [{ projectId: 'sample-1', requestId: 'job', state: 'running', phase: 'writing', createdAt: projects[0].updatedAt }] : [] }))
    await page.goto(base + '/?view=conversation')
    await page.waitForSelector('.pj-board[aria-busy=false]')
    await Promise.all([
      page.waitForResponse('**/sample-1/creation-jobs'),
      page.waitForResponse('**/sample-1/scene'),
    ])
    assert.equal(ticks, 2)
    assert.equal(calls.filter(path => path.endsWith('/scene')).length, 9)
    assert.equal(calls.filter(path => path.endsWith('/creation-jobs')).length, 7)
    assert.equal(calls.filter(path => path.endsWith('/chat-sessions')).length, 0)
    await page.close()
    console.log('8 项汇总中 1 项运行，下一轮仅重读该项目的场景和任务')
  }
  {
    const { page } = await open('light')
    const key = 'fm-fx-library-v1'
    await page.addInitScript(key => localStorage.setItem(key, JSON.stringify({ favorites: ['server', 'legacy', 'failed'] })), key)
    const writes = []
    let reads = 0
    await page.route(/\/fx-techniques\?/, r => {
      reads++
      return r.fulfill({ json: { items: ['server', 'legacy', 'failed'].map(id => ({
        id, name: id, nameEn: id, kind: 'component', intent: id, category: 'transition', categoryLabel: '转场',
        impl: 'realtime', execType: 'reference', execLabel: '参考', complexity: 1,
        userState: { favorited: id === 'server' }, updatedAt: projects[0].updatedAt,
      })), nextCursor: null } })
    })
    await page.route('**/fx-techniques/*/state', r => {
      const id = r.request().url().split('/').at(-2)
      writes.push(id)
      return id === 'failed' ? r.abort() : r.fulfill({ json: { favorited: true } })
    })
    await page.goto(base + '/?view=knowledge')
    await page.waitForFunction(key => JSON.parse(localStorage.getItem(key) ?? '{}').favorites?.length === 1, key)
    assert.deepEqual(await page.evaluate(key => JSON.parse(localStorage.getItem(key)).favorites, key), ['failed'])
    assert.deepEqual(writes, ['legacy', 'failed'])
    assert.equal(reads, 1)
    await page.close()
    console.log('收藏迁移部分失败仅保留未写入项，不重读目录或重写已收藏项')
  }
} finally {
  await browser.close()
}
