/**
 * 桌面端自动更新引擎：
 * - 通过代理感知的独立 Session 调用 GitHub Releases API 拉取完整更新日志、发布时间与各平台安装包
 * - 支持原地热更新的平台（Win 安装版 / Linux AppImage / 已签名 macOS）走 electron-updater 差分下载 + 安全停服重启安装
 * - 不支持静默覆盖的形态（macOS 未签名 DMG / Win 便携版 / Linux 非 AppImage / 开发态）走应用内流式直下安装包并一键打开/定位
 * - 自动检查（启动延迟 12s + 每 4h）静默运行，仅在发现新版时推送 source='auto' 供前端在灵动岛轻提醒
 */

import electron from 'electron'
import { execFile } from 'node:child_process'
import { closeSync, openSync, chmodSync, existsSync, readFileSync, renameSync, unlinkSync, createWriteStream } from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import {
  GITHUB_LATEST_API_URL,
  GITHUB_RELEASES_URL,
  compareSemver,
  detectUpdateChannel,
  formatUpdateStatusText,
  isAllowedReleaseUrl,
  normalizeVersion,
  parseGitHubRelease,
  type UpdateSnapshot,
  type UpdateCheckSource,
} from './updater-core'

const { app, session, shell } = electron

const STARTUP_CHECK_DELAY_MS = 12_000
const PERIODIC_CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000
const API_TIMEOUT_MS = 15_000
const PROGRESS_THROTTLE_MS = 180

type Updater = typeof import('electron-updater').autoUpdater
type CancelToken = import('electron-updater').CancellationToken

export interface UpdaterOptions {
  autoCheckEnabled: boolean
  configureSession: (targetSession: Electron.Session) => Promise<unknown>
  getGithubToken: () => string | undefined
  onState: (snapshot: UpdateSnapshot) => void
  onLegacyStatus: (message: string) => void
  onBeforeQuitInstall: () => Promise<void>
}

let opts: UpdaterOptions | null = null
let updaterSession: Electron.Session | null = null
let autoUpdaterInstance: Updater | null = null
let CancellationTokenCtor: (new () => CancelToken) | null = null
let activeCancelToken: CancelToken | null = null
let activeDownloadAbort: AbortController | null = null
let activeTempFile: string | null = null
let startupTimer: ReturnType<typeof setTimeout> | null = null
let periodicTimer: ReturnType<typeof setInterval> | null = null
let sessionReady = false
let checkingPromise: Promise<UpdateSnapshot> | null = null
let macSignedResolved: boolean | null = null
let lastProgressEmitAt = 0
let lastProgressPercent = -1

function resolveCurrentVersion(): string {
  const appVer = normalizeVersion(app.getVersion())
  if (app.isPackaged && appVer && !/^0\.0(?:\.0)?$/.test(appVer)) return appVer
  // Electron 以单文件（如 electron app/main.cjs）启动时不会读取 package.json，getVersion() 会退回 0.0；
  // 按直装目录 app/package.json 与仓库 desktop/package.json 顺序回退读取。
  for (const pkgPath of [path.join(__dirname, 'package.json'), path.join(__dirname, '..', '..', 'package.json')]) {
    if (!existsSync(pkgPath)) continue
    try {
      const raw = JSON.parse(readFileSync(pkgPath, 'utf8')) as { version?: unknown }
      if (typeof raw.version === 'string' && raw.version.trim()) {
        const parsed = normalizeVersion(raw.version)
        if (parsed && !/^0\.0(?:\.0)?$/.test(parsed)) return parsed
      }
    } catch { /* 忽略损坏或不可读的 package.json */ }
  }
  return appVer || '0.0.0'
}

let state: UpdateSnapshot = {
  phase: 'idle',
  source: null,
  currentVersion: resolveCurrentVersion(),
  channel: 'manual-download',
  channelReason: null,
  autoCheckEnabled: true,
  autoRestartOnDownloaded: true,
  lastCheckedAt: null,
  release: null,
  progress: null,
  downloadedFilePath: null,
  error: null,
}

function cloneSnapshot(): UpdateSnapshot {
  return {
    ...state,
    release: state.release ? { ...state.release } : null,
    progress: state.progress ? { ...state.progress } : null,
  }
}

function emit(patch: Partial<UpdateSnapshot>, notifyLegacy = true): UpdateSnapshot {
  state = { ...state, ...patch }
  const snapshot = cloneSnapshot()
  opts?.onState(snapshot)
  if (notifyLegacy) {
    const text = formatUpdateStatusText(snapshot)
    if (text) opts?.onLegacyStatus(text)
  }
  return snapshot
}

function isPortableWin(): boolean {
  return process.platform === 'win32' && Boolean(process.env.PORTABLE_EXECUTABLE_FILE)
}

async function resolveMacSigned(): Promise<boolean> {
  if (macSignedResolved !== null) return macSignedResolved
  if (process.platform !== 'darwin' || !app.isPackaged) {
    macSignedResolved = false
    return false
  }
  const bundlePath = path.resolve(process.execPath, '..', '..', '..')
  macSignedResolved = await new Promise<boolean>((resolve) => {
    execFile('codesign', ['-dv', bundlePath], { timeout: 5000 }, (err, stdout, stderr) => {
      if (err) { resolve(false); return }
      const output = `${stdout}\n${stderr}`
      resolve(/Authority=Developer ID Application/i.test(output))
    })
  })
  return macSignedResolved
}

async function ensureUpdaterSession(): Promise<Electron.Session> {
  if (!updaterSession) updaterSession = session.fromPartition('persist:fengmotion-updater')
  if (!sessionReady && opts) {
    await opts.configureSession(updaterSession)
    sessionReady = true
  }
  return updaterSession
}

async function ensureElectronUpdater(): Promise<Updater | null> {
  if (autoUpdaterInstance) return autoUpdaterInstance
  const mod = await import('electron-updater')
  const instance = mod.autoUpdater
  CancellationTokenCtor = mod.CancellationToken
  if (opts) await opts.configureSession(instance.netSession)
  instance.autoDownload = false
  instance.autoInstallOnAppQuit = true
  instance.autoRunAppAfterInstall = true
  instance.allowPrerelease = false

  instance.on('download-progress', ({ percent, transferred, total, bytesPerSecond }) => {
    if (state.phase !== 'downloading' || !Number.isFinite(percent)) return
    const now = Date.now()
    const safePct = Math.max(0, Math.min(100, percent))
    const intPct = Math.floor(safePct)
    if (intPct === lastProgressPercent && now - lastProgressEmitAt < PROGRESS_THROTTLE_MS) return
    lastProgressPercent = intPct
    lastProgressEmitAt = now
    emit({
      progress: {
        percent: safePct,
        transferred: Number.isFinite(transferred) ? transferred : 0,
        total: Number.isFinite(total) ? total : state.release?.assetSize ?? 0,
        bytesPerSecond: Number.isFinite(bytesPerSecond) ? bytesPerSecond : 0,
      },
    })
  })

  instance.on('update-downloaded', (event) => {
    activeCancelToken = null
    emit({
      phase: 'downloaded',
      progress: {
        percent: 100,
        transferred: state.progress?.total || state.release?.assetSize || 0,
        total: state.progress?.total || state.release?.assetSize || 0,
        bytesPerSecond: 0,
      },
      downloadedFilePath: event.downloadedFile || null,
      error: null,
    })
  })

  instance.on('error', (error) => {
    console.warn('[update] electron-updater error:', error.message)
  })

  autoUpdaterInstance = instance
  return instance
}

function clearTimers(): void {
  if (startupTimer) { clearTimeout(startupTimer); startupTimer = null }
  if (periodicTimer) { clearInterval(periodicTimer); periodicTimer = null }
}

function scheduleAutoChecks(): void {
  clearTimers()
  if (!opts?.autoCheckEnabled || !app.isPackaged) return
  startupTimer = setTimeout(() => {
    startupTimer = null
    void checkForUpdates('auto')
  }, STARTUP_CHECK_DELAY_MS)
  periodicTimer = setInterval(() => {
    void checkForUpdates('auto')
  }, PERIODIC_CHECK_INTERVAL_MS)
}

function friendlyFetchError(error: unknown, status?: number): string {
  if (status === 403 || status === 429) return 'GitHub 接口请求受限（可在设置中配置 GitHub 凭据或稍后重试）'
  if (status && status >= 400) return `GitHub 返回异常状态（HTTP ${status}）`
  const msg = error instanceof Error ? error.message : String(error)
  if (/abort|timeout/i.test(msg)) return '检查更新超时，请检查网络连接或代理设置'
  return `无法连接 GitHub Releases：${msg}`
}

function uniqueDownloadPath(dir: string, fileName: string): string {
  const safeName = path.basename(fileName).replace(/[\\/:*?"<>|]/g, '_')
  const parsed = path.parse(safeName)
  for (let i = 0; i < 100; i += 1) {
    const candidate = path.join(dir, i ? `${parsed.name} (${i})${parsed.ext}` : safeName)
    if (!existsSync(candidate) && !existsSync(`${candidate}.download`)) return candidate
  }
  return path.join(dir, `${parsed.name}-${Date.now()}${parsed.ext}`)
}

function cleanupTempFile(filePath: string | null): void {
  if (!filePath) return
  try { if (existsSync(filePath)) unlinkSync(filePath) } catch { /* 忽略清理失败 */ }
}

/** 初始化更新管理器（始终允许手动检查，按开关决定是否启动自动定时检查）。 */
export function initUpdater(options: UpdaterOptions): void {
  opts = options
  state.currentVersion = resolveCurrentVersion()
  state.autoCheckEnabled = options.autoCheckEnabled
  const initialChannel = detectUpdateChannel({
    packaged: app.isPackaged,
    platform: process.platform,
    env: process.env,
    macSigned: false,
  })
  state.channel = initialChannel.channel
  state.channelReason = initialChannel.reason
  emit({}, false)
  scheduleAutoChecks()
}

export function getUpdateState(): UpdateSnapshot {
  return cloneSnapshot()
}

export function setAutoCheckEnabled(enabled: boolean): UpdateSnapshot {
  if (opts) opts.autoCheckEnabled = enabled
  const snapshot = emit({ autoCheckEnabled: enabled }, false)
  scheduleAutoChecks()
  return snapshot
}

export function setAutoRestart(enabled: boolean): UpdateSnapshot {
  return emit({ autoRestartOnDownloaded: enabled }, false)
}

export function stopUpdater(): void {
  clearTimers()
  try { activeCancelToken?.cancel() } catch { /* 忽略 */ }
  activeCancelToken = null
  try { activeDownloadAbort?.abort() } catch { /* 忽略 */ }
  activeDownloadAbort = null
  cleanupTempFile(activeTempFile)
  activeTempFile = null
}

/** 检查 GitHub 最新发行版。auto 失败或已是最新时静默，不打扰用户。 */
export function checkForUpdates(source: UpdateCheckSource): Promise<UpdateSnapshot> {
  if (state.phase === 'downloading' || state.phase === 'downloaded' || state.phase === 'installing') {
    return Promise.resolve(cloneSnapshot())
  }
  if (checkingPromise) return checkingPromise

  checkingPromise = (async () => {
    const prevRelease = state.release
    const prevPhase = state.phase
    if (source === 'manual') {
      emit({ phase: 'checking', source: 'manual', error: null }, false)
    }

    const macSigned = await resolveMacSigned()
    let { channel, reason } = detectUpdateChannel({
      packaged: app.isPackaged,
      platform: process.platform,
      env: process.env,
      macSigned,
    })

    const checkedAt = new Date().toISOString()
    try {
      const targetSession = await ensureUpdaterSession()
      const headers: Record<string, string> = {
        Accept: 'application/vnd.github+json',
        'User-Agent': `FengMotion/${state.currentVersion}`,
      }
      const token = opts?.getGithubToken()
      if (token) headers.Authorization = `Bearer ${token}`

      const response = await targetSession.fetch(GITHUB_LATEST_API_URL, {
        headers,
        signal: AbortSignal.timeout(API_TIMEOUT_MS),
      })
      if (!response.ok) {
        throw Object.assign(new Error(`HTTP ${response.status}`), { httpStatus: response.status })
      }
      const payload = await response.json()
      const release = parseGitHubRelease(payload, {
        platform: process.platform,
        arch: process.arch,
        isPortable: isPortableWin(),
      })
      if (!release) {
        if (source === 'auto') {
          return emit({ lastCheckedAt: checkedAt, channel, channelReason: reason }, false)
        }
        return emit({
          phase: 'up-to-date',
          source: 'manual',
          lastCheckedAt: checkedAt,
          channel,
          channelReason: reason,
          release: null,
          error: null,
        })
      }

      if (compareSemver(release.version, state.currentVersion) <= 0) {
        if (source === 'auto') {
          return emit({
            phase: prevPhase === 'available' ? 'idle' : prevPhase,
            lastCheckedAt: checkedAt,
            channel,
            channelReason: reason,
            release: null,
            error: null,
          }, false)
        }
        return emit({
          phase: 'up-to-date',
          source: 'manual',
          lastCheckedAt: checkedAt,
          channel,
          channelReason: reason,
          release,
          error: null,
        })
      }

      // 若命中原地自动更新通道，预检 electron-updater 以准备 blockmap 差分信息；失败则优雅降级为直接下载安装包
      if (channel === 'auto') {
        try {
          const instance = await ensureElectronUpdater()
          if (instance) {
            const checkRes = await instance.checkForUpdates()
            if (!checkRes?.isUpdateAvailable) {
              channel = release.assetUrl ? 'manual-download' : 'external-only'
              reason = '未检测到对应平台的差分更新清单，将改为直接下载官方安装包。'
            }
          }
        } catch (err) {
          console.warn('[update] electron-updater 预检降级为直下安装包：', err instanceof Error ? err.message : err)
          channel = release.assetUrl ? 'manual-download' : 'external-only'
          reason = '当前环境不支持差分热更新，已自动切换为直接下载官方安装包。'
        }
      } else if (channel === 'manual-download' && !release.assetUrl) {
        channel = 'external-only'
        reason = '最新发行版未找到匹配当前系统的安装包，请前往 GitHub Releases 页面手动选择。'
      }

      return emit({
        phase: 'available',
        source,
        lastCheckedAt: checkedAt,
        channel,
        channelReason: reason,
        release,
        progress: null,
        downloadedFilePath: null,
        error: null,
      })
    } catch (error) {
      const httpStatus = typeof (error as { httpStatus?: unknown })?.httpStatus === 'number'
        ? (error as { httpStatus: number }).httpStatus
        : undefined
      const msg = friendlyFetchError(error, httpStatus)
      console.warn('[update] 检查更新失败：', msg)
      if (source === 'auto') {
        // 自动检查失败不打扰用户，保留既有状态
        return emit({
          phase: prevPhase,
          release: prevRelease,
          lastCheckedAt: checkedAt,
          channel,
          channelReason: reason,
        }, false)
      }
      return emit({
        phase: 'error',
        source: 'manual',
        lastCheckedAt: checkedAt,
        channel,
        channelReason: reason,
        error: msg,
      })
    }
  })().finally(() => {
    checkingPromise = null
  })

  return checkingPromise
}

async function downloadDirectAsset(): Promise<void> {
  const release = state.release
  if (!release?.assetUrl || !release.assetName) {
    emit({ phase: 'error', error: '当前发行版没有匹配本机的安装包，请前往 GitHub 下载。' })
    return
  }
  const targetSession = await ensureUpdaterSession()
  const downloadsDir = app.getPath('downloads')
  const finalPath = uniqueDownloadPath(downloadsDir, release.assetName)
  const tempPath = `${finalPath}.download`
  activeTempFile = tempPath
  const controller = new AbortController()
  activeDownloadAbort = controller

  // 先以独占方式创建临时文件，确保目标可写
  closeSync(openSync(tempPath, 'wx'))

  const headers: Record<string, string> = {
    'User-Agent': `FengMotion/${state.currentVersion}`,
  }
  const token = opts?.getGithubToken()
  if (token) headers.Authorization = `Bearer ${token}`

  const response = await targetSession.fetch(release.assetUrl, {
    headers,
    signal: controller.signal,
  })
  if (!response.ok || !response.body) {
    throw new Error(`下载失败（HTTP ${response.status}）`)
  }

  const totalHeader = Number(response.headers.get('content-length') || 0)
  const total = Number.isFinite(totalHeader) && totalHeader > 0 ? totalHeader : release.assetSize ?? 0
  let transferred = 0
  const startedAt = Date.now()
  lastProgressEmitAt = 0
  lastProgressPercent = -1

  const fileOut = createWriteStream(tempPath)
  const webStream = response.body as unknown as import('node:stream/web').ReadableStream<Uint8Array>
  const nodeStream = Readable.fromWeb(webStream)

  try {
    await new Promise<void>((resolve, reject) => {
      nodeStream.on('data', (chunk: Buffer) => {
        transferred += chunk.length
        const now = Date.now()
        const pct = total > 0 ? Math.min(100, (transferred / total) * 100) : 0
        const intPct = Math.floor(pct)
        if (intPct === lastProgressPercent && now - lastProgressEmitAt < PROGRESS_THROTTLE_MS) return
        lastProgressPercent = intPct
        lastProgressEmitAt = now
        const elapsedSec = Math.max(0.25, (now - startedAt) / 1000)
        emit({
          progress: {
            percent: pct,
            transferred,
            total,
            bytesPerSecond: Math.round(transferred / elapsedSec),
          },
        })
      })
      nodeStream.on('error', reject)
      fileOut.on('error', reject)
      fileOut.on('finish', () => resolve())
      nodeStream.pipe(fileOut)
    })
  } catch (err) {
    try { fileOut.close() } catch { /* 忽略 */ }
    cleanupTempFile(tempPath)
    activeTempFile = null
    if (controller.signal.aborted) return
    throw err
  } finally {
    activeDownloadAbort = null
  }

  renameSync(tempPath, finalPath)
  activeTempFile = null
  if (process.platform === 'linux' && /\.AppImage$/i.test(finalPath)) {
    try { chmodSync(finalPath, 0o755) } catch { /* 忽略 */ }
  }
  emit({
    phase: 'downloaded',
    progress: { percent: 100, transferred, total: total || transferred, bytesPerSecond: 0 },
    downloadedFilePath: finalPath,
    error: null,
  })
}

/** 开始下载更新（自动通道走 electron-updater，直下通道流式写到下载目录）。 */
export async function downloadUpdate(options?: { autoRestart?: boolean }): Promise<UpdateSnapshot> {
  if (state.phase === 'downloading') return cloneSnapshot()
  if (!state.release) return cloneSnapshot()
  if (state.channel === 'external-only') {
    openReleasePage()
    return cloneSnapshot()
  }

  const autoRestart = options?.autoRestart !== undefined ? options.autoRestart : state.autoRestartOnDownloaded
  lastProgressEmitAt = 0
  lastProgressPercent = -1
  emit({
    phase: 'downloading',
    autoRestartOnDownloaded: autoRestart,
    progress: { percent: 0, transferred: 0, total: state.release.assetSize ?? 0, bytesPerSecond: 0 },
    error: null,
  })

  if (state.channel === 'auto') {
    try {
      const instance = await ensureElectronUpdater()
      if (!instance || !CancellationTokenCtor) throw new Error('更新引擎未就绪')
      const token = new CancellationTokenCtor()
      activeCancelToken = token
      await instance.downloadUpdate(token)
      return cloneSnapshot()
    } catch (error) {
      activeCancelToken = null
      const msg = error instanceof Error ? error.message : String(error)
      if (/cancel/i.test(msg)) {
        return emit({ phase: 'available', progress: null, error: null }, false)
      }
      console.warn('[update] 差分下载失败：', msg)
      return emit({ phase: 'error', error: `下载更新失败：${msg}` })
    }
  }

  try {
    await downloadDirectAsset()
  } catch (error) {
    if (getUpdateState().phase !== 'downloading') return cloneSnapshot()
    const msg = error instanceof Error ? error.message : String(error)
    console.warn('[update] 安装包下载失败：', msg)
    emit({ phase: 'error', error: `下载安装包失败：${msg}` })
  }
  return cloneSnapshot()
}

/** 取消正在进行的更新下载并清理临时文件。 */
export function cancelUpdateDownload(): UpdateSnapshot {
  if (activeCancelToken) {
    try { activeCancelToken.cancel() } catch { /* 忽略 */ }
    activeCancelToken = null
  }
  if (activeDownloadAbort) {
    try { activeDownloadAbort.abort() } catch { /* 忽略 */ }
    activeDownloadAbort = null
  }
  cleanupTempFile(activeTempFile)
  activeTempFile = null
  if (state.phase === 'downloading') {
    return emit({ phase: 'available', progress: null, error: null }, false)
  }
  return cloneSnapshot()
}

/** 应用已下载更新：auto 通道安全停服后重启安装；manual-download 通道打开 DMG 或定位安装包。 */
export async function quitAndInstall(): Promise<void> {
  if (state.channel === 'auto' && state.phase === 'downloaded' && autoUpdaterInstance) {
    emit({ phase: 'installing', error: null })
    try {
      await opts?.onBeforeQuitInstall()
    } catch (err) {
      console.warn('[update] 重启前停服异常（继续尝试安装）：', err)
    }
    autoUpdaterInstance.quitAndInstall(false, true)
    return
  }
  if (state.downloadedFilePath && existsSync(state.downloadedFilePath)) {
    if (process.platform === 'darwin') {
      await shell.openPath(state.downloadedFilePath)
    } else {
      shell.showItemInFolder(state.downloadedFilePath)
    }
  } else {
    openReleasePage()
  }
}

/** 在系统浏览器打开当前发行版或 Releases 列表页（仅限官方仓库域名）。 */
export function openReleasePage(): void {
  const target = state.release?.releaseUrl && isAllowedReleaseUrl(state.release.releaseUrl)
    ? state.release.releaseUrl
    : GITHUB_RELEASES_URL
  void shell.openExternal(target)
}
