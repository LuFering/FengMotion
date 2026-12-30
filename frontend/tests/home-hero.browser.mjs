/** 构建后执行 node tests/home-hero.browser.mjs。沿用隔离夹具，可用 UI_SHOTS 保存整窗分镜。 */
import assert from 'node:assert/strict'
import { browser, capture, errors, fixture } from './workbench-fixture.mjs'

const themes = process.env.UI_THEME ? [process.env.UI_THEME] : ['light', 'dark', 'tactile']
const widths = process.env.UI_WIDTH ? [Number(process.env.UI_WIDTH)] : [1440, 900]
const trigger = 'button.hf-brand-trigger'
const hero = '.hf-brandline .fm-home-hero'

// 每帧核对两个位置，用同一帧的状态判定交接，避免错过短暂的起跳与落地。
const phase = (page, value) => page.waitForFunction(value => {
  const row = document.querySelector('.hf-brandline')
  const island = document.querySelector('.fm-island')
  return row?.dataset.rescue === value && island && (value === 'ready' ? !island.dataset.hero : island.dataset.hero === value)
}, value)

async function ready(page) {
  await phase(page, 'ready')
  await page.evaluate(() => document.fonts.ready)
  await page.locator(trigger).waitFor()
  assert.equal(await page.locator('.fm-home-hero,.fm-hero-emblem').count(), 0)
  return page.evaluate(() => {
    const row = document.querySelector('.hf-brandline').getBoundingClientRect()
    const top = document.querySelector('.hf-composer').getBoundingClientRect().top
    return { x: row.x + row.width / 2, top, mark: document.querySelector('.hf-brand-trigger img').src }
  })
}

async function seated(page, initial, holding) {
  await phase(page, holding ? 'hold' : 'resident')
  const start = Date.now()
  await page.locator(hero + (holding ? '[data-pose="hold"] .eyt' : '[data-pose="rest"] .fm-robot-arrival .eyt')).waitFor()
  if (holding) {
    await page.locator(hero + ' .fm-hero-logo img').evaluate(img => img.decode())
    await page.locator(hero + ' .fm-cape-tail').waitFor()
    await page.locator(hero + ' .fm-hero-gloves').waitFor()
  } else {
    assert.equal(await page.locator('.fm-hero-cape,.fm-hero-gloves,.fm-hero-logo').count(), 0)
  }
  await page.locator('.fm-island .fm-hero-emblem').waitFor()
  assert.equal(await page.locator('.fm-home-hero').count(), 1)
  assert.equal(await page.locator('.fm-robot-escape-sign').count(), 0)
  const issues = await page.evaluate(({ initial, holding }) => {
    const rect = selector => document.querySelector(selector).getBoundingClientRect()
    const hero = rect('.hf-brandline .fm-home-hero')
    const island = rect('.fm-island')
    const trigger = rect('.fm-island-trigger')
    const top = rect('.hf-composer').top
    const mark = document.querySelector('.fm-home-hero .fm-hero-logo img')
    const issues = []
    if (Math.abs(hero.x + hero.width / 2 - initial.x) > 1 || hero.width < 56) issues.push('机器人未在原品牌行中央放大落位')
    if (hero.bottom > top || Math.abs(top - initial.top) > 1) issues.push('遮挡或挤动创作输入框')
    if (holding && (!mark?.naturalWidth || mark.src !== initial.mark || !mark.getBoundingClientRect().width)) issues.push('未找回原标志')
    if (!document.querySelector('.hf-brandstamp').inert) issues.push('旧字标仍可交互')
    if (Math.abs(island.x + island.width / 2 - innerWidth / 2) > 1) issues.push('灵动岛偏移')
    if (trigger.width !== 30 || trigger.height !== 30 || Math.abs(trigger.y + 15 - rect('.fm-titlebar').height / 2) > 1) issues.push('顶栏入口错位')
    if (document.documentElement.scrollWidth > innerWidth || document.querySelector('.hf-page').scrollWidth > rect('.hf-page').width + 1) issues.push('横向溢出')
    return issues
  }, { initial, holding })
  assert.deepEqual(issues, [])
  return start
}

async function gestures(page, picture) {
  await page.mouse.move(40, 400)
  await page.waitForFunction(() => window.__fmRobotIdle.play('camera'))
  const stage = '.fm-robot-stage[data-act]'
  await page.locator(hero + ' .fm-robot-stage[data-act="camera"] .fm-rp-camera').waitFor()
  assert.equal(await page.locator(stage).count(), 1)
  if (picture) {
    await page.waitForTimeout(1880)
    await picture('camera')
  }
  await page.evaluate(() => window.__fmRobotIdle.stop())
  await page.locator(stage).waitFor({ state: 'detached' })

  const hello = page.locator(hero + ' .fm-robot-hello')
  const see = selector => page.waitForFunction(css => !!document.querySelector(css), hero + ' .fm-robot-arrival' + selector)
  await hello.hover()
  await page.mouse.down()
  await see(' .eyt[data-expression="hearts"]')
  if (picture) {
    await page.waitForTimeout(210)
    await picture('hearts')
  }
  await page.mouse.up()
  await see('[data-gesture="greet"]')
  assert.equal(await page.locator('.fm-island-command').isVisible(), false, '长按不唤起全局 Bot')
  const box = await hello.boundingBox()
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + 98, box.y + 8, { steps: 8 })
  await see('[data-gesture="pull"]')
  await page.mouse.up()
  await see('[data-gesture="rebound"] .eyt[data-expression="dizzy"]')
  assert.equal(await page.locator('.fm-island-command').isVisible(), false, '拖拽不唤起全局 Bot')
}

async function verifyOffDuty(page) {
  const robot = page.locator(hero + ' .fm-robot-arrival')
  const command = page.getByLabel('给全局 Bot 下指令', { exact: true })
  await page.locator('.fm-island-trigger').click()
  await command.fill('切换到深色')
  await command.press('Enter')
  const allow = page.locator('.agent-approval').getByRole('button', { name: '本次允许', exact: true })
  await allow.waitFor()
  assert.equal(await robot.getAttribute('data-mood'), 'idle', '审批留在工位')
  await allow.click()
  await page.locator('html[data-theme="dark"]').waitFor()
  const undo = page.locator('.fm-toast[data-placement="bottom-right"]').getByRole('button', { name: '撤销', exact: true })
  await undo.waitFor()
  assert.equal(await robot.getAttribute('data-mood'), 'idle', '不在首页播报执行结果')
  await undo.click()
  await page.locator('html[data-theme="light"]').waitFor()
  assert.equal(await robot.getAttribute('data-mood'), 'idle', '撤销不改变离岗表情')
}

async function revisit(page) {
  await page.locator('#hm-sidebar a[aria-label^="我的创作"]').click()
  await page.locator('.hf-brandline').waitFor({ state: 'detached' })
  await page.locator('.fm-island:not([data-hero]) .fm-robot-body .eyt').waitFor()
  assert.equal(await page.locator('.fm-home-hero,.fm-hero-emblem').count(), 0)
  await page.locator('#hm-sidebar a[aria-label="首页"]').click()
  await ready(page)
  assert.equal(await page.locator(trigger).isEnabled(), true)
  assert.equal(await page.locator('.hf-wordmark').isVisible(), true)
  assert.equal(await page.locator('.hf-brandstamp').evaluate(el => el.inert), false)
}

async function check(theme, width, reduced) {
  const page = await fixture(theme)
  const name = theme + '-' + width + '-'
  const picture = stage => capture(page, name + stage)
  const storyboard = width === 1440 && theme === 'light' && process.env.UI_SHOTS
  try {
    page.setDefaultTimeout(8000)
    await page.setViewportSize({ width, height: 900 })
    if (reduced === 'system') await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto(new URL('/?view=home', page.url()).href)
    const initial = await ready(page)
    if (reduced === 'app') await page.evaluate(() => { document.documentElement.dataset.motion = 'reduce' })
    if (reduced) await page.locator('.fm-island[data-reduced="true"]').waitFor()
    else await picture('ready')
    if (reduced === 'app') await page.locator(trigger).press('Enter')
    else await page.locator(trigger).click()
    if (reduced) {
      assert.equal(await page.locator('.hf-brandline').getAttribute('data-rescue'), 'hold')
    } else {
      // 按实际阶段起点取样，截图耗时不累加到下一个阶段。
      for (const [stage, delay] of [['wipe', 330], ['notice', 260], ['flight', 480], ['land', 320]]) {
        await phase(page, stage)
        if (storyboard) {
          const start = Date.now()
          await page.waitForTimeout(delay)
          await picture(stage)
          if (stage === 'flight') {
            await page.waitForTimeout(Math.max(0, 860 - (Date.now() - start)))
            await picture('catch')
          }
        }
      }
    }
    const holdStart = await seated(page, initial, true)
    if (reduced) {
      assert.equal(await page.locator(hero).evaluate(el => el.getAnimations({ subtree: true }).length), 0)
    } else await picture('hold')
    await phase(page, reduced ? 'resident' : 'stow')
    assert.ok(Date.now() - holdStart >= 1800, '应保留约两秒持标停顿')
    if (storyboard) {
      await page.waitForTimeout(300)
      await picture('stow')
    }
    await seated(page, initial, false)
    if (reduced) assert.equal(await page.locator(hero).evaluate(el => el.getAnimations({ subtree: true }).length), 0)
    await picture(reduced || 'resident')
    if (!reduced) await gestures(page, storyboard ? picture : null)
    await page.locator(hero + ' .fm-robot-hello').click()
    await page.locator('.fm-island-command').waitFor()
    await page.keyboard.press('Escape')
    await page.locator('.fm-island-command').waitFor({ state: 'hidden' })
    await phase(page, 'resident')
    if (theme === 'light' && width === 1440) await verifyOffDuty(page)
    const prompt = page.locator('.hf-composer textarea')
    await prompt.click()
    await prompt.fill('先给海浪两秒钟。')
    assert.equal(await prompt.inputValue(), '先给海浪两秒钟。')
    await page.locator(hero + '[data-pose="rest"] .fm-robot-arrival .eyt').waitFor()
    await page.locator('.fm-island[data-hero="resident"] .fm-hero-emblem').waitFor()
    await revisit(page)
    // 回到首页无需重载即可再次触发。六组主题和宽度分别中断六个阶段。
    const interrupt = width === 900 ? { light: 'flight', dark: 'notice', tactile: 'wipe' }[theme] : { light: 'land', dark: 'hold', tactile: 'stow' }[theme]
    if (interrupt && !reduced) {
      await page.locator(trigger).click()
      await phase(page, interrupt)
      await revisit(page)
    }
    assert.deepEqual(errors, [])
    console.log(theme, width, reduced || 'rescue', 'OK')
  } finally {
    await page.close()
  }
}

try {
  for (const theme of themes) for (const width of widths) if (width !== 720) await check(theme, width)
  if (!process.env.UI_WIDTH || widths.includes(720)) {
    for (const setting of ['system', 'app']) await check(process.env.UI_THEME || 'tactile', 720, setting)
  }
} finally {
  await browser.close()
}
