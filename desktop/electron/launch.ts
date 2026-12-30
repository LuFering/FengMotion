import type { BrowserWindow } from 'electron'
import path from 'node:path'
import { startBackend, waitForHealthy, type BackendHandle, type StartOptions } from './backend'

/** 同一个窗口可能在就绪前重载。启动和自恢复共用一个进程句柄与退出信号。 */
export class BackendSession {
  private readonly shutdown = new AbortController()
  private restartTimestamps: number[] = []
  private restartTimer?: NodeJS.Timeout
  private starting?: Promise<void>
  private externalBase = ''
  private handle: BackendHandle | null = null

  get managedAlive(): boolean {
    return this.handle?.alive() ?? false
  }

  get apiBase(): string {
    return this.handle?.apiBase ?? this.externalBase
  }

  start(options: StartOptions, external?: string) {
    const { signal } = this.shutdown
    if (signal.aborted) return
    this.starting = this.connect(options, signal, external)
      .catch(() => { console.error('[backend] 启动失败') })
      .finally(() => { this.starting = undefined })
    return this.starting
  }

  private async connect(options: StartOptions, signal: AbortSignal, external?: string) {
    if (external) {
      const base = external.replace(/\/+$/, '')
      if (await waitForHealthy(base, 15_000, signal)) this.externalBase = base
      else if (!signal.aborted) console.error('[backend] 外接服务未就绪')
      return
    }
    this.handle = await startBackend({
      ...options,
      signal,
      onUnexpectedExit: (code, reason) => {
        this.handle = null
        if (signal.aborted) return
        const now = Date.now()
        this.restartTimestamps = this.restartTimestamps.filter(t => now - t < 60_000)
        if (this.restartTimestamps.length >= 3) {
          console.error(`[backend] 60 秒内异常退出达 3 次，停止自动重启（code=${code} signal=${reason}）`)
          return
        }
        this.restartTimestamps.push(now)
        const delayMs = this.restartTimestamps.length * 1500
        console.warn(`[backend] 意外退出（code=${code} signal=${reason}），${delayMs}ms 后自动重启…`)
        this.restartTimer = setTimeout(() => { void this.start(options) }, delayMs)
      },
    })
  }

  /** 退出时可能还在找端口、等待 Java 健康检查或等待重启。 */
  async stop() {
    this.shutdown.abort()
    clearTimeout(this.restartTimer)
    await this.starting
    await this.handle?.stop()
    this.handle = null
    this.externalBase = ''
  }
}

/** AppImage 和 Windows 便携版的内部可执行文件在退出后可能被卸载或删除。
 * 开发态与普通安装版让 Electron 原样继承可执行文件、工作目录和参数。 */
export function relaunchOptions(packaged: boolean, platform: NodeJS.Platform, env: NodeJS.ProcessEnv) {
  const image = platform === 'linux' ? env.APPIMAGE : platform === 'win32' ? env.PORTABLE_EXECUTABLE_FILE : undefined
  return packaged && image && path.isAbsolute(image) ? { execPath: image } : undefined
}

/** ready-to-show 可能只画了原生窗口底色。等渲染器报告首个内容帧再显示，
 * 旧 preload 或首帧异常时仍可显示窗口，避免无限隐身。 */
export function showOnFirstPaint(win: BrowserWindow) {
  const ipc = win.webContents.ipc
  let painted = false
  let fallback: NodeJS.Timeout | undefined
  const cleanup = () => {
    clearTimeout(fallback)
    ipc.removeListener('fengmotion:first-paint', onPaint)
    win.removeListener('closed', cleanup)
  }
  const show = () => {
    cleanup()
    win.show()
  }
  const onPaint = () => {
    painted = true
    if (fallback) show()
  }
  ipc.once('fengmotion:first-paint', onPaint)
  win.once('closed', cleanup)
  win.once('ready-to-show', () => {
    if (painted) show()
    else fallback = setTimeout(show, 1800)
  })
}
