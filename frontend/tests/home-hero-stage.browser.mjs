// 先构建 dist，再用 Playwright Chromium 运行。设置 UI_SHOTS 可保留分帧截图。
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import { chromium } from 'playwright'
import { HERO_CYCLES, heroTimeline } from '../src/features/home/model/heroTimeline.ts'

const dist = resolve(import.meta.dirname, '../dist')
const shots = process.env.UI_SHOTS
if (shots) await mkdir(shots, { recursive: true })
const origin = 'http://127.0.0.1:5173'
const browser = await chromium.launch()
const errors = []
const wide = { width: 1440, height: 880 }

async function open() {
  const page = await browser.newPage({ viewport: wide, locale: 'zh-CN' })
  page.setDefaultTimeout(8000)
  page.on('pageerror', err => errors.push(err.message))
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()) })
  const start = new Date('2026-01-01T00:00:00Z')
  await page.clock.install({ time: start })
  await page.clock.pauseAt(new Date(+start + 1000))
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.pathname.startsWith('/api/')) {
      const json = url.pathname === '/api/bot-members' ? { revision: 1, members: [] }
        : url.pathname.endsWith('/local-documents') || url.pathname.endsWith('/creation-jobs') ? []
        : url.pathname === '/api/harnesses' ? { items: [{ id: 'dsh-sdk', name: 'DSH', kind: 'sdk', status: 'available' }] }
        : { items: [] }
      return route.fulfill({ json })
    }
    const path = resolve(dist, decodeURIComponent(url.pathname.slice(1)) || 'index.html')
    if (url.origin !== origin || !path.startsWith(dist + sep)) return route.abort()
    return route.fulfill({ path })
  })
  await page.goto(origin + '/?view=home')
  await phase(page, 'text')
  await page.evaluate(() => document.fonts.ready)
  return page
}

const phase = (page, value) => page.locator(`.hf-stage[data-phase="${value}"]`).waitFor()
const wake = page => page.mouse.move(860, 180)
const capture = async (page, name) => {
  const overflow = await page.locator('html, .hf-page, .hf-stage, .hf-toolbar, .hf-composer, .hf-starter')
    .evaluateAll(nodes => nodes.filter(n => n.scrollWidth > n.clientWidth + 1).map(n => n.className))
  assert.deepEqual(overflow, [], name)
  if (shots) await page.screenshot({ path: resolve(shots, name + '.png') })
}

// Playwright 时钟只控制轮播定时器。逐帧定位 Chromium 自身的 CSS 动画，不改 DOM 或阶段状态。
async function sample(page, ms) {
  return page.locator('.hf-panel-text').evaluate((panel, ms) => {
    for (const animation of panel.getAnimations({ subtree: true })) {
      animation.pause()
      animation.currentTime = ms
    }
    const css = selector => getComputedStyle(panel.querySelector(selector))
    const chars = selector => Array.from(panel.querySelectorAll(selector), el => Number(getComputedStyle(el).opacity))
    return {
      first: chars('.hf-l1 .hf-char'), second: chars('.hf-l2 .hf-char'),
      sweep: parseFloat(css('.hf-curve').strokeDashoffset), mark: parseFloat(css('.hf-under').strokeDashoffset),
      seal: Number(css('.hf-seal').opacity), lead: Number(css('.hf-lead').opacity),
      panel: Number(getComputedStyle(panel).opacity),
    }
  }, ms)
}

async function geometry(page) {
  await page.waitForFunction(() => {
    const rect = selector => document.querySelector(selector).getBoundingClientRect()
    const title = rect('.hf-title')
    const kw = rect('.hf-kw')
    const path = selector => {
      const line = document.querySelector(selector)
      const length = line.getTotalLength()
      return [line.getPointAtLength(0), line.getPointAtLength(length)]
    }
    const [a, b] = path('.hf-under')
    const [c, d] = path('.hf-curve')
    const first = rect('.hf-l1')
    const next = rect('.hf-run')
    return Math.abs(title.left + a.x - kw.left) < 1 && Math.abs(title.left + b.x - kw.right) < 1 &&
      title.top + a.y >= kw.bottom && title.top + b.y >= kw.bottom &&
      Math.abs(title.left + c.x - first.right - 4) < 1 && Math.abs(title.left + d.x - next.left + 8) < 1 &&
      Math.abs(title.top + c.y - first.top - first.height * .62) < 1 &&
      Math.abs(title.top + d.y - next.top - next.height * .62) < 1
  })
  return page.locator('.hf-ink path').evaluateAll(paths => paths.map(p => p.getAttribute('d')))
}

async function writing(page, copy, label) {
  const t = heroTimeline(copy)
  const frame = async (ms, name) => {
    const state = await sample(page, ms)
    await capture(page, label + '-' + name)
    return state
  }
  assert.equal(await page.locator('.hf-l1').textContent(), copy.l1)
  const beginning = await frame(0, '0-start')
  assert.ok(beginning.sweep >= 1 && beginning.mark >= 1 && !beginning.seal && !beginning.lead)
  const a = await frame(255, '1-first')
  assert.ok(a.first[0] > .8 && !a.first.at(-1) && a.sweep >= 1 && a.panel === 1)
  assert.ok((await sample(page, t.curve.start - 1)).sweep >= 1)
  const before = await geometry(page)
  const b = await frame(t.curve.start + t.curve.duration / 2, '2-curve')
  assert.ok(b.first.every(x => x === 1) && b.sweep > 0 && b.sweep < 1 && !b.second[0])
  if (label === 'light') {
    // 正在绘制时换尺寸，几何改变但进度不倒退。未开画的下划线始终不可见。
    await page.setViewportSize({ width: 1250, height: 760 })
    assert.notDeepEqual(await geometry(page), before)
    const offsets = await page.locator('.hf-ink path').evaluateAll(paths =>
      paths.map(p => parseFloat(getComputedStyle(p).strokeDashoffset)))
    assert.deepEqual(offsets, [b.sweep, b.mark])
    await capture(page, 'resize-during-sweep')
    await page.setViewportSize(wide)
  }
  const bridge = await sample(page, t.second[0].start)
  assert.ok(bridge.sweep >= .15 && bridge.sweep <= .25, JSON.stringify(bridge))
  const c = await frame(t.second[0].start + 275, '3-second')
  assert.ok(c.sweep === 0 && c.second[0] > .9 && !c.second.at(-1) && c.mark >= 1)
  const d = await frame(t.under.start + 135, '4-under')
  assert.ok(d.second.every(x => x === 1) && d.mark > 0 && d.mark < 1 && !d.seal && !d.lead)
  const e = await frame(t.lead.start + 60, '5-sign')
  assert.ok(e.seal > e.lead && e.lead > 0)
  const f = await frame(t.lead.end + 1, '6-rest')
  assert.ok(!f.sweep && !f.mark && f.seal === .85 && f.lead === 1)
  assert.deepEqual(await geometry(page), before)
  return t.textMs
}

async function changeLayout(page, label) {
  const width = async () => (await page.locator('.hf-stage').boundingBox()).width
  const original = await width()
  const settled = async name => {
    await geometry(page)
    assert.deepEqual(await page.locator('.hf-ink path').evaluateAll(lines =>
      lines.map(line => parseFloat(getComputedStyle(line).strokeDashoffset))), [0, 0])
    await capture(page, label + '-' + name)
  }
  for (const name of ['closed', 'open']) {
    await page.keyboard.press('Control+b')
    await page.waitForTimeout(380)
    await settled(name)
    if (name === 'closed') assert.ok(await width() > original)
    else assert.equal(await width(), original)
  }
  for (const [width, height, theme] of [[1200, 760, 'dark'], [390, 560, 'tactile'], [1440, 880, 'light']]) {
    await page.setViewportSize({ width, height })
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme }, theme)
    await page.locator('.hf-stage').scrollIntoViewIfNeeded()
    await settled(theme + '-' + width)
  }
}

async function transition(page, selector, name) {
  const panel = page.locator(selector)
  await panel.evaluate(el => {
    const [animation] = el.getAnimations()
    animation.pause()
    animation.currentTime = animation.effect.getTiming().duration / 2
  })
  const opacity = await panel.evaluate(el => Number(getComputedStyle(el).opacity))
  assert.ok(opacity > 0 && opacity < 1)
  await capture(page, name)
  await panel.evaluate(el => el.getAnimations()[0].play())
}

async function rotate(page, i) {
  const copy = HERO_CYCLES[i]
  const label = ['light', 'dark', 'tactile'][i]
  await page.evaluate(theme => { document.documentElement.dataset.theme = theme }, label)
  const duration = await writing(page, copy, label)
  if (i === 1) await changeLayout(page, label)
  await page.evaluate(theme => { document.documentElement.dataset.theme = theme }, label)
  await wake(page)
  await page.clock.fastForward(duration)
  await phase(page, 'textOut')
  const text = page.locator('.hf-panel-text')
  const video = page.locator('.hf-video-panel')
  assert.ok(await video.isHidden())
  await transition(page, '.hf-panel-text', label + '-7-text-out')
  await phase(page, 'video')
  assert.ok(await text.isHidden())
  await transition(page, '.hf-video-panel', label + '-8-video-in')
  await page.waitForFunction(() => document.querySelector('.hf-reel').currentTime > .5)
  const movie = await page.locator('.hf-reel').evaluate(el =>
    [el.duration, el.videoWidth, el.getAnimations()[0].effect.getTiming().duration])
  assert.deepEqual(movie, [copy.durationSec, 1280, copy.durationSec * 1000])
  await capture(page, label + '-9-video')
  if (i === 1) {
    await page.setViewportSize({ width: 1024, height: 680 })
    const frame = await page.locator('.hf-reel-frame').boundingBox()
    const media = await page.locator('.hf-media').boundingBox()
    assert.ok(frame.y >= media.y + media.height)
    await capture(page, label + '-compact-video')
    await page.setViewportSize(wide)
  }
  const remaining = copy.durationSec * 1000 - 1000
  await page.clock.fastForward(1000)
  await wake(page)
  if (i === 1) {
    await page.clock.fastForward(12000)
    await page.locator('.hf-stage[data-paused]').waitFor()
    assert.ok(await page.locator('.hf-reel').evaluate(v => v.paused && v.getAnimations()[0].playState === 'paused'))
    await wake(page)
    await page.locator('.hf-stage:not([data-paused])').waitFor()
    await page.clock.fastForward(remaining - 12000)
  } else {
    await page.clock.fastForward(remaining)
  }
  await phase(page, 'videoOut')
  assert.ok(await text.isHidden())
  await transition(page, '.hf-video-panel', label + '-10-video-out')
  await phase(page, 'text')
  assert.equal(await page.locator('.hf-reel').count(), 0)
  assert.equal(await page.locator('.hf-l1').textContent(), HERO_CYCLES[(i + 1) % HERO_CYCLES.length].l1)
  await capture(page, label + '-11-next')
  console.log(label, '书写、落款、转场和视频', movie[0], 's')
}

async function interruptions(page) {
  const inactive = async flag => {
    await page.evaluate(flag => {
      if (flag) document.documentElement.dataset.windowInactive = 'true'
      else delete document.documentElement.dataset.windowInactive
      window.dispatchEvent(new Event('fm-window-activity'))
    }, flag)
    await page.locator(flag ? '.hf-stage[data-paused]' : '.hf-stage:not([data-paused])').waitFor()
  }
  // 在退场的首个动画帧触发与主窗口相同的失焦信号，不依赖自动化进程的响应时间。
  const loseFocusOnExit = () => page.evaluate(() => {
    const stage = document.querySelector('.hf-stage')
    function pause(event) {
      if (event.animationName !== 'hf-stage-out') return
      stage.removeEventListener('animationstart', pause)
      document.documentElement.dataset.windowInactive = 'true'
      window.dispatchEvent(new Event('fm-window-activity'))
    }
    stage.addEventListener('animationstart', pause)
  })
  const hold = heroTimeline(HERO_CYCLES[0]).textMs
  await wake(page)
  await loseFocusOnExit()
  await page.clock.fastForward(hold)
  await page.locator('.hf-stage[data-paused][data-phase="textOut"]').waitFor()
  await page.clock.fastForward(20000)
  await page.waitForTimeout(450)
  await phase(page, 'textOut')
  assert.ok(await page.locator('.hf-video-panel').isHidden())
  await inactive(false)
  await phase(page, 'video')
  await page.waitForFunction(() => document.querySelector('.hf-reel').currentTime > .1)
  await page.clock.fastForward(3500)
  await inactive(true)
  await page.waitForFunction(() => document.querySelector('.hf-reel').paused)
  await page.clock.fastForward(20000)
  await inactive(false)
  await loseFocusOnExit()
  await page.clock.fastForward(5500)
  await page.locator('.hf-stage[data-paused][data-phase="videoOut"]').waitFor()
  await page.waitForTimeout(450)
  await phase(page, 'videoOut')
  await inactive(false)
  await phase(page, 'text')
  assert.equal(await page.locator('.hf-l1').textContent(), HERO_CYCLES[1].l1)
  console.log('失焦暂停、按剩余时间续播及两次退场恢复通过')

  for (const mode of ['app', 'system']) {
    if (mode === 'app') {
      await page.evaluate(() => { document.documentElement.dataset.motion = 'reduce' })
    } else {
      await page.clock.fastForward(heroTimeline(HERO_CYCLES[1]).textMs)
      await phase(page, 'video')
      await page.emulateMedia({ reducedMotion: 'reduce' })
    }
    await page.locator('.hf-page[data-static][data-ready]').waitFor()
    await page.clock.fastForward(8000)
    await phase(page, 'text')
    assert.equal(await page.locator('.hf-reel').count(), 0)
    assert.equal(await page.locator('.hf-stage').evaluate(el => el.getAnimations({ subtree: true }).length), 0)
    const state = await sample(page, 0)
    assert.ok([...state.first, ...state.second, state.lead, state.panel].every(x => x === 1))
    assert.ok(!state.sweep && !state.mark && state.seal === .85)
    await geometry(page)
    await capture(page, 'reduced-' + mode)
    await wake(page)
    await page.evaluate(() => { delete document.documentElement.dataset.motion })
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.locator('.hf-stage:not([data-paused])').waitFor()
  }
  console.log('应用与系统减弱动效切换通过')
}

try {
  const page = await open()
  // 先定住短转场再取帧，避免繁忙的测试机错过整个 360ms 窗口。
  const freeze = await page.addStyleTag({ content: '.hf-stage .hf-panel { animation-play-state: paused !important; }' })
  for (let i = 0; i < HERO_CYCLES.length; i++) await rotate(page, i)
  await freeze.evaluate(el => el.remove())
  await interruptions(page)
  assert.equal(await page.locator('.hf-reel-controls').count(), 0)
  assert.deepEqual(errors, [])
  console.log('舞台分帧通过，console error / page error / 横向溢出均为 0')
} finally {
  await browser.close()
}
