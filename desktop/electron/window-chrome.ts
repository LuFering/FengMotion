/**
 * 跨平台无边框标题栏与窗口控制逻辑（参考 MailX window_chrome.rs 设计）。
 *
 * 约定：
 * - macOS：保留系统原生红黄绿灯（titleBarStyle: 'hidden'），前端仅预留左侧安全区。
 * - Linux：隐藏系统标题栏（frame: false），读取 GTK button-layout 决定按钮位置与顺序，
 *          读取失败时回退为 macOS 风格左置 ['close', 'minimize', 'maximize']。
 * - Windows：隐藏系统标题栏（frame: false），右置 ['minimize', 'maximize', 'close']。
 *
 * 该模块不直接 import 'electron'，仅通过最小接口操作窗口对象，方便在纯 Node 单测中验证。
 */

import { execFileSync } from 'node:child_process'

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

export type TitleBarDoubleClickGesture = 'toggleMaximize' | 'minimize' | 'none'

export interface WindowLike {
  isMaximized(): boolean
  isFullScreen(): boolean
  isFocused(): boolean
  isDestroyed(): boolean
  maximize(): void
  unmaximize(): void
  minimize(): void
  setFullScreen(flag: boolean): void
  close(): void
  webContents: {
    send(channel: string, ...args: unknown[]): void
  }
  on(event: string, listener: () => void): unknown
}

const VALID_BUTTONS = new Set<WindowButton>(['minimize', 'maximize', 'close'])

export function detectPlatform(nodePlatform: string = process.platform): WindowPlatform {
  if (nodePlatform === 'darwin') return 'macos'
  if (nodePlatform === 'win32') return 'windows'
  return 'linux'
}

/**
 * 解析 GTK 的 button-layout 配置（如 "'close,minimize,maximize:'" 或 "menu:minimize,maximize,close"）。
 * 冒号左侧为 leading，右侧为 trailing；无冒号时全部视为 leading；非窗口控制项（menu/icon）忽略。
 */
export function parseGtkDecorationLayout(rawLayout: string): {
  leading: WindowButton[]
  trailing: WindowButton[]
} {
  const cleaned = rawLayout.trim().replace(/^['"]+|['"]+$/g, '')
  const parseSide = (side: string): WindowButton[] =>
    side
      .split(',')
      .map((item) => item.trim())
      .filter((item): item is WindowButton => VALID_BUTTONS.has(item as WindowButton))

  const colonIdx = cleaned.indexOf(':')
  if (colonIdx === -1) {
    return { leading: parseSide(cleaned), trailing: [] }
  }
  return {
    leading: parseSide(cleaned.slice(0, colonIdx)),
    trailing: parseSide(cleaned.slice(colonIdx + 1)),
  }
}

export function mapLinuxDoubleClickGesture(rawAction: string): TitleBarDoubleClickGesture {
  const cleaned = rawAction.trim().replace(/^['"]+|['"]+$/g, '')
  if (cleaned === 'toggle-maximize') return 'toggleMaximize'
  if (cleaned === 'minimize') return 'minimize'
  return 'none'
}

function readGsetting(key: string): string | null {
  try {
    const out = execFileSync('gsettings', ['get', 'org.gnome.desktop.wm.preferences', key], {
      encoding: 'utf8',
      timeout: 800,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
    return out || null
  } catch {
    return null
  }
}

export function resolveLinuxDecorationLayout(): string {
  return readGsetting('button-layout') ?? 'close,minimize,maximize:'
}

export function resolveDoubleClickGesture(platform: WindowPlatform = detectPlatform()): TitleBarDoubleClickGesture {
  if (platform !== 'linux') return 'toggleMaximize'
  const raw = readGsetting('action-double-click-titlebar')
  return raw ? mapLinuxDoubleClickGesture(raw) : 'toggleMaximize'
}

export function readWindowState(win: Pick<WindowLike, 'isMaximized' | 'isFullScreen' | 'isFocused'>): WindowState {
  return {
    maximized: win.isMaximized(),
    fullscreen: win.isFullScreen(),
    focused: win.isFocused(),
  }
}

export function resolveLinuxButtons(rawLayout: string): {
  leading: WindowButton[]
  trailing: WindowButton[]
} {
  const layout = parseGtkDecorationLayout(rawLayout)
  const present = new Set<WindowButton>([...layout.leading, ...layout.trailing])
  // 若系统返回残缺布局（如 GNOME 默认 'appmenu:close' 缺少最小化/最大化），回退为完整左置交通灯
  if (!present.has('close') || !present.has('minimize') || !present.has('maximize')) {
    return { leading: ['close', 'minimize', 'maximize'], trailing: [] }
  }
  return layout
}

export function getWindowChrome(win: Pick<WindowLike, 'isMaximized' | 'isFullScreen' | 'isFocused'>): WindowChrome {
  const platform = detectPlatform()
  let leading: WindowButton[] = []
  let trailing: WindowButton[] = []

  if (platform === 'windows') {
    trailing = ['minimize', 'maximize', 'close']
  } else if (platform === 'linux') {
    const layout = resolveLinuxButtons(resolveLinuxDecorationLayout())
    leading = layout.leading
    trailing = layout.trailing
  }

  return {
    platform,
    leading,
    trailing,
    state: readWindowState(win),
  }
}

function toggleMaximize(win: WindowLike): void {
  if (win.isFullScreen()) {
    win.setFullScreen(false)
    return
  }
  if (win.isMaximized()) {
    win.unmaximize()
  } else {
    win.maximize()
  }
}

export function performWindowAction(
  win: WindowLike,
  action: WindowAction,
  platform: WindowPlatform = detectPlatform(),
  doubleClickGesture?: TitleBarDoubleClickGesture,
): void {
  switch (action) {
    case 'close':
      win.close()
      return
    case 'minimize':
      win.minimize()
      return
    case 'toggleMaximize':
    case 'zoom':
      toggleMaximize(win)
      return
    case 'toggleFullscreen':
      win.setFullScreen(!win.isFullScreen())
      return
    case 'titleBarDoubleClick': {
      const gesture = doubleClickGesture ?? resolveDoubleClickGesture(platform)
      if (gesture === 'toggleMaximize') toggleMaximize(win)
      else if (gesture === 'minimize') win.minimize()
      return
    }
  }
}

export function watchWindowState(win: WindowLike, channel = 'fengmotion:window-state'): void {
  let last: WindowState | null = null
  const emit = () => {
    if (win.isDestroyed()) return
    const next = readWindowState(win)
    if (
      last &&
      last.maximized === next.maximized &&
      last.fullscreen === next.fullscreen &&
      last.focused === next.focused
    ) {
      return
    }
    last = next
    win.webContents.send(channel, next)
  }

  for (const event of [
    'maximize',
    'unmaximize',
    'enter-full-screen',
    'leave-full-screen',
    'focus',
    'blur',
    'restore',
  ]) {
    win.on(event, emit)
  }
}
