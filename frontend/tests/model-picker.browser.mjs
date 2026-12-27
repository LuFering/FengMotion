/** 生产构建上的四个模型入口，使用独立的浏览器存储和本地目录夹具。 */
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium } = createRequire(import.meta.url)('playwright')
const origin = 'http://127.0.0.1:5173'
const dist = resolve(process.env.UI_DIST || fileURLToPath(new URL('../dist', import.meta.url)))
const output = process.env.UI_SHOTS
if (output) await mkdir(output, { recursive: true })
const now = new Date().toISOString()
const project = { id: 'coast', name: '海岸线的清晨', stage: 'draft', updatedAt: now, rootPath: 'projects/coast',
  counts: { storyboardSegments: 0, compositions: 0 }, durationMs: 0 }
const workflow = {
  id: 'waves', projectId: project.id, name: project.name, path: 'prompt-first', description: '',
  createdAt: now, updatedAt: now, revision: 1, schemaVersion: 2,
  nodes: ['prompt', 'create'].map((type, i) => ({ id: type, type, position: { x: 60 + i * 370, y: 150 }, params: {} })),
  edges: [{ id: 'link', source: 'prompt', sourcePort: 'doc', target: 'create', targetPort: 'prompt' }],
}
const catalogs = {
  codex: [
    { id: 'gpt-5.5', label: 'GPT-5.5', isDefault: true, executionModes: ['standard', 'fast'], reasoningEfforts: ['low', 'medium', 'high', 'xhigh'] },
    { id: 'gpt-5.4-mini', label: 'GPT-5.4 mini' },
  ],
  opencode: [{ id: 'gpt-5.5', label: 'GPT-5.5' }, { id: 'studio/glm', label: 'GLM' }],
  claude: [{ id: 'opus', label: 'Claude Opus', executionModes: ['standard', 'fast', 'ultracode'], reasoningEfforts: ['high'] }],
}
const initial = { harness: 'codex', model: 'gpt-5.5', reasoningEffort: 'high' }
const errors = [], writes = [], optionReads = []
let failCatalog = false
const browser = await chromium.launch()
const page = await browser.newPage({ reducedMotion: 'reduce', locale: 'zh-CN' })
page.on('pageerror', error => errors.push(error.message))
page.setDefaultTimeout(15000)
await page.addInitScript(initial => {
  localStorage.clear()
  const thread = sessionStorage.getItem('followup-fixture')
  if (thread) {
    localStorage.setItem('fengmotion:bots:v1', thread)
    sessionStorage.removeItem('followup-fixture')
  }
  const theme = new URLSearchParams(location.search).get('theme')
  localStorage.setItem('fengmotion:settings', JSON.stringify({ theme, reduceMotion: true }))
  localStorage.setItem('fengmotion:engine-selection', JSON.stringify(initial))
}, initial)
await page.route('**/*', async route => {
  const url = new URL(route.request().url())
  if (url.origin !== origin && url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') return route.abort()
  if (!url.pathname.startsWith('/api/')) {
    const path = resolve(dist, decodeURIComponent(url.pathname.slice(1)) || 'index.html')
    if (!path.startsWith(dist + sep)) return route.abort()
    return route.fulfill({ path })
  }
  const path = url.pathname.slice(4)
  const reply = json => route.fulfill({ json })
  if (path.endsWith('/options')) {
    optionReads.push(path)
    return reply({ items: [{ id: 'studio/glm', reasoningEfforts: ['low', 'high'] }] })
  }
  if (route.request().method() !== 'GET') {
    writes.push(path)
    return route.fulfill({ status: 503, json: {} })
  }
  if (path === '/chat-sessions/existing/messages') return reply({ items: [
    { id: 'answer', sessionId: 'existing', projectId: project.id, createdAt: now,
      role: 'assistant', text: '先从海面上的晨光开始。', content: '先从海面上的晨光开始。' },
  ] })
  if (path === '/projects') return reply({ items: [project] })
  if (path === '/projects/coast') return reply(project)
  if (path.endsWith('/workflow-binding')) return reply(null)
  if (path === '/local-documents') return reply([{ id: workflow.id, projectId: project.id, namespace: 'workflow', revision: 1, data: workflow }])
  if (path === '/harnesses') return reply({ items: Object.keys(catalogs).map(id => ({
    id, name: id, kind: id === 'opencode' ? 'acp' : 'headless', status: 'available', capabilities: { readOnlyPlan: true },
  })) })
  if (path.endsWith('/models')) {
    if (failCatalog && path.includes('/opencode/')) return route.fulfill({ status: 503, json: {} })
    return reply({ items: catalogs[path.split('/')[2]] || [] })
  }
  if (path === '/capabilities') return reply({ agent: { status: 'available' } })
  if (path.endsWith('/scene')) return reply({ projectId: project.id, initialized: false, version: 0 })
  if (path.endsWith('/source/state')) return reply({ projectId: project.id, version: 0, status: 'empty' })
  if (path.endsWith('/timeline/tracks')) return reply({ source: 'fixture', tracks: [] })
  if (path.endsWith('/creation-jobs') || ['/skills', '/asset-folders', '/workflow-presets', '/skill-packages'].includes(path)) return reply([])
  return reply({ items: [] })
})

const readGlobal = () => page.evaluate(() => JSON.parse(localStorage.getItem('fengmotion:engine-selection')))
const readBots = () => page.evaluate(() => JSON.parse(localStorage.getItem('fengmotion:bots:v1'))?.bots ?? [])
const key = value => page.keyboard.press(value)
const trigger = { home: '.hf-send-group .wc-model-trigger', production: '.wc-model-trigger', bots: '.bt-brief-tools .wc-model-trigger', methods: '.ssw-engine .fm-hp-trigger' }
async function visit(view, theme, width = 1440) {
  await page.setViewportSize({ width, height: width === 1440 ? 900 : width === 390 ? 844 : 680 })
  await page.goto(origin + '/?view=' + view + '&project=coast&theme=' + theme)
  if (view === 'methods') await page.getByRole('button', { name: '进入画布', exact: true }).click()
  const button = page.locator(trigger[view]).first()
  await button.waitFor()
  await page.waitForFunction(selector => document.querySelector(selector).textContent.includes('GPT-5.5'), trigger[view])
  await page.evaluate(() => document.fonts.ready)
  await button.click()
  return button
}
async function shot(name) {
  if (!output) return
  await page.mouse.move(4, 12)
  await page.waitForTimeout(280)
  await page.screenshot({ path: resolve(output, name + '.png'), animations: 'disabled' })
}

const search = page.getByRole('searchbox', { name: '搜索引擎、模型或服务商' })
const dialog = page.locator('.wc-model-dialog, .fm-hp-pop')
const focus = async locator => page.waitForFunction(el => el === document.activeElement, await locator.elementHandle())
async function checkBounds() {
  const rect = await dialog.boundingBox()
  const { width, height } = page.viewportSize()
  assert.ok(rect.x >= 0 && rect.y >= 0 && rect.x + rect.width <= width + 1
    && rect.y + rect.height <= height + 1, JSON.stringify(rect))
  assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
}

async function openFollowup() {
  await page.evaluate(() => {
    const doc = JSON.parse(localStorage.getItem('fengmotion:bots:v1'))
    doc.bots[0].threads = { coast: 'existing' }
    sessionStorage.setItem('followup-fixture', JSON.stringify(doc))
  })
  await page.reload()
  await page.getByText('先从海面上的晨光开始。', { exact: true }).first().waitFor()
  const followup = page.locator('.bt-lbx .wc-model-trigger')
  await followup.waitFor()
  await shot('followup-closed')
  await followup.click()
  await search.waitFor()
  await shot('followup-open')
}

try {
  for (const theme of ['light', 'dark', 'tactile']) {
    for (const view of Object.keys(trigger)) {
      const button = await visit(view, theme)
      await search.waitFor()
      if (view === 'methods') await focus(search)
      else {
        await focus(dialog.locator('[data-harness=codex]'))
        assert.equal((await dialog.boundingBox()).width, 264)
        assert.equal((await button.boundingBox()).height, 32)
        assert.equal(await dialog.getByRole('group', { name: '运行模式' }).count(), view === 'production' ? 1 : 0)
        const slider = dialog.getByRole('slider', { name: '思考强度' })
        assert.equal(await slider.getAttribute('aria-valuetext'), '高')
        await key('ArrowRight')
        const selected = dialog.getByRole('option', { selected: true })
        await focus(selected)
        assert.equal(await selected.innerText(), 'GPT-5.5')
        await key('Escape')
        await focus(dialog.locator('[data-harness=codex]'))
        assert.deepEqual(await readGlobal(), initial)
        assert.deepEqual(await readBots(), [])
      }
      await shot(view + '-' + theme)
      await checkBounds()
      assert.match(await dialog.innerText(), view === 'bots' ? /跟随全局/ : /全局模型/)
      if (view !== 'methods') {
        await dialog.getByText('暂未开放', { exact: true }).waitFor()
        assert.ok(await dialog.locator('button').filter({ hasText: 'Antigravity' }).isDisabled())
      }
      if (view === 'production') {
        await dialog.getByRole('button', { name: '快速' }).click()
        assert.match(await dialog.innerText(), /仅当前会话/)
        assert.deepEqual(await readGlobal(), initial)
        await dialog.getByRole('button', { name: '标准' }).click()
      }
      assert.equal(await button.getAttribute('aria-expanded'), 'true')
      await dialog.locator('button:enabled').first().focus()
      await key('/')
      await focus(search)
      await search.fill('gpt-5.5')
      assert.equal(await dialog.getByRole('option').count(), 2)
      assert.equal(await dialog.locator('[aria-selected=true]').count(), 1)
      await search.fill('opencode glm')
      if (view !== 'bots') await shot(view === 'home' ? 'search-' + theme : 'query-' + view + '-' + theme)
      const glm = dialog.getByRole('option', { name: /GLM/ })
      await glm.waitFor()
      await search.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
      await search.dispatchEvent('keydown', { key: 'ArrowDown', keyCode: 229 })
      await search.dispatchEvent('keydown', { key: 'Escape', isComposing: true })
      assert.equal(await search.inputValue(), 'opencode glm')
      await focus(search)
      await key('Enter')
      await focus(glm)
      assert.deepEqual(await readGlobal(), initial)
      assert.deepEqual(await readBots(), [])
      assert.deepEqual(optionReads, [])
      await key('Escape')
      await focus(search)
      assert.equal(await search.inputValue(), '')
      await search.fill('no-such-model')
      await dialog.getByText('没有匹配的可用模型').waitFor()
      await dialog.getByRole('button', { name: '清空搜索' }).click()
      await focus(search)
      await search.pressSequentially('studio/')
      await key('ArrowDown')
      await focus(glm)
      await key('Enter')
      const expected = { harness: 'opencode', model: 'studio/glm' }
      await page.waitForFunction(view => {
        const read = key => JSON.parse(localStorage.getItem('fengmotion:' + key))
        return (view === 'bots' ? read('bots:v1')?.bots[0].engine : read('engine-selection'))?.model === 'studio/glm'
      }, view)
      if (view !== 'methods') {
        await dialog.waitFor({ state: 'hidden' })
        await button.click()
        await page.getByRole('slider').first().waitFor()
      } else await page.getByRole('radio', { name: '低', exact: true }).first().waitFor()
      assert.deepEqual(optionReads.splice(0), ['/harnesses/opencode/options'])
      if (view === 'bots') {
        assert.deepEqual((await readBots())[0].engine, expected)
        await dialog.getByRole('slider').press('End')
        assert.deepEqual((await readBots())[0].engine, { ...expected, reasoningEffort: 'high' })
        assert.match(await button.getAttribute('aria-label'), /仅此 Bot/)
        await dialog.getByRole('button', { name: '恢复跟随全局' }).click()
        assert.equal((await readBots())[0].engine, null)
        assert.deepEqual(await readGlobal(), initial)
        await button.click()
        await dialog.getByRole('button', { name: '输出方式与 Bot 设置' }).click()
        await page.locator('[data-section=how]').waitFor()
        const profile = page.locator('[data-section=how] .wc-model-trigger')
        await profile.waitFor()
        await page.waitForFunction(() => document.activeElement?.closest('.bt-sheet, .bt-side'))
        await profile.click()
        await dialog.getByRole('slider').press('ArrowLeft')
        assert.deepEqual((await readBots())[0].engine, { ...initial, reasoningEffort: 'medium' })
        await dialog.locator('[data-harness=codex]').click()
        await page.getByRole('option', { name: '引擎默认模型' }).click()
        assert.deepEqual((await readBots())[0].engine, { harness: 'codex' })
        await profile.click()
        await dialog.getByRole('button', { name: '恢复跟随全局' }).click()
        assert.equal((await readBots())[0].engine, null)
        assert.deepEqual(await readGlobal(), initial)
        if (theme === 'light') {
          await openFollowup()
          await dialog.getByRole('slider').press('Home')
          assert.deepEqual((await readBots())[0].engine, { harness: 'codex', model: 'gpt-5.5' })
          await dialog.getByRole('button', { name: '恢复跟随全局' }).click()
          assert.equal((await readBots())[0].engine, null)
          assert.deepEqual(await readGlobal(), initial)
          console.log('通过 Bot 追问选择和恢复跟随')
        }
      } else {
        assert.deepEqual(await readGlobal(), expected)
        await key('Escape')
        await focus(button)
      }
      console.log('通过', theme, view)
    }
  }
  for (const [view, width] of [['home', 390], ['bots', 390], ['production', 1024], ['methods', 1024]]) {
    const trigger = await visit(view, 'light', width)
    if (view === 'bots' || view === 'home') {
      assert.ok(await trigger.locator('.wc-model-name').evaluate(el => el.scrollWidth <= el.clientWidth + 1),
        '窄窗应完整显示当前短型号')
    }
    await shot('narrow-' + view)
    await checkBounds()
    await search.fill('opencode glm')
    await key('Enter')
    await focus(dialog.getByRole('option', { name: /GLM/ }))
    assert.deepEqual(await readGlobal(), initial)
    console.log('通过', width, view)
  }
  await visit('home', 'light')
  await dialog.getByText('OpenCode', { exact: true }).click()
  failCatalog = true
  await page.getByRole('button', { name: '重新检测 OpenCode' }).click()
  await page.getByText(/仅供查看/).waitFor()
  await page.getByRole('button', { name: '返回引擎列表' }).click()
  await search.fill('studio/glm')
  assert.ok(await dialog.getByRole('option', { name: /GLM/ }).isDisabled())
  await key('Enter')
  await focus(search)
  assert.deepEqual(await readGlobal(), initial)
  assert.deepEqual(optionReads, [])
  assert.deepEqual(writes, [])
  assert.deepEqual(errors, [])
  console.log('通过 过期目录不可选，未请求创作或修改项目')
} finally {
  await browser.close()
}
