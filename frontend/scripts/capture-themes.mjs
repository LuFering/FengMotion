#!/usr/bin/env node
/**
 * 无头 Chromium 三主题通用截图脚本（Playwright 兜底验收用）。
 *
 * 当 T3 Code 内置 preview_snapshot 连续报「不出画面帧」（如网页/手机端操作、
 * 桌面端窗口在后台或未展开预览面板）时，改用本脚本截图并用 Read 核对 PNG。
 *
 * 用法（在 frontend/ 目录下执行）：
 *   node scripts/capture-themes.mjs --url http://127.0.0.1:5173/#conversation
 *   node scripts/capture-themes.mjs --url http://127.0.0.1:5173/?view=assets --wait .mya-card --viewport 1440x900
 *   node scripts/capture-themes.mjs --themes dark,light,tactile --out /path/to/dir --eval-file /path/to/hook.js
 */
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright'

function parseArgs(argv) {
  const opts = {
    url: process.env.UI_BASE || 'http://127.0.0.1:5173/',
    api: process.env.API_BASE || 'http://127.0.0.1:8090/api',
    themes: ['dark', 'light', 'tactile'],
    width: 1440,
    height: 900,
    outDir: path.join(os.tmpdir(), `fm-shots-${Date.now()}`),
    wait: '',
    waitMs: 300,
    evalCode: '',
    fullPage: false,
  }
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i]
    const next = () => argv[++i]
    if (k === '--url') opts.url = next()
    else if (k === '--api') opts.api = next()
    else if (k === '--out') opts.outDir = path.resolve(next())
    else if (k === '--themes') opts.themes = next().split(',').map((s) => s.trim()).filter(Boolean)
    else if (k === '--viewport') {
      const [w, h] = next().toLowerCase().split('x').map(Number)
      if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
        opts.width = w
        opts.height = h
      }
    } else if (k === '--wait') opts.wait = next()
    else if (k === '--wait-ms') {
      const n = Number(next())
      if (Number.isFinite(n) && n >= 0) opts.waitMs = n
    } else if (k === '--eval') opts.evalCode = next()
    else if (k === '--eval-file') {
      const fp = path.resolve(next())
      if (!existsSync(fp)) throw new Error(`--eval-file 不存在: ${fp}`)
      opts.evalCode = readFileSync(fp, 'utf8')
    } else if (k === '--full-page') opts.fullPage = true
    else if (k === '-h' || k === '--help') {
      console.log('用法: node scripts/capture-themes.mjs [--url URL] [--api API_BASE] [--themes dark,light,tactile] [--viewport WxH] [--wait SELECTOR] [--wait-ms N] [--eval JS | --eval-file FILE] [--out DIR] [--full-page]')
      process.exit(0)
    } else {
      throw new Error(`未知参数: ${k}`)
    }
  }
  return opts
}

async function applyTheme(page, theme) {
  const switchedViaApi = await page.evaluate(async (t) => {
    const api = window.__fengmotionTheme
    if (!api?.set) return false
    await api.set(t, { timeoutMs: 3000 })
    return true
  }, theme)
  if (!switchedViaApi) {
    await page.evaluate((t) => {
      const raw = localStorage.getItem('fengmotion:settings')
      let prev = {}
      try { prev = raw ? JSON.parse(raw) : {} } catch {}
      localStorage.setItem('fengmotion:settings', JSON.stringify({ ...prev, theme: t, reduceMotion: true }))
    }, theme)
    await page.reload({ waitUntil: 'networkidle' })
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  mkdirSync(opts.outDir, { recursive: true })

  const browser = await chromium.launch({ headless: true })
  const shots = []
  try {
    const page = await browser.newPage({
      viewport: { width: opts.width, height: opts.height },
      reducedMotion: 'reduce',
    })
    await page.addInitScript(({ api, theme }) => {
      localStorage.setItem('fengmotion:api-config:v1', JSON.stringify({ baseUrl: api }))
      localStorage.setItem('fengmotion:settings', JSON.stringify({ theme, reduceMotion: true }))
    }, { api: opts.api, theme: opts.themes[0] || 'dark' })

    await page.goto(opts.url, { waitUntil: 'networkidle' })

    for (const theme of opts.themes) {
      await applyTheme(page, theme)
      if (opts.wait) await page.locator(opts.wait).first().waitFor({ timeout: 10000 })
      if (opts.evalCode) {
        await page.evaluate(async ({ code, theme: t }) => {
          const fn = new Function('theme', `return (async () => { ${code} })()`)
          return await fn(t)
        }, { code: opts.evalCode, theme })
      }
      if (opts.waitMs > 0) await page.waitForTimeout(opts.waitMs)

      const info = await page.evaluate(() => ({
        actualTheme: document.documentElement.getAttribute('data-theme'),
        scrollOverflow: document.documentElement.scrollWidth - window.innerWidth,
      }))
      const filePath = path.join(opts.outDir, `${theme}-${opts.width}x${opts.height}.png`)
      await page.screenshot({ path: filePath, fullPage: opts.fullPage })
      shots.push({ theme, ...info, path: filePath })
    }
    await page.close()
  } finally {
    await browser.close()
  }

  console.log(JSON.stringify({ url: opts.url, viewport: `${opts.width}x${opts.height}`, shots }, null, 2))
}

main().catch((err) => {
  console.error(err?.stack || String(err))
  process.exit(1)
})
