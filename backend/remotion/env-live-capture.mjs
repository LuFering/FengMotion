/**
 * 环境注入 · 二阶段本机活体界面抓拍脚本（零新增 npm 依赖）。
 *
 * 仅允许抓拍本机回环地址（127.0.0.1 / localhost / ::1），
 * 使用本机已有 Chromium（Remotion 缓存 / Playwright 缓存 / 系统浏览器）
 * 通过 CDP 获取真实高清截图与核心语义 DOM 几何布局树（不含任何绝对路径泄露）。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'

function parseArgs(argv) {
  const args = {}
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i]
    if (!key.startsWith('--')) continue
    const name = key.slice(2)
    const next = argv[i + 1]
    if (next && !next.startsWith('--')) {
      args[name] = next
      i++
    } else {
      args[name] = 'true'
    }
  }
  return args
}

export function isLoopbackUrl(raw) {
  if (!raw || typeof raw !== 'string') return false
  let u
  try {
    u = new URL(raw.trim())
  } catch {
    return false
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false
  const host = u.hostname.toLowerCase()
  return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]'
}

function findExecutableInPath(names) {
  const pathEnv = process.env.PATH || ''
  const dirs = pathEnv.split(path.delimiter).filter(Boolean)
  for (const name of names) {
    for (const dir of dirs) {
      const candidate = path.join(dir, name)
      try {
        fs.accessSync(candidate, fs.constants.X_OK)
        if (fs.statSync(candidate).isFile()) return candidate
      } catch { /* 忽略不可执行候选 */ }
    }
  }
  return null
}

function findInGlobs() {
  const home = os.homedir()
  const roots = [
    path.join(home, '.cache', 'fengmotion', 'remotion-browser'),
    path.join(home, '.local', 'opt', 'fengmotion-desktop-v0.2.0', 'app', 'resources', 'remotion', 'node_modules', '.remotion'),
    path.join(home, '.cache', 'ms-playwright'),
  ]
  const found = []
  const visit = (dir, depth) => {
    if (depth > 4) return
    let entries
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        visit(full, depth + 1)
      } else if (entry.isFile() && (
        entry.name === 'chrome-headless-shell' ||
        entry.name === 'chrome-headless-shell.exe' ||
        entry.name === 'chrome' ||
        entry.name === 'chrome.exe'
      )) {
        try {
          fs.accessSync(full, fs.constants.X_OK)
          found.push(full)
        } catch { /* skip */ }
      }
    }
  }
  for (const r of roots) visit(r, 0)
  return found.sort().reverse()[0] || null
}

export function resolveChromiumBinary(explicit) {
  if (explicit && fs.existsSync(explicit)) return explicit
  const envBin = process.env.FENGMOTION_ENV_BROWSER?.trim()
  if (envBin && fs.existsSync(envBin)) return envBin
  return findInGlobs() || findExecutableInPath(['chromium', 'chromium-browser', 'google-chrome', 'google-chrome-stable', 'chrome'])
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms))
}

async function capture({ url, outImage, outDom, theme, width, height, waitMs, browser }) {
  if (!isLoopbackUrl(url)) {
    const err = { ok: false, code: 'forbidden_url', message: '仅允许抓拍本机回环地址（127.0.0.1 / localhost / ::1）' }
    process.stdout.write(JSON.stringify(err) + '\n')
    process.exit(2)
  }
  const chromeBin = resolveChromiumBinary(browser)
  if (!chromeBin) {
    const err = { ok: false, code: 'browser_unavailable', message: '未检测到可用的本机 Chromium / Chrome 浏览器' }
    process.stdout.write(JSON.stringify(err) + '\n')
    process.exit(3)
  }

  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-env-cap-'))
  const chrome = spawn(chromeBin, [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu-sandbox',
    '--disable-dev-shm-usage',
    `--window-size=${width},${height}`,
    '--remote-debugging-port=0',
    `--user-data-dir=${userDataDir}`,
    'about:blank',
  ], { stdio: ['ignore', 'pipe', 'pipe'] })

  let ws
  try {
    const wsUrl = await new Promise((resolve, reject) => {
      let buf = ''
      const timer = setTimeout(() => reject(new Error('启动无头浏览器超时')), 15000)
      chrome.once('error', (e) => { clearTimeout(timer); reject(e) })
      chrome.stderr.on('data', (chunk) => {
        buf += chunk.toString()
        const m = buf.match(/DevTools listening on (ws:\/\/[^\s]+)/)
        if (m) {
          clearTimeout(timer)
          resolve(m[1])
        }
      })
      chrome.once('exit', (code) => {
        clearTimeout(timer)
        reject(new Error(`浏览器提前退出（code=${code}）`))
      })
    })

    ws = new WebSocket(wsUrl)
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('连接浏览器调试端口超时')), 10000)
      ws.addEventListener('open', () => { clearTimeout(t); resolve() }, { once: true })
      ws.addEventListener('error', () => { clearTimeout(t); reject(new Error('CDP WebSocket 连接失败')) }, { once: true })
    })

    let seq = 0
    const pending = new Map()
    ws.addEventListener('message', (ev) => {
      let msg
      try { msg = JSON.parse(ev.data) } catch { return }
      if (msg.id && pending.has(msg.id)) {
        const entry = pending.get(msg.id)
        pending.delete(msg.id)
        if (msg.error) entry.reject(new Error(JSON.stringify(msg.error)))
        else entry.resolve(msg.result)
      }
    })
    const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
      const id = ++seq
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(new Error(`CDP 调用超时: ${method}`))
      }, 20000)
      pending.set(id, {
        resolve: (v) => { clearTimeout(timer); resolve(v) },
        reject: (e) => { clearTimeout(timer); reject(e) },
      })
      ws.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }))
    })

    const { targetId } = await send('Target.createTarget', { url: 'about:blank' })
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
    await send('Page.enable', {}, sessionId)
    await send('Runtime.enable', {}, sessionId)
    await send('Emulation.setDeviceMetricsOverride', {
      width, height, deviceScaleFactor: 1, mobile: false,
    }, sessionId)

    await send('Page.navigate', { url }, sessionId)
    await sleep(Math.max(400, Math.min(8000, waitMs)))

    if (theme === 'dark' || theme === 'light') {
      await send('Runtime.evaluate', {
        expression: `(() => {
          document.documentElement.setAttribute('data-theme', ${JSON.stringify(theme)});
          try { document.body?.setAttribute('data-theme', ${JSON.stringify(theme)}); } catch {}
        })()`,
      }, sessionId)
      await sleep(300)
    }

    const domEval = await send('Runtime.evaluate', {
      returnByValue: true,
      expression: `(() => {
        const clean = (s) => String(s || '').replace(/\\s+/g, ' ').trim().slice(0, 100);
        const stripPaths = (s) => s.replace(/\\/(?:home|Users)\\/[^\\s/]+\\/?/g, '~/').replace(/[A-Za-z]:\\\\Users\\\\[^\\\\\\s]+\\\\?/g, '%USERPROFILE%\\\\');
        const rootStyle = getComputedStyle(document.documentElement);
        const bodyStyle = getComputedStyle(document.body || document.documentElement);
        const selector = 'header, nav, aside, main, section, button, [role="button"], [role="tab"], input, textarea, h1, h2, h3';
        const seen = new Set();
        const nodes = [];
        for (const el of document.querySelectorAll(selector)) {
          if (nodes.length >= 120) break;
          const rect = el.getBoundingClientRect();
          if (rect.width < 12 || rect.height < 12 || rect.bottom < 0 || rect.right < 0 || rect.top > ${height} || rect.left > ${width}) continue;
          const cs = getComputedStyle(el);
          if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) < 0.05) continue;
          const tag = el.tagName.toLowerCase();
          const role = el.getAttribute('role') || '';
          const label = stripPaths(clean(el.getAttribute('aria-label') || el.getAttribute('placeholder') || ''));
          const text = tag === 'section' || tag === 'main' || tag === 'aside' || tag === 'nav'
            ? ''
            : stripPaths(clean(el.innerText || el.textContent || ''));
          const key = tag + ':' + Math.round(rect.x) + ':' + Math.round(rect.y) + ':' + Math.round(rect.width) + ':' + Math.round(rect.height);
          if (seen.has(key)) continue;
          seen.add(key);
          nodes.push({
            tag,
            ...(role ? { role } : {}),
            ...(label ? { label } : {}),
            ...(text ? { text } : {}),
            rect: { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.width), h: Math.round(rect.height) },
            style: {
              bg: cs.backgroundColor,
              color: cs.color,
              fontSize: cs.fontSize,
              fontFamily: cs.fontFamily.split(',').slice(0, 2).join(',').trim(),
              borderRadius: cs.borderRadius,
              border: cs.borderTopWidth !== '0px' ? (cs.borderTopWidth + ' ' + cs.borderTopColor) : 'none',
            },
          });
        }
        return {
          title: stripPaths(clean(document.title)),
          viewport: { width: ${width}, height: ${height} },
          theme: document.documentElement.getAttribute('data-theme') || null,
          root: {
            bg: bodyStyle.backgroundColor,
            color: bodyStyle.color,
            fontFamily: rootStyle.fontFamily.split(',').slice(0, 3).join(',').trim(),
            fontSize: bodyStyle.fontSize,
          },
          nodeCount: nodes.length,
          nodes,
        };
      })()`,
    }, sessionId)

    const domData = domEval?.result?.value || { title: '', viewport: { width, height }, theme: theme || null, root: {}, nodeCount: 0, nodes: [] }
    const shot = await send('Page.captureScreenshot', { format: 'png' }, sessionId)
    const imgBuf = Buffer.from(shot.data, 'base64')
    fs.mkdirSync(path.dirname(outImage), { recursive: true })
    fs.writeFileSync(outImage, imgBuf)
    const domText = JSON.stringify(domData, null, 2)
    fs.mkdirSync(path.dirname(outDom), { recursive: true })
    fs.writeFileSync(outDom, domText, 'utf8')

    process.stdout.write(JSON.stringify({
      ok: true,
      title: domData.title || '',
      width,
      height,
      theme: domData.theme || theme || null,
      nodeCount: domData.nodeCount || 0,
      imageBytes: imgBuf.length,
      domBytes: Buffer.byteLength(domText, 'utf8'),
    }) + '\n')
  } finally {
    try { ws?.close() } catch { /* ignore */ }
    try { chrome.kill('SIGKILL') } catch { /* ignore */ }
    try { fs.rmSync(userDataDir, { recursive: true, force: true }) } catch { /* ignore */ }
  }
}

const isMain = import.meta.url === `file://${process.argv[1]}`
if (isMain) {
  const args = parseArgs(process.argv.slice(2))
  const width = Math.max(320, Math.min(2560, Number(args.width) || 1440))
  const height = Math.max(240, Math.min(1600, Number(args.height) || 900))
  const waitMs = Math.max(400, Math.min(8000, Number(args['wait-ms']) || 1200))
  if (!args.url || !args['out-image'] || !args['out-dom']) {
    process.stdout.write(JSON.stringify({ ok: false, code: 'invalid_args', message: '缺少 --url / --out-image / --out-dom 参数' }) + '\n')
    process.exit(1)
  }
  capture({
    url: args.url,
    outImage: path.resolve(args['out-image']),
    outDom: path.resolve(args['out-dom']),
    theme: args.theme || null,
    width,
    height,
    waitMs,
    browser: args.browser || null,
  }).catch((err) => {
    process.stdout.write(JSON.stringify({ ok: false, code: 'capture_failed', message: String(err?.message || err) }) + '\n')
    process.exit(1)
  })
}
