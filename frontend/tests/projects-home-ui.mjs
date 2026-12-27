/** 「我的创作」单屏布局、空库与首次建项。在 Chromium 中拦截构建产物的接口，不写入真实项目。 */
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium } = createRequire(import.meta.url)('playwright')
const dist = resolve(process.env.UI_DIST || fileURLToPath(new URL('../dist', import.meta.url)))
const output = process.env.UI_SHOTS
if (output) await mkdir(output, { recursive: true })
const origin = 'http://127.0.0.1:5173'
const browser = await chromium.launch()
const now = new Date().toISOString()

async function checkSingleScreen(page, shot) {
  const fixed = async () => {
    const overflow = await page.evaluate(() => {
      const root = document.querySelector('.pj-page')
      const nodes = [document.scrollingElement, root, ...root.querySelectorAll('.pj-chronicle, .pj-library')]
      return nodes.filter(el => el.scrollTop || el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1)
        .map(el => [el.className, el.scrollTop, el.scrollHeight, el.clientHeight])
    })
    assert.deepEqual(overflow, [], '页面及主容器不应滚动或溢出')
    const box = await page.locator('.pj-create-btn').boundingBox()
    const viewport = page.viewportSize()
    assert.ok(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= viewport.width
      && box.y + box.height <= viewport.height, '新建入口应完整可见')
  }
  const scrollInside = async selector => {
    const create = page.locator('.pj-create-btn')
    const area = page.locator(selector)
    // 等侧栏完成响应式收起，再记录滚动前的坐标。
    await create.click({ trial: true })
    await area.hover()
    const position = await create.boundingBox()
    await page.mouse.wheel(0, 800)
    await page.waitForFunction(selector => document.querySelector(selector).scrollTop > 0, selector)
    assert.deepEqual(await create.boundingBox(), position, selector + ' 滚动时新建入口应保持原位')
    await fixed()
  }
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.locator('.pj-board[aria-busy="false"]').waitFor()
  await page.evaluate(() => document.fonts.ready)
  await fixed()
  for (const selector of ['.pj-insights', '.pj-works', '.pj-stream-list']) {
    assert.ok(await page.locator(selector).evaluate(el => el.clientHeight > 0 && el.scrollHeight <= el.clientHeight + 1),
      selector + ' 桌面常规内容应完整显示')
  }
  await shot('desktop')
  await page.setViewportSize({ width: 1280, height: 600 })
  await scrollInside('.pj-stream-list')
  await page.setViewportSize({ width: 320, height: 568 })
  await scrollInside('.pj-works')
  await page.getByRole('button', { name: '创作概览', exact: true }).click()
  await scrollInside('.pj-insights')
  await page.locator('.pj-frame-card').last().focus()
  await fixed()
  await page.getByRole('button', { name: '近期作品', exact: true }).click()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.locator('.pj-focus-main').scrollIntoViewIfNeeded()
  await fixed()
  await shot('compact')
  await page.keyboard.press('/')
  await page.locator('.pj-search input:focus').waitFor()
  await scrollInside('.pj-results')
  const saved = await page.locator('.pj-results').evaluate(el => el.scrollTop)
  await page.locator('.pj-back-btn').click()
  await fixed()
  await page.locator('.pj-dir-toggle').click()
  await page.waitForFunction(y => document.querySelector('.pj-results')?.scrollTop === y, saved)
  await page.getByRole('button', { name: '列表视图' }).click()
  await page.locator('.pj-open').last().focus()
  await fixed()
}

async function scenario(theme, width, mode) {
  const page = await browser.newPage({ viewport: { width, height: 860 }, reducedMotion: 'reduce', serviceWorkers: 'block' })
  page.setDefaultTimeout(12_000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const projects = []
  if (mode === 'layout') {
    for (let i = 1; i <= 20; i++) {
      const id = 'p' + i
      projects.push({ id, name: (i === 3 ? '很长的项目名称'.repeat(6) : '城市漫游 ') + i,
        stage: 'draft', durationMs: 42_000, updatedAt: new Date(Date.now() - i * 60_000).toISOString(),
        counts: { storyboardSegments: 0, compositions: 0 }, rootPath: 'projects/' + id })
    }
  }
  const sessions = []
  const writes = []
  const projectKeys = []
  let readFailure = mode === 'read-error'
  let projectFailure = mode === 'retry'
  let sessionFailure = mode === 'retry' || mode === 'dismiss' || mode === 'lost-response'
  let retryReadFailed = false
  const shot = async name => {
    if (!output) return
    await page.evaluate(async () => {
      await document.fonts.ready
      await Promise.allSettled(document.getAnimations().filter(a => a.effect?.getTiming().iterations === 1
        && a.effect.getTiming().duration < 500).map(a => a.finished))
    })
    await page.screenshot({ path: resolve(output, theme + '-' + width + '-' + name + '.png') })
  }
  await page.addInitScript(({ theme, mode }) => {
    localStorage.setItem('fengmotion:settings', JSON.stringify({ theme, reduceMotion: true }))
    localStorage.setItem('fengmotion:engine-selection', JSON.stringify({ harness: 'codex', model: 'test' }))
    if (mode === 'read-error') sessionStorage.setItem('fm-projects-state-v1',
      JSON.stringify({ q: '旧项目', filter: 'rendered', scrollTop: 200 }))
  }, { theme, mode })
  await page.route('**/*', async route => {
    const req = route.request()
    const url = new URL(req.url())
    const reply = json => route.fulfill({ json })
    const fail = message => route.fulfill({ status: 503, json: { message } })
    if (url.pathname.startsWith('/api/')) {
      const path = url.pathname.slice(4)
      const post = req.method() === 'POST'
      if (post) writes.push(path)
      if (path === '/projects' && post) {
        projectKeys.push(req.headers()['idempotency-key'])
        if (projectFailure) return fail('工作区暂时不可用')
        const id = 'p' + (projects.length + 1)
        const project = { id, name: req.postDataJSON().name, stage: 'draft', durationMs: 0, updatedAt: now,
          counts: { storyboardSegments: 0, compositions: 0 }, rootPath: 'projects/' + id }
        projects.push(project)
        return reply(project)
      }
      if (path === '/projects') return readFailure ? fail('读取失败') : reply({ items: projects })
      const project = projects.find(p => path === '/projects/' + p.id)
      if (project && req.method() === 'DELETE') {
        assert.equal(url.searchParams.has('purge'), false)
        projects.splice(projects.indexOf(project), 1)
        return route.fulfill({ status: 204 })
      }
      if (project) return reply(project)
      if (path.endsWith('/chat-sessions')) {
        const projectId = path.split('/')[2]
        if (!post && mode === 'lost-response' && url.searchParams.get('limit') === '1' && !retryReadFailed) {
          retryReadFailed = true
          return fail('暂时无法确认已保存的会话')
        }
        if (!post) return reply({ items: sessions.filter(s => s.projectId === projectId) })
        if (sessionFailure && mode !== 'lost-response') return fail('对话服务暂时不可用')
        const session = { id: 'first', projectId, title: '未命名对话', createdAt: now, updatedAt: now, messageCount: 0 }
        sessions.push(session)
        if (sessionFailure) return route.abort()
        return reply(session)
      }
      if (path === '/harnesses') return reply({ items: [{ id: 'codex', name: 'Codex', kind: 'headless', status: 'available' }] })
      if (path.endsWith('/models')) return reply({ items: [{ id: 'test', label: '本地测试模型', isDefault: true }] })
      if (path === '/capabilities') return reply({ agent: { status: 'available' }, uploads: true })
      if (path.endsWith('/first')) return reply(sessions[0])
      if (path.endsWith('/scene')) return reply({ initialized: false, version: 0 })
      if (path.endsWith('/source/state')) return reply({ version: 0, status: 'empty' })
      if (path.endsWith('/timeline/tracks')) return reply({ tracks: [] })
      if (path.endsWith('/creation-jobs') || ['/local-documents', '/asset-folders', '/skills'].includes(path)) return reply([])
      return reply({ items: [] })
    }
    const file = resolve(dist, decodeURIComponent(url.pathname.slice(1)) || 'index.html')
    if (url.origin !== origin || !file.startsWith(dist + sep)) return route.abort()
    try { await route.fulfill({ path: file }) } catch { await route.abort() }
  })
  try {
    await page.goto(origin + '/?view=home')
    const go = page.locator('a[href="#conversation"]').first()
    await go.click()
    await page.mouse.move(1, 1)
    const button = name => page.getByRole('button', { name, exact: true })
    if (mode === 'layout') {
      await checkSingleScreen(page, shot)
      assert.deepEqual(writes, [])
      assert.deepEqual(errors, [])
      console.log('通过', theme, '单屏布局与局部滚动')
      return
    }
    if (readFailure) {
      await button('重试').waitFor()
      assert.equal(await page.locator('.pj-board').count(), 0)
      await shot('read-error')
      readFailure = false
      await button('重试').click()
    }
    await page.locator('.pj-board').waitFor()
    assert.equal(await page.locator('.pj-stream, .pj-focus, .pj-dir-toggle, .pj-state-shell').count(), 0)
    assert.ok(await page.locator('.pj-page').evaluate(el =>
      el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1))
    const start = await page.locator('.pj-create-btn').boundingBox()
    assert.ok(start && start.y + start.height <= page.viewportSize().height)
    await shot('home')
    await button('画幅与阶段').click()
    assert.deepEqual(await page.locator('.pj-dist-num').allTextContents(), ['0', '0', '0'])
    assert.equal(await page.locator('.pj-dist-seg').count(), 0)
    await button('创作光场').click()
    const input = page.getByRole('textbox', { name: '项目名称' })
    const create = page.locator('.pj-create-btn')
    await create.click()
    await input.waitFor()
    assert.equal(await input.inputValue(), '新项目 1')
    assert.ok(await input.evaluate(el => el.selectionStart === 0 && el.selectionEnd === el.value.length))
    await shot('new')
    await input.fill('  ')
    assert.ok(await button('创建并进入').isDisabled())
    await input.fill('...')
    assert.ok(await button('创建并进入').isDisabled())
    await page.keyboard.press('Escape')
    await input.waitFor({ state: 'hidden' })
    if (width >= 1024) {
      for (const selector of ['.hm-rail-compose', '.hm-rail-recent-add']) {
        await page.locator(selector).click()
        await button('取消').click()
      }
    }
    assert.deepEqual(writes, [], '浏览、取消和退出不能写入项目或会话')
    if (mode === 'read-error') {
      const saved = await page.evaluate(() => JSON.parse(sessionStorage.getItem('fm-projects-state-v1')))
      assert.equal(saved.q, '')
      assert.equal(saved.filter, 'all')
      assert.equal(saved.scrollTop, 0)
    } else {
      await create.click()
      if (projectFailure) {
        await input.fill(' 海岸短片 ')
        await input.evaluate(el => { el.form.requestSubmit(); el.form.requestSubmit() })
        await page.locator('#new-project-error').waitFor()
        assert.deepEqual(writes, ['/projects'])
        assert.equal((await input.inputValue()).trim(), '海岸短片')
        assert.equal(await input.isEditable(), true)
        projectFailure = false
      }
      await input.press('Enter')
      if (sessionFailure) {
        await button('重试进入').waitFor()
        assert.equal(await input.isEditable(), false)
        if (mode !== 'lost-response') {
          assert.equal(await page.evaluate(() => localStorage.getItem('fengmotion:active-session:v1')), null)
        }
        await shot('retry')
        sessionFailure = false
        if (mode === 'dismiss') {
          await button('稍后打开').click()
          await page.locator('.pj-dir-toggle').click()
          await create.click()
          assert.equal(await input.inputValue(), '新项目 2')
          await button('创建并进入').click()
        } else {
          await button('重试进入').click()
          if (mode === 'lost-response') {
            await button('重试进入').waitFor()
            assert.equal(retryReadFailed, true)
            assert.equal(sessions.length, 1, '回查失败时不应补建会话')
            await button('重试进入').click()
          }
        }
      }
      if (width <= 960) await button('打开对话').click()
      await page.locator('.fw-panel[data-session-id=first]').waitFor()
      assert.deepEqual(errors, [])
      assert.equal(sessions.length, 1)
      assert.equal(sessions[0].projectId, projects.at(-1).id)
      assert.equal(projects[0].name, mode === 'retry' ? '海岸短片' : '新项目 1')
      assert.equal(projects.length, mode === 'dismiss' ? 2 : 1)
      assert.ok(!writes.some(p => p.endsWith('/messages')))
      assert.equal(writes.filter(p => p.endsWith('/chat-sessions')).length, ['retry', 'dismiss'].includes(mode) ? 2 : 1)
      assert.ok(projectKeys.every(Boolean))
      assert.equal(new Set(projectKeys).size, projects.length, '同名重试复用建项请求，另建时使用新键')
      if (mode === 'retry') {
        await go.click()
        await page.mouse.move(1, 1)
        await page.locator('.pj-board[aria-busy="false"]').waitFor()
        await page.locator('.pj-focus').waitFor()
        await page.locator('.pj-stream').waitFor()
        await button('画幅与阶段').click()
        assert.deepEqual(await page.locator('.pj-dist-num').allTextContents(), ['0', '0', '1'])
        await button('创作光场').click()
        await shot('created')
        await page.reload()
        await page.locator('.pj-focus-title', { hasText: '海岸短片' }).waitFor()
        await page.locator('.pj-focus-main').click()
        await page.locator('.fw-panel[data-session-id=first]').waitFor()
        await page.goBack()
        await page.locator('.pj-board').waitFor()
        // 以前分享的带项目地址仍然直达对应的工作台。
        await page.goto(origin + '/?view=conversation&project=p1&session=first')
        await page.locator('.fw-panel[data-session-id=first]').waitFor()
        await go.click()
        await page.locator('.pj-dir-toggle').click()
        await page.getByRole('searchbox', { name: '搜索项目' }).fill('海岸')
        await button('更多操作：海岸短片').click()
        await page.getByRole('menuitem', { name: '归档（保留文件）' }).click()
        await page.locator('.pj-board').waitFor()
        assert.equal(projects.length, 0)
        assert.equal(await page.locator('.pj-focus, .pj-dir-toggle, .pj-state-shell').count(), 0)
        await create.click()
        assert.equal(await input.inputValue(), '新项目 1')
        await button('取消').click()
      }
    }
    assert.deepEqual(errors, [])
    console.log('通过', theme, width, mode, writes)
  } catch (error) {
    console.error({ theme, width, mode, writes, errors })
    await shot('unexpected')
    throw error
  } finally { await page.close() }
}

try {
  await scenario('light', 1280, 'layout')
  await scenario('light', 1500, 'retry')
  await scenario('dark', 1280, 'dismiss')
  await scenario('tactile', 960, 'success')
  await scenario('dark', 1200, 'lost-response')
  await scenario('light', 390, 'read-error')
} finally { await browser.close() }
