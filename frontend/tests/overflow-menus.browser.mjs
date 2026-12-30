/** 构建后使用 Playwright Chromium 执行。沿用工作台隔离接口，UI_SHOTS 可保存实拍。 */
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { browser, capture, errors, fixture, project } from './workbench-fixture.mjs'

const longName = '海岸线的清晨 · 夏季旅行短片华东沿海城市特别篇（第二轮剪辑与双语字幕校对）'
const version = {
  version: 1, source: 'create', createdAt: project.updatedAt, artifactPath: 'renders/v1.mp4',
  film: { kind: 'project-render', compositionId: 'Main', sourceSnapshot: 'v1', sourceHash: 'first',
    output: { width: 1280, height: 720, fps: 30, durationInFrames: 180 } },
}

async function scene({ path, reply, route }) {
  if (path.endsWith('/scene/versions')) await reply({ items: [version] })
  else if (path.endsWith('/scene')) await reply({ ...version, projectId: project.id, initialized: true })
  else if (path.endsWith('/source/state')) await reply({ projectId: project.id, sourceHash: 'draft',
    renderedSourceHash: 'first', version: 1, dirty: true, operationBusy: false, artifactPath: version.artifactPath, status: 'dirty' })
  else if (path.endsWith('/workflow/film')) await reply({ projectId: project.id, ready: true, entry: 'src/scenes/Intro.tsx',
    compositionId: 'Main', sourceFiles: ['src/scenes/Intro.tsx'] })
  else if (path.endsWith('/skill-films')) await reply([{ path: 'exports/coast-final.mp4', sizeBytes: 1024, modifiedAt: project.updatedAt }])
  else if (path.endsWith('/artifacts/content')) await route.fulfill({ path: fileURLToPath(new URL('../public/media/clips/c7.mp4', import.meta.url)) })
  else if (path === '/skills' || path === '/skill-packages') await reply([])
  else return false
  return true
}

async function checkMenu(menu, min, max) {
  await menu.waitFor()
  const box = await menu.evaluate(async el => {
    await Promise.allSettled(el.getAnimations().map(animation => animation.finished))
    const { left, top, right, bottom, width } = el.getBoundingClientRect()
    return { width, inside: left >= 0 && top >= 0 && right <= innerWidth && bottom <= innerHeight,
      overflow: el.scrollWidth - el.clientWidth }
  })
  assert.ok(box.width >= min && box.width <= max && box.inside && !box.overflow, JSON.stringify(box))
}

async function checkBot(theme) {
  const current = { ...project, name: longName }
  const page = await fixture(theme, false, async ({ path, reply }) => {
    if (path === '/projects') await reply({ items: [current] })
    else if (path === '/projects/' + project.id) await reply(current)
    else if (path === '/bot-members') await reply({ revision: 1, members: [
      { id: 'script', botId: 'script', name: '小羽', role: 'script', instruction: '' },
    ] })
    else return false
    return true
  }, 'bots', page => page.addInitScript(({ id, updatedAt }) => {
    const bot = { id: 'builtin-script', name: '小羽', templateId: 'script', description: '分镜脚本', icon: 'fileText', tone: 1, inputs: [],
      instruction: '规划分镜', engine: null, skill: '', outputMode: 'draft', projectId: id,
      threads: { [id]: 'bot-chat' }, createdAt: updatedAt, updatedAt }
    localStorage.setItem('fengmotion:bots:v1', JSON.stringify({ schemaVersion: 1, bots: [bot], runs: [], adoptions: [] }))
  }, project))
  try {
    await page.getByRole('button', { name: '更多操作', exact: true }).click()
    const menu = page.locator('.bt-member-menu')
    await checkMenu(menu, 212, 280)
    const actions = menu.getByRole('menuitem')
    assert.equal(await actions.count(), 6, await menu.innerText())
    assert.ok(await actions.evaluateAll(rows => rows.every(el =>
      el.clientHeight === 32 && el.scrollWidth <= el.clientWidth && getComputedStyle(el).paddingRight === '10px')))
    const danger = menu.locator('[data-variant="destructive"]')
    assert.ok(await danger.evaluate(el => el.previousElementSibling?.getAttribute('role') === 'separator'))
    await danger.hover()
    await capture(page, theme + '-bot')
    const record = menu.locator('.bt-project-record .fm-menu-text')
    assert.ok(await record.evaluate(el => el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === 'ellipsis'))
    await record.hover()
    await page.locator('.fm-tooltip-global').filter({ hasText: longName }).waitFor()
    await capture(page, theme + '-project-name')
    await actions.first().click()
    const field = page.locator('.bt-sheet .fm-menubtn.is-field:visible').first()
    await field.click()
    const choices = page.locator('.fm-menu-field')
    await checkMenu(choices, (await field.boundingBox()).width, 320)
    assert.equal(await choices.getByRole('menuitemradio').first().evaluate(el => getComputedStyle(el).paddingRight), '30px')
  } finally { await page.close() }
}

async function checkWorkbench(theme) {
  const page = await fixture(theme, false, scene)
  try {
    const versions = page.getByRole('button', { name: '当前版本 成片 v1' })
    const trigger = page.getByRole('button', { name: '更多工作台操作' })
    const more = page.locator('.wb-topbar-more-menu')
    const keys = page.locator('.wb-topbar-keys')
    const shortcuts = more.getByRole('menuitem', { name: '快捷键' })
    const closeMenus = async () => {
      await page.keyboard.press('Escape')
      await keys.waitFor({ state: 'hidden' })
      await page.keyboard.press('Escape')
      await more.waitFor({ state: 'hidden' })
    }
    await versions.waitFor()
    await page.getByRole('radio', { name: '成片', exact: true }).click()
    await page.getByRole('button', { name: /出片（工作稿有未出片改动/ }).waitFor()
    await trigger.click()
    await checkMenu(more, 248, 300)
    assert.equal(await more.getByRole('menuitem').count(), 9)
    assert.equal(await more.getByRole('separator').count(), 3)
    assert.equal(await more.locator('[data-disabled] .wb-topbar-menu-why').count(), 2)
    const issues = await more.getByRole('menuitem').evaluateAll(rows => rows.filter(row => {
      const rect = selector => row.querySelector(selector)?.getBoundingClientRect()
      const icon = rect('svg:first-child'), label = rect('.wb-topbar-menu-copy > span'), why = rect('small')
      return !icon || !label || icon.width !== 16 || Math.abs(icon.y - label.y) > 1 || label.height > 18 ||
        row.scrollWidth > row.clientWidth || (why && (why.x !== label.x || why.y < label.bottom || why.height > 32))
    }).map(row => row.textContent))
    assert.deepEqual(issues, [])
    await capture(page, theme + '-more')
    await shortcuts.hover()
    await checkMenu(keys, 248, 300)
    assert.equal(await keys.locator('.wb-topbar-key-row:has(kbd)').count(), 8)
    await capture(page, theme + '-keys')
    await closeMenus()
    await versions.click()
    const list = page.locator('.wb-topbar-menu:has(.wb-topbar-version-list)')
    await checkMenu(list, 240, 320)
    assert.match(await list.locator('[aria-current=true]:has(svg)').innerText(), /v1.*最新/)
    await capture(page, theme + '-versions')
    await page.keyboard.press('Escape')
    await list.waitFor({ state: 'hidden' })

    await page.setViewportSize({ width: 560, height: 630 })
    await page.locator('.wb-topbar[data-compact]').waitFor()
    await trigger.click()
    await checkMenu(more, 248, 248)
    await shortcuts.hover()
    await checkMenu(keys, 238, 268)
    await capture(page, theme + '-keys-narrow')
  } finally { await page.close() }
}

try {
  for (const theme of ['light', 'dark', 'tactile']) {
    await checkBot(theme)
    await checkWorkbench(theme)
    console.log(theme, '成员菜单、字段下拉、工作台更多、快捷键和版本清单已通过')
  }
  assert.deepEqual(errors, [])
} finally { await browser.close() }
