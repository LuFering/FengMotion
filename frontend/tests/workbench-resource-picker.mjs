/** 工作台资源引用的隔离浏览器回归。构建后使用本机 Playwright 运行，不创建测试服务器。 */
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium } = createRequire(import.meta.url)('playwright')
const dist = resolve(process.env.UI_DIST || fileURLToPath(new URL('../dist', import.meta.url)))
const output = process.env.UI_SHOTS
if (output) await mkdir(output, { recursive: true })
const origin = 'http://127.0.0.1:18827'
const browser = await chromium.launch()
const calls = []
const errors = []
const project = { id: 'picker', name: '资源引用回归', stage: 'done', duration: 10, durationMs: 10000, rootPath: 'projects/picker', counts: { storyboardSegments: 0, compositions: 0 }, updatedAt: '2026-01-01T00:00:00Z' }
const fixture = Array.from({ length: 25001 }, (_, index) => ({
  id: 'asset-' + (index + 1), name: '海上日出 · 素材 ' + (index + 1) + '.webp', mediaType: 'image',
  mimeType: 'image/webp', availability: index === 1 ? 'disabled' : 'enabled', processingStatus: 'ready',
}))
let offline = false
let releaseSlow
const slow = new Promise(resolve => { releaseSlow = resolve })
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 880 }, reducedMotion: 'reduce' })
  page.setDefaultTimeout(8000)
  page.on('pageerror', error => errors.push(error.message))
  const capture = async name => {
    if (output) await page.screenshot({ path: resolve(output, name + '.png') })
  }
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (!url.pathname.startsWith('/api/')) {
      if (url.origin !== origin) return route.abort()
      const path = resolve(dist, decodeURIComponent(url.pathname.slice(1)) || 'index.html')
      if (!path.startsWith(dist + sep)) return route.abort()
      return route.fulfill({ path })
    }
    const path = url.pathname.slice(4)
    const reply = json => route.fulfill({ json })
    if (path === '/projects') return reply({ items: [project] })
    if (path.endsWith('/chat-sessions')) return reply({ items: [
      { id: 'session', projectId: project.id, title: '我的会话', createdAt: project.updatedAt, updatedAt: project.updatedAt, messageCount: 0 },
    ] })
    if (path.endsWith('/scene')) return reply({ projectId: project.id, initialized: false })
    if (path.endsWith('/source/state')) return reply({ projectId: project.id, ready: false })
    if (path.endsWith('/skill-workflow')) return route.fulfill({ status: 409, json: { error: { code: 'skill_workflow_unavailable' } } })
    if (path.endsWith('/skill-workflow/candidate')) return reply(null)
    if (path.endsWith('/tracks')) return reply({ tracks: [] })
    if (path.endsWith('/creation-jobs') || path.endsWith('/skill-films') || path === '/local-documents') return reply([])
    if (path === '/assets') {
      const q = url.searchParams.get('q') || ''
      const start = Number(url.searchParams.get('cursor') || 0)
      const limit = Number(url.searchParams.get('limit') || 0)
      calls.push({ q, start, limit })
      if (offline) return route.fulfill({ status: 503, json: { error: { message: ' ' } } })
      if (q === '旧请求') await slow
      const rows = q === '旧请求' ? fixture.slice(0, 1) : fixture.filter(item => item.name.includes(q))
      return reply({ items: rows.slice(start, start + limit), nextCursor: start + limit < rows.length ? String(start + limit) : null })
    }
    return reply({ items: [] })
  })
  await page.addInitScript(() => {
    localStorage.setItem('fengmotion:api-config:v1', JSON.stringify({ baseUrl: location.origin + '/api' }))
  })
  await page.goto(origin + '/?view=production&project=' + project.id)
  await page.getByRole('button', { name: '引用与清空', exact: true }).click()
  calls.length = 0
  await page.getByText('引用资源（素材 / 参考片 / 特效）', { exact: true }).first().click()
  const dialog = page.getByRole('dialog', { name: '从资源库引用' })
  const rows = dialog.locator('.wb-resource-row')
  const search = dialog.getByRole('searchbox', { name: '搜索素材' })
  const note = dialog.getByRole('textbox', { name: '补充说明' })
  await rows.first().waitFor()
  await page.evaluate(() => document.fonts.ready)
  assert.deepEqual(calls, [{ q: '', start: 0, limit: 40 }])
  assert.equal(await rows.count(), 40)
  assert.equal(await rows.nth(1).isDisabled(), true)
  await note.fill('保留此条备注')
  for (const theme of ['light', 'dark', 'tactile']) {
    await page.evaluate(value => { document.documentElement.dataset.theme = value }, theme)
    for (const [width, height] of [[1440, 880], [390, 760], [568, 320]]) {
      await page.setViewportSize({ width, height })
      const geometry = await dialog.evaluate(el => {
        const viewport = el.querySelector('[data-slot="scroll-area-viewport"]')
        const pager = el.querySelector('[aria-label="资源分页"]')
        return { height: viewport.clientHeight, gap: pager.getBoundingClientRect().top - viewport.getBoundingClientRect().bottom,
          overflow: el.scrollWidth - el.clientWidth }
      })
      assert.ok(geometry.height >= 90 && geometry.gap >= 0 && geometry.overflow <= 2, JSON.stringify({ theme, width, geometry }))
      await capture('picker-' + theme + '-' + width)
    }
  }
  await page.setViewportSize({ width: 1440, height: 880 })
  await dialog.getByRole('button', { name: '下一页' }).press('Enter')
  await dialog.getByText('海上日出 · 素材 41.webp', { exact: true }).waitFor()
  assert.equal(calls.length, 2)
  await dialog.getByRole('button', { name: '上一页' }).click()
  await dialog.getByText('海上日出 · 素材 1.webp', { exact: true }).waitFor()
  await search.fill('无匹配')
  await dialog.getByText(/没有匹配的素材/).waitFor()
  await search.press('Escape')
  await rows.first().waitFor()
  assert.equal(await search.inputValue(), '')
  offline = true
  await search.fill('素材 25001')
  await dialog.getByRole('alert').getByText('资源读取失败').waitFor()
  await capture('picker-unavailable')
  offline = false
  await dialog.getByRole('button', { name: '重试' }).click()
  await dialog.getByText('海上日出 · 素材 25001.webp', { exact: true }).waitFor()
  assert.equal(await note.inputValue(), '保留此条备注')
  const stale = page.waitForRequest(request => new URL(request.url()).searchParams.get('q') === '旧请求')
  await search.fill('旧请求')
  await stale
  await search.fill('素材 25000')
  await dialog.getByText('海上日出 · 素材 25000.webp', { exact: true }).waitFor()
  releaseSlow()
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.equal(await rows.count(), 1)
  assert.match(await rows.first().innerText(), /素材 25000/)
  await rows.first().press('Enter')
  await dialog.waitFor({ state: 'hidden' })
  await page.getByText(/海上日出 · 素材 25000/).first().waitFor()
  assert.deepEqual(errors, [])
  console.log('通过 25,001 项素材、按页读取、空搜索结果、失败重试、迟到响应、键盘操作和三主题三种视口回归。')
} finally {
  releaseSlow()
  await browser.close()
}
