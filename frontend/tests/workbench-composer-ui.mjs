/** 工作台真实输入框与模型菜单。只模拟 API，不启动任何引擎。 */
import assert from 'node:assert/strict'
import { browser, errors, fixture, project, capture } from './workbench-fixture.mjs'

const native = ['standard', 'fast']
const models = {
  codex: [
    { id: 'gpt-5.5', label: 'GPT-5.5', isDefault: true, executionModes: native, reasoningEfforts: ['low', 'medium', 'high', 'xhigh'] },
    { id: 'gpt-5.4-mini', label: 'GPT-5.4 mini', executionModes: ['standard'] },
  ],
  claude: [
    { id: 'opus', label: 'Claude Opus', executionModes: [...native, 'ultracode'], reasoningEfforts: ['high', 'xhigh'] },
    { id: 'sonnet', label: 'Claude Sonnet', executionModes: ['standard'] },
  ],
}
const picker = '.wc-model-trigger'
const mode = value => '.wc-model-modes button[aria-pressed]' + (value ? ':text-is("' + value + '")' : '')
async function checkRow(page) {
  const bounds = await page.locator('.wc-toolbar').evaluate(el => [el, ...el.children].map(item => {
    const { left, right, width, top, height } = item.getBoundingClientRect()
    return { left, right, width, center: top + height / 2 }
  }))
  assert.equal(bounds.length, 8)
  assert.ok(bounds.slice(1).every((box, i) => box.left >= (i ? bounds[i].right : bounds[0].left) - 0.1 &&
    Math.abs(box.center - bounds[1].center) < 1 && box.width >= 24 && box.right <= bounds[0].right), JSON.stringify(bounds))
}

async function run(theme) {
  let compacted = false
  let files = 0
  const jobs = []
  const page = await fixture(theme, false, async ({ path, reply, request, route }) => {
    if (path === '/skills') await reply([{ id: 'travel', name: '旅行剪辑', enabled: true }])
    else if (path === '/harnesses') await reply({ items: Object.keys(models).map(id => ({
      id, name: id, kind: 'headless', status: 'available', capabilities: { readOnlyPlan: true },
    })) })
    else if (path.endsWith('/models')) await reply({ items: models[path.split('/')[2]] || [] })
    else if (path.endsWith('/artifacts')) {
      files++
      await reply({ rootPath: project.rootPath, items: ['src/Coast.tsx', 'public/sea.wav'].map(path => ({ path })) })
    } else if (path.endsWith('/context-usage')) {
      await reply({ hasSession: true, harness: new URL(request.url()).searchParams.get('harness') || 'codex',
        promptTokens: compacted ? 12800 : 39762, contextWindow: 128000, cacheReadTokens: 12000 })
    } else if (path.endsWith('/compact')) {
      assert.equal(request.postDataJSON().harness, 'codex')
      compacted = true
      await reply({ harness: 'codex', compacted: true, promptTokens: 12800, contextWindow: 128000 })
    } else if (path.endsWith('/messages') && request.method() === 'POST') {
      await reply({ ...request.postDataJSON(), id: 'first', sessionId: 'wave', role: 'user', createdAt: new Date().toISOString() })
    } else if (path.endsWith('/creation-jobs') && request.method() === 'POST') {
      jobs.push(request.postDataJSON())
      await route.fulfill({ status: 503, json: { message: '模拟停止' } })
    } else return false
    return true
  })
  const bar = page.locator('.open-workbench-resize')
  const shot = async name => {
    await page.waitForTimeout(250)
    await capture(page, theme + '-' + name)
  }
  const input = page.locator('textarea.composer-textarea')
  await page.locator('.fm-skill-picker').first().waitFor()
  if (!process.env.UI_BASELINE) {
    await page.locator(picker).waitFor()
    await shot('default')
    await checkRow(page)
  }
  await bar.press('End')
  await shot('wide')
  if (!process.env.UI_BASELINE && process.env.UI_SHOTS) {
    await page.locator('.wb-compose-box').screenshot({ path: process.env.UI_SHOTS + '/' + theme + '-toolbar.png' })
  }
  if (process.env.UI_BASELINE) { await page.close(); return }
  await page.locator(picker).waitFor()
  await checkRow(page)
  await input.fill('片头使用海浪声')
  await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
  await input.press('Shift+Enter')
  assert.ok((await input.inputValue()).includes('\n'))
  const trigger = page.locator(picker)
  const dialog = page.locator('.wc-model-dialog')
  const codex = dialog.getByRole('button', { name: 'Codex', exact: true })
  const slider = dialog.getByRole('slider', { name: '思考强度' })
  assert.equal(await page.evaluate(() => typeof window.__EmbeddedComposer), 'undefined')
  await trigger.click()
  await codex.waitFor()
  assert.equal(await dialog.getByRole('option').count(), 0)
  await page.waitForTimeout(300)
  const origin = await trigger.boundingBox()
  const popup = await dialog.boundingBox()
  assert.equal(popup.width, 264)
  assert.ok(Math.abs(popup.y + popup.height - origin.y - origin.height) <= 1, JSON.stringify({ origin, popup }))
  assert.ok(Math.abs(popup.x + popup.width - origin.x - origin.width) <= 1)
  await slider.press('Home')
  await slider.press('ArrowRight')
  assert.equal(await slider.getAttribute('aria-valuetext'), '低')
  const rail = await page.locator('.wc-reasoning-rail').boundingBox()
  await page.mouse.move(rail.x + rail.width * .25, rail.y + 15)
  await page.mouse.down()
  await page.mouse.move(rail.x + rail.width * .78, rail.y + 15, { steps: 7 })
  const effort = () => page.evaluate(() => JSON.parse(localStorage.getItem('fengmotion:engine-selection')).reasoningEffort)
  assert.equal(await effort(), 'low')
  await page.mouse.up()
  assert.equal(await effort(), 'high')
  assert.equal(await slider.getAttribute('aria-valuetext'), '高')
  await page.mouse.move(10, 30)
  await shot('codex')
  if (process.env.UI_SHOTS) {
    await dialog.screenshot({ path: process.env.UI_SHOTS + '/' + theme + '-menu.png' })
  }
  await page.locator(mode('快速')).click()
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  await page.locator(picker + ':focus').waitFor()
  await input.focus()
  await shot('fast')
  await trigger.click()
  await codex.press('ArrowRight')
  await page.getByRole('option', { name: /mini/ }).waitFor()
  await page.mouse.move(10, 30)
  await shot('models')
  if (process.env.UI_SHOTS) {
    await dialog.screenshot({ path: process.env.UI_SHOTS + '/' + theme + '-drawer.png' })
  }
  await page.getByRole('option', { name: /mini/ }).click()
  await dialog.waitFor({ state: 'detached' })
  await trigger.click()
  assert.equal(await page.locator(mode('快速')).count(), 0)
  assert.equal(await slider.count(), 0)
  await codex.click()
  await page.getByRole('option', { name: /GPT-5.5/ }).click()
  await trigger.click()
  assert.equal(await page.locator(mode('标准')).getAttribute('aria-pressed'), 'true')
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  await page.locator('.wc-plus').click()
  await shot('add')
  await page.keyboard.press('Escape')
  assert.equal(files, 0)
  await input.focus()
  await input.evaluate(node => node.setSelectionRange(4, 7))
  await page.locator('.wc-file-trigger').click()
  await page.locator('.wc-files-list button').first().waitFor()
  await shot('files')
  await page.getByRole('searchbox', { name: '搜索项目文件' }).fill('wav')
  assert.equal(await page.locator('.wc-files-list button').count(), 1)
  await page.locator('.wc-files-list button').click()
  assert.equal((await input.inputValue()).trim(), '片头使用「public/sea.wav」')
  await page.locator('.wc-files').waitFor({ state: 'detached' })
  await page.locator('.wc-text:focus').waitFor()
  await page.locator('.wc-permission').click()
  await shot('permissions')
  await page.getByRole('menuitem', { name: /规划（只读）/ }).click()
  await page.locator('.wc-input[data-ask]').waitFor()
  await page.locator('.wc-menu').waitFor({ state: 'detached' })
  await page.locator('.wc-usage').click()
  await shot('context')
  await page.locator('.wc-context').getByRole('button', { name: '压缩上下文', exact: true }).click()
  await page.locator('.wc-usage').filter({ hasText: '10%' }).waitFor()
  assert.equal(compacted, true)
  await page.keyboard.press('Escape')
  await page.locator('.wc-pop').waitFor({ state: 'detached' })
  await page.locator(picker).click()
  const claude = dialog.getByRole('button', { name: /Claude/ })
  await claude.click()
  await page.keyboard.press('Escape')
  await dialog.locator('[data-harness="claude"]:focus').waitFor()
  await claude.click()
  assert.equal(await page.locator(mode()).count(), 0)
  assert.ok((await page.locator(picker).textContent()).includes('GPT-5.5'))
  await page.getByRole('option', { name: /Opus/ }).click()
  await dialog.waitFor({ state: 'detached' })
  await trigger.click()
  await page.locator(mode('Ultracode')).waitFor()
  assert.equal(await page.locator(mode()).count(), 3)
  await page.getByRole('button', { name: '高', exact: true }).click()
  await page.locator(mode('Ultracode')).click()
  assert.equal(await slider.count(), 0)
  await shot('claude')
  await page.keyboard.press('Escape')
  await input.focus()
  await shot('ready')
  assert.equal(await input.evaluate(el => getComputedStyle(el).outlineStyle), 'none')
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('fengmotion:engine-selection')).executionMode), undefined)
  await bar.press('Home')
  await shot('minimum')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await trigger.click()
  await dialog.waitFor()
  await shot('minimum-menu')
  assert.equal(await dialog.evaluate(el => getComputedStyle(el).animationName), 'none')
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  await checkRow(page)
  const sent = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/creation-jobs'))
  await input.press('Enter')
  const body = (await sent).request().postDataJSON()
  assert.equal(body.harness, 'claude')
  assert.equal(body.outputMode, 'ask')
  assert.equal(body.permissionMode, 'plan')
  assert.equal(body.executionMode, 'ultracode')
  assert.equal(body.reasoningEffort, undefined)
  assert.equal(jobs.length, 1)
  await page.close()
}
async function recoverAndSend() {
  let skillsReady = false
  let filesReady = false
  const page = await fixture('light', false, async ({ path, reply, request, route }) => {
    if (path === '/skills') {
      if (!skillsReady) await route.fulfill({ status: 503, json: { message: '技能读取失败' } })
      else await reply([{ id: 'travel', name: '旅行剪辑', enabled: true }])
    } else if (path.endsWith('/artifacts')) {
      if (!filesReady) await route.fulfill({ status: 503, json: { message: '项目目录忙' } })
      else await reply({ rootPath: null, items: [] })
    } else if (path.endsWith('/models')) await reply({ items: models.codex })
    else if (path.endsWith('/messages') && request.method() === 'POST') {
      await reply({ ...request.postDataJSON(), id: 'first', sessionId: 'wave', role: 'user', createdAt: new Date().toISOString() })
    } else if (path.endsWith('/creation-jobs') && request.method() === 'POST') {
      await route.fulfill({ status: 503, json: { message: '本地测试' } })
    } else return false
    return true
  })
  const retry = page.getByRole('button', { name: '技能未读到，重试' })
  await retry.waitFor()
  await page.locator('.open-workbench-resize').press('Home')
  await page.waitForTimeout(250)
  await checkRow(page)
  await capture(page, 'light-skills-error')
  skillsReady = true
  await retry.click()
  await page.locator('.wc-toolbar .fm-skill-ic').waitFor()
  await page.locator('.wc-file-trigger').click()
  await page.locator('.wc-files [role=alert]').waitFor()
  await capture(page, 'light-files-error')
  filesReady = true
  await page.locator('.wc-files').getByRole('button', { name: '重试' }).click()
  await page.getByText('项目中暂无可列出的文件').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.wc-pop').waitFor({ state: 'detached' })
  await page.locator(picker).click()
  await page.locator(mode('快速')).click()
  await page.getByRole('button', { name: '高', exact: true }).click()
  await page.keyboard.press('Escape')
  await page.locator('.wc-text').fill('制作海边旅行短片')
  const sent = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/creation-jobs'))
  await page.locator('.wc-send').click()
  const body = (await sent).request().postDataJSON()
  assert.equal(body.harness, 'codex')
  assert.equal(body.outputMode, 'draft')
  assert.equal(body.executionMode, 'fast')
  assert.equal(body.reasoningEffort, 'high')
  await page.close()
}

try {
  if (!process.env.UI_BASELINE) await recoverAndSend()
  for (const theme of ['light', 'dark', 'tactile']) await run(theme)
  assert.deepEqual(errors, [])
  console.log('工作台输入框三主题回归通过')
} finally {
  if (errors.length) console.error(errors)
  await browser.close()
}
