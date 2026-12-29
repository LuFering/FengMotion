/** 三域专员逐项操作。沿用真实页面，隔离项目和素材 API，避免触发写回。 */
import assert from 'node:assert/strict'
import { browser, capture, errors, project } from './workbench-fixture.mjs'
import { openStudio } from './support/bot-v3-fixture.mjs'

const items = ['海岸晨光', '潮汐', '海岸晨光备份', '潮汐备份'].map((name, index) => ({
  id: 'a' + index, projectId: project.id, name: name + '.jpg', mediaType: 'image', mimeType: 'image/jpeg', sizeBytes: 102400,
  contentHash: index % 2 ? 'tides' : 'shore', sourceType: 'imported', processingStatus: 'ready', availability: 'enabled',
  licenseStatus: index % 2 ? 'unknown' : 'allowed', tags: ['海岸'], refs: [], reviewStatus: 'none', demo: true,
  createdAt: project.updatedAt, updatedAt: project.updatedAt, etag: '1',
  thumbnailUrl: './frames/film/s0' + (index % 2 + 1) + '.jpg',
}))
const segments = [100, 1250, 2800, 3550].map((startMs, index) => ({
  id: 'fragment' + index, videoId: 'opening', index, startMs, endMs: startMs + 340, durationMs: 340, status: 'pending',
  tags: [], observation: index % 2 ? '特写' : '', inference: '', suggestion: index === 2 ? '仿照留白' : '', analysis: {}, extraAnalysis: {},
}))

async function check(theme, width) {
  const { page, release } = await openStudio(theme, process.env.UI_BASE)
  const panel = page.locator('.library-agent-panel')
  const approval = page.locator('.agent-approval')
  const command = page.locator('.fm-island-command')
  const trigger = page.locator('.fm-island-trigger')
  const button = (root, name) => root.getByRole('button', { name, exact: true })
  const allow = () => button(approval, '本次允许').click()
  const shot = async domain => {
    await page.mouse.move(1, 1)
    await page.waitForTimeout(300)
    assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth))
    await capture(page, theme + '-' + width + '-specialist-' + domain)
  }
  const inspect = async (domain, title, label) => {
    if (!await command.isVisible()) await trigger.click()
    const input = command.getByLabel('给全局 Bot 下指令', { exact: true })
    await input.fill('打开' + title)
    await input.press('Enter')
    const specialist = page.locator('[data-specialist="' + domain + '"]:visible')
    await specialist.waitFor()
    if (await command.isVisible()) await trigger.click()
    if (domain === 'assets') await page.locator('.mya-card').first().waitFor()
    await specialist.click()
    await button(panel, label).click()
    await button(panel, '重新检查').waitFor()
  }
  try {
    page.setDefaultTimeout(12000)
    await page.setViewportSize({ width, height: 900 })
    await page.route(/\/api\/assets\?/, route => route.fulfill({ json: { items, total: items.length, nextCursor: null } }))
    await page.route(/\/api\/reference-videos\?/, route => route.fulfill({ json: { items: [{
      id: 'opening', title: '开场节奏', durationMs: 4000, segmentCount: segments.length, fileUrl: null, thumbnailUrl: null, demo: true,
      status: 'pending', tags: [], createdAt: project.updatedAt,
    }] } }))
    await page.route(/\/api\/reference-segments\?/, route => route.fulfill({ json: { items: segments } }))
    await inspect('assets', '素材库', '检查素材')
    await shot('assets')
    await panel.getByRole('button', { name: /选出内容指纹重复 · 第 2 组/ }).click()
    await approval.waitFor()
    assert.equal(await page.locator('.mya-card[data-picked]').count(), 0)
    await allow()
    await page.waitForFunction(() => document.querySelectorAll('.mya-card[data-picked]').length === 2)
    for (const selected of await page.locator('.mya-card[data-picked]').allInnerTexts()) assert.match(selected, /潮汐/)
    await button(page.locator('.fm-toast'), '撤销').click()
    await page.locator('.mya-card[data-picked]').first().waitFor({ state: 'hidden' })
    await inspect('reference', '参考片库', '检查标注')
    await button(panel, '再看 1 项').click()
    await panel.getByText('片段 4 · 缺少借鉴建议', { exact: true }).waitFor()
    await shot('reference')
    await panel.getByRole('button', { name: /定位开场节奏 · 片段 4/ }).click()
    await approval.getByText(/3\.55/).first().waitFor()
    await allow()
    await page.locator('.rfc-panel').waitFor()
    assert.match(await page.locator('.rfc-time').innerText(), /0:03\.6/)
    await inspect('workflow', '工作流', '检查流程')
    await shot('workflow')
    await button(panel, '定位下游「交付」').click()
    await allow()
    await page.locator('.wfe .react-flow__node.selected[data-id=delivery]').waitFor()
    console.log(theme, width, '通过')
  } catch (error) {
    console.error((await page.locator('body').innerText()).slice(-900))
    throw error
  } finally {
    release()
    await page.close()
  }
}

try {
  const themes = process.env.UI_THEME ? [process.env.UI_THEME] : ['light', 'dark', 'tactile']
  const widths = process.env.UI_WIDTH ? [Number(process.env.UI_WIDTH)] : [1440, 900]
  for (const theme of themes) for (const width of widths) await check(theme, width)
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
