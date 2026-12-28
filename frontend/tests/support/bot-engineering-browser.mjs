import assert from 'node:assert/strict'
import { join } from 'node:path'
import { openBotPage } from './bot-browser.mjs'

/** 使用同一隔离项目及生产构建，核对待采用、展开指纹、采用结果和实际请求次数。 */
export async function adoptFromRole(origin, engine, task, output) {
  const { browser, page } = await openBotPage(origin, engine)
  const details = page.locator('.bt-dispatch .bt-flow-summary')
  const link = page.locator('.bt-studio-delivery .bt-crew-card').first()
  const adopt = page.locator('.bt-side').getByRole('button', { name: '采用到工作稿', exact: true })
  const posts = [], errors = []
  page.on('request', request => { if (request.method() === 'POST') posts.push(new URL(request.url()).pathname) })
  page.on('pageerror', error => errors.push(error.message))
  async function capture(scene) {
    const themes = new Set()
    for (let i = 0; i < 3; i++) {
      const theme = await page.locator('html').getAttribute('data-theme')
      themes.add(theme)
      for (const [width, height] of [[1440, 900], [820, 720]]) {
        await page.setViewportSize({ width, height })
        await page.evaluate(() => document.fonts.ready)
        await page.mouse.move(1, 1)
        await page.waitForTimeout(400)
        const panel = scene === 'dispatch' ? link : details
        assert(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1), scene + ' 横向溢出')
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        if (scene !== 'dispatch') assert.equal(await page.locator('.bt-convo').isVisible(), width > 960)
        if (scene === 'delivered' || scene === 'expanded') {
          assert(await adopt.evaluate(el => {
            const rect = el.getBoundingClientRect()
            const visible = el.closest('.bt-flow-summary').getBoundingClientRect()
            return rect.top >= visible.top && rect.bottom <= Math.min(visible.bottom, innerHeight)
          }), [scene, theme, width, '采用按钮被遮挡'].join(' '))
        }
        await page.screenshot({ path: join(output, [scene, theme, width].join('-') + '.png') })
        if (scene === 'delivered' && width === 1440) {
          const background = () => adopt.evaluate(el => getComputedStyle(el).backgroundColor)
          const normal = await background()
          await adopt.hover()
          await page.waitForTimeout(240)
          assert.equal(await background(), normal, '悬停保留主按钮底色及文字对比度')
          await page.screenshot({ path: join(output, 'hover-' + theme + '.png') })
        }
      }
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.locator('.fm-tb-theme-btn').click()
      await page.waitForFunction(previous => document.documentElement.dataset.theme !== previous, theme)
    }
    assert.deepEqual(themes, new Set(['light', 'dark', 'tactile']))
    console.log('已核对三主题宽窄窗', scene)
  }
  try {
    await page.goto(origin + '/?view=bots')
    await link.filter({ hasText: '待应用' }).waitFor()
    assert((await link.innerText()).includes(task.summary))
    assert.match(await link.innerText(), /工作台派遣/)
    await capture('dispatch')
    await link.locator('.bt-delivery-info').click()
    await adopt.waitFor()
    await capture('delivered')
    await details.locator('summary').click()
    assert((await details.innerText()).includes(task.candidateHash))
    await capture('expanded')
    await adopt.click()
    await details.locator('.bt-flow-state').filter({ hasText: '已应用到工作稿' }).waitFor()
    assert.equal(await adopt.count(), 0)
    assert.doesNotMatch(await details.innerText(), /候选副本|候选配置/)
    if (await details.locator('details[open]').count()) await details.locator('summary').click()
    await capture('applied')
    const path = '/api/projects/' + task.projectId + '/bot-tasks/' + task.taskId + '/apply'
    assert.equal(posts.filter(url => url === path).length, 1)
    assert.deepEqual(errors, [])
  } catch (error) {
    await page.screenshot({ path: join(output, 'failure.png') }).catch(() => {})
    throw error
  } finally {
    await browser.close()
  }
}
