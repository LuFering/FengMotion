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
    <button>${label}</button> <button>创建相册</button> <button>分享</button> <button>管理收藏</button></body></html>`)
  controls.push(await source.locator('button').evaluateAll(buttons => buttons.map(button => {
    const { x, y, width: w, height: h } = button.getBoundingClientRect()
    return { name: button.innerText, role: 'button', rect: { x, y, w, h } }
  })))
  shots.push(await source.screenshot())
}
await source.close()
const liveCaptures = ['海岸图集', '我的收藏'].map((label, i) => ({
  label, id: 'capture' + i, domPath: 'records/dom-' + i + '.json', imageStaticPath: i + '.png',
  width: 900, height: 540, nodeCount: 6, theme: 'light',
}))
const item = { id: 'harbor', name: '海港取景', fileCount: 2, displaySource: '授权页面', liveCaptures,
  capabilities: { factIndex: true }, warnings: [], assets: [], designTokens: [], includePaths: [] }
const alternate = { ...item, id: 'inlet', name: '另一环境', liveCaptures: [], capabilities: {} }
const interactions = { authority: 'fact', envId: item.id, states: liveCaptures.map((shot, i) => ({
  ...shot, from: i ? 'capture0' : undefined, controls: controls[i], actions: i ? [{ action: 'click', name: '查看全部' }] : [],
})) }
try {
  for (const theme of process.env.UI_THEME ? [process.env.UI_THEME] : ['light', 'dark', 'tactile']) {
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
    const picks = panel.getByRole('group', { name: '实拍元素定位' })
    const first = picks.getByRole('button', { name: '查看收藏 · 按钮' })
    const second = picks.getByRole('button', { name: '创建相册 · 按钮' })
    for (const width of process.env.UI_WIDTH ? [Number(process.env.UI_WIDTH)] : [1440, 900, 720]) {
      await page.setViewportSize({ width, height: 900 })
      await panel.getByRole('tab', { name: '上一步' }).click()
      await panel.locator('.bt-scout-picture img[alt=海岸图集]').waitFor()
      await panel.getByRole('tab', { name: '当前' }).click()
      const box = await picture.boundingBox()
      const center = ({ rect: { x, y, w, h } }) => ({ x: box.width * (x + w / 2) / 900, y: box.height * (y + h / 2) / 540 })
      const marker = panel.locator('.bt-scout-marker')
      const hoverName = panel.locator('.bt-scout-tag')
      const [favorite, album] = controls[1]
      await picture.hover({ position: center(album) })
      await hoverName.filter({ hasText: '创建相册' }).waitFor()
      assert.equal(await second.getAttribute('data-active'), 'true')
      assert.equal(await second.getAttribute('aria-pressed'), 'false')
      await page.mouse.move(4, 4)
      await marker.waitFor({ state: 'detached' })
      await picture.click({ position: center(favorite) })
      assert.equal(await first.getAttribute('aria-pressed'), 'true')
      const pinned = await marker.boundingBox()
      assert.ok(Math.abs(pinned.width - box.width * favorite.rect.w / 900) < 1)
      await second.hover()
      assert.ok(Math.abs((await marker.boundingBox()).x - box.x - box.width * album.rect.x / 900) < 1)
      assert.equal(await first.getAttribute('aria-pressed'), 'true')
      await panel.locator('.bt-scout-strip button').first().hover()
      await panel.locator('.bt-scout-peek[alt="海岸图集"]').waitFor()
      await page.mouse.move(4, 4)
      await panel.locator('.bt-scout-peek').waitFor({ state: 'detached' })
      assert.equal((await marker.boundingBox()).x, pinned.x)
      await picture.press('ArrowRight')
      assert.equal(await hoverName.innerText(), '创建相册')
      await picture.press('Escape')
      assert.equal((await marker.boundingBox()).x, pinned.x)
      await picture.press('ArrowLeft')
      assert.equal(await hoverName.innerText(), '管理收藏')
      await picture.press('Enter')
      assert.match(await picks.getByRole('button', { name: /更多实拍元素/ }).innerText(), /管理收藏/)
      await first.click()
      assert.equal(await first.getAttribute('aria-pressed'), 'true')
      assert.equal(await input.inputValue(), '核对按钮')
      assert.equal(await panel.evaluate(el => el.scrollWidth > el.clientWidth + 1), false)
      await page.mouse.move(4, 4)
      await page.waitForTimeout(280)
      await capture(page, theme + '-' + width + '-scout')
    }
    await panel.getByRole('button', { name: '引用元素' }).click()
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '向析境提问')
    await page.getByRole('button', { name: '撤销引用' }).click()
    assert.equal(await input.inputValue(), '核对按钮')
    for (let i = 0; i < 2; i++) {
      await panel.getByRole('button', { name: '引用元素' }).click()
      assert.match(await input.inputValue(), /^核对按钮\n参考「海港取景」.*我的收藏.*查看收藏/)
    }
    assert.equal((await input.inputValue()).split('\n').length, 2)
    assert.equal(writes.filter(path => path.endsWith('/bot-tasks')).length, 0)
    await panel.locator('.bt-scout-strip button').first().click()
    assert.equal(await panel.getByRole('tab').count(), 0)
    assert.equal(await panel.locator('.bt-scout-marker').count(), 0)
    await input.fill((await input.inputValue()) + '，核对颜色')
    assert.equal(await page.getByRole('button', { name: '撤销引用' }).count(), 0)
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
