/**
 * FengMotion 桌面壳（最小可用版）
 *
 * 设计要点（每条都对应一个已查明的真实约束，不要随意改）：
 *
 * 1. 不用 file:// 加载 dist。
 *    src/editor/service.ts 用 fetch('./editor-sources/token/manifest.json')，
 *    Chrome/Electron 的 fetch 不支持 file: 协议，会直接抛错；
 *    src/data/myAssets.ts 还有运行时拼出的 '/ledger/xxx.jpg' 绝对路径。
 *    因此这里注册自定义协议 fengmotion://，由主进程把请求映射到 dist 目录。
 *    这样既绕开 fetch 限制，也让以 / 开头的绝对路径自然指向 dist 根。
 *
 * 2. 窗口必须等 app.whenReady() 之后才创建，协议必须先注册再加载页面。
 *
 * 3. 后端地址来自外接服务或随包后端的实际端口，由壳交给渲染进程。
 */

import electron from 'electron'
import { saveFilm } from './save-film'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { copyLibrary, libraryDestination } from './library'
import { configureNetwork, proxyAddress } from './network'
import { accessSync, constants, existsSync, closeSync, openSync, statSync, unlinkSync } from 'node:fs'
import { HARNESS_CLIS, planHarnessLaunch } from './harness-cli'
import { taskNotice, backendSettings, executables, inspectStorage, loadPreferences, modelReady, normalizePreferences, persistPreferences, storageRoots,
  type Credential, type DesktopPreferences, type Executable } from './preferences'
import { pathToFileURL } from 'node:url'
import { BackendSession, relaunchOptions, showOnFirstPaint } from './launch'
import {
  cancelUpdateDownload,
  checkForUpdates,
  downloadUpdate,
  getUpdateState,
  initUpdater,
  openReleasePage,
  quitAndInstall,
  setAutoCheckEnabled,
  setAutoRestart,
  stopUpdater,
} from './updater'
import {
  getWindowChrome,
  performWindowAction,
  watchWindowState,
  type WindowAction,
} from './window-chrome'

/**
 * 关于模块格式（已实测，勿改回 ESM）：
 *
 * 这份主进程必须编译成 **CJS**（.cjs）。原因是 Electron 45 的 `electron` 模块
 * 是纯 CJS 导出（类型上写作 `export = Electron.CrossProcessExports`），
 * 在 ESM 主进程里三种写法全部拿不到 API：
 *   · `import { app } from 'electron'` → SyntaxError: does not provide an export named 'BrowserWindow'
 *   · `import electron from 'electron'` → 得到一个空对象（protocol/app 全是 undefined）
 *   · `import * as ns from 'electron'` → 命名空间里只有空的 'module.exports' 键
 *
 * 编译成 CJS 后，`import electron from 'electron'` 经 TS 的 __importDefault 变成
 * `{ default: module.exports }`，default 正是完整的 electron API，可用。
 */
const { app, BrowserWindow, ipcMain, protocol, net, dialog, Menu, shell } = electron

/**
 * 类型别名：解构出来的 BrowserWindow 是「值」，不能直接当类型用
 * （否则报 TS2749）。类型要从 electron 命名空间取。
 */
type BrowserWindowType = InstanceType<typeof BrowserWindow>

/** 自定义协议名。用 fengmotion:// 而不占用 app://，避免与 Chromium 保留名冲突。 */
const SCHEME = 'fengmotion'

/** 支持通过环境变量隔离多版本桌面端（如 v0.2.0 独立 userData 与单实例锁）。 */
const APP_NAME = process.env.FENGMOTION_APP_NAME || 'FengMotion'
const DESKTOP_NAME = process.env.FENGMOTION_DESKTOP_NAME || 'fengmotion.desktop'

const backend = new BackendSession()

/**
 * 定位 dist 根目录。
 *
 * 注意：编译产物在 electron/build/ 下，所以不能只往上找一级 —— 那会得到
 * electron/dist（不存在）。这里按「开发 → 安装后 → 打包」三种形态依次探测，
 * 取第一个含 index.html 的目录。
 */
function resolveDistRoot(): string {
  const candidates = [
    process.env.FENGMOTION_DIST,
    // 用户级安装布局：opt/fengmotion-desktop/app/main.cjs → 同目录下的 dist
    path.join(__dirname, 'dist'),
    // 开发布局：electron/build/main.cjs → 上两级是仓库根，dist 在那里
    path.join(__dirname, '..', '..', '..', 'frontend', 'dist'),
    // 打包后：app.getAppPath() 指向 resources/app
    path.join(app.getAppPath(), 'dist'),
    path.join(process.resourcesPath ?? '', 'app', 'dist'),
  ].filter((p): p is string => Boolean(p))

  for (const candidate of candidates) {
    if (existsSync(path.join(candidate, 'index.html'))) return candidate
  }
  throw new Error(`找不到构建产物 dist（已查找：${candidates.join('、')}）。请先运行 npm run build。`)
}

// 协议必须在 whenReady 之前声明特权：standard 让它有正常的 origin（不是 null），
// 这样 CORS、localStorage、相对路径解析都按常规网页行为工作。
protocol.registerSchemesAsPrivileged([
  {
    scheme: SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
])

let DIST_ROOT = ''

/**
 * 把 fengmotion://app/<path> 映射到 dist 下的文件。
 *
 * host 固定为 app（见 loadURL）；资源路径相对 './'，因此 './assets/x.js'
 * 解析为 fengmotion://app/assets/x.js，'/ledger/x.jpg' 解析为 fengmotion://app/ledger/x.jpg，
 * 两种情况都落在 dist 根，正是想要的行为。
 */
function resolveDistFile(requestUrl: URL): string | null {
  let pathname: string
  try {
    pathname = decodeURIComponent(requestUrl.pathname)
  } catch {
    return null
  }
  if (pathname === '/' || pathname === '') pathname = '/index.html'
  const normalized = path.normalize(path.join(DIST_ROOT, pathname))
  const root = path.normalize(DIST_ROOT)
  // 安全：只允许 dist 根之内的文件，拒绝 ../ 逃逸
  if (!normalized.startsWith(root + path.sep)) return null
  return normalized
}

function registerAppProtocol(): void {
  protocol.handle(SCHEME, async (request) => {
    const filePath = resolveDistFile(new URL(request.url))
    if (!filePath) return new Response('Forbidden', { status: 403 })
    return net.fetch(pathToFileURL(filePath).toString())
  })
}

/** 应用图标：安装形态下由 .desktop 提供，这里给窗口和任务栏用。 */
function resolveIconPath(): string | undefined {
  const candidates = [
    // 用户级安装：图标随 app 一起放
    path.join(__dirname, 'build', 'icons', '512x512.png'),
    // 开发布局
    path.join(__dirname, '..', '..', 'build', 'icons', '512x512.png'),
    path.join(__dirname, '..', '..', '..', 'frontend', 'public', 'favicon.png'),
  ]
  return candidates.find((p) => existsSync(p))
}

let quitting = false
let tray: Electron.Tray | null = null
let preferences: DesktopPreferences
let settingsUnavailable = false

function restoreWindow() {
  const win = BrowserWindow.getAllWindows()[0]
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

function ensureTray(): boolean {
  if (tray) return true
  try {
    const icon = electron.nativeImage.createFromPath(resolveIconPath() ?? path.join(DIST_ROOT, 'assets/brand/fengmotion-mark.png'))
    if (icon.isEmpty()) return false
    const handle = new electron.Tray(icon.resize({ width: 18, height: 18 }))
    handle.setToolTip(APP_NAME)
    handle.on('click', restoreWindow)
    handle.setContextMenu(Menu.buildFromTemplate([
      { label: '显示 FengMotion', click: restoreWindow },
      { label: '退出', click: () => app.quit() },
    ]))
    tray = handle
    return true
  } catch { return false }
}

function trusted(event: Electron.IpcMainInvokeEvent) {
  if (event.senderFrame !== event.sender.mainFrame || !event.senderFrame.url.startsWith('fengmotion://app/')) {
    throw new Error('仅应用主窗口可以访问桌面偏好')
  }
}

const providers = {
  github: { variable: 'FENGMOTION_GITHUB_TOKEN', url: 'https://api.github.com/user' },
  dashscope: { variable: 'DASHSCOPE_API_KEY', url: 'https://dashscope.aliyuncs.com/compatible-mode/v1/models' },
}
function secureStore() {
  return electron.safeStorage.isEncryptionAvailable() && (process.platform !== 'linux'
    || !['basic_text', 'unknown'].includes(electron.safeStorage.getSelectedStorageBackend()))
}

function credential(key: Credential) {
  const inherited = process.env[providers[key].variable]
  if (inherited) return inherited
  const cipher = preferences.encrypted[key]
  if (!cipher || !secureStore()) return undefined
  try { return electron.safeStorage.decryptString(Buffer.from(cipher, 'base64')) } catch { return undefined }
}

async function configureDesktop() {
  const file = path.join(app.getPath('userData'), 'desktop-preferences.json')
  try { preferences = loadPreferences(file) } catch {
    preferences = normalizePreferences({})
    settingsUnavailable = true
    console.warn('[settings] 无法读取桌面偏好，保留原文件')
  }
  const managed = !process.env.FENGMOTION_API_BASE
  const save = (patch: Partial<DesktopPreferences>) => {
    preferences = persistPreferences(file, { ...preferences, ...patch })
  }
  const roots = storageRoots(path.join(app.getPath('userData'), 'data'), preferences.workspace)
  if (preferences.library) roots.library = preferences.library
  if (managed && preferences.pendingLibrary) {
    const target = preferences.pendingLibrary
    try {
      await copyLibrary(roots.library, target)
      save({ library: target, pendingLibrary: '' })
      roots.library = target
    } catch {
      dialog.showErrorBox('素材库迁移未完成', '继续使用原目录。请检查磁盘空间、写入权限与目标位置，或在设置中取消迁移。')
    }
  }
  const launch = backendSettings(preferences)
  const control = randomUUID()
  const env: NodeJS.ProcessEnv = { ...launch.env, FENGMOTION_DESKTOP_CONTROL: control }
  let relay
  try {
    relay = await configureNetwork(electron.session.defaultSession, preferences.proxyMode, preferences.proxy, managed)
  } catch {
    dialog.showErrorBox('网络代理启动失败', '请在设置中检查代理配置并重启。已暂停外部服务访问。')
    await electron.session.defaultSession.setProxy({ mode: 'fixed_servers', proxyRules: 'http://127.0.0.1:1' })
    relay = { port: 1, close: async () => {} }
  }
  if (relay) {
    env.FENGMOTION_ASR_PROXY = 'http://127.0.0.1:' + relay.port
    app.once('will-quit', () => { void relay.close(true) })
  }
  if (preferences.proxyMode !== 'system') {
    for (const key of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy']) {
      env[key] = preferences.proxyMode === 'direct' ? undefined : preferences.proxy
    }
    env.NO_PROXY = env.no_proxy = 'localhost,127.0.0.1,::1'
  }
  ipcMain.handle('fengmotion:asr', async (event, action: unknown) => {
    trusted(event)
    if (!managed || !backend.managedAlive || !['status', 'download', 'delete'].includes(String(action)) || typeof action !== 'string') {
      throw new Error('转写服务不可用')
    }
    const response = await fetch(backend.apiBase + '/desktop/asr/' + action, {
      method: 'POST', headers: { 'X-FengMotion-Desktop': control }, redirect: 'error', signal: AbortSignal.timeout(5000),
    })
    if (!response.ok) throw new Error(response.status === 409 ? '模型正在使用' : '无法管理转写模型')
    const state = await response.json() as Record<string, unknown>
    if (['ready', 'downloading', 'failed', 'canDownload'].some(key => typeof state[key] !== 'boolean')) throw new Error('无效的转写状态')
    return { ready: state.ready, downloading: state.downloading, failed: state.failed, canDownload: state.canDownload }
  })
  const cli = planHarnessLaunch({ env: process.env })
  const detected: Record<string, string | undefined> = {
    dshHome: process.env.DSH_HOME,
    codexHome: process.env.FENGMOTION_HARNESS_CODEX_HOME || process.env.CODEX_HOME,
  }
  for (const spec of HARNESS_CLIS) {
    detected[spec.id] = cli.found[spec.id] ?? spec.envNames.map(name => process.env[name]).find(Boolean)
  }
  for (const key of ['github', 'dashscope'] as const) {
    const token = managed && credential(key)
    if (!token || process.env[providers[key].variable]) continue
    // 桌面保存的凭据只用于对应的官方服务，避免被自定义检索地址意外接收。
    if (key === 'dashscope') launch.args.push('--fengmotion.retrieval.embedding.endpoint=https://dashscope.aliyuncs.com/compatible-mode/v1/embeddings')
    env[providers[key].variable] = token
  }
  let scan: Promise<Awaited<ReturnType<typeof inspectStorage>>> | null = null
  ipcMain.handle('fengmotion:disk', async (event, clear) => {
    trusted(event)
    if (!managed || settingsUnavailable || (scan && clear === true)) throw new Error('当前无法扫描磁盘')
    if (scan) return scan
    scan = inspectStorage(roots, clear === true)
    try { return await scan } finally { scan = null }
  })
  ipcMain.handle('fengmotion:preferences', async (event, action: unknown, key: unknown, value: unknown) => {
    trusted(event)
    if (settingsUnavailable) throw new Error('无法读取桌面偏好')
    if (!managed && action !== 'read' && key !== 'exports' && key !== 'reveal' && key !== 'tray' && key !== 'taskNotifications' && key !== 'updates') {
      throw new Error('外接后端不可配置')
    }
    if (action === 'pick' && typeof key === 'string') {
      const folder = ['workspace', 'exports', 'codexHome', 'dshHome', 'library'].includes(key)
      if (!folder && !executables.includes(key as Executable)) throw new Error('无效路径项')
      const result = await dialog.showOpenDialog({ properties: folder ? ['openDirectory', 'createDirectory'] : ['openFile'] })
      const selected = result.filePaths[0]
      if (!result.canceled && selected) {
        if (folder) {
          if (path.parse(selected).root === selected) throw new Error('请选择子目录')
          if (!statSync(selected).isDirectory()) throw new Error('请选择目录')
          accessSync(selected, constants.W_OK)
          if (key === 'library') {
            if (!preferences.library) await mkdir(roots.library, { recursive: true })
            const target = await libraryDestination(roots.library, selected)
            const choice = await dialog.showMessageBox({
              type: 'question', message: '下次启动时复制并校验素材库？',
              detail: '新目录：' + target + '\n仅在校验通过后切换，原目录会保留。请确保空间足够，迁移期间不要修改原库。',
              buttons: ['取消', '安排迁移'], defaultId: 0, cancelId: 0,
            })
            if (choice.response === 1) save({ pendingLibrary: target })
          } else save({ [key]: selected })
        } else {
          if (!statSync(selected).isFile()) throw new Error('请选择可执行文件')
          accessSync(selected, constants.X_OK)
          save({ binaries: { ...preferences.binaries, [key]: selected } })
        }
      }
    } else if (action === 'reset' && typeof key === 'string') {
      if (key === 'exports') save({ exports: '' })
      else if (key === 'library') save({ pendingLibrary: '' })
      else if (key === 'workspace' || key === 'codexHome' || key === 'dshHome') save({ [key]: '' })
      else if (executables.includes(key as Executable)) save({ binaries: { ...preferences.binaries, [key]: undefined } })
      else throw new Error('无效路径项')
    } else if (action === 'open' && (key === 'workspace' || key === 'library' || key === 'exports' || key === 'codexHome' || key === 'dshHome')) {
      const target = key === 'library' ? roots.library : preferences[key]
      if (!target || !statSync(target).isDirectory() || await shell.openPath(target)) throw new Error('目录不可用')
    } else if (action === 'set') {
      if (key === 'proxy' && typeof value === 'string') {
        if (value === 'system' || value === 'direct') save({ proxyMode: value })
        else save({ proxyMode: 'custom', proxy: proxyAddress(value) })
      } else if (key === 'encoding' && (value === 'auto' || value === 'software')) save({ encoding: value })
      else if (key === 'pace' && (value === 'sketch' || value === 'direct')) save({ pace: value })
      else if ((key === 'transcribeImports' || key === 'tray' || key === 'taskNotifications' || key === 'reveal' || key === 'updates' || key === 'autoAsr') && typeof value === 'boolean') {
        if (key === 'tray' && value && !ensureTray()) throw new Error('无法创建系统托盘')
        save({ [key]: value })
        if (key === 'tray' && !value) { tray?.destroy(); tray = null }
        if (key === 'updates') setAutoCheckEnabled(value)
      } else if (typeof value === 'number' && (key === 'concurrency' && [0, 1, 2, 3, 4].includes(value)
        || key === 'timeout' && [0, 600, 1800].includes(value))) save({ [key]: value })
      else throw new Error('无效设置')
    } else if (managed && (key === 'github' || key === 'dashscope') && (action === 'secret' || action === 'test')) {
      const provider = providers[key]
      if (action === 'test') {
        const token = credential(key)
        if (!token) throw new Error('密钥不可用')
        try {
          const response = await net.fetch(provider.url, {
            headers: { Authorization: 'Bearer ' + token }, redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(12000),
          })
          await response.body?.cancel()
          if (!response.ok) throw new Error()
        } catch {
          // 不把可能包含请求头或服务响应的底层异常传回渲染进程。
          throw new Error('服务验证失败')
        }
      } else {
        if (process.env[provider.variable] || typeof value !== 'string' || value.length > 8192 || /[^\x21-\x7e]/.test(value)) throw new Error('无法更改密钥')
        if (value && !secureStore()) throw new Error('系统密钥存储不可用')
        const cipher = value.trim() ? electron.safeStorage.encryptString(value.trim()).toString('base64') : undefined
        save({ encrypted: { ...preferences.encrypted, [key]: cipher } })
      }
    } else if (action !== 'read') throw new Error('未知设置操作')

    const status = (key: Credential) => process.env[providers[key].variable] ? 'env'
      : !preferences.encrypted[key] ? 'empty' : credential(key) ? 'configured' : 'locked'
    // 明确列出允许跨过 preload 的字段。密文、凭据内容及子进程环境都不离开主进程。
    return {
      managed, packaged: app.isPackaged, taskNotifications: preferences.taskNotifications, tray: preferences.tray, reveal: preferences.reveal, updates: preferences.updates,
      exports: preferences.exports, autoAsr: preferences.autoAsr, timeout: preferences.timeout, concurrency: preferences.concurrency,
      workspace: preferences.workspace, activeWorkspace: roots.workspace, library: roots.library, binaries: preferences.binaries,
      proxyMode: preferences.proxyMode, proxy: preferences.proxy, encoding: preferences.encoding, pace: preferences.pace,
      transcribeImports: preferences.transcribeImports, pendingLibrary: preferences.pendingLibrary, dshHome: preferences.dshHome,
      detected, codexHome: preferences.codexHome, defaultWorkspace: normalizePreferences({}).workspace,
      ready: managed && await modelReady(roots.asr).catch(() => null),
      secure: managed && secureStore(), github: status('github'), dashscope: status('dashscope'),
    }
  })
  return { args: launch.args, env, proxyPort: relay?.port }
}

function configureExports(win: BrowserWindowType) {
  win.webContents.session.on('will-download', (event, item, source) => {
    if (source !== win.webContents || !item.getURL().startsWith('blob:fengmotion://app/')) return
    const name = item.getFilename()
    if (name !== path.basename(name) || /[\\/:]/.test(name) || !/\.(mp4|webm|mov)$/i.test(name)) return
    const { exports: folder, reveal } = preferences
    if (folder) {
      try {
        // 独占文件名，避免覆盖既有成片或同名的并发下载。
        const { name: stem, ext } = path.parse(name)
        let target = ''
        for (let i = 0; i < 1000; i++) {
          const candidate = path.join(folder, i ? `${stem} (${i})${ext}` : name)
          try {
            closeSync(openSync(candidate, 'wx'))
            target = candidate
            break
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
          }
        }
        if (!target) throw new Error('同名文件过多')
        item.setSavePath(target)
        item.once('done', (_, state) => {
          if (state !== 'completed') {
            try { if (statSync(target).size === 0) unlinkSync(target) } catch { /* 下载器可能已清理 */ }
          }
        })
      } catch {
        event.preventDefault()
        dialog.showErrorBox('无法导出成片', '请在设置中检查导出目录和写入权限。')
        return
      }
    }
    if (reveal) item.once('done', (_, state) => {
      if (state === 'completed') shell.showItemInFolder(item.getSavePath())
    })
  })
}

function createWindow(): BrowserWindowType {
  const icon = resolveIconPath()
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    backgroundColor: '#F2F1ED', // 与新版默认暖纸浅色主题的 --bg 一致，避免启动黑闪
    title: `${APP_NAME} · 创作空间`,
    ...(icon ? { icon } : {}),
    resizable: true,
    // 无边框一体化顶栏：macOS 保留原生交通灯；Linux/Windows 隐藏系统标题栏由前端绘制控制按钮
    ...(process.platform === 'darwin'
      ? { titleBarStyle: 'hidden' as const, trafficLightPosition: { x: 16, y: 14 } }
      : { frame: false }),
    // 双保险：即使有应用菜单，也让它默认隐藏（按 Alt 才出现）
    autoHideMenuBar: true,
    show: false, // 等首帧就绪再显示，避免看到空窗口
    webPreferences: {
      // 构建产物是 preload.cjs（见 scripts/build-electron.mjs 的说明）。
      // 写成 preload.js 会静默加载失败 —— 这个 bug 已修过一次，勿回退。
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  win.webContents.setBackgroundThrottling(true)
  watchWindowState(win)

  // 禁止渲染层 window.open 弹出未受控的新 Electron 窗口；http/https 外链交由系统浏览器打开
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      void shell.openExternal(url)
    }
    return { action: 'deny' }
  })

  configureExports(win)
  win.on('close', event => {
    if (quitting || !preferences.tray || !ensureTray()) return
    event.preventDefault()
    win.hide()
  })
  showOnFirstPaint(win)

  if (process.env.FENGMOTION_DEVTOOLS === '1') {
    win.webContents.openDevTools({ mode: 'detach' })
  }

  // 诊断：把渲染进程的报错回传到主进程终端，否则壳里出错只能靠 DevTools 看。
  win.webContents.on('console-message', (_event, level, message, line, sourceId) => {
    if (level >= 2) console.log(`[renderer:${level}] ${message} (${sourceId}:${line})`)
  })
  win.webContents.on('did-fail-load', (_e, code, desc, url) => {
    console.error(`[load-failed] ${code} ${desc} ${url}`)
  })
  let rendererReloads = 0
  win.webContents.on('render-process-gone', (_e, details) => {
    console.error(`[renderer-gone] ${details.reason} exitCode=${details.exitCode}`)
    if ((details.reason === 'crashed' || details.reason === 'oom') && rendererReloads < 2 && !win.isDestroyed()) {
      rendererReloads += 1
      console.warn(`[renderer-gone] 自动尝试恢复窗口（第 ${rendererReloads} 次）`)
      setTimeout(() => {
        if (!win.isDestroyed()) void win.loadURL(`${SCHEME}://app/index.html`)
      }, 800)
    }
  })

  // 验收用：设了 FENGMOTION_SCREENSHOT 就截一张图再退出，用于在无人值守环境里确认渲染结果。
  const shotPath = process.env.FENGMOTION_SCREENSHOT
  if (shotPath) {
    win.once('ready-to-show', () => {
      setTimeout(() => {
        void win.webContents
          .capturePage()
          .then(async (image) => {
            const { writeFile } = await import('node:fs/promises')
            await writeFile(shotPath, image.toPNG())
            console.log(`[screenshot] 已保存 ${shotPath}`)
          })
          .catch((error) => console.error('[screenshot] 失败', error))
          .finally(() => app.quit())
      }, 1500) // 留时间给首屏字体与视频帧
    })
  }

  void win.loadURL(`${SCHEME}://app/index.html`)
  return win
}

/**
 * 必须在 ready 之前设置应用名。
 *
 * app.getPath('userData') 由应用名决定，且在 ready 前就已定型：
 * 在 whenReady 里才 setName 的话，userData 仍是默认的 ~/.config/Electron ——
 * 结果是本应用和其他所有 Electron 应用共享同一份 localStorage，
 * 主题/设置会被串味（已实际观察到：设置被外部值覆盖成浅色）。
 */
app.setName(APP_NAME)

/**
 * Linux 上窗口与 .desktop 的关联靠这个，不是靠 BrowserWindow 的 icon。
 *
 * Electron 文档（electron.d.ts: setDesktopName）明确要求：
 *   「This API must be called before the ready event.」
 *   且必须与真实的 .desktop 文件名一致。
 *
 * 之前只设了 setName，窗口 app_id 变成 "FengMotion"，匹配不上
 * "fengmotion.desktop" → GNOME（尤其 Wayland 会话）拿不到图标，
 * 就回退成 Electron 默认图标。这正是 dock 栏图标不生效的原因。
 *
 * 注意：app_id 取的是去掉 .desktop 后缀的部分，即 "fengmotion"。
 */
app.setDesktopName(DESKTOP_NAME)

/* 验收用调试端口：Electron 会把未知命令行参数当成应用参数（实测报 bad option），
   所以走环境变量而不是 argv。默认关闭，只在内测/自动化时设
   FENGMOTION_DEBUG_PORT。必须在 ready 之前 appendSwitch 才生效。 */
const debugPort = process.env.FENGMOTION_DEBUG_PORT
if (debugPort && /^\d+$/.test(debugPort)) {
  app.commandLine.appendSwitch('remote-debugging-port', debugPort)
  app.commandLine.appendSwitch('remote-allow-origins', `http://127.0.0.1:${debugPort}`)
  console.log(`[debug] 已开启远程调试端口 ${debugPort}`)
}

// 单实例：避免重复启动开出多个窗口（Linux 上双击图标常见）。
const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', restoreWindow)

  void app.whenReady().then(async () => {
    DIST_ROOT = resolveDistRoot()
    // 首帧与偏好准备、素材迁移和后端启动并行。仅运行时地址的读取等待健康检查。
    const startup = configureDesktop().then(launch => {
      /* 打包态用 resources；开发态指向后端仓库根 —— backend.ts 会在其下找
         remotion/，而 backend/target 里没有那个工程（那里只有 jar）。

         用户级安装（install-desktop.mjs）既不是 electron-builder 打包态，
         也不在仓库里：它把壳放进 ~/.local/opt/fengmotion-desktop/app/，
         运行时资源放在同级 resources/。此时若仍按「开发态」去找
         ../../backend，就会指向 ~/.local/opt/backend —— 那里什么都没有，
         后端永远起不来，应用表现为「打开后用不了 AI」。
         所以第三分支显式探测同级 resources/。 */
      /* 注意这里是 __dirname 本身而不是它的上级：main.cjs 与 resources/
         是同一个 app/ 目录下的兄弟，安装脚本就是按这个布局铺的。 */
      const installedRoot = path.resolve(__dirname, 'resources')
      const resourcesRoot = app.isPackaged
        ? process.resourcesPath
        : existsSync(path.join(installedRoot, 'backend'))
          ? installedRoot
          : path.resolve(__dirname, '..', '..', '..', 'backend')
      return backend.start({
        launch,
        resourcesRoot,
        /* 数据目录必须与后端 application.yml 的 fengmotion.data-dir 默认值一致
           （Linux 上都是 ~/.config/FengMotion/data）。两处不一致会出现
           「开发态能看到项目、应用里报项目不存在」—— 因为实际读的是两个库。 */
        dataDir: path.join(app.getPath('userData'), 'data'),
        logFile: path.join(app.getPath('userData'), 'backend.log'),
        packaged: app.isPackaged,
      }, process.env.FENGMOTION_API_BASE)
    }).catch(() => { console.error('[desktop] 启动配置失败') })

    /**
     * 移除 Electron 的默认应用菜单（File / Edit / View / Window）。
     *
     * 这些是 Electron 自带的通用菜单，与产品无关，留在窗口顶部只会占掉一行高度、
     * 并且和自绘界面风格冲突。Linux/Windows 上直接置空即可彻底消失。
     * macOS 例外：完全移除会让 Cmd+Q、Cmd+C 等系统快捷键失效，所以保留一个空壳菜单。
     */
    if (process.platform === 'darwin') {
      Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }]))
    } else {
      Menu.setApplicationMenu(null)
    }
    registerAppProtocol()

    ipcMain.handle('fengmotion:runtime-config', async event => {
      trusted(event)
      await startup
      const apiBaseUrl = backend.apiBase
      return {
        apiBaseUrl,
        startupFailed: !apiBaseUrl,
        packaged: app.isPackaged,
        platform: process.platform,
        arch: process.arch,
        distRoot: DIST_ROOT,
      }
    })
    ipcMain.handle('fengmotion:restart-startup', event => {
      trusted(event)
      if (quitting) return
      app.relaunch(relaunchOptions(app.isPackaged, process.platform, process.env))
      app.quit()
    })
    ipcMain.handle('fengmotion:quit-startup', event => {
      trusted(event)
      app.quit()
    })

    // 桌面端专属能力：选目录（浏览器 webkitdirectory 拿不到绝对路径）。
    // 对应 docs/contracts/asset.md §3.3 的 POST /assets/import 按绝对路径导入。
    /* 更新通道 IPC：全部受 trusted(event) 校验保护。 */
    ipcMain.handle('fengmotion:update-state', event => {
      trusted(event)
      return getUpdateState()
    })
    ipcMain.handle('fengmotion:check-updates', event => {
      trusted(event)
      return checkForUpdates('manual')
    })
    ipcMain.handle('fengmotion:download-update', (event, options: unknown) => {
      trusted(event)
      const autoRestart = options && typeof options === 'object' && 'autoRestart' in options
        ? (options as { autoRestart?: unknown }).autoRestart === true
        : undefined
      return downloadUpdate(autoRestart === undefined ? undefined : { autoRestart })
    })
    ipcMain.handle('fengmotion:cancel-update-download', event => {
      trusted(event)
      return cancelUpdateDownload()
    })
    ipcMain.handle('fengmotion:set-update-auto-restart', (event, enabled: unknown) => {
      trusted(event)
      if (typeof enabled !== 'boolean') throw new Error('无效参数')
      return setAutoRestart(enabled)
    })
    ipcMain.handle('fengmotion:quit-and-install', event => {
      trusted(event)
      return quitAndInstall()
    })
    ipcMain.handle('fengmotion:open-release-page', event => {
      trusted(event)
      openReleasePage()
    })

    // 只允许打开壳自己管理的两个位置，外接后端没有可推断的本机路径。
    const diagnosticPaths = process.env.FENGMOTION_API_BASE ? null : {
      data: path.join(app.getPath('userData'), 'data'),
      log: path.join(app.getPath('userData'), 'backend.log'),
    }
    ipcMain.handle('fengmotion:diagnostic-paths', event => { trusted(event); return diagnosticPaths })
    ipcMain.handle('fengmotion:open-diagnostic', (event, key: unknown) => {
      trusted(event)
      if (!diagnosticPaths || (key !== 'data' && key !== 'log')) return '无法定位随包后端'
      return shell.openPath(diagnosticPaths[key])
    })

    ipcMain.handle('fengmotion:pick-directory', async () => {
      const result = await dialog.showOpenDialog({ properties: ['openDirectory'] })
      if (result.canceled || result.filePaths.length === 0) return null
      return result.filePaths[0]
    })

    // 渲染进程只持有回执，不能传任意文件系统路径。
    const savedFilms = new Map<string, string>()
    ipcMain.handle('fengmotion:reveal-film', (event, receipt: string) => {
      trusted(event)
      const file = savedFilms.get(receipt)
      if (!file || !existsSync(file)) return false
      shell.showItemInFolder(file)
      return true
    })
    ipcMain.handle('fengmotion:save-film', async (event, url: string, name: string) => {
      trusted(event)
      const win = BrowserWindow.fromWebContents(event.sender)
      if (!win) return { state: 'failed' }
      try {
        const saved = await saveFilm(backend.apiBase, url, name, preferences.exports, async defaultPath => {
          const choice = await dialog.showSaveDialog(win, { defaultPath })
          return choice.canceled ? undefined : choice.filePath
        })
        if (!saved) return { state: 'cancelled' }
        const receipt = randomUUID()
        if (savedFilms.size >= 64) savedFilms.delete(savedFilms.keys().next().value!)
        savedFilms.set(receipt, saved.file)
        try {
          if (preferences.reveal) shell.showItemInFolder(saved.file)
          else if (preferences.taskNotifications && (!win.isFocused() || win.isMinimized()) && electron.Notification.isSupported()) {
            const alert = new electron.Notification({ title: APP_NAME, body: '成片已保存，点击在文件夹中显示。' })
            alert.once('click', () => { if (existsSync(saved.file)) shell.showItemInFolder(saved.file) })
            alert.show()
          }
        } catch { /* 提醒或定位失败不改变已落盘结果。 */ }
        return { state: 'saved', receipt, name: path.basename(saved.file), bytes: saved.size }
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code
        return { state: 'failed', reason: code === 'ENOSPC' ? '磁盘空间不足' :
          ['EACCES', 'EPERM', 'EROFS'].includes(code ?? '') ? '没有目录写入权限' : '请检查成片和保存目录是否可用' }
      }
    })
    ipcMain.handle('fengmotion:notify', (event, project: unknown, kind: unknown, target?: Record<string, unknown>) => {
      trusted(event)
      const win = BrowserWindow.fromWebContents(event.sender)
      if (!win || !electron.Notification.isSupported()) return false
      const notice = taskNotice(preferences.taskNotifications, win.isFocused(), win.isMinimized(), project, kind)
      if (!notice) return false
      const alert = new electron.Notification({ title: APP_NAME, body: notice.body })
      alert.once('click', () => {
        if (win.isDestroyed() || !win.webContents.getURL().startsWith('fengmotion://app/')) return
        if (win.isMinimized()) win.restore()
        win.show()
        win.focus()
        const id = (value: unknown) => typeof value === 'string' && /^[a-zA-Z0-9_:-]{1,180}$/.test(value) ? value : undefined
        win.webContents.send('fengmotion:open-project', notice.projectId, {
          ...(typeof target?.version === 'number' && Number.isSafeInteger(target.version) && target.version > 0
            ? { version: target.version } : {}),
          sessionId: id(target?.sessionId), messageId: id(target?.messageId), approvalId: id(target?.approvalId),
        })
      })
      alert.show()
      return true
    })
    ipcMain.handle('fengmotion:window-chrome', (event) => {
      const win = BrowserWindow.fromWebContents(event.sender)
      return win ? getWindowChrome(win) : null
    })
    ipcMain.handle('fengmotion:window-control', (event, action: WindowAction) => {
      const win = BrowserWindow.fromWebContents(event.sender)
      if (!win) return
      const allowed: readonly string[] = [
        'minimize',
        'toggleMaximize',
        'toggleFullscreen',
        'close',
        'titleBarDoubleClick',
        'zoom',
      ]
      if (typeof action !== 'string' || !allowed.includes(action)) return
      performWindowAction(win, action)
    })

    createWindow()

    app.on('activate', () => {
      // macOS：点 dock 图标时若无窗口则重建
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
      else restoreWindow()
    })

    await startup
    if (quitting) return
    /* 打包态检查更新。状态只写日志与通知，不阻塞窗口 ——
       更新是后台行为，用户正在创作时不该被打断。 */
    /* 始终初始化更新管理器以支持设置页手动检查；autoCheckEnabled 决定是否启动定时自动检查。 */
    initUpdater({
      autoCheckEnabled: preferences.updates,
      configureSession: targetSession => configureNetwork(targetSession, preferences.proxyMode, preferences.proxy, false),
      getGithubToken: () => credential('github') ?? process.env[providers.github.variable],
      onState: snapshot => {
        const win = BrowserWindow.getAllWindows()[0]
        if (win && !win.isDestroyed()) win.webContents.send('fengmotion:update-state', snapshot)
      },
      onLegacyStatus: message => {
        console.log('[update]', message)
        const win = BrowserWindow.getAllWindows()[0]
        if (win && !win.isDestroyed()) win.webContents.send('fengmotion:update-status', message)
      },
      onBeforeQuitInstall: async () => {
        quitting = true
        tray?.destroy()
        tray = null
        stopUpdater()
        await backend.stop()
        backendStopped = true
      },
    })
  })
}

/** 退出前收掉后端：应用关了不该留一个占着端口的 Java 进程。 */
let backendStopped = false
app.on('before-quit', event => {
  if (backendStopped) return
  event.preventDefault()
  if (quitting) return
  quitting = true
  stopUpdater()
  void backend.stop().finally(() => {
    backendStopped = true
    app.quit()
  })
})

app.on('window-all-closed', () => {
  app.quit()
})

// 捕获系统终止信号，确保退出前按进程组清理后端与其衍生子进程
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => app.quit())
}
