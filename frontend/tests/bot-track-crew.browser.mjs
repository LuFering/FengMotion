/** 在构建后运行 node tests/bot-track-crew.browser.mjs。项目名册、任务流和写请求均在浏览器夹具中隔离。 */
import assert from 'node:assert/strict'
import { browser, capture, errors, project } from './workbench-fixture.mjs'
import { openStudio } from './support/bot-v3-fixture.mjs'

const button = (root, name) => root.getByRole('button', { name, exact: true })

async function checkTrack(theme, width) {
  const { page } = await openStudio(theme, process.env.UI_BASE)
  page.setDefaultTimeout(25000)
  await page.setViewportSize({ width, height: 900 })
  const posts = []
  await page.route('**/api/projects/coast/bot-tasks**', async route => {
    const request = route.request()
    if (request.method() !== 'POST') return route.fallback()
    const body = request.postDataJSON()
    const path = new URL(request.url()).pathname
    posts.push({ path, body })
    if (path.endsWith('/bindings')) {
      const roster = await page.evaluate(id => window.botTaskStreams.get(id).latest.roster, project.id)
      return route.fulfill({ json: { ...roster, bindings: [body] } })
    }
    return route.fulfill({ json: { ...body, projectId: project.id, requestId: 'request', sessionId: 'wave',
      taskId: 'trial', state: 'running', capability: 'subtitle.reflow.v1', updatedAt: project.updatedAt } })
  })
  const head = page.locator('.wb-tl-group[data-cat="text"] .wb-tl-group-label')
  const trigger = head.locator('[data-crew-track]')
  const panel = page.locator('.bt-crew-panel[data-state="open"]')
  const approval = page.locator('.agent-approval')
  const open = async () => {
    if (!await panel.isVisible()) {
      if (!await trigger.getAttribute('data-link')) await head.hover()
      await trigger.click()
    }
    await panel.waitFor()
  }
  const approve = async () => {
    await button(approval, '本次允许').click()
    await approval.waitFor({ state: 'hidden' })
  }
  await head.waitFor()
  const expand = button(head, '展开文字')
  if (await expand.isVisible()) await expand.click()
  const lane = page.locator('.wb-tl-group[data-cat="text"] .wb-tl-group-lane')
  const highlighted = () => lane.evaluate(el => getComputedStyle(el).outlineStyle === 'solid')
  assert.equal(await highlighted(), false)
  await open()
  const limit = panel.getByLabel('每行最多字数')
  const slider = panel.getByRole('slider', { name: '调整每行字数' })
  assert.equal(await highlighted(), true)
  await slider.press('Home')
  assert.equal(await limit.inputValue(), '2')
  const sample = panel.locator('.bt-caption-sample')
  assert.match(await sample.innerText(), /主字幕/)
  assert.equal(await sample.locator('em').innerText(), '幕')
  assert.match(await sample.innerText(), /超 1 字/)
  assert.equal(await sample.locator('[data-used]').count(), 2)
  await slider.press('ArrowRight')
  assert.equal(await limit.inputValue(), '3')
  assert.equal(await sample.locator('em').innerText(), '')
  await panel.getByLabel('选择轨道成员').click()
  await page.getByRole('menuitemradio', { name: /阿墨/ }).click()
  await page.locator('[role=menu]').waitFor({ state: 'detached' })
  assert.equal(await slider.count(), 0)
  assert.equal(await panel.getByLabel('原稿或要求').inputValue(), '主字幕')
  await panel.getByLabel('选择轨道成员').click()
  await page.getByRole('menuitemradio', { name: /小字/ }).click()
  await page.locator('[role=menu]').waitFor({ state: 'detached' })
  await button(panel, '委托选项').click()
  await panel.getByRole('tab', { name: '自动合入' }).click()
  const file = panel.getByLabel('字幕文件')
  const save = button(panel, '连接 Bot')
  assert.ok(await save.isDisabled())
  await file.fill('captions/../字幕.srt')
  assert.equal(await file.getAttribute('aria-invalid'), 'true')
  assert.ok(await save.isDisabled())
  await file.fill('captions/海岸.srt')
  await limit.fill('1.5')
  assert.ok(await save.isDisabled())
  await limit.fill('14')
  assert.equal(await slider.getAttribute('aria-valuenow'), '14')
  assert.equal(await sample.locator('.bt-caption-ticks i').count(), 14)
  assert.equal(await sample.locator('[data-used]').count(), 3)
  assert.equal(await button(panel, '试排并自动合入').count(), 0)
  assert.ok(await save.isEnabled())
  assert.match(await panel.innerText(), /试渲通过后自动合入/)
  assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth))
  assert.ok((await panel.boundingBox()).height < 330)
  await capture(page, 'track-' + theme + '-' + width + '-options')
  await save.click()
  await approval.waitFor()
  assert.match(await approval.innerText(), /自动合入.*海岸.srt.*14 字/)
  assert.equal(await button(approval, '此类开绿灯').count(), 0)
  assert.equal(posts.length, 0)
  await approve()
  await head.locator('[data-link="idle"]').waitFor()
  assert.equal(posts.length, 1)
  assert.ok(posts[0].path.endsWith('/bindings'))
  const binding = posts[0].body
  assert.equal(binding.track, 'captions/海岸.srt')
  assert.equal(binding.maxChars, 14)
  assert.equal(binding.mode, 'auto')
  await open()
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'hidden' })
  await open()
  await panel.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)))
  assert.equal(await panel.evaluate(el => document.activeElement === el), true)
  await slider.press('ArrowRight')
  assert.equal(await limit.inputValue(), '15')
  assert.ok(await button(panel, '保存规则').isEnabled())
  await button(panel, '恢复当前规则').click()
  assert.equal(await limit.inputValue(), '14')
  await button(panel, '试排并自动合入').click()
  await approval.waitFor()
  assert.match(await approval.innerText(), /海岸.srt.*14 字/)
  // 审批中名册收紧。旧委托即使获准也不能提交，下一次必须按最新规则发送。
  await page.evaluate(({ id, binding }) => {
    const channel = window.botTaskStreams.get(id)
    channel.emit({ items: [], roster: { ...channel.latest.roster, bindings: [{ ...binding, mode: 'advisory' }] } })
  }, { id: project.id, binding })
  await head.locator('[data-crew-track][aria-label*="只提建议"]').waitFor()
  await approve()
  await open()
  assert.equal(posts.length, 1)
  await button(panel, '只看建议').click()
  await approval.waitFor()
  assert.match(await approval.innerText(), /只提建议/)
  assert.equal(await button(approval, '此类开绿灯').count(), 0)
  await approval.evaluate(el => Promise.all(el.getAnimations({ subtree: true }).map(animation => animation.finished)))
  const left = await panel.boundingBox()
  const right = await approval.boundingBox()
  assert.ok(left.x + left.width + 8 <= right.x, '委托面板和右下审批卡碰撞')
  const play = await page.locator('.fw-transport-play').boundingBox()
  assert.ok(left.x + left.width <= play.x, '委托面板盖住播放按钮')
  await capture(page, 'track-' + theme + '-' + width + '-advisory')
  const sent = page.waitForResponse(response => response.url().endsWith('/bot-tasks') && response.request().method() === 'POST')
  await approve()
  await sent
  assert.equal(posts.length, 2)
  assert.equal(posts[1].body.selection.advisory, true)
  assert.equal(posts[1].body.trackId, binding.trackId)
  assert.equal(posts[1].body.maxChars, 14)
  if (await panel.isVisible()) await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'hidden' })
  assert.equal(await highlighted(), false)
  await page.close()
}

try {
  const themes = process.env.UI_THEME ? [process.env.UI_THEME] : ['light', 'dark', 'tactile']
  const widths = process.env.UI_WIDTH ? [Number(process.env.UI_WIDTH)] : [1440, 900, 720]
  for (const theme of themes) for (const width of widths) {
    try {
      await checkTrack(theme, width)
    } catch (error) {
      const page = browser.contexts().at(-1)?.pages().at(-1)
      if (page) await capture(page, 'track-' + theme + '-' + width + '-failure')
      throw error
    }
    console.log(theme, width, '轨头连接、审批变更与只提建议已通过')
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
