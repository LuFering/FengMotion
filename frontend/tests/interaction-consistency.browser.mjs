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
const errors = [], writes = []
page.on('pageerror', e => errors.push(e.message))
page.setDefaultTimeout(10000)
const now = new Date().toISOString()
const project = {
  id: 'coffee', name: '清晨第一杯', tagline: '', stage: 'idea', durationMs: 0, targetDurationMs: 15000,
  createdAt: now, updatedAt: now, rootPath: 'projects/coffee', etag: 'v1',
  settings: { width: 1920, height: 1080, fps: 30, targetDurationMs: 15000 },
  counts: { scenes: 0, doneScenes: 0, storyboardSegments: 0, compositions: 0, timelineClips: 0 },
}
const video = { id: 'sample', title: '开店', durationMs: 4000, tags: [], status: 'pending', createdAt: now,
  segmentCount: 1, source: 'local', description: '', fileUrl: null, thumbnailUrl: null }
const segment = { id: 'clip', videoId: video.id, index: 0, startMs: 0, endMs: 4000, status: 'pending', analysis: {} }
let otherSessionReads = 0
let listError = false, versionsError = false, delayList
await page.addInitScript(() => {
  localStorage.clear()
  sessionStorage.clear()
  const params = new URLSearchParams(location.search)
  if (params.get('view') === 'render' && !params.has('project')) {
    localStorage.setItem('fengmotion:active-session:v1', 'recent')
  }
  localStorage.setItem('fengmotion:settings', JSON.stringify({
    sendKey: params.get('mode') || 'enter', reduceMotion: params.has('reduce'),
  }))
})
await page.route('**/*', async route => {
  const { pathname, origin: host } = new URL(route.request().url())
  if (!pathname.startsWith('/api/')) {
    if (pathname.startsWith('/editor-sources/') || pathname.startsWith('/reference/shots/')) return route.fulfill({ status: 404, body: '' })
    const path = resolve(dist, decodeURIComponent(pathname.slice(1)) || 'index.html')
    if (host !== origin || !path.startsWith(dist + sep)) return route.abort()
    return route.fulfill({ path })
  }
  const json = value => route.fulfill({ json: value })
  const unavailable = () => route.fulfill({ status: 503, json: { error: { code: 'unavailable' } } })
  if (route.request().method() !== 'GET') {
    writes.push(pathname)
    return unavailable()
  }
  if (pathname === '/api/projects') {
    await delayList
    return listError ? unavailable() : json({ items: [{ ...project, id: 'other', name: '其他项目' }, project] })
  }
  if (pathname === '/api/projects/coffee') return json(project)
  if (pathname === '/api/projects/other/chat-sessions' && page.url().includes('view=render')) {
    otherSessionReads++
    return json({ items: [{ id: 'recent', projectId: 'other', title: '上次打开的对话', messageCount: 0, createdAt: now, updatedAt: now }] })
  }
  if (pathname.endsWith('/scene/versions') && versionsError) return unavailable()
  if (pathname.endsWith('/harnesses')) return json({ items: [{ id: 'dsh-sdk', kind: 'sdk', name: 'DeepSeek', status: 'available', capabilities: { readOnlyPlan: true } }] })
  if (pathname.endsWith('/models')) return json({ items: [{ id: 'deepseek-chat', label: 'DeepSeek Chat', default: true }] })
  if (pathname.endsWith('/capabilities')) return json({ agent: { available: true }, remotionEditor: { available: true } })
  if (pathname.endsWith('/reference-videos')) return json({ items: [video] })
  if (pathname.endsWith('/reference-segments')) return json({ items: [segment] })
  if (pathname.endsWith('/segments')) return json([segment])
  if (pathname.endsWith('/workflow-binding')) return json(null)
  if (pathname.endsWith('/scene')) return json({ projectId: project.id, initialized: false, version: 0 })
  if (pathname.endsWith('/source/state')) return json({ projectId: project.id, version: 0, dirty: false, status: 'unrendered' })
  if (pathname.endsWith('/workflow/film')) return json({ ready: false })
  if (pathname.endsWith('/workflow')) return json({ initialized: false, toolAvailable: true })
  if (/\/(local-documents|creation-jobs|render-jobs|skill-films)$/.test(pathname)) return json([])
  return json({ items: [] })
})

const open = view => page.goto(origin + '/?view=' + view, { waitUntil: 'domcontentloaded', timeout: 30000 })
const key = name => page.keyboard.press(name)
const focused = async locator => {
  await locator.waitFor()
  await page.waitForFunction(el => el === document.activeElement, await locator.elementHandle())
}
const cycleFocus = async dialog => {
  for (const direction of ['Tab', 'Shift+Tab']) {
    for (let i = 0; i < 10; i++) {
      await key(direction)
      assert.ok(await dialog.evaluate(el => el.contains(document.activeElement)), direction)
    }
  }
}

try {
  await open('home')
  await page.locator('.hm-rail-compose').click()
  await key('Control+k')
  await focused(page.locator('#new-project-name'))
  assert.equal(await page.getByRole('dialog').count(), 1)
  await key('Escape')
  await page.locator('#new-project-name').waitFor({ state: 'detached' })
  await key('Control+k')
  await focused(page.locator('input[aria-label="搜索项目与页面"]'))
  await key('Control+k')
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  console.log('✓ 新建项目和全局搜索互斥')

  await open('production&project=coffee&edit=1')
  await page.getByRole('button', { name: '新建图层场景' }).click()
  const image = page.locator('.se-add-tools').getByRole('button', { name: '图片', exact: true })
  await image.press('Enter')
  await focused(page.getByLabel('搜索编辑素材'))
  await key('Control+k')
  await focused(page.getByLabel('搜索编辑素材'))
  await cycleFocus(page.getByRole('dialog', { name: '选择图片素材' }))
  await key('Escape')
  await focused(image)
  console.log('✓ 场景素材焦点循环与归还')

  await open('reference')
  await page.getByRole('button', { name: /^打开「/ }).first().click()
  const browse = page.getByRole('button', { name: '片库', exact: true })
  await browse.press('Space')
  const field = page.getByLabel('搜索片段', { exact: true })
  await focused(field)
  await cycleFocus(page.getByRole('dialog', { name: '参考片库' }))
  const tabs = page.getByRole('tablist', { name: '浏览范围' }).getByRole('tab')
  await tabs.first().press('ArrowRight')
  await focused(tabs.nth(1))
  assert.equal(await tabs.nth(1).getAttribute('aria-selected'), 'true')
  await key('Home')
  await focused(tabs.first())
  await field.fill('山海')
  await key('Escape')
  assert.equal(await field.inputValue(), '')
  await focused(field)
  const sort = page.getByRole('button', { name: /^排序方式/ })
  await sort.click()
  await page.getByRole('menu').waitFor()
  await key('Escape')
  await focused(sort)
  await page.locator('.rfc-card').first().dragTo(page.locator('.hm-pending'), { steps: 16, force: true })
  await page.locator('.hm-pending:not([data-empty])').waitFor()
  await page.getByRole('dialog', { name: '参考片库' }).waitFor()
  await page.getByRole('button', { name: '选择片段' }).click()
  await page.getByRole('region', { name: '选择模式' }).waitFor()
  await focused(page.getByRole('tabpanel'))
  await key('Tab')
  await key('Space')
  assert.equal(await page.locator('.rfc-card').first().getAttribute('aria-pressed'), 'true')
  await key('Escape')
  await page.getByRole('region', { name: '选择模式' }).waitFor({ state: 'hidden' })
  await focused(field)
  await key('Escape')
  await focused(browse)
  console.log('✓ 片库空格、方向键、搜索、拖放、下拉与多选分层退出')

  const pane = page.locator('#pane-render')
  let resume
  delayList = new Promise(resolveList => { resume = resolveList })
  listError = true
  await open('render&project=coffee')
  await pane.getByLabel('正在读取项目').waitFor()
  resume()
  await pane.getByText('暂时读不到项目').waitFor()
  listError = false
  versionsError = true
  await pane.getByRole('button', { name: '重试' }).click()
  await pane.getByText('暂时读不到交付版本').waitFor()
  await pane.getByText('本地服务没有返回版本列表，请稍后重试。').waitFor()
  assert.equal(await pane.locator('.pj-bar-name').innerText(), project.name)
  versionsError = false
  await pane.getByRole('button', { name: '重试' }).click()
  await pane.getByText('还没有可交付的整片').waitFor()
  assert.equal(await page.title(), project.name + ' · 成片交付 · FengMotion')
  assert.equal(new URL(page.url()).searchParams.get('project'), project.id)
  const priorWrites = writes.length
  await pane.getByRole('button', { name: '去工作台', exact: true }).click()
  await page.locator('.wb-a2').waitFor()
  assert.equal(new URL(page.url()).searchParams.get('project'), project.id)
  assert.equal(writes.length, priorWrites, '去工作台不应直接发起制作')
  await open('render&project=absent')
  await pane.getByText('这个项目暂时不在列表中').waitFor()
  await open('render')
  await pane.getByText('还没有打开的项目').waitFor()
  assert.equal(await page.evaluate(() => localStorage.getItem('fengmotion:active-session:v1')), 'recent')
  assert.equal(otherSessionReads, 0, '交付页不扫描其他项目的会话，也不默认采用上次会话的项目')
  assert.equal(new URL(page.url()).searchParams.get('project'), null)
  console.log('✓ 交付读取、重试、原项目、空项目、缺失项目、版本失败、无版本')

  for (const mode of ['enter', 'mod-enter']) {
    for (const [view, selector, button] of [
      ['home', 'textarea[aria-label="描述你想做的视频"]', '.hf-send'],
      ['production&project=coffee', '.wc-text', '.wc-send'],
      ['bots', '.bt-main-input', '.bt-send'],
    ]) {
      await open(view + '&mode=' + mode)
      const input = page.locator(selector).first()
      const shortcut = mode === 'enter' ? 'Enter' : 'Control+Enter'
      await input.waitFor()
      await page.locator(button + ':disabled').first().waitFor()
      writes.length = 0
      await input.press(shortcut)
      await input.fill('第一行')
      if (view === 'bots') await page.getByText('15 秒', { exact: true }).first().click()
      await page.locator(button + ':enabled').first().waitFor()
      await input.focus()
      await input.dispatchEvent('keydown', { key: 'Enter', ctrlKey: mode === 'mod-enter', repeat: true })
      await input.dispatchEvent('keydown', { key: 'Enter', ctrlKey: mode === 'mod-enter', isComposing: true })
      await key(mode === 'enter' ? 'Shift+Enter' : 'Enter')
      assert.equal(await input.inputValue(), '第一行\n')
      assert.deepEqual(writes, [])
      if (view === 'bots' && mode === 'mod-enter') {
        await page.getByRole('button', { name: '分配任务' }).click()
        await focused(input)
        await key('Enter')
        assert.equal(await input.inputValue(), '第一行\n\n')
        assert.deepEqual(writes, [])
      }
      const submitted = page.waitForResponse(r => r.request().method() === 'POST' && r.url().includes('/api/'))
      await key(shortcut)
      const response = await submitted
      await response.finished()
      assert.match(writes[0], view === 'home' ? /^\/api\/projects$/ : /^\/api\/projects\/[^/]+\/chat-sessions$/)
      assert.equal(writes.length, 1, view + ' ' + mode + ' ' + writes)
      console.log('✓', view, mode, '换行零写入，发送只触发一次')
    }
  }
  for (const os of [false, true]) for (const app of [false, true]) {
    await page.emulateMedia({ reducedMotion: os ? 'reduce' : 'no-preference' })
    await open('conversation' + (app ? '&reduce=1' : ''))
    await page.locator('.pj-create-btn').waitFor()
    assert.equal(await page.locator('html').getAttribute('data-motion'), app ? 'reduce' : 'normal')
    await page.setViewportSize({ width: 390, height: 700 })
    // 从全局通知总线注入超长服务错误，检验布局、滚动与关闭。不向服务端发送请求。
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('fm-toast', {
      detail: { id: 888, text: '无法保存工作流。' + '长文件名'.repeat(100), duration: 10000 },
    })))
    const msg = page.locator('.fm-toast')
    await msg.waitFor()
    const layout = await msg.evaluate(node => {
      const text = node.querySelector('[role=status]')
      const bounds = node.getBoundingClientRect()
      return {
        visible: bounds.left >= 0 && bounds.right <= innerWidth && bounds.height < innerHeight / 2,
        wraps: text.scrollWidth <= text.clientWidth + 1 && text.scrollHeight > text.clientHeight,
        animated: getComputedStyle(node).animationName !== 'none',
      }
    })
    assert.deepEqual(layout, { visible: true, wraps: true, animated: !(os || app) })
    await msg.getByLabel('关闭提示').click()
    await msg.waitFor({ state: 'hidden' })
  }
  console.log('✓ 窄窗长通知及系统 / 应用减弱动效四种组合')
  // 两个位置分别计时。使用虚拟时钟，避免机器负载影响定时断言。
  await page.mouse.move(0, 0)
  const start = new Date('2026-12-27T08:00:00Z')
  await page.clock.install({ time: start })
  await page.clock.pauseAt(new Date(start.getTime() + 60000))
  const notify = detail => page.evaluate(detail => window.dispatchEvent(new CustomEvent('fm-toast', { detail })), detail)
  const top = page.locator('.fm-toast[data-placement="top-center"]')
  const bottom = page.locator('.fm-toast[data-placement="bottom-right"]')
  await notify({ id: 890, text: '任务提醒', duration: 6000, placement: 'bottom-right' })
  await bottom.waitFor()
  await page.clock.fastForward(4000)
  await notify({ id: 891, text: '收藏失败', duration: 3200 })
  await top.waitFor()
  await page.clock.fastForward(2100)
  await bottom.waitFor({ state: 'hidden' })
  assert.equal(await top.isVisible(), true)
  await page.clock.fastForward(1200)
  await top.waitFor({ state: 'hidden' })
  console.log('✓ 顶部通知和右下提醒独立计时')
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
