/** 在生产构建上检查跨页点名、模型作用域和审批后提交的 HTTP 参数。只用隔离接口。 */
import assert from 'node:assert/strict'
import { browser, errors } from './workbench-fixture.mjs'
import { openStudio } from './support/bot-v3-fixture.mjs'

const { page, release } = await openStudio('light')
page.setDefaultTimeout(20000)
const partners = page.locator('.fm-titlebar .agent-contact-trigger')
const space = page.locator('.agent-space')
const capsule = space.locator('.wc-model-trigger')
const menu = page.locator('.wc-model-dialog')
const approve = page.getByRole('button', { name: '本次允许', exact: true })
const choose = async name => {
  await partners.click()
  await page.locator('.agent-contact-pop button').filter({ hasText: name }).click()
  await space.locator('.agent-contact-title').filter({ hasText: name }).waitFor()
}
const model = async id => {
  await capsule.click()
  await menu.locator('[data-harness="codex"]').click()
  await menu.locator('[data-model-id="' + id + '"]').click()
  await menu.waitFor({ state: 'hidden' })
}
const post = suffix => page.waitForRequest(req => req.method() === 'POST' && req.url().endsWith(suffix))
const globalModel = () => page.evaluate(() => JSON.parse(localStorage.getItem('fengmotion:engine-selection')).model)

try {
  const sessions = '/api/projects/coast/chat-sessions'
  await page.route('**' + sessions, route => route.request().method() === 'POST'
    ? route.fulfill({ json: { id: 'guest', projectId: 'coast', title: '小羽' } }) : route.fallback())
  await page.route('**/guest/messages*', route => route.request().method() === 'POST'
    ? route.fulfill({ json: { id: 'question', sessionId: 'guest', role: 'user', text: '开场' } }) : route.fallback())
  await page.route('**/{creation-jobs,bot-tasks}', route => route.request().method() === 'POST'
    ? route.fulfill({ status: 422, json: { code: 'validation_error', message: '测试仅核对请求' } }) : route.fallback())
  await page.setViewportSize({ width: 1440, height: 900 })
  await choose('小羽')
  await partners.click()
  const selected = page.locator('.agent-contacts [aria-pressed=true]')
  await selected.filter({ hasText: '小羽' }).waitFor()
  assert.equal(await selected.evaluate(el => document.activeElement === el), true)
  await page.keyboard.press('Escape')
  await page.locator('.agent-contact-pop').waitFor({ state: 'hidden' })
  await model('storyboard')
  await capsule.click()
  await menu.locator('.wc-reasoning-stops button').last().click()
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'hidden' })
  await choose('阿墨')
  await capsule.filter({ hasText: '示例模型' }).waitFor()
  assert.equal(await globalModel(), 'gpt-5.5')
  await choose('小羽')
  await capsule.filter({ hasText: '分镜测试模型' }).waitFor()
  await space.getByLabel('项目任务', { exact: true }).fill('开场')
  await space.getByLabel('项目任务', { exact: true }).press('Enter')
  await approve.waitFor()
  assert.ok(await capsule.isDisabled())
  const job = post('/creation-jobs')
  await approve.click()
  const sent = (await job).postDataJSON()
  assert.equal(sent.harness, 'codex')
  assert.equal(sent.model, 'storyboard')
  assert.equal(sent.reasoningEffort, 'high')
  await choose('全局 Bot')
  await model('storyboard')
  assert.equal(await globalModel(), 'storyboard')
  await choose('阿墨')
  await capsule.filter({ hasText: '分镜测试模型' }).waitFor()
  await choose('析境')
  await page.setViewportSize({ width: 720, height: 800 })
  await space.locator('.bt-scout-composer').waitFor()
  const synced = page.waitForResponse(response => {
    if (!response.url().endsWith('/bot-members/sync') || !response.ok()) return false
    return response.request().postDataJSON().members.some(m => m.id === 'environment' && m.model === 'gpt-5.5')
  })
  await model('gpt-5.5')
  const scout = space.getByLabel('向析境提问')
  const send = space.getByRole('button', { name: '询问析境' })
  await scout.fill('核对海港入口')
  await send.click()
  const order = post('/bot-tasks')
  await approve.click()
  const task = (await order).postDataJSON()
  await synced
  assert.equal(task.botId, 'environment')
  assert.equal(task.model, 'gpt-5.5')
  assert.equal(task.scout.envId, 'harbor')
  assert.equal(await globalModel(), 'storyboard')
  // Windows 的原生按钮在右侧，检查两处折叠断点前后展开的灵动岛。
  await page.addInitScript(() => {
    window.fengmotion = {
      isDesktop: true,
      runtimeConfig: async () => ({ apiBaseUrl: location.origin + '/api', platform: 'windows' }),
      windowChrome: async () => ({
        platform: 'windows', leading: [], trailing: ['minimize', 'maximize', 'close'],
        state: { focused: true, fullscreen: false, maximized: true },
      }),
    }
  })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.reload()
  await page.locator('.fm-titlebar[data-platform=windows] .fm-island-trigger').click()
  await page.locator('.fm-island-command').waitFor()
  for (const width of [720, 900, 1101, 1140, 1141, 1300, 1301, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await page.waitForFunction(() => {
      const rect = selector => document.querySelector(selector)?.getBoundingClientRect()
      const island = rect('.fm-island')
      return island && rect('.agent-contact-trigger')?.right + 4 <= island.left
        && island.right + 4 <= rect('.fm-tb-trailing')?.left
    }, undefined, { timeout: 3000 })
  }
  assert.deepEqual(errors, [])
  console.log('搭档跨页点名、独立模型、强度、跟随全局、制作与勘景参数已通过')
} catch (e) {
  console.error(await space.innerText().catch(() => ''), errors)
  throw e
} finally {
  release()
  await browser.close()
}
