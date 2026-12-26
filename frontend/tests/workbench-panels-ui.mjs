/** 生产构建的工作台分栏回归。所有接口均在 Chromium 本地拦截。 */
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium } = createRequire(import.meta.url)('playwright')
const root = resolve(process.env.UI_DIST || fileURLToPath(new URL('../dist', import.meta.url)))
const shots = process.env.UI_SHOTS
if (shots) await mkdir(shots, { recursive: true })
const origin = 'http://127.0.0.1:5173'
const now = new Date().toISOString()
const project = { id: 'coast', name: '海岸线的清晨 · 夏季旅行短片', stage: 'draft', durationMs: 0, updatedAt: now,
  counts: { storyboardSegments: 0, compositions: 0 }, rootPath: 'projects/coast' }
const session = { projectId: project.id, id: 'wave', title: '海浪声', createdAt: now, updatedAt: now, messageCount: 0 }
const errors = []
const browser = await chromium.launch()

async function fixture(theme, history = false) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 796 }, serviceWorkers: 'block' })
  page.setDefaultTimeout(15000)
  page.on('pageerror', error => errors.push(error.message))
  await page.addInitScript(t => {
    localStorage.setItem('fengmotion:settings', JSON.stringify({ theme: t, reduceMotion: false }))
    localStorage.setItem('fengmotion:workbench-nav-hidden', '0')
    localStorage.setItem('fengmotion:engine-selection', JSON.stringify({ harness: 'codex', model: 'coast' }))
  }, theme)
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (url.pathname.startsWith('/api/')) {
      const path = url.pathname.slice(4)
      const reply = json => route.fulfill({ json })
      if (path === '/projects') return reply({ items: [project] })
      if (path === '/projects/coast') return reply(project)
      if (path.endsWith('/chat-sessions')) return reply({ items: history ? [session, { ...session, id: 'rain' }] : [session] })
      if (path.endsWith('/wave')) return reply(session)
      if (history && path.endsWith('/messages')) return reply({ items: [{
        id: 'morning', role: 'user', text: '保留海浪声。', content: '保留海浪声。', createdAt: now, sessionId: session.id, projectId: project.id,
      }] })
      if (path === '/harnesses') return reply({ items: [{ id: 'codex', name: 'Codex', kind: 'headless', status: 'available' }] })
      if (path.endsWith('/models')) return reply({ items: [{ id: 'coast', label: '示例模型', isDefault: true }] })
      if (path === '/capabilities') return reply({ agent: { status: 'available' }, uploads: true })
      if (path.endsWith('/scene')) return reply({ projectId: project.id, initialized: false, version: 0, film: { width: 1920, height: 1080 } })
      if (path.endsWith('/source/state')) return reply({ projectId: project.id, version: 0, status: 'empty' })
      if (path.endsWith('/timeline/tracks')) return reply({ source: 'fixture', tracks: [] })
      if (path.endsWith('/creation-jobs') || ['/asset-folders', '/local-documents'].includes(path)) return reply([])
      return reply({ items: [] })
    }
    const file = resolve(root, decodeURIComponent(url.pathname.slice(1)) || 'index.html')
    if (!file.startsWith(root + sep) || url.origin !== origin) return route.abort()
    try { await route.fulfill({ path: file }) } catch { await route.abort() }
  })
  await page.goto(origin + '/?view=production&project=coast')
  await page.locator('.wb-compose-box').waitFor()
  await page.evaluate(() => document.fonts.ready)
  return page
}

const left = '.hm-divider'
const right = '.open-workbench-resize'
const capture = async (page, name) => {
  if (shots) await page.screenshot({ path: resolve(shots, name + '.png') })
}
const width = (page, selector) => page.locator(selector).evaluate(el => el.getBoundingClientRect().width)

async function expectWidths(page, nav, consoleWidth) {
  await page.waitForFunction(([a, b]) => document.querySelector('#hm-sidebar').clientWidth === a &&
    document.querySelector('.open-workbench-conversation').clientWidth === b, [nav, consoleWidth])
  for (const [selector, value] of [[left, nav], [right, consoleWidth]]) {
    assert.equal(await page.locator(selector).getAttribute('aria-valuenow'), String(value))
  }
}

async function drag(page, selector, dx, held) {
  const box = await page.locator(selector).boundingBox()
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + dx, y, { steps: 6 })
  if (held) await held()
  await page.mouse.up()
  await page.mouse.move(720, 20)
}

try {
  for (const theme of ['light', 'dark', 'tactile']) {
    const page = await fixture(theme)
    await expectWidths(page, 244, 307)
    await drag(page, left, 40)
    await expectWidths(page, 284, 307)
    await drag(page, left, -40)
    await expectWidths(page, 244, 307)
    await drag(page, right, 135)
    await expectWidths(page, 244, 216)
    await drag(page, left, -70)
    await expectWidths(page, 216, 216)
    assert.equal(await width(page, '.hm-rail-recent-item'), await width(page, '.wb-compose-box'))
    assert.equal(await width(page, '.fw-canvas'), 992)
    assert.equal(await page.locator('.wb-console-tab-text:visible').count(), 3)
    await capture(page, theme + '-minimum')
    for (const [bar, sign] of [[left, -1], [right, 1]]) {
      const divider = page.locator(bar)
      assert.equal(await divider.getAttribute('aria-valuemin'), '216')
      assert.equal(await width(page, bar), 10)
      await drag(page, bar, sign * 100, async () => {
        const path = await divider.locator('path').getAttribute('d')
        const offset = sign * (parseFloat(path.slice(1)) - 40)
        assert.ok(offset > 0 && offset <= 2.5, '越界手柄朝拖动方向偏移且不遮住侧栏内容')
        await expectWidths(page, 216, 216)
      })
      await expectWidths(page, 216, 216)
      await divider.press(sign < 0 ? 'ArrowRight' : 'ArrowLeft')
      await expectWidths(page, sign < 0 ? 232 : 216, sign > 0 ? 232 : 216)
      await divider.press('Home')
      await expectWidths(page, 216, 216)
      await drag(page, bar, -sign * 70, () => page.keyboard.press('Escape'))
      await expectWidths(page, 216, 216)
      await divider.evaluate(el => el.addEventListener('gotpointercapture', event => {
        el.releasePointerCapture(event.pointerId)
      }, { once: true }))
      await drag(page, bar, -sign * 48)
      await expectWidths(page, 216, 216)
      await divider.dblclick()
      await expectWidths(page, sign < 0 ? 244 : 216, sign > 0 ? 307 : 216)
      await drag(page, bar, sign * 135)
      await expectWidths(page, 216, 216)
    }
    await page.locator('.hm-rail-recent-item').hover()
    await page.getByRole('tooltip').filter({ hasText: project.name }).waitFor()
    await capture(page, theme + '-title')
    const example = page.getByRole('button', { name: '用示例' })
    await example.hover()
    await page.getByRole('tooltip').filter({ hasText: '编辑后再发送' }).waitFor()
    await page.getByRole('button', { name: '收起导航栏' }).click()
    await page.getByRole('button', { name: '收起控制台' }).click()
    await page.waitForFunction(() => document.querySelector('#hm-sidebar').clientWidth === 48)
    assert.equal(await width(page, '.wb-console-rail'), 48)
    assert.equal(await page.locator('.fm-panel-divider:visible').count(), 0)
    await page.getByRole('button', { name: '展开导航栏' }).click()
    await page.getByRole('button', { name: '展开控制台' }).click()
    await expectWidths(page, 216, 216)

    await page.emulateMedia({ reducedMotion: 'reduce' })
    for (const [bar, dx] of [[left, -90], [right, 90]]) {
      await drag(page, bar, dx, async () => {
        assert.equal(await page.locator(bar + ' path').getAttribute('d'), 'M40 50 Q40 80 40 110')
      })
    }
    await page.locator(right).press('End')
    await page.locator(left).press('End')
    await expectWidths(page, 360, 604)
    assert.equal(await width(page, '.fw-canvas'), 460)
    await page.locator(left).press('Home')
    await expectWidths(page, 216, 720)
    await page.setViewportSize({ width: 1023, height: 700 })
    await page.waitForFunction(() => document.querySelector('.open-workbench-conversation').clientWidth === 260)
    assert.equal(await page.locator('.fm-panel-divider:visible').count(), 0)
    await capture(page, theme + '-docked')
    await page.setViewportSize({ width: 960, height: 700 })
    await page.getByRole('button', { name: '显示控制台' }).click()
    await page.getByRole('dialog', { name: '工作台控制台' }).waitFor()
    assert.equal(await page.locator('.fm-panel-divider:visible').count(), 0)
    await capture(page, theme + '-drawer')
    await page.close()
    console.log('已通过', theme, '分栏拖动、键盘、收起、减弱动效与窄窗')
  }
  const page = await fixture('light', true)
  await page.locator('.wb-console-heading button').waitFor()
  await page.locator('.wb-console-session-select').waitFor()
  await page.locator(left).press('Home')
  await page.locator(right).press('Home')
  await expectWidths(page, 216, 216)
  assert.equal(await page.locator('.wb-console-tab-text:visible').count(), 0)
  assert.ok(await page.locator('.wb-console-tabs').evaluate(el => el.scrollWidth <= el.clientWidth))
  await capture(page, 'history')
  assert.deepEqual(errors, [])
  console.log('已通过 多会话与回合菜单共存')
} finally {
  await browser.close()
}
