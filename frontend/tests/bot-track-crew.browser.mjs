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
      await head.hover()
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
  await open()
  await button(panel, '委托选项').click()
  await panel.getByLabel('采用方式').click()
  await page.getByRole('menuitemradio', { name: '指定字幕自动合入' }).click()
  const file = panel.getByLabel('字幕文件')
  const save = button(panel, '连接 Bot')
  assert.ok(await save.isDisabled())
  await file.fill('captions/../字幕.srt')
  assert.equal(await file.getAttribute('aria-invalid'), 'true')
  assert.ok(await save.isDisabled())
  await file.fill('captions/海岸.srt')
  const limit = panel.getByLabel('每行最多字数')
  await limit.fill('1.5')
  assert.ok(await save.isDisabled())
  await limit.fill('14')
  assert.ok(await button(panel, '试排并自动合入').isDisabled())
  assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth))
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
  await capture(page, 'track-' + theme + '-' + width + '-advisory')
  const sent = page.waitForResponse(response => response.url().endsWith('/bot-tasks') && response.request().method() === 'POST')
  await approve()
  await sent
  assert.equal(posts.length, 2)
  assert.equal(posts[1].body.selection.advisory, true)
  assert.equal(posts[1].body.trackId, binding.trackId)
  assert.equal(posts[1].body.maxChars, 14)
  await page.close()
}

try {
  for (const theme of ['light', 'dark', 'tactile']) for (const width of [1440, 900, 720]) {
    await checkTrack(theme, width)
    console.log(theme, width, '轨头连接、审批变更与只提建议已通过')
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
