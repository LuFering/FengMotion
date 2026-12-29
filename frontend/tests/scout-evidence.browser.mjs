/** 用 Chromium 采集隔离页面的真实元素位置，再验证析境的只读查看和草稿引用。 */
import assert from 'node:assert/strict'
import { browser, capture, errors } from './workbench-fixture.mjs'
import { openStudio } from './support/bot-v3-fixture.mjs'

const source = await browser.newPage({ viewport: { width: 900, height: 540 } })
const shots = [], controls = []
for (const label of ['查看全部', '查看收藏']) {
  await source.setContent(`<html lang="zh"><style>
    body { margin: 64px; font: 24px system-ui; background: Canvas; color: CanvasText }
    button { font: inherit; border: 1px solid; border-radius: 8px; padding: 10px 18px }
    h1 { margin: 88px 0 24px; font-size: 54px }
    </style><body>COAST　 /　 海港取景<h1>${shots.length ? '我的收藏' : '海岸图集'}</h1>
    <button>${label}</button></body></html>`)
  const { x, y, width: w, height: h } = await source.locator('button').boundingBox()
  controls.push({ name: label, role: 'button', rect: { x, y, w, h } })
  shots.push(await source.screenshot())
}
await source.close()
const liveCaptures = ['海岸图集', '我的收藏'].map((label, i) => ({
  label, id: 'capture' + i, domPath: 'records/dom-' + i + '.json', imageStaticPath: i + '.png',
  width: 900, height: 540, nodeCount: 2, theme: 'light',
}))
const item = { id: 'harbor', name: '海港取景', fileCount: 2, displaySource: '授权页面', liveCaptures,
  capabilities: { factIndex: true }, warnings: [], assets: [], designTokens: [], includePaths: [] }
const alternate = { ...item, id: 'inlet', name: '另一环境', liveCaptures: [], capabilities: {} }
const interactions = { authority: 'fact', envId: item.id, states: liveCaptures.map((shot, i) => ({
  ...shot, from: i ? 'capture0' : undefined, controls: [controls[i]], actions: i ? [{ action: 'click', name: '查看全部' }] : [],
})) }
try {
  for (const theme of ['light', 'dark', 'tactile']) {
    const { page, release, writes } = await openStudio(theme, process.env.UI_BASE)
    page.setDefaultTimeout(18000)
    await page.route('**/coast/environments', route => route.fulfill({ json: { items: [item, alternate] } }))
    await page.route('**/harbor/facts', route => route.fulfill({ json: { interactions } }))
    await page.route('**/harbor/captures/*', route => route.fulfill({
      body: shots[Number(route.request().url().at(-1))], contentType: 'image/png',
    }))
    await page.locator('.fm-titlebar .agent-contact-trigger').click()
    await page.locator('.agent-contact-pop button').filter({ hasText: '析境' }).click()
    const panel = page.locator('.bt-scout-desk .bt-scout-evidence')
    const picture = panel.locator('.bt-scout-picture:enabled')
    const input = page.getByLabel('向析境提问')
    await input.fill('核对按钮')
    for (const width of [1440, 900, 720]) {
      await page.setViewportSize({ width, height: 900 })
      await panel.getByRole('tab', { name: '上一步' }).click()
      await panel.locator('.bt-scout-picture img[alt=海岸图集]').waitFor()
      await panel.getByRole('tab', { name: '当前' }).click()
      const box = await picture.boundingBox()
      const { x, y, w, h } = controls[1].rect
      await picture.click({ position: { x: box.width * (x + w / 2) / 900, y: box.height * (y + h / 2) / 540 } })
      const marker = await panel.locator('.bt-scout-marker').boundingBox()
      assert.ok(Math.abs(marker.width - box.width * w / 900) < 1)
      assert.equal(await panel.evaluate(el => el.scrollWidth > el.clientWidth + 1), false)
      await page.mouse.move(4, 4)
      await page.waitForTimeout(280)
      await capture(page, theme + '-' + width + '-scout')
    }
    for (let i = 0; i < 2; i++) {
      await panel.getByRole('button', { name: '引用元素' }).click()
      assert.match(await input.inputValue(), /^核对按钮\n参考「海港取景」.*我的收藏.*查看收藏/)
    }
    assert.equal((await input.inputValue()).split('\n').length, 2)
    assert.equal(writes.filter(path => path.endsWith('/bot-tasks')).length, 0)
    await panel.locator('.bt-scout-strip button').first().click()
    assert.equal(await panel.getByRole('tab').count(), 0)
    assert.equal(await panel.locator('.bt-scout-marker').count(), 0)
    const quoted = await input.inputValue()
    const choose = async name => {
      await page.getByRole('button', { name: /当前授权环境/ }).click()
      await page.getByRole('menuitemradio', { name, exact: true }).click()
    }
    await choose('另一环境')
    assert.equal(await input.inputValue(), '')
    await input.fill('核对另一环境')
    await choose('海港取景')
    assert.equal(await input.inputValue(), quoted)
    await choose('另一环境')
    assert.equal(await input.inputValue(), '核对另一环境')
    await page.getByRole('button', { name: '询问析境' }).click()
    const approval = page.locator('.agent-approval')
    await approval.waitFor()
    assert.match(await approval.innerText(), /另一环境/)
    assert.doesNotMatch(await approval.innerText(), /我的收藏/)
    await approval.getByRole('button', { name: '拒绝', exact: true }).click()
    await approval.waitFor({ state: 'hidden' })
    assert.equal(await input.inputValue(), '核对另一环境')
    assert.equal(writes.filter(path => path.endsWith('/bot-tasks')).length, 0)
    assert.deepEqual(errors, [])
    release()
    await page.close()
    console.log(theme, '已通过析境定位与引用')
  }
} finally { await browser.close() }
