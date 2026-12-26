import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

/** 只在显式浏览器验收时加载 Playwright。前后端同源，无需启动额外静态服务。 */
export async function openBotPage(origin, engine) {
  const dist = fileURLToPath(new URL('../../dist', import.meta.url))
  assert(existsSync(join(dist, 'index.html')), '请先执行 npm run build')
  const { chromium } = createRequire(import.meta.url)('playwright')
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
    page.setDefaultTimeout(25000)
    // 静态页面直接取本次构建，所有 API 只允许访问刚启动的隔离实例。
    await page.route('**/*', route => {
      const req = route.request()
      const url = new URL(req.url())
      if (url.origin !== origin) return route.abort()
      if (url.pathname.startsWith('/api/')) return route.continue()
      const file = join(dist, url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname))
      return file.startsWith(dist + sep) && existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404 })
    })
    await page.addInitScript(selection => {
      localStorage.setItem('fengmotion:api-config:v1', JSON.stringify({ mode: 'http', baseUrl: location.origin + '/api' }))
      localStorage.setItem('fengmotion:engine-selection', JSON.stringify(selection))
    }, engine)
    return { page, browser }
  } catch (error) {
    await browser.close()
    throw error
  }
}
