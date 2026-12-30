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
  const leave = () => page.mouse.move(1, 1)
  const highlighted = async (selector, expected) => {
    await page.waitForFunction(({ selector, count }) => document.querySelectorAll(selector + '[data-agent-preview]').length === count,
      { selector, count: expected.length })
    assert.deepEqual(await page.locator(selector + '[data-agent-preview]').evaluateAll(nodes => nodes.map(node => node.dataset.agentObject)), expected)
  }
  const reverse = async (object, result) => {
    await object.hover()
    await result.and(panel.locator('[data-active]')).waitFor()
    await leave()
    await result.and(panel.locator('[data-active]')).waitFor({ state: 'hidden' })
  }
  const shot = async domain => {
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
    assert.ok(await panel.evaluate(el => el.parentElement.hasAttribute('data-agent-strip')))
    await leave()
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
    const second = panel.getByRole('button', { name: /选出内容指纹重复 · 第 2 组/ })
    await reverse(page.locator('.mya-card[data-agent-object=a3]'), second)
    await second.hover()
    await highlighted('.mya-card', ['a1', 'a3'])
    assert.equal(await page.locator('.mya-card[data-picked]').count(), 0)
    assert.match(await panel.locator('.library-agent-summary').innerText(), /选出 2 项/)
    await shot('assets')
    await leave()
    await highlighted('.mya-card', [])
    await panel.getByRole('button', { name: /查看内容指纹重复 · 第 2 组的素材「潮汐备份/ }).focus()
    await highlighted('.mya-card', ['a3'])
    await page.keyboard.press('Escape')
    await panel.waitFor({ state: 'hidden' })
    await highlighted('.mya-card', [])
    await page.locator('[data-specialist="assets"]:visible').click()
    await second.click()
    await approval.waitFor()
    await highlighted('.mya-card', [])
    assert.equal(await page.locator('.mya-card[data-picked]').count(), 0)
    await allow()
    await page.waitForFunction(() => document.querySelectorAll('.mya-card[data-picked]').length === 2)
    for (const selected of await page.locator('.mya-card[data-picked]').allInnerTexts()) assert.match(selected, /潮汐/)
    await button(page.locator('.fm-toast'), '撤销').click()
    await page.locator('.mya-card[data-picked]').first().waitFor({ state: 'hidden' })
    await inspect('reference', '参考片库', '检查标注')
    const last = panel.getByRole('button', { name: /定位开场节奏 · 片段 4.*缺少借鉴建议/ })
    assert.equal(await panel.locator('.library-agent-ruler > i').count(), 4)
    const search = page.getByLabel('搜索参考片', { exact: true })
    await search.fill('特写')
    await last.waitFor({ state: 'hidden' })
    await button(panel, '检查标注').click()
    await last.waitFor()
    assert.equal(await panel.locator('.library-agent-ruler > i').count(), 2)
    await search.fill('')
    await button(panel, '检查标注').click()
    await reverse(page.locator('.rf-seg[data-agent-object=fragment3]'), last)
    await last.focus()
    await highlighted('.rf-seg', ['fragment3'])
    await highlighted('.library-agent-ruler > i', ['fragment3'])
    assert.equal(await page.locator('.rfc-panel:visible').count(), 0)
    assert.match(await panel.locator('.library-agent-summary').innerText(), /3\.55.*缺少借鉴建议/)
    await shot('reference')
    await page.keyboard.press('Shift+Tab')
    await highlighted('.rf-seg', ['fragment2'])
    await last.click()
    await highlighted('.rf-seg', [])
    await approval.getByText(/3\.55/).first().waitFor()
    await allow()
    await page.locator('.rfc-panel').waitFor()
    assert.match(await page.locator('.rfc-time').innerText(), /0:03\.6/)
    await inspect('workflow', '工作流', '检查流程')
    const delivery = button(panel, '定位下游「交付」')
    const selected = page.locator('.flow-node[aria-pressed=true]')
    const original = await selected.getAttribute('data-agent-object')
    await reverse(page.locator('.flow-node[data-agent-object=delivery]'), delivery)
    await delivery.hover()
    await highlighted('.flow-node', ['delivery'])
    const links = page.locator('.flow-plot g[data-agent-preview]')
    assert.equal(await links.count(), await page.locator('.flow-plot g:is([data-agent-from=delivery], [data-agent-to=delivery])').count())
    assert.ok(await links.count() > 0)
    assert.equal(await selected.getAttribute('data-agent-object'), original)
    await shot('workflow')
    await leave()
    await highlighted('.flow-node', [])
    assert.equal(await page.locator('.flow-plot g[data-agent-preview]').count(), 0)
    await delivery.click()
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
