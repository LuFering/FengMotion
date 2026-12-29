/** 构建后执行 node tests/robot-bot.browser.mjs。仅使用工作台隔离夹具，可用 UI_SHOTS 保存实拍。 */
import assert from 'node:assert/strict'
import { browser, capture, errors } from './workbench-fixture.mjs'
import { openStudio } from './support/bot-v3-fixture.mjs'

const themes = process.env.UI_THEME ? [process.env.UI_THEME] : ['light', 'dark', 'tactile']
const widths = process.env.UI_WIDTH ? [Number(process.env.UI_WIDTH)] : [1440, 900]

async function check(theme, width) {
  const { page, release } = await openStudio(theme)
  const pick = async name => {
    await page.locator('.fm-titlebar .agent-contact-trigger').click()
    await page.locator('.agent-contact-pop button[aria-pressed]').filter({ hasText: name }).click()
  }
  const see = selector => page.waitForFunction(css => !!document.querySelector(css), selector)
  const phase = value => see(`.fm-island[data-presence="${value}"]`)
  const play = act => page.evaluate(act => window.__fmRobotIdle.play(act), act)
  const picture = async name => {
    const issues = await page.evaluate(() => {
      const rect = selector => document.querySelector(selector).getBoundingClientRect()
      const island = rect('.fm-island')
      const trigger = rect('.fm-island-trigger')
      const bar = rect('.fm-titlebar')
      const issues = []
      if (Math.abs(island.x + island.width / 2 - innerWidth / 2) > 1) issues.push('灵动岛偏移')
      if (trigger.height !== 30 || trigger.width !== 30 || Math.abs(trigger.y + 15 - bar.height / 2) > 1) issues.push('按钮几何变化')
      if (rect('.agent-contact-trigger').right > island.left) issues.push('与搭档重叠')
      if (document.documentElement.scrollWidth > innerWidth) issues.push('横向溢出')
      if (document.querySelectorAll('.fm-robot-stage').length > 1) issues.push('道具重复')
      if (document.querySelector('.fm-robot-dock[data-kind="welcome"]')) {
        const dock = rect('.fm-robot-dock')
        if (dock.width !== 88 || dock.height !== 88 || dock.bottom > rect('.agent-hello h1').top) issues.push('欢迎页落点错位')
      }
      return issues
    })
    assert.deepEqual(issues, [], theme + '-' + width + '-' + name + ' ' + issues)
    await capture(page, theme + '-' + width + '-' + name)
  }
  try {
    page.setDefaultTimeout(8000)
    await page.setViewportSize({ width, height: 900 })
    await page.evaluate(() => document.fonts.ready)
    await page.locator('.fm-island[data-expanded="false"]').waitFor()
    await page.waitForTimeout(2500)
    await page.waitForFunction(() => window.__fmRobotIdle.play('groove'))
    await page.waitForTimeout(880)
    await picture('island')
    await page.locator('.fm-island-trigger').hover()
    await see('.fm-robot-body .eyt[data-expression="peek"]')
    assert.equal(await page.locator('.fm-robot-stage').count(), 0)
    await pick('全局 Bot')
    await phase('escaping')
    await see('.fm-robot-body .eyt[data-expression="panic"]')
    await picture('grip')
    await see('.fm-robot-body .eyt[data-expression="squeezed"]')
    await page.waitForTimeout(185)
    await picture('swirl')
    await phase('escaped')
    await page.locator('.fm-robot-arrival[data-landing="true"]').waitFor()
    await page.waitForTimeout(550)
    await picture('land')
    await page.locator('.fm-robot-arrival[data-landing="false"]').waitFor()
    assert.equal(await page.locator('.fm-robot-escape-sign').count(), 1)
    const hello = page.getByRole('button', { name: '和全局 Bot 打个招呼' })
    for (const name of ['bashful', 'starry', 'delighted', 'wink']) {
      await hello.click()
      await page.locator(`.fm-robot-arrival .eyt[data-expression="${name}"]`).waitFor()
    }
    if (width === 900) {
      const { x, y } = await hello.boundingBox()
      const center = () => page.mouse.move(x + 44, y + 44)
      await center()
      await page.mouse.down()
      await see('.fm-robot-arrival .eyt[data-expression="hearts"]')
      await page.waitForTimeout(210)
      await picture('hearts')
      await page.mouse.up()
      for (const distance of [32, 128]) {
        await center()
        await page.mouse.down()
        await page.mouse.move(x + 44 + distance, y + 12, { steps: 8 })
        await see('.fm-robot-arrival[data-gesture="pull"]')
        assert.equal(await play('camera'), false)
        await page.mouse.up()
        const face = distance < 84 ? 'delighted' : 'dizzy'
        await see(`.fm-robot-arrival[data-gesture="rebound"] .eyt[data-expression="${face}"]`)
        if (face === 'dizzy') {
          await page.waitForTimeout(300)
          await picture('rebound')
        }
      }
      await center()
      await page.mouse.down()
      await page.mouse.move(x + 135, y)
      await page.evaluate(() => window.dispatchEvent(new Event('blur')))
      await see('.fm-robot-arrival:not([data-gesture])')
      await page.mouse.up()
      await hello.press('Enter')
      await see('.fm-robot-arrival .eyt[data-expression="bashful"]')
      await hello.blur()
    }
    await page.mouse.move(40, 400)
    await page.waitForTimeout(1150)
    if (width === 900) {
      for (const [act, at] of [['camera', 4220], ['popcorn', 3900], ['film', 1800], ['sip', 2550]]) {
        assert.equal(await play(act), true)
        await page.waitForTimeout(at)
        await picture(act)
      }
    }
    const act = width === 1440 ? 'slate' : theme === 'light' ? 'plane' : theme === 'dark' ? 'catch' : 'piano'
    assert.equal(await play(act), true)
    await page.waitForTimeout(1390)
    await picture(act)
    const prompt = page.getByLabel('协作要求', { exact: true })
    await prompt.fill('这句不是有效指令')
    await see('.fm-robot-arrival[data-mood="listening"]')
    await prompt.press('Enter')
    await see('.fm-robot-arrival[data-mood="confused"] .fm-robot-puzzle')
    await page.waitForTimeout(460)
    await picture('confused')
    await prompt.fill('')
    await see('.fm-robot-arrival[data-mood="listening"]')
    await page.locator('.fm-island-trigger').click()
    await page.locator('.fm-island-command').waitFor()
    assert.equal(await page.locator('.fm-robot-stage').count(), 0)
    await page.keyboard.press('Escape')
    await page.locator('.fm-island-command').waitFor({ state: 'hidden' })
    await pick('小羽')
    await phase('returning')
    await phase('present')
    assert.equal(await page.locator('.fm-robot-dock').count(), 0)
    await pick('全局 Bot')
    await phase('escaping')
    if (width === 900) {
      await pick('小羽')
      await phase('present')
      await pick('全局 Bot')
      await phase('escaping')
    }
    await prompt.fill('指派素材整理')
    await prompt.press('Enter')
    const approval = page.locator('.agent-global .agent-approval')
    await approval.waitFor()
    await page.locator('.fm-robot-dock[data-kind="reply"] .eyt[data-expression="skeptical"]').waitFor()
    assert.equal(await page.locator('.fm-robot-flight').count(), 0)
    assert.equal(await play('doze'), false)
    await page.waitForTimeout(460)
    await picture('approval')
    await approval.getByRole('button', { name: '本次允许', exact: true }).click()
    await page.locator('.agent-answer').getByRole('button', { name: '撤销', exact: true }).waitFor()
    await page.locator('.fm-robot-arrival[data-mood="done"]').waitFor()
    await page.waitForTimeout(320)
    await picture('done')
    await page.locator('.agent-answer').getByRole('button', { name: '撤销', exact: true }).click()
    await see('.fm-robot-arrival[data-mood="undone"] .eyt[data-expression="wink"]')
    await prompt.fill('指派素材整理')
    await prompt.press('Enter')
    await approval.getByRole('button', { name: '拒绝', exact: true }).click()
    await see('.fm-robot-arrival[data-mood="rejected"] .eyt[data-expression="squint"]')
    await pick('小羽')
    await phase('present')
    await pick('全局 Bot')
    await phase('escaped')
    assert.equal(await page.locator('.fm-robot-dock[data-kind="reply"]').count(), 1)
    assert.equal(await page.locator('.fm-robot-stage,.fm-robot-flight').count(), 0)
    assert.deepEqual(errors, [])
    console.log(theme, width, 'OK')
  } finally {
    release()
    await page.close()
  }
}

async function reduced() {
  const { page, release } = await openStudio('tactile')
  const pick = async name => {
    await page.locator('.fm-titlebar .agent-contact-trigger').click()
    await page.locator('.agent-contact-pop button[aria-pressed]').filter({ hasText: name }).click()
  }
  try {
    await page.setViewportSize({ width: 720, height: 900 })
    await pick('全局 Bot')
    await page.locator('.fm-island[data-presence="escaping"]').waitFor()
    await page.emulateMedia({ reducedMotion: 'reduce' })
    for (const setting of ['system', 'app']) {
      if (setting === 'app') {
        await page.evaluate(() => { document.documentElement.dataset.motion = 'reduce' })
        await page.emulateMedia({ reducedMotion: 'no-preference' })
        await pick('全局 Bot')
      }
      await page.locator('.fm-robot-arrival[data-reduced="true"]').waitFor()
      assert.equal(await page.locator('.fm-robot-flight,.fm-robot-hello,.fm-robot-stage').count(), 0)
      assert.equal(await page.evaluate(() => window.__fmRobotIdle.play('slate')), false)
      assert.equal(await page.locator('.fm-robot-arrival').evaluate(el => el.getAnimations({ subtree: true }).length), 0)
      await capture(page, 'tactile-720-' + setting)
      await pick('小羽')
      await page.locator('.fm-island[data-presence="present"]').waitFor()
    }
    assert.deepEqual(errors, [])
    console.log('reduced motion OK')
  } finally {
    release()
    await page.close()
  }
}

try {
  for (const theme of themes) for (const width of widths) await check(theme, width)
  await reduced()
} finally { await browser.close() }
