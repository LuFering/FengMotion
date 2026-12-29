/** 本地拦截 API 和构建产物，禁止访问外部地址。 */
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium } = createRequire(import.meta.url)('playwright')
const root = resolve(process.env.UI_DIST || fileURLToPath(new URL('../dist', import.meta.url)))
const shots = process.env.UI_SHOTS
if (shots) await mkdir(shots, { recursive: true })
const origin = 'http://127.0.0.1:5173'
const now = new Date().toISOString()
const project = { id: 'coast', name: '海岸线的清晨 · 夏季旅行短片', stage: 'draft', durationMs: 0, updatedAt: now,
  counts: { storyboardSegments: 0, compositions: 0 }, rootPath: 'projects/coast' }
const session = { projectId: project.id, id: 'wave', title: '海浪声', createdAt: now, updatedAt: now, messageCount: 0 }
const errors = []
const browser = await chromium.launch()

async function fixture(theme, history = false, override, view = 'production', setup) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 796 }, serviceWorkers: 'block' })
  page.setDefaultTimeout(30000)
  page.on('pageerror', error => errors.push(error.message))
  await page.addInitScript(t => {
    if (window !== window.top) return
    localStorage.setItem('fengmotion:settings', JSON.stringify({ theme: t, reduceMotion: false }))
    localStorage.setItem('fengmotion:workbench-nav-hidden', '0')
    localStorage.setItem('fengmotion:engine-selection', JSON.stringify({ harness: 'codex', model: 'gpt-5.5' }))
  }, theme)
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (!process.env.UI_BASELINE && url.pathname.startsWith('/embedded-composer/')) {
      errors.push('工作台意外请求了旧版输入框脚本')
      return route.abort()
    }
    if (url.pathname.startsWith('/api/')) {
      const path = url.pathname.slice(4)
      const reply = json => route.fulfill({ json })
      if (override && await override({ path, reply, request: route.request(), route })) return
      if (path === '/bot-members') return reply({ revision: 1, members: [] })
      if (path === '/bot-members/sync') return reply({ saved: true, revision: 2 })
      if (path === '/projects') return reply({ items: [project] })
      if (path === '/projects/coast') return reply(project)
      if (path.endsWith('/chat-sessions')) return reply({ items: history ? [session, { ...session, id: 'rain' }] : [session] })
      if (path.endsWith('/wave')) return reply(session)
      if (history && path.endsWith('/messages')) return reply({ items: [{
        id: 'morning', role: 'user', text: '保留海浪声。', content: '保留海浪声。', createdAt: now, sessionId: session.id, projectId: project.id,
      }] })
      if (path === '/harnesses') return reply({ items: [{ id: 'codex', name: 'Codex', kind: 'headless', status: 'available' }] })
      if (path.endsWith('/models')) return reply({ items: [{ id: 'gpt-5.5', label: '示例模型', isDefault: true }] })
      if (path === '/capabilities') return reply({ agent: { status: 'available' }, uploads: true })
      if (path.endsWith('/scene')) return reply({ projectId: project.id, initialized: false, version: 0, film: { width: 1920, height: 1080 } })
      if (path.endsWith('/source/state')) return reply({ projectId: project.id, version: 0, status: 'empty' })
      if (path.endsWith('/timeline/tracks')) return reply({ source: 'fixture', tracks: [] })
      if (path.endsWith('/creation-jobs') || ['/asset-folders', '/local-documents'].includes(path)) return reply([])
      return reply({ items: [] })
    }
    const file = resolve(root, decodeURIComponent(url.pathname.slice(1)) || 'index.html')
    if (!file.startsWith(root + sep) || url.origin !== origin) return route.abort()
    try { await route.fulfill({ path: file }) } catch { await route.abort() }
  })
  if (setup) await setup(page)
  await page.goto(origin + '/?view=' + view + '&project=coast')
  await page.locator(view === 'bots' ? '.bt-stage' : '.wb-compose-box').waitFor()
  await page.evaluate(() => document.fonts.ready)
  return page
}

const capture = async (page, name) => {
  if (shots) await page.screenshot({ path: resolve(shots, name + '.png') })
}

export { browser, errors, fixture, project, capture }
