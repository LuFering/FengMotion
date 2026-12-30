// 构建后运行。用真实 Chromium 装载 dist，只有桌面 IPC 与 API 使用受控夹具。
import assert from 'node:assert/strict'
import { mkdtemp, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { chromium } from 'playwright'

const dist = resolve(import.meta.dirname, '../dist')
const shots = process.env.UI_SHOTS || await mkdtemp(join(tmpdir(), 'fm-launch-'))
await mkdir(shots, { recursive: true })
const origin = 'http://127.0.0.1:5173'
const runtimeHost = 'http://127.0.0.1:41999'
const browser = await chromium.launch({ headless: true, args: ['--disable-gpu'] })
const errors = []
const capture = (page, name) => page.screenshot({ path: join(shots, name + '.png') })
const wide = { width: 1440, height: 900 }
const compact = { width: 1024, height: 680 }
console.log('截图目录', shots)

async function open({ theme = 'light', viewport = wide, motion = 'normal', delayed = false, failure = false, replay = false, clock = false } = {}) {
  const page = await browser.newPage({ viewport, reducedMotion: motion === 'system' ? 'reduce' : 'no-preference', locale: 'zh-CN' })
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()) })
  if (clock) {
    const start = new Date('2026-01-01T00:00:00Z')
    await page.clock.install({ time: start })
    await page.clock.pauseAt(new Date(start.getTime() + 1000))
  }
  let calls = 0
  await page.addInitScript(({ theme, motion, delayed, failure, replay, runtimeHost }) => {
    localStorage.setItem('fengmotion:settings', JSON.stringify({ theme, reduceMotion: motion === 'app' }))
    if (replay) localStorage.setItem('fengmotion:api-config:v1', JSON.stringify({ baseUrl: runtimeHost + '/api' }))
    if (replay) return
    const config = { apiBaseUrl: runtimeHost + '/api', startupFailed: failure }
    const runtime = delayed ? new Promise(resolve => { window.connect = () => resolve(config) }) : Promise.resolve(config)
    window.fengmotion = {
      isDesktop: true, runtimeConfig: () => runtime,
      quitStartup: () => { window.quit = true },
      restartStartup: () => { window.restart = true },
    }
  }, { theme, motion, delayed, failure, replay, runtimeHost })
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (url.pathname.startsWith('/api/')) {
      calls++
      if (url.origin !== runtimeHost) errors.push('请求端口错误 ' + url.origin)
      const path = url.pathname.slice(4)
      const json = path === '/bot-members' ? { revision: 1, members: [] }
        : path === '/local-documents' || path.endsWith('/creation-jobs') ? []
        : path === '/harnesses' ? { items: [{ id: 'dsh-sdk', name: 'DSH', kind: 'sdk', status: 'available' }] }
        : path === '/capabilities' ? { agent: { status: 'available' } } : { items: [] }
      return route.fulfill({ json, headers: { 'Access-Control-Allow-Origin': origin } })
    }
    const file = resolve(dist, decodeURIComponent(url.pathname.slice(1)) || 'index.html')
    if (url.origin !== origin || !file.startsWith(dist + sep)) return route.abort()
    await route.fulfill({ path: file })
  })
  await page.goto(origin + (replay ? '/?intro=1&view=home' : '/'))
  await page.locator('.fm-launch').waitFor({ state: 'attached' })
  assert.equal(await page.locator('html').getAttribute('data-theme'), theme)
  return { page, calls: () => calls }
}

async function checkHome(page) {
  await page.locator('.fm-launch').waitFor({ state: 'detached' })
  assert.equal(await page.locator('#root').evaluate(el => el.inert), false)
  const input = page.locator('#pane-home textarea').first()
  await input.fill('一场春雨')
  assert.equal(await input.inputValue(), '一场春雨')
  const robot = page.locator('.fm-titlebar .fm-island-trigger')
  await robot.click()
  assert.equal(await robot.getAttribute('aria-expanded'), 'true')
}

async function startFlight(page, holdProjects = false) {
  const isProjects = item => new URL(item.url()).pathname === '/api/projects'
  const response = page.waitForResponse(isProjects)
  if (holdProjects) {
    // 端口已交付但首页数据还没回来，此时不能退出等待态或放行快捷键。
    const gate = Promise.withResolvers()
    await page.route('**/api/projects*', async route => {
      await gate.promise
      await route.fallback()
    })
    await Promise.all([page.waitForRequest(isProjects), page.evaluate(() => window.connect())])
    await page.clock.runFor(80)
    assert.equal(await page.locator('.fm-launch-status').textContent(), '正在准备创作空间…')
    assert.ok(await page.locator('#root').evaluate(el => el.inert))
    await page.keyboard.press('Escape')
    assert.equal(await page.locator('.fm-launch[data-phase="wait"]').count(), 1)
    gate.resolve()
  } else {
    await page.evaluate(() => window.connect())
  }
  await response
  await page.locator('#pane-home textarea').first().waitFor({ state: 'attached' })
  const flying = page.locator('.fm-launch[data-phase="fly"]')
  for (let i = 0; i < 40 && !await flying.count(); i++) await page.clock.runFor(16)
  assert.equal(await flying.count(), 1)
}

async function sequence(theme, viewport) {
  const { page, calls } = await open({ theme, viewport, delayed: true, clock: true })
  const label = theme + '-' + viewport.width
  // Playwright 时钟控制 JS 时间，CSS 动画用浏览器自身的时间轴逐帧取样。
  const frame = async (ms, name) => {
    await page.evaluate(ms => {
      const launch = document.querySelector('.fm-launch')
      for (const a of launch.getAnimations({ subtree: true })) {
        if (launch.dataset.phase === 'fly' && !a.effect.target.matches('.fm-launch-frame, .fm-launch-word, .fm-launch-skip')) continue
        a.pause()
        a.currentTime = ms
      }
    }, ms)
    await capture(page, label + '-' + name)
  }
  await page.clock.runFor(64)
  await page.evaluate(() => document.fonts.ready)
  await frame(310, '1-compose')
  await frame(1090, '1-mark')
  const frameBox = await page.locator('.fm-launch-frame').boundingBox()
  assert.ok(Math.abs(frameBox.x + frameBox.width / 2 - viewport.width / 2) < .1)
  assert.ok(Math.abs(frameBox.y + frameBox.height / 2 - viewport.height / 2) < .1)
  await frame(1460, '2-fold')
  await frame(2090, '2-awake')
  const head = await page.locator('.fm-launch-bot').boundingBox()
  assert.ok(Math.abs(head.width - Math.min(viewport.height * .18, 148)) < .1)
  assert.ok(Math.abs(head.x + head.width / 2 - viewport.width / 2) < .1)
  assert.ok(Math.abs(head.y + head.height / 2 - viewport.height / 2) < .1)
  await page.clock.fastForward(2300)
  await page.locator('.fm-launch[data-phase="wait"]').waitFor({ state: 'attached' })
  assert.equal(calls(), 0)
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('.fm-launch').count(), 1)
  await capture(page, label + '-2-wait')
  await startFlight(page)
  assert.ok(calls() > 0)
  await page.clock.fastForward(415)
  await frame(420, '3-fly')
  await page.clock.fastForward(470)
  await frame(900, '4-dock')
  const delta = await page.evaluate(() => {
    const get = selector => document.querySelector(selector).getBoundingClientRect()
    const a = get('.fm-launch-bot .fm-island-core')
    const b = get('.fm-titlebar .fm-island-core .fm-island-trigger')
    return Math.max(...['x', 'y', 'width', 'height'].map(key => Math.abs(a[key] - b[key])))
  })
  assert.ok(delta < .1, '落位偏差 ' + delta)
  await page.clock.fastForward(300)
  await capture(page, label + '-4-reveal')
  await page.clock.fastForward(400)
  await page.clock.resume()
  await capture(page, label + '-4-home')
  await checkHome(page)
  console.log(label, '落位偏差', delta, 'px')
  await page.close()
}

try {
  for (const theme of ['light', 'dark', 'tactile']) {
    for (const viewport of [wide, compact]) await sequence(theme, viewport)
  }
  for (const motion of ['system', 'app']) {
    const { page } = await open({ motion, delayed: true })
    assert.equal(await page.locator('.fm-launch-mark').count(), 0)
    await page.evaluate(() => window.connect())
    await checkHome(page)
    await page.close()
  }
  for (const replay of [false, true]) {
    const { page } = await open({ replay })
    await page.locator('.fm-launch-skip').waitFor()
    if (replay) await page.locator('.fm-launch-skip').click()
    else await page.keyboard.press('Escape')
    await page.locator('.fm-launch').waitFor({ state: 'detached', timeout: 1000 })
    await page.reload()
    await page.locator('#pane-home textarea').first().waitFor()
    assert.equal(await page.locator('.fm-launch-mark').count(), 0)
    await page.locator('.fm-launch').waitFor({ state: 'detached' })
    await page.close()
  }
  const { page: resize } = await open({ theme: 'dark', clock: true, delayed: true })
  await resize.clock.fastForward(8200)
  await resize.getByRole('button', { name: '退出 FengMotion' }).waitFor({ state: 'attached' })
  await startFlight(resize, true)
  await resize.clock.fastForward(420)
  await resize.setViewportSize(compact)
  await resize.clock.fastForward(480)
  assert.equal(await resize.evaluate(() => {
    const box = el => document.querySelector(el).getBoundingClientRect()
    const a = box('.fm-launch-bot .fm-island-core')
    const b = box('.fm-titlebar .fm-island-core')
    return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
  }), true)
  await resize.evaluate(() => { document.documentElement.dataset.motion = 'reduce' })
  await resize.locator('.fm-launch[data-phase="finish"]').waitFor({ state: 'attached' })
  await resize.clock.resume()
  await checkHome(resize)
  await resize.close()
  const { page, calls } = await open({ failure: true })
  await page.locator('.fm-launch[data-phase="failed"]').waitFor()
  await capture(page, 'startup-failure')
  assert.equal(calls(), 0)
  await page.getByRole('button', { name: '重新启动' }).click()
  await page.getByRole('button', { name: '退出 FengMotion' }).click()
  assert.equal(await page.evaluate(() => window.quit && window.restart), true)
  await page.close()
  assert.deepEqual(errors, [])
  console.log('启动、交接、跳过、重载、减弱动效、错误恢复通过，0 console error / 0 page error')
} finally {
  if (errors.length) console.error(errors)
  await browser.close()
}
