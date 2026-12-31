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
    const decoded = decodeURIComponent(u.pathname + u.search + u.hash)
    if (scrub(decoded, os.userInfo().username) !== decoded) return false
  } catch {
    return false
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false
  if (u.username || u.password || !/^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?=[:/?#]|$)/i.test(raw.trim())) return false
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
    path.join(home, '.local', 'opt', 'fengmotion-desktop', 'app', 'resources', 'remotion', 'node_modules', '.remotion'),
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

export function capturePlan(steps) {
  if (steps == null) return [{ action: 'capture' }]
  if (!Array.isArray(steps) || !steps.length || steps.length > 12) throw new Error('invalid_steps')
  let shots = 0
  for (const step of steps) {
    const field = new Map([['click', 'selector'], ['hover', 'selector'], ['theme', 'theme'], ['wait', 'ms'], ['capture', 'label']]).get(step?.action)
    if (!field || Object.keys(step).some(k => k !== 'action' && k !== field)) throw new Error('invalid_steps')
    if (field === 'selector' && (typeof step.selector !== 'string' || !step.selector.trim() || step.selector.length > 200)) throw new Error('invalid_steps')
    if (field === 'theme' && !['dark', 'light', 'tactile'].includes(step.theme)) throw new Error('invalid_steps')
    if (field === 'ms' && (!Number.isInteger(step.ms) || step.ms < 0 || step.ms > 3000)) throw new Error('invalid_steps')
    if (field === 'label' && (++shots > 8 || (step.label != null && (typeof step.label !== 'string' || step.label.length > 60)))) throw new Error('invalid_steps')
  }
  if (!shots || steps.at(-1).action !== 'capture') throw new Error('invalid_steps')
  return steps
}

// 在浏览器外再清洗整个返回值，页面不能覆盖此函数。
function scrub(value, username) {
  let text = value.replace(/(?:(?<![A-Za-z])[A-Za-z]:[\\/]|\\\\|\/(?:home|users|private|tmp|var|opt|root|usr|etc|mnt|volumes|srv|workspace|data)\/)[^\s"'<>]*/gi, '~')
    .replace(/([?&](?:token|password|api[_-]?key|secret|access_token)=)[^&#\s]+/gi, '$1~')
  if (username) text = text.replaceAll(username, '~')
  return text
}

function indexed(file, i) {
  const ext = path.extname(file)
  return i ? file.slice(0, file.length - ext.length) + '-' + (i + 1) + ext : file
}

export function recordPlan(steps) {
  if (!Array.isArray(steps) || !steps.length || steps.length > 32) throw new Error('invalid_steps')
  for (const step of steps) {
    const action = step?.action
    if (action === 'type') {
      if (Object.keys(step).some(k => k !== 'action' && k !== 'selector' && k !== 'text')) throw new Error('invalid_steps')
      if (typeof step.selector !== 'string' || !step.selector.trim() || step.selector.length > 200) throw new Error('invalid_steps')
      if (typeof step.text !== 'string' || step.text.length > 200) throw new Error('invalid_steps')
      continue
    }
    const field = new Map([['click', 'selector'], ['hover', 'selector'], ['theme', 'theme'], ['wait', 'ms'], ['capture', 'label']]).get(action)
    if (!field || Object.keys(step).some(k => k !== 'action' && k !== field)) throw new Error('invalid_steps')
    if (field === 'selector' && (typeof step.selector !== 'string' || !step.selector.trim() || step.selector.length > 200)) throw new Error('invalid_steps')
    if (field === 'theme' && !['dark', 'light', 'tactile'].includes(step.theme)) throw new Error('invalid_steps')
    if (field === 'ms' && (!Number.isInteger(step.ms) || step.ms < 0 || step.ms > 5000)) throw new Error('invalid_steps')
    if (field === 'label' && step.label != null && (typeof step.label !== 'string' || step.label.length > 60)) throw new Error('invalid_steps')
  }
  return steps
}

function resolveFfmpeg(explicit) {
  if (explicit && fs.existsSync(explicit)) return explicit
  if (process.env.FFMPEG && fs.existsSync(process.env.FFMPEG)) return process.env.FFMPEG
  return findExecutableInPath(['ffmpeg'])
}

async function capture({ url, outImage, outDom, theme, width, height, scale = 1, waitMs, browser, steps, recordVideo = null, outEvents = null, fps = 24, ffmpegBin = null }) {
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
  const resolvedFfmpeg = recordVideo ? resolveFfmpeg(ffmpegBin) : null
  if (recordVideo && !resolvedFfmpeg) {
    const err = { ok: false, code: 'ffmpeg_unavailable', message: '录屏模式需要可用的 ffmpeg 可执行文件' }
    process.stdout.write(JSON.stringify(err) + '\n')
    process.exit(4)
  }

  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-env-cap-'))
  const chrome = spawn(chromeBin, [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu-sandbox',
    '--disable-dev-shm-usage', '--disable-background-networking', '--no-first-run',
    '--disable-extensions', '--disable-sync', '--disable-quic', '--no-proxy-server',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1, EXCLUDE [::1]',
    `--window-size=${width},${height}`,
    '--remote-debugging-port=0',
    `--user-data-dir=${userDataDir}`,
    'about:blank',
  ], { stdio: ['ignore', 'pipe', 'pipe'] })

  let ws
  let ffmpegProc = null
  let screencastTimer = null
  const cleanup = () => {
    if (screencastTimer) { clearInterval(screencastTimer); screencastTimer = null }
    try { ws?.close() } catch { /* disconnected */ }
    try { ffmpegProc?.kill('SIGKILL') } catch { /* exited */ }
    try { chrome.kill('SIGKILL') } catch { /* exited */ }
    try { fs.rmSync(userDataDir, { recursive: true, force: true }) } catch { /* removed */ }
  }
  const deadline = setTimeout(() => {
    cleanup()
    process.stdout.write(JSON.stringify({ ok: false, code: 'capture_timeout', message: '抓拍超时' }) + '\n')
    process.exit(1)
  }, recordVideo ? 90000 : 38000)
  process.once('SIGTERM', () => { cleanup(); process.exit(1) })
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
    let latestFrame = null
    let sendRef = null
    ws.addEventListener('message', (ev) => {
      let msg
      try { msg = JSON.parse(ev.data) } catch { return }
      if (msg.method === 'Page.screencastFrame' && msg.params?.data) {
        latestFrame = Buffer.from(msg.params.data, 'base64')
        if (sendRef) {
          void sendRef('Page.screencastFrameAck', { sessionId: msg.params.sessionId }, msg.sessionId).catch(() => {})
        }
        return
      }
      if (msg.method === 'Fetch.requestPaused') {
        const { requestId, request } = msg.params
        if (msg.params.responseStatusCode) {
          const responseHeaders = msg.params.responseHeaders.filter(h => h.name.toLowerCase() !== 'set-cookie')
          responseHeaders.push({ name: 'Content-Security-Policy', value:
            "frame-src 'none'; worker-src 'none'; form-action 'none'; object-src 'none'; connect-src " + new URL(url).origin })
          void send('Fetch.continueResponse', { requestId, responseCode: msg.params.responseStatusCode, responseHeaders },
            msg.sessionId).catch(() => {})
          return
        }
        const allowed = ['GET', 'HEAD'].includes(request.method) && isLoopbackUrl(request.url)
          && new URL(request.url).origin === new URL(url).origin
        const headers = Object.entries(request.headers).filter(([key]) => !/^(authorization|cookie|proxy-authorization|x-api-key)$/i.test(key))
          .map(([name, value]) => ({ name, value }))
        void send(allowed ? 'Fetch.continueRequest' : 'Fetch.failRequest',
          allowed ? { requestId, headers } : { requestId, errorReason: 'BlockedByClient' }, msg.sessionId).catch(() => {})
        return
      }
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

    sendRef = send
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' })
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
    await send('Page.enable', {}, sessionId)
    await send('Runtime.enable', {}, sessionId)
    await send('Emulation.setDeviceMetricsOverride', {
      width, height, deviceScaleFactor: scale, mobile: false,
    }, sessionId)

    const cdp = (method, params) => send(method, params, sessionId)
    await cdp('Network.enable')
    await cdp('Network.setBypassServiceWorker', { bypass: true })
    await cdp('Network.setBlockedURLs', { urls: ['ws://*', 'wss://*', 'file://*', 'ftp://*'] })
    await cdp('Fetch.enable', { patterns: [
      { urlPattern: '*', requestStage: 'Request' },
      { urlPattern: '*', resourceType: 'Document', requestStage: 'Response' },
    ] })
    await send('Browser.setDownloadBehavior', { behavior: 'deny' })
    await cdp('Page.addScriptToEvaluateOnNewDocument', {
      source: `(() => {
        addEventListener('submit', e => e.preventDefault(), true)
        HTMLFormElement.prototype.submit = HTMLFormElement.prototype.requestSubmit = () => {}
        window.open = () => null
        for (const key of ['WebSocket', 'WebTransport', 'Worker', 'SharedWorker', 'RTCPeerConnection']) {
          Object.defineProperty(window, key, { value: undefined })
        }
      })()`,
    })
    // 使用独立脚本上下文。页面覆盖原生 DOM 或字符串方法时，不能截获脱敏参数或伪造返回值。
    const evaluate = async expression => {
      const { frameTree } = await cdp('Page.getFrameTree')
      const { executionContextId } = await cdp('Page.createIsolatedWorld', { frameId: frameTree.frame.id, worldName: 'fm-scout' })
      const result = await cdp('Runtime.evaluate', { expression, contextId: executionContextId, returnByValue: true })
      if (result.exceptionDetails) throw new Error('evaluation_failed')
      return result.result.value
    }
    const navigation = await cdp('Page.navigate', { url })
    if (navigation.errorText) throw new Error('navigation_failed')
    await sleep(waitMs)
    const applyTheme = async value => {
      await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: value === 'dark' ? 'dark' : 'light' }] })
      await evaluate(`document.documentElement.dataset.theme = document.body.dataset.theme = ${JSON.stringify(value)}`)
      await sleep(200)
    }
    if (theme) await applyTheme(theme)
    const username = os.userInfo().username
    const shots = []
    const actions = []
    const events = []
    let lastMouse = { x: Math.round(width / 2), y: Math.round(height / 2) }
    let recordStart = Date.now()
    let framesWritten = 0
    const pushEvent = (kind, x, y, extra = {}) => {
      const t = Math.max(0, Date.now() - recordStart)
      events.push({ t, frame: Math.round((t / 1000) * fps), x: Math.round(x), y: Math.round(y), kind, ...extra })
    }
    if (recordVideo) {
      fs.mkdirSync(path.dirname(recordVideo), { recursive: true })
      ffmpegProc = spawn(resolvedFfmpeg, [
        '-y', '-f', 'image2pipe', '-vcodec', 'mjpeg', '-r', String(fps), '-i', '-',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2',
        '-movflags', '+faststart', recordVideo,
      ], { stdio: ['pipe', 'ignore', 'pipe'] })
      await cdp('Page.startScreencast', { format: 'jpeg', quality: 92, everyNthFrame: 1 })
      // 首帧兜底：保证未发生滚动前也有底帧
      const initShot = await cdp('Page.captureScreenshot', { format: 'jpeg', quality: 92 })
      latestFrame = Buffer.from(initShot.data, 'base64')
      recordStart = Date.now()
      pushEvent('ready', lastMouse.x, lastMouse.y)
      const intervalMs = Math.max(16, Math.round(1000 / fps))
      screencastTimer = setInterval(() => {
        if (!latestFrame || !ffmpegProc || ffmpegProc.stdin.destroyed) return
        try {
          ffmpegProc.stdin.write(latestFrame)
          framesWritten++
        } catch { /* pipe closed */ }
      }, intervalMs)
    }
    const moveSmooth = async (toX, toY) => {
      if (!recordVideo) {
        await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: toX, y: toY })
        lastMouse = { x: toX, y: toY }
        return
      }
      const n = 10
      const fromX = lastMouse.x, fromY = lastMouse.y
      for (let i = 1; i <= n; i++) {
        const k = i / n
        const ease = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2
        const x = fromX + (toX - fromX) * ease
        const y = fromY + (toY - fromY) * ease
        await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
        pushEvent('move', x, y)
        await sleep(24)
      }
      lastMouse = { x: toX, y: toY }
    }
    for (const step of steps) {
      if (step.action === 'wait') {
        await sleep(step.ms)
        actions.push(step)
        continue
      }
      if (step.action === 'theme') {
        await applyTheme(step.theme)
        actions.push(step)
        if (recordVideo) pushEvent('theme', lastMouse.x, lastMouse.y, { theme: step.theme })
        continue
      }
      if (step.action === 'hover' || step.action === 'click' || step.action === 'type') {
        const target = await evaluate(`(() => {
          const el = document.querySelector(${JSON.stringify(step.selector)})
          if (!el || el.closest('input[type=file],input[type=password],a[download],[type=submit],form button:not([type=button])')) return null
          el.scrollIntoView({ block: 'nearest' })
          const r = el.getBoundingClientRect()
          const x = r.x + r.width / 2, y = r.y + r.height / 2
          const name = el.getAttribute('aria-label') || el.innerText || el.tagName
          if (!el.contains(document.elementFromPoint(x, y)) || /删除|清空|提交|支付|购买|退出|注销|delete|remove|submit|purchase/i.test(name)) return null
          return { x, y, name: name.slice(0, 100) }
        })()`)
        if (!target) throw new Error('unsafe_target')
        const { x, y } = target
        await moveSmooth(x, y)
        if (step.action === 'click' || step.action === 'type') {
          for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 })
          if (recordVideo) pushEvent('click', x, y, { selector: step.selector, label: scrub(target.name, username) })
        } else if (recordVideo) {
          pushEvent('hover', x, y, { selector: step.selector, label: scrub(target.name, username) })
        }
        if (step.action === 'type') {
          await cdp('Input.insertText', { text: step.text })
          if (recordVideo) pushEvent('type', x, y, { selector: step.selector, length: step.text.length })
        }
        actions.push({ action: step.action, ...target })
        await sleep(180)
        continue
      }
      if (!outImage || !outDom) continue
      const current = await evaluate('location.href')
      if (!isLoopbackUrl(current) || new URL(current).origin !== new URL(url).origin) throw new Error('navigation_failed')
      // 遮盖可见的宿主路径，表单值不进入坐标树。
      await evaluate(`(() => {
        const clean = ${scrub.toString()}
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
        while (walker.nextNode()) {
          const n = walker.currentNode
          if (n.parentElement?.closest('script,style,noscript')) continue
          const value = clean(n.nodeValue, ${JSON.stringify(username)})
          if (value !== n.nodeValue) n.nodeValue = value
        }
        for (const el of document.querySelectorAll('[placeholder],[alt]')) {
          for (const attr of ['placeholder','alt']) {
            const value = el.getAttribute(attr)
            if (value) el.setAttribute(attr, clean(value, ${JSON.stringify(username)}))
          }
        }
        for (const el of document.querySelectorAll('input,textarea')) {
          if (el.value) el.style.setProperty('color', 'transparent', 'important')
        }
      })()`)
      const domEval = await evaluate(`(() => {
          const clean = (s) => String(s || '').replace(/\\s+/g, ' ').trim().slice(0, 100);
          const rootStyle = getComputedStyle(document.documentElement);
          const bodyStyle = getComputedStyle(document.body || document.documentElement);
          const selector = 'header, nav, aside, main, section, button, a[href], [role="button"], [role="tab"], [role="menuitem"], [role="switch"], select, input, textarea, h1, h2, h3';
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
            const label = clean(el.getAttribute('aria-label') || el.getAttribute('placeholder') || '');
            const text = ['section', 'main', 'aside', 'nav', 'input', 'textarea', 'select'].includes(tag)
              ? ''
              : clean(el.innerText || el.textContent || '');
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
            title: clean(document.title),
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
        })()`)

      if (!domEval) throw new Error('missing_dom')
      const data = { ...domEval, url: current.split(/[?#]/)[0], actions: actions.splice(0), label: step.label ?? '' }
      const domText = JSON.stringify(data, (_, value) => typeof value === 'string' ? scrub(value, username).slice(0, 256) : value, 2)
      const dom = JSON.parse(domText)
      const shot = await cdp('Page.captureScreenshot', { format: 'png' })
      const imgBuf = Buffer.from(shot.data, 'base64')
      fs.mkdirSync(path.dirname(outImage), { recursive: true })
      fs.mkdirSync(path.dirname(outDom), { recursive: true })
      fs.writeFileSync(indexed(outImage, shots.length), imgBuf, { flag: 'wx' })
      fs.writeFileSync(indexed(outDom, shots.length), domText, { flag: 'wx' })
      shots.push({ title: dom.title, label: dom.label, width, height, theme: dom.theme || theme || null,
        nodeCount: dom.nodeCount, imageBytes: imgBuf.length, domBytes: Buffer.byteLength(domText) })
    }
    if (recordVideo && ffmpegProc) {
      if (screencastTimer) { clearInterval(screencastTimer); screencastTimer = null }
      try { await cdp('Page.stopScreencast') } catch { /* stopped */ }
      await new Promise((resolve) => {
        ffmpegProc.once('close', resolve)
        ffmpegProc.stdin.end()
      })
      if (outEvents) {
        fs.mkdirSync(path.dirname(outEvents), { recursive: true })
        fs.writeFileSync(outEvents, JSON.stringify({ fps, width, height, scale, frames: framesWritten, events }, null, 2))
      }
      process.stdout.write(JSON.stringify({ ok: true, video: path.basename(recordVideo), fps, width, height, scale, frames: framesWritten, shots }) + '\n')
    } else {
      process.stdout.write(JSON.stringify({ ok: true, ...shots[0], scale, shots }) + '\n')
    }
  } finally {
    clearTimeout(deadline)
    cleanup()
  }
}

const isMain = import.meta.url === `file://${process.argv[1]}`
if (isMain) {
  const args = parseArgs(process.argv.slice(2))
  const width = Math.max(320, Math.min(2560, Number(args.width) || 1440))
  const height = Math.max(240, Math.min(1600, Number(args.height) || 900))
  const scale = Math.max(1, Math.min(2, Number(args.scale) || 1))
  const fps = Math.max(1, Math.min(30, Math.round(Number(args.fps) || 24)))
  const waitMs = Math.max(400, Math.min(8000, Number(args['wait-ms']) || 1200))
  const recordVideo = args['record-video'] ? path.resolve(args['record-video']) : null
  if (!args.url || (!recordVideo && (!args['out-image'] || !args['out-dom']))) {
    process.stdout.write(JSON.stringify({ ok: false, code: 'invalid_args', message: '缺少 --url / --out-image / --out-dom 参数' }) + '\n')
    process.exit(1)
  }
  let steps
  try {
    steps = recordVideo
      ? recordPlan(args.steps ? JSON.parse(args.steps) : [{ action: 'wait', ms: 1000 }])
      : capturePlan(args.steps ? JSON.parse(args.steps) : null)
    if (args.theme && !['dark', 'light', 'tactile'].includes(args.theme)) throw new Error()
  } catch {
    process.stdout.write(JSON.stringify({ ok: false, code: 'invalid_steps', message: '抓拍步骤无效或超过上限' }) + '\n')
    process.exit(2)
  }
  capture({
    steps,
    url: args.url,
    outImage: args['out-image'] ? path.resolve(args['out-image']) : null,
    outDom: args['out-dom'] ? path.resolve(args['out-dom']) : null,
    theme: args.theme || null,
    width,
    height,
    scale,
    waitMs,
    browser: args.browser || null,
    recordVideo,
    outEvents: args['out-events'] ? path.resolve(args['out-events']) : null,
    fps,
    ffmpegBin: args.ffmpeg || null,
  }).catch((err) => {
    process.stdout.write(JSON.stringify({ ok: false, code: 'capture_failed', message: err.message === 'unsafe_target' ? '目标不可见或操作受限' : '请检查本机页面和抓拍步骤' }) + '\n')
    process.exit(1)
  })
}
