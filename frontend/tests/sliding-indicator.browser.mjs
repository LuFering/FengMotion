/** 在构建产物上验证真实布局与过渡。项目、视频与预览回执全部使用隔离夹具。 */
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { browser, capture, errors, fixture, project } from './workbench-fixture.mjs'

const projects = [project, ...Array.from({ length: 11 }, (_, i) => ({
  ...project, name: '剪辑练习 ' + (i + 1), id: 'studio' + i, updatedAt: new Date(Date.now() - 60000 * (i + 1)).toISOString(),
}))]
const version = { version: 1, source: 'create', createdAt: project.updatedAt, prompt: '海岸', artifactPath: 'renders/v1.mp4',
  film: { kind: 'project-render', compositionId: 'Main', sourceSnapshot: 'v1', sourceHash: 'first',
    output: { width: 1280, height: 720, fps: 30, durationInFrames: 180 } } }

async function override({ path, reply, route }) {
  if (path === '/projects') await reply({ items: projects })
  else if (path.endsWith('/scene/versions')) await reply({ items: [version] })
  else if (path.endsWith('/scene')) await reply({ ...version, projectId: project.id, initialized: true })
  else if (path.endsWith('/live-preview')) await reply({ url: 'http://localhost:5188/' })
  else if (path.endsWith('/source/state')) await reply({ projectId: project.id, sourceHash: 'draft',
    renderedSourceHash: 'first', version: 1, dirty: true, operationBusy: false, artifactPath: version.artifactPath, status: 'dirty' })
  else if (path.endsWith('/workflow/film')) await reply({ projectId: project.id, ready: true, entry: 'src/scenes/Intro.tsx',
    compositionId: 'Main', sourceFiles: ['src/scenes/Intro.tsx'] })
  else if (path.endsWith('/workflow/preview-image-capability')) await reply({ supported: true, baseVersionCheck: true, atomicCorrection: true, correctionRetryId: true })
  else if (path.endsWith('/artifacts/content')) await route.fulfill({ path: fileURLToPath(new URL('../public/media/clips/c7.mp4', import.meta.url)) })
  else if (path === '/skills' || path === '/skill-packages') await reply([])
  else return false
  return true
}

async function setup(page) {
  await page.route('http://localhost:5188/**', route => route.fulfill({
    contentType: 'text/html',
    body: `<body style="display:grid;place-items:center;background:#17191d;color:#eee">预览测试画面
      <script>setTimeout(() => parent.postMessage({fm:'live', type:'ready', frame:0,
        composition:{id:'Main', width:1280, height:720, fps:30, durationInFrames:180}}, 'http://127.0.0.1:5173'), 80)</script>`,
  }))
  await page.addInitScript(() => {
    window.slides = []
    document.addEventListener('transitionrun', event => {
      if (event.propertyName === 'transform' && event.target.matches('.fm-slide-thumb')) {
        window.slides.push(event.target.parentElement.className)
      }
    })
  })
}

async function check(theme) {
  const page = await fixture(theme, false, override, 'production', setup)
  page.setDefaultTimeout(6000)
  const find = selector => page.locator(selector).first()
  const shot = async name => {
    await page.mouse.move(1, 1)
    await page.waitForTimeout(300)
    await capture(page, theme + '-' + name)
  }
  const wide = { width: 1440, height: 900 }
  const narrow = { width: 660, height: 800 }
  const compare = async (track, selected) => {
    const root = find(track)
    await root.locator(selected).first().waitFor()
    const result = await root.evaluate(async (el, selector) => {
      await document.fonts.ready
      await new Promise(requestAnimationFrame)
      await new Promise(requestAnimationFrame)
      const thumb = el.querySelector(':scope > .fm-slide-thumb')
      await Promise.allSettled(thumb.getAnimations().map(animation => animation.finished))
      const item = el.querySelector(selector)
      const a = thumb.getBoundingClientRect(), b = item.getBoundingClientRect()
      const style = getComputedStyle(thumb)
      return {
        delta: Math.max(...['x', 'y', 'width', 'height'].map(key => Math.abs(a[key] - b[key]))),
        visible: a.width > 0 && a.height > 0 && style.opacity === '1' && style.pointerEvents === 'none',
        transparent: getComputedStyle(item).backgroundColor === 'rgba(0, 0, 0, 0)',
      }
    }, selected)
    console.log(theme, track, result)
    assert.ok(result.delta < 0.6 && result.visible && result.transparent, track + ' ' + JSON.stringify(result))
  }
  const nav = () => compare('.hm-nav', '[aria-current="page"]')
  const recent = () => compare('.hm-rail-recent-list', '[aria-current="page"]')
  const consoleTabs = () => compare('.wb-console-tablist', '[aria-selected="true"]')
  const source = () => compare('.wb-topbar-source', '[aria-checked="true"]')
  const settings = () => compare('.set-sidebar.fm-slide, .set-nav.fm-slide', '.set-nav-item[data-on]')
  const bot = () => compare('.bt-layout-actions .fm-seg', '[aria-selected="true"]')
  try {
    await page.setViewportSize(wide)
    await find('.wb-topbar-source [aria-checked="true"]').waitFor()
    await source()
    await find('.wb-topbar-source [role="radio"]').press('End')
    await source()
    await find('.wb-console-tab[aria-selected="true"]').press('ArrowRight')
    await consoleTabs()
    await page.getByRole('button', { name: '从资源库添加' }).click()
    await page.locator('.wb-resource-uses button').last().click()
    await compare('.wb-resource-uses', '[aria-checked="true"]')
    await shot('resource-picker')
    await page.locator('.wb-resource-picker [role="tab"]').last().click()
    await compare('.wb-resource-picker [role="tablist"]', '[aria-selected="true"]')
    await compare('.wb-resource-picker [data-slot="toggle-group"]:visible', '[aria-checked="true"]')
    await page.keyboard.press('Escape')
    await page.locator('.wb-console-tab').nth(2).click()
    await page.locator('.wb-filter-row button').nth(1).click()
    await compare('.wb-filter-row', '[aria-pressed="true"]')
    await shot('files')
    await find('.wb-console-tab[aria-selected="true"]').press('End')
    await consoleTabs()
    await recent()
    await shot('workbench')
    await find('.open-workbench-resize').press('Home')
    await consoleTabs()
    assert.equal(await page.locator('.wb-console-tab-text:visible').count(), 0)
    await shot('icons')
    await find('.wb-console-toggle-btn').click()
    await compare('.wb-console-rail', '[aria-current="true"]')
    await shot('rail')
    await find('.wb-console-rail .wb-console-toggle').click()
    await page.setViewportSize({ width: 960, height: 800 })
    await source()
    await shot('source-small')
    if (!await find('.wb-console-tab').isVisible()) await page.getByRole('button', { name: '显示控制台', exact: true }).click()
    await consoleTabs()
    await shot('console-small')
    await page.setViewportSize(wide)
    await page.waitForTimeout(300)
    if (await page.locator('body.hm-nav-hidden').count()) await page.keyboard.press('Control+b')
    await page.locator('.hm-rail-recent-item').nth(5).click()
    await page.locator('.hm-rail-recent-item').nth(5).and(page.locator('[aria-current]')).waitFor()
    await find('.hm-sidebar-scroll').evaluate(el => { el.scrollTop = 144 })
    await recent()
    await shot('recent')
    await find('.hm-sidebar-scroll').evaluate(el => { el.scrollTop = 0 })
    await page.keyboard.press('Control+b')
    await nav()
    assert.equal(await find('#hm-sidebar').evaluate(el => el.offsetWidth), 48)
    await shot('collapsed')
    await page.keyboard.press('Control+b')
    await find('button[aria-label="设置"]').click()
    await settings()
    await find('.set-nav-item[data-on]').press('ArrowDown')
    await settings()
    await find('.set-about-trigger').click()
    await settings()
    await shot('about')
    const search = find('.set-nav-search input')
    await search.fill('不存在的分类')
    await page.locator('.set-sidebar .fm-slide-thumb[data-hidden]').waitFor({ state: 'attached' })
    await search.fill('外观')
    await settings()
    await search.fill('')
    await find('.set-nav-item').click()
    await find('.ch-tabs [aria-checked="true"]').press('ArrowRight')
    await compare('.ch-tabs', '[aria-checked="true"]')
    await shot('settings')
    await page.setViewportSize(narrow)
    await page.locator('.set-nav.fm-slide').waitFor()
    await find('.set-nav-item[data-on]').press('ArrowRight')
    await settings()
    await shot('settings-small')
    await page.setViewportSize({ width: 260, height: 760 })
    await find('.set-nav-item[data-on]').press('End')
    await settings()
    assert.ok(await find('.set-nav').evaluate(el => el.scrollLeft > 0))
    await shot('settings-scroll')
    await page.keyboard.press('Escape')
    await page.setViewportSize(wide)
    await page.locator('.hm-nav .nav-leaf').filter({ hasText: '我的创作' }).click()
    await nav()
    await page.locator('.hm-rail-recent-list .fm-slide-thumb[data-hidden]').waitFor({ state: 'attached' })
    await page.locator('.hm-nav .nav-leaf').filter({ hasText: '工作流' }).click()
    await page.locator('.production-tabs [role="tab"]').last().click()
    await compare('.production-tabs', '[aria-selected="true"]')
    await shot('workflow')
    await page.locator('.hm-nav .nav-leaf').filter({ hasText: 'Bot' }).click()
    await nav()
    await bot()
    await page.locator('.bt-layout-actions [role="tab"]').last().click()
    await bot()
    await shot('bot')
    await find('.bt-task-trigger').click()
    await compare('.bt-task-scroll', '.bt-task[data-selected]')
    await shot('members')
    await page.keyboard.press('Escape')
    await page.setViewportSize(narrow)
    await bot()
    await shot('bot-small')
    await page.setViewportSize(wide)
    await find('.hm-nav .nav-library').click()
    await nav()
    await compare('.lib-tabs', '[aria-current="page"]')
    await find('[data-library-tab="reference"]').click()
    await find('[data-library-tab="reference"][aria-current]').waitFor()
    await compare('.lib-tabs', '[aria-current="page"]')
    await shot('library')
    await page.setViewportSize(narrow)
    await find('[data-library-tab="knowledge"]').click()
    await find('[data-library-tab="knowledge"][aria-current]').waitFor()
    await compare('.lib-tabs', '[aria-current="page"]')
    await shot('library-small')
    const slides = await page.evaluate(() => window.slides)
    console.log(theme, slides)
    for (const name of ['wb-console-tablist', 'wb-topbar-source', 'hm-nav', 'hm-rail-recent-list', 'set-sidebar',
      'set-nav', 'ch-tabs', 'lib-tabs', 'fm-seg']) {
      assert.ok(slides.some(classes => classes.split(' ').includes(name)), name + ' 缺少滑移')
    }
    assert.deepEqual(errors, [])
  } catch (error) {
    await capture(page, theme + '-failure')
    console.log(await page.evaluate(() => window.slides), errors)
    throw error
  } finally {
    await page.close()
  }
}

try {
  for (const theme of ['light', 'dark', 'tactile']) await check(theme)
} finally {
  await browser.close()
}
