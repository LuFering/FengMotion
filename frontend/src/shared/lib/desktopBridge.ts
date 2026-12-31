/**
 * 桌面壳的运行时配置桥接。
 *
 * 存在的理由：前端的配置层只认 `VITE_FENGMOTION_API_BASE` 这类**构建期**注入的变量
 * （`src/api/config.ts` 的 readEnvConfig）。但桌面运行时才知道真正的后端地址 ——
 * 可能是动态端口，也可能由用户在设置里改过。壳不把地址送过来，前端就会一直打默认的 8080。
 *
 * 这里只做「读取 + 兜底」，不缓存结果：地址随时可能变（用户改设置、壳重启）。
 * 读不到（非桌面环境、preload 没注入）就返回 null，由调用方按原逻辑走默认配置。
 */

export type WindowPlatform = 'macos' | 'windows' | 'linux'
export type WindowButton = 'minimize' | 'maximize' | 'close'
export type WindowAction =
  | 'minimize'
  | 'toggleMaximize'
  | 'toggleFullscreen'
  | 'close'
  | 'titleBarDoubleClick'
  | 'zoom'

export interface WindowState {
  maximized: boolean
  fullscreen: boolean
  focused: boolean
}

export interface WindowChrome {
  platform: WindowPlatform
  leading: WindowButton[]
  trailing: WindowButton[]
  state: WindowState
}

export type ServiceKey = 'github' | 'dashscope'
export type DesktopSnapshot = {
  managed: boolean
  packaged: boolean
  taskNotifications: boolean
  tray: boolean
  reveal: boolean
  updates: boolean
  exports: string
  workspace: string
  defaultWorkspace: string
  codexHome: string
  dshHome?: string
  pendingLibrary?: string
  encoding?: 'auto' | 'software'
  pace?: 'sketch' | 'direct'
  proxyMode?: 'system' | 'direct' | 'custom'
  proxy?: string
  transcribeImports?: boolean
  activeWorkspace: string
  library: string
  autoAsr: boolean
  ready: boolean | null
  timeout: number
  concurrency: number
  secure: boolean
  binaries: Record<string, string | undefined>
  detected: Record<string, string | undefined>
} & Record<ServiceKey, 'empty' | 'configured' | 'env' | 'locked'>
export type AsrModelStatus = { ready: boolean; downloading: boolean; failed: boolean; canDownload: boolean }
export type DiskUsage = { projects: number; models: number; cache: number; removed: number }
export type DesktopAction = 'read' | 'pick' | 'reset' | 'set' | 'open' | 'secret' | 'test'

export type UpdatePhase =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'installing'
  | 'error'

export type UpdateChannel = 'auto' | 'manual-download' | 'external-only'
export type UpdateCheckSource = 'auto' | 'manual'

export interface UpdateReleaseInfo {
  version: string
  tagName: string
  name: string
  publishedAt: string | null
  notes: string
  releaseUrl: string
  assetName: string | null
  assetUrl: string | null
  assetSize: number | null
}

export interface UpdateProgress {
  percent: number
  transferred: number
  total: number
  bytesPerSecond: number
}

export interface UpdateSnapshot {
  phase: UpdatePhase
  source: UpdateCheckSource | null
  currentVersion: string
  channel: UpdateChannel
  channelReason: string | null
  autoCheckEnabled: boolean
  autoRestartOnDownloaded: boolean
  lastCheckedAt: string | null
  release: UpdateReleaseInfo | null
  progress: UpdateProgress | null
  downloadedFilePath: string | null
  error: string | null
}

/** 壳注入到 window 上的对象（由 electron/preload.ts 的 contextBridge 暴露）。 */
export interface DesktopBridge {
  runtimeConfig(): Promise<{ apiBaseUrl: string; packaged: boolean; platform: string; arch: string; distRoot?: string; startupFailed?: boolean }>
  quitStartup?(): Promise<void>
  restartStartup?(): Promise<void>
  pickDirectory(): Promise<string | null>
  desktopSettings?(action: DesktopAction, key?: string, value?: string | number | boolean): Promise<DesktopSnapshot>
  asrModels?(action: 'status' | 'download' | 'delete'): Promise<AsrModelStatus>
  diskUsage?(clear?: boolean): Promise<DiskUsage>
  diagnosticPaths?(): Promise<{ data: string; log: string } | null>
  openDiagnostic?(key: 'data' | 'log'): Promise<string>
  isDesktop: boolean
  saveFilm?(url: string, name: string): Promise<{ state: 'saved'; bytes: number; name: string; receipt: string } | { state: 'cancelled' } | { state: 'failed'; reason?: string }>
  revealFilm?(receipt: string): Promise<boolean>
  notify?(project: string, kind: 'ready' | 'rendered' | 'attention' | 'failed', target?: TaskLocation): Promise<boolean>
  onOpenProject?(handler: (project: string, target?: TaskLocation) => void): () => void
  /**
   * 订阅更新状态。可缺省：老版本壳没有这个通道，调用方必须容错。
   *
   * @param handler 收到状态文案
   * @returns 取消订阅
   */
  onUpdateStatus?(handler: (message: string) => void): () => void
  /** 读取桌面壳结构化更新状态。 */
  getUpdateState?(): Promise<UpdateSnapshot>
  /** 订阅桌面壳结构化更新状态变化。 */
  onUpdateState?(handler: (snapshot: UpdateSnapshot) => void): () => void
  /** 手动检查 GitHub Releases 最新发行版。 */
  checkForUpdates?(): Promise<UpdateSnapshot>
  /** 用户确认后开始下载更新。 */
  downloadUpdate?(options?: { autoRestart?: boolean }): Promise<UpdateSnapshot | void>
  /** 取消进行中的更新下载。 */
  cancelUpdateDownload?(): Promise<UpdateSnapshot>
  /** 动态开关下载完成后自动重启安装。 */
  setUpdateAutoRestart?(enabled: boolean): Promise<UpdateSnapshot>
  /** 重启安装（auto）或打开/定位安装包（manual-download）。 */
  quitAndInstall?(): Promise<void>
  /** 在系统浏览器打开当前发行版或 Releases 页面。 */
  openReleasePage?(): Promise<void>
  /** 无边框顶栏：读取平台、按钮布局与初始窗口状态。 */
  windowChrome?(): Promise<WindowChrome | null>
  /** 无边框顶栏：执行窗口控制动作。 */
  windowControl?(action: WindowAction): Promise<void> | void
  /** 无边框顶栏：订阅窗口聚焦 / 最大化 / 全屏状态变化。 */
  onWindowState?(handler: (state: WindowState) => void): () => void
}

declare global {
  interface Window {
    fengmotion?: DesktopBridge
  }
}

/** 当前是否运行在 Electron 桌面壳中。 */
export function isDesktopShell(): boolean {
  return typeof window !== 'undefined' && window.fengmotion?.isDesktop === true
}

/** 读取桌面壳提供的窗口装饰信息；不在桌面环境或老版本壳中返回 null。 */
export async function readDesktopWindowChrome(): Promise<WindowChrome | null> {
  const bridge = typeof window === 'undefined' ? undefined : window.fengmotion
  if (!bridge?.windowChrome) return null
  try {
    const chrome = await bridge.windowChrome()
    if (!chrome || typeof chrome !== 'object') return null
    return chrome
  } catch {
    return null
  }
}

/** 读取壳给的运行时配置；不在桌面环境返回 null。 */
export async function readDesktopRuntimeConfig(): Promise<{
  apiBaseUrl: string
  packaged: boolean
  platform: string
  arch: string
} | null> {
  const bridge = typeof window === 'undefined' ? undefined : window.fengmotion
  if (!bridge?.runtimeConfig) return null
  try {
    const config = await bridge.runtimeConfig()
    if (!config || config.startupFailed || typeof config.apiBaseUrl !== 'string' || !config.apiBaseUrl.trim()) return null
    return {
      apiBaseUrl: config.apiBaseUrl,
      packaged: config.packaged === true,
      platform: typeof config.platform === 'string' ? config.platform : 'unknown',
      arch: typeof config.arch === 'string' ? config.arch : 'unknown',
    }
  } catch {
    // 桌面启动层据此显示恢复操作，不能回退到未确认的端口。
    return null
  }
}

export type TaskLocation = { version?: number; sessionId?: string | null; messageId?: string | null; approvalId?: string }
