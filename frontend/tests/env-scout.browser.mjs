/** 使用隔离数据库、真实回环页面与项目 SSE。传入后端 JAR，UI_SHOTS 可指定截图目录。 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline'

const { chromium } = createRequire(import.meta.url)('playwright')
const root = await mkdtemp(join(tmpdir(), 'fm-scout-test-'))
const shots = process.env.UI_SHOTS
if (shots) await mkdir(shots, { recursive: true })
const dist = resolve('dist')
const source = join(root, 'studio')
await Promise.all([source, ...['projects', 'data', 'uploads'].map(n => join(root, n))].map(p => mkdir(p)))
await writeFile(join(source, 'App.tsx'), "import { Library } from './Library'\nexport function Studio() {return <Route path='/library' element={<Library />} />}")
await writeFile(join(source, 'Library.tsx'), 'export function Library() {return <button>我的素材</button>}')
const site = createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
  res.end(`<!doctype html><title>素材管理</title>
    <style>body{background:#24333e;color:white;padding:8%;font:24px system-ui}button{font:inherit;border:none;padding:14px 24px;border-radius:8px}
    html[data-theme=light] body{background:#f1f5f9;color:#223244}button{background:#8de4cb}</style>
    <h1>海岸线的清晨</h1><button id="library" onclick="document.querySelector('h2').hidden=false">我的素材</button><h2 hidden>剪辑素材</h2>`)
})
site.listen(0, '127.0.0.1')
await once(site, 'listening')
const liveUrl = 'http://127.0.0.1:' + site.address().port
const server = spawn('java', [
  '-jar', resolve(process.argv[2]), '--server.address=127.0.0.1', '--server.port=0', '--spring.lifecycle.timeout-per-shutdown-phase=2s',
  '--fengmotion.data-dir=' + join(root, 'data'), '--fengmotion.workspace-root=' + join(root, 'projects'),
  '--fengmotion.upload-root=' + join(root, 'uploads'), '--fengmotion.harness.enabled=false',
  '--fengmotion.retrieval.enabled=false', '--fengmotion.retrieval.embedding.api-key=',
  '--fengmotion.workflow.dir=' + resolve('workflow-v0.1.1'), '--fengmotion.remotion.project-dir=' + resolve('../backend/remotion'),
  '--fengmotion.remotion.node-modules=' + resolve('node_modules'), '--fengmotion.harness.working-directory=' + root,
], { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] })
let browser, page, origin
const errors = []
let phase = '启动'
const check = async name => {
  phase = name
  await page.mouse.move(1, 1)
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(240)
  if (shots) await page.screenshot({ path: join(shots, name + '.png') })
  const overflow = await page.evaluate(() => [...document.querySelectorAll(
    '.bt-stage,.bt-convo,.bt-scout-desk,.bt-scout-content,.bt-scout-composer,.bt-scout-panel,.bt-scout-index,.bt-scout-row,.bt-scout-step,.bt-crew-card,.wb-env-dialog,.wb-env-scroll,.wb-env-card'
  )].filter(el => el.clientWidth && el.scrollWidth > el.clientWidth + 2).map(el => el.className))
  assert.deepEqual(overflow, [])
  assert.deepEqual(errors, [])
  console.log('通过', name)
}
async function api(path, body) {
  const response = await fetch(origin + '/api' + path, body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  if (!response.ok) throw Error('HTTP ' + response.status + ' ' + path)
  return response.json()
}
try {
  const lines = createInterface({ input: server.stdout })
  const timeout = setTimeout(() => lines.close(), 75000)
  for await (const line of lines) {
    const port = line.match(/Tomcat started on port (\d+)/)?.[1]
    if (port) { origin = 'http://127.0.0.1:' + port; break }
  }
  clearTimeout(timeout)
  lines.close()
  server.stdout.resume()
  assert.ok(origin)
  phase = '项目授权'
  const project = await api('/projects', { name: '海岸线的清晨', targetDurationMs: 15000, width: 1280, height: 720, fps: 25 })
  const base = '/projects/' + project.id
  const env = await api(base + '/environments', { name: '素材管理台', sourcePath: source, kind: 'product-ui' })
  const path = base + '/environments/' + env.id
  assert.equal((await api(path + '/env_list', {})).entries.length, 2)
  assert.match((await api(path + '/env_read', { relativePath: 'App.tsx', startLine: 2 })).content, /function Studio/)
  assert.equal((await api(path + '/env_search', { query: 'Studio' })).hits[0].line, 2)
  const steps = [{ action: 'capture', label: '素材首页' }, { action: 'theme', theme: 'light' },
    { action: 'click', selector: '#library' }, { action: 'capture', label: '展开素材库' }]
  const captured = await api(path + '/capture', { url: liveUrl, steps })
  assert.equal(captured.liveCaptures.length, 2)
  browser = await chromium.launch()
  for (const theme of ['dark', 'light', 'tactile']) {
    phase = '打开工作区'
    page = await browser.newPage({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' })
    page.setDefaultTimeout(15000)
    page.on('pageerror', e => errors.push(e.name))
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0, 96)) })
    await page.addInitScript(theme => {
      localStorage.setItem('fengmotion:engine-selection', JSON.stringify({ harness: 'codex', model: 'default' }))
      localStorage.setItem('fengmotion:settings', JSON.stringify({ theme, reduceMotion: true }))
      localStorage.setItem('fengmotion:api-config:v1', JSON.stringify({ baseUrl: location.origin + '/api' }))
    }, theme)
    await page.route('**/*', async route => {
      const url = new URL(route.request().url())
      if (url.origin !== origin) return route.abort()
      // 只模拟本机引擎目录，事实整理不请求模型，派单与事件均访问真实后端。
      if (url.pathname === '/api/capabilities') return route.fulfill({ json: { agent: { status: 'available' }, uploads: true } })
      if (url.pathname === '/api/harnesses') return route.fulfill({ json: { items: [{ id: 'codex', name: 'Codex', kind: 'headless', status: 'available' }] } })
      if (/^\/api\/harnesses\/[^/]+\/models$/.test(url.pathname)) return route.fulfill({ json: { items: [{ id: 'default', label: '默认', isDefault: true }] } })
      if (url.pathname.startsWith('/api/')) return route.continue()
      const file = resolve(dist, decodeURIComponent(url.pathname.slice(1)) || 'index.html')
      if (!file.startsWith(dist + sep)) return route.abort()
      try { await route.fulfill({ path: file }) } catch { await route.abort() }
    })
    await page.goto(origin + '/?view=bots&project=' + project.id)
    await page.locator('html[data-theme=' + theme + ']').waitFor()
    await page.locator('.bt-task-trigger').first().click()
    await page.locator('[data-person="environment"]').click()
    await page.locator('.bt-scout-desk').waitFor()
    const order = page.getByRole('button', { name: '由析境整理事实索引' })
    if (theme === 'dark') {
      phase = '派单与 SSE'
      await order.click()
      await page.locator('.bt-scout-desk .bt-receipt').first().waitFor()
      const { items } = await api(base + '/bot-tasks')
      assert.equal(items.length, 1)
      assert.equal(items[0].botId, 'environment')
      assert.equal(items[0].authority, 'fact')
      assert.equal(items[0].taskId, await page.locator('[data-task]').first().getAttribute('data-task'))
    }
    await page.locator('.bt-scout-index').first().waitFor()
    assert.equal(await page.locator('.bt-scout-desk .bt-scout-strip img').count(), 2)
    const receipt = page.locator('.bt-scout-desk .bt-receipt').first()
    await receipt.locator('summary').click()
    const details = await receipt.innerText()
    for (const expected of ['事实', 'fact', '整理当前环境的事实索引', 'App.tsx#L2', 'interaction-map.json'])
      assert.ok(details.includes(expected), '缺少回执字段 ' + expected)
    await page.locator('.bt-scout-strip img').evaluateAll(imgs => Promise.all(imgs.map(img => img.decode())))
    await page.locator('.bt-scout-desk').evaluate(el => el.scrollTop = 0)
    for (const width of [1440, 900]) {
      await page.setViewportSize({ width, height: 900 })
      await check(theme + '-desk-' + width)
    }
    phase = '环境注入弹窗'
    await page.getByRole('button', { name: '管理环境' }).click()
    const dialog = page.locator('.wb-env-dialog')
    await dialog.getByRole('button', { name: '声明式多状态抓拍' }).click()
    assert.equal(await dialog.locator('.bt-scout-step').count(), 3)
    assert.equal(await dialog.locator('.bt-receipt').count(), 1)
    for (const width of [900, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      await check(theme + '-dialog-' + width)
    }
    if (theme === 'light') {
      await page.setViewportSize({ width: 900, height: 900 })
      await dialog.getByRole('button', { name: '删除第 3 步' }).click()
      await dialog.getByText('最后一步请选择抓拍').waitFor()
      assert.ok(await dialog.getByRole('button', { name: '开始连拍' }).isDisabled())
      await check('light-plan-error-900')
    }
    if (theme === 'tactile') {
      phase = '弹窗连拍与 SSE'
      await dialog.getByRole('button', { name: '开始连拍' }).click()
      await dialog.locator('.bt-scout-strip img').nth(3).waitFor({ timeout: 45000 })
      await page.keyboard.press('Escape')
      await page.locator('.bt-scout-desk .bt-scout-strip img').nth(3).waitFor()
      assert.equal((await api(base + '/bot-tasks')).items.length, 2)
      assert.equal(await page.locator('.bt-scout-desk .bt-receipt').count(), 2)
      phase = '工作台点名'
      await page.goto(origin + '/?view=production&project=' + project.id)
      const input = page.locator('.wc-text')
      await page.locator('.wc-model-trigger').waitFor()
      await input.fill('@析境')
      await page.locator('.bt-mention button').filter({ hasText: '析境' }).click()
      await input.fill('刷新当前环境的事实索引')
      await page.locator('.wc-send:enabled').first().waitFor()
      const dispatch = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith(base + '/bot-tasks'))
      await input.press('Enter')
      const response = await dispatch
      assert.equal(response.ok(), true, '派单 HTTP ' + response.status())
      const task = await response.json()
      assert.equal(task.mentionedBotId, 'environment')
      assert.equal(task.model, 'default')
      assert.ok(task.userMessageId)
      phase = '灵动岛定位'
      const activity = page.locator('.fm-island-link').filter({ hasText: '析境' })
      await activity.first().click()
      await page.locator('.bt-scout-desk [data-task="' + task.taskId + '"] .bt-receipt').waitFor()
      assert.equal((await api(base + '/bot-tasks')).items.length, 3)
      assert.equal(await page.locator('.bt-scout-desk .bt-receipt').count(), 3)
      console.log('通过 工作台点名、灵动岛与同一项目账本')
      await page.locator('.bt-flow-summary .bt-receipt summary').click()
      await page.locator('.bt-flow-summary').getByText('刷新当前环境的事实索引', { exact: true }).waitFor()
      await page.getByRole('button', { name: '收起派遣详情' }).click()
      phase = '移除隔离项目的测试环境'
      await page.locator('.bt-scout-desk [data-task="' + task.taskId + '"]').getByText('已核验事实', { exact: true }).waitFor()
      await page.setViewportSize({ width: 900, height: 900 })
      await page.getByRole('button', { name: '管理环境' }).click()
      await dialog.getByRole('button', { name: '移除「素材管理台」' }).click()
      await dialog.locator('.wb-env-card').waitFor({ state: 'detached' })
      await page.keyboard.press('Escape')
      await page.locator('.bt-scout-desk').getByRole('button', { name: '注入环境' }).waitFor()
      assert.equal((await api(base + '/environments')).items.length, 0)
      await check('tactile-empty-900')
    }
    await page.close()
  }
  assert.deepEqual(errors, [])
} catch (error) {
  if (shots && page && !page.isClosed()) await page.screenshot({ path: join(shots, 'failure.png') })
  console.error(phase, error.name, error.message.split('\n').slice(0, 6).join(' ').replace(/(?:[A-Za-z]:)?[\\/][^\s]+/g, '~'))
  process.exitCode = 1
} finally {
  await browser?.close()
  if (server.exitCode === null && !server.signalCode) {
    const stopped = once(server, 'close')
    server.kill()
    await stopped
  }
  site.close()
  await rm(root, { recursive: true, force: true })
}
