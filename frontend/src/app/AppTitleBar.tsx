import { useEffect, useState } from 'react'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { HintTooltip } from '@/shared/ui/tooltip'
import {
  isDesktopShell,
  readDesktopWindowChrome,
  type WindowAction,
  type WindowButton,
  type WindowPlatform,
  type WindowState,
} from '@/shared/lib/desktopBridge'
import type { Settings } from '@/features/settings/model/settings-model'
import { DynamicIsland } from './DynamicIsland'

export interface ShellAgentActivity {
  id: string
  status: 'running' | 'waiting' | 'failed' | 'completed' | 'cancelled'
  projectId: string | null
  projectName: string
  stageText: string
  detail?: string
  startedAt?: number
  mock?: boolean
}

export interface ShellAgentStatus {
  state: 'idle' | 'running' | 'waiting' | 'failed'
  runningCount: number
  headline: string
  projectName: string | null
  startedAt: number | null
  items: ShellAgentActivity[]
}

const THEME_OPTIONS: readonly {
  id: Settings['theme']
  label: string
  icon: typeof SemIcons.sun
}[] = [
  { id: 'light', label: '浅色模式', icon: SemIcons.sun },
  { id: 'dark', label: '深色模式', icon: SemIcons.moon },
  { id: 'tactile', label: '纸感模式', icon: SemIcons.fileText },
]

const DEFAULT_BUTTONS: WindowButton[] = ['close', 'minimize', 'maximize']
const DEFAULT_STATE: WindowState = { maximized: false, fullscreen: false, focused: true }

export interface AppTitleBarProps {
  navCollapsed?: boolean
  onToggleNav?: () => void
  onNavigateHome?: () => void
  onOpenSearch: () => void
  theme: Settings['theme']
  onChangeTheme?: (next: Settings['theme']) => void
  agentStatus: ShellAgentStatus
  onJumpToProject?: (projectId: string) => void
}

function triggerWindowControl(action: WindowAction) {
  const bridge = typeof window === 'undefined' ? undefined : window.fengmotion
  if (bridge?.windowControl) {
    void bridge.windowControl(action)
    return
  }
  if ((action === 'toggleMaximize' || action === 'zoom' || action === 'toggleFullscreen') && typeof document !== 'undefined') {
    if (document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => undefined)
    } else {
      void document.documentElement.requestFullscreen?.().catch(() => undefined)
    }
  }
}

function buttonMeta(button: WindowButton, maximized: boolean): {
  label: string
  ariaLabel: string
  action: WindowAction
  className: string
} {
  if (button === 'close') {
    return { label: '关闭窗口', ariaLabel: '关闭窗口', action: 'close', className: 'fm-tl-close' }
  }
  if (button === 'minimize') {
    return { label: '最小化', ariaLabel: '最小化窗口', action: 'minimize', className: 'fm-tl-min' }
  }
  return {
    label: maximized ? '还原窗口' : '最大化窗口',
    ariaLabel: maximized ? '还原窗口' : '最大化窗口',
    action: 'toggleMaximize',
    className: 'fm-tl-zoom',
  }
}

function TrafficLightGlyph({ button, maximized }: { button: WindowButton; maximized: boolean }) {
  if (button === 'close') {
    return (
      <svg viewBox="0 0 12 12" aria-hidden="true">
        <path d="M3.2 3.2l5.6 5.6M8.8 3.2l-5.6 5.6" strokeWidth={1.5} strokeLinecap="round" fill="none" />
      </svg>
    )
  }
  if (button === 'minimize') {
    return (
      <svg viewBox="0 0 12 12" aria-hidden="true">
        <path d="M2.5 6h7" strokeWidth={1.5} strokeLinecap="round" fill="none" />
      </svg>
    )
  }
  if (maximized) {
    return (
      <svg viewBox="0 0 12 12" aria-hidden="true">
        <path d="M2.2 6h3.8v3.8L2.2 6zm7.6 0H6V2.2L9.8 6z" stroke="none" fill="currentColor" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 12 12" aria-hidden="true">
      <path d="M3 7.5V3h4.5L3 7.5zm6-3V9H4.5L9 4.5z" stroke="none" fill="currentColor" />
    </svg>
  )
}

function WindowsGlyph({ button, maximized }: { button: WindowButton; maximized: boolean }) {
  if (button === 'minimize') {
    return (
      <svg viewBox="0 0 10 10" aria-hidden="true">
        <path d="M1 5h8" />
      </svg>
    )
  }
  if (button === 'close') {
    return (
      <svg viewBox="0 0 10 10" aria-hidden="true">
        <path d="M1.5 1.5l7 7M8.5 1.5l-7 7" />
      </svg>
    )
  }
  if (maximized) {
    return (
      <svg viewBox="0 0 10 10" aria-hidden="true">
        <rect x="1.5" y="3" width="5.5" height="5.5" />
        <path d="M3 3V1.5h5.5V7H7" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 10 10" aria-hidden="true">
      <rect x="1.5" y="1.5" width="7" height="7" />
    </svg>
  )
}

function WindowControls({
  platform,
  buttons,
  maximized,
}: {
  platform: WindowPlatform
  buttons: WindowButton[]
  maximized: boolean
}) {
  if (buttons.length === 0) return null
  if (platform === 'windows') {
    return (
      <div className="fm-win-controls" role="group" aria-label="窗口控制">
        {buttons.map((btn) => {
          const meta = buttonMeta(btn, maximized)
          return (
            <HintTooltip key={btn} label={meta.label} side="bottom" sideOffset={8}>
              <button
                type="button"
                className={`fm-win-btn fm-win-${btn}`}
                aria-label={meta.ariaLabel}
                data-window-button={btn}
                onClick={() => triggerWindowControl(meta.action)}
              >
                <WindowsGlyph button={btn} maximized={maximized} />
              </button>
            </HintTooltip>
          )
        })}
      </div>
    )
  }

  return (
    <div className="fm-traffic-lights" role="group" aria-label="窗口控制">
      {buttons.map((btn) => {
        const meta = buttonMeta(btn, maximized)
        return (
          <HintTooltip key={btn} label={meta.label} side="bottom" sideOffset={8}>
            <button
              type="button"
              className={`fm-tl-btn ${meta.className}`}
              aria-label={meta.ariaLabel}
              data-window-button={btn}
              onClick={() => triggerWindowControl(meta.action)}
            >
              <TrafficLightGlyph button={btn} maximized={maximized} />
            </button>
          </HintTooltip>
        )
      })}
    </div>
  )
}

/**
 * 全宽一体化桌面顶栏（40px，参考 MailX 无边框融合方案）：
 * - 桌面端 Linux/Windows 隐藏系统标题栏，macOS 保留原生交通灯并预留 84px 安全区
 * - 中上侧：灵动岛（内嵌对话台同源跟随光标机器人 EyeTracker，支持弹簧形变展开控制台）
 * - 右区：关注作者与 GitHub 源码入口 + 全局搜索 + 三主题快速切换图标簇（Windows 时最右置窗口按钮）
 */
export function AppTitleBar({
  onNavigateHome,
  onOpenSearch,
  theme,
  onChangeTheme,
  agentStatus,
  onJumpToProject,
}: AppTitleBarProps) {
  const activeIndex = THEME_OPTIONS.findIndex((item) => item.id === theme)
  const activeTheme = THEME_OPTIONS[activeIndex >= 0 ? activeIndex : 0]
  const nextTheme = THEME_OPTIONS[((activeIndex >= 0 ? activeIndex : 0) + 1) % THEME_OPTIONS.length]
  const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)
  const desktop = isDesktopShell()

  const [platform, setPlatform] = useState<WindowPlatform>(isMac ? 'macos' : 'linux')
  const [leadingButtons, setLeadingButtons] = useState<WindowButton[]>(
    desktop && isMac ? [] : DEFAULT_BUTTONS,
  )
  const [trailingButtons, setTrailingButtons] = useState<WindowButton[]>([])
  const [windowState, setWindowState] = useState<WindowState>(DEFAULT_STATE)

  useEffect(() => {
    if (!desktop) return
    let active = true
    void readDesktopWindowChrome().then((chrome) => {
      if (!active || !chrome) return
      setPlatform(chrome.platform)
      setLeadingButtons(chrome.leading)
      setTrailingButtons(chrome.trailing)
      setWindowState(chrome.state)
    })
    const unsubscribe = window.fengmotion?.onWindowState?.((next) => {
      if (active) setWindowState(next)
    })
    return () => {
      active = false
      unsubscribe?.()
    }
  }, [desktop])

  return (
    <header
      className="fm-titlebar"
      data-slot="title-bar"
      data-platform={platform}
      data-focused={windowState.focused ? 'true' : 'false'}
      data-maximized={windowState.maximized ? 'true' : 'false'}
      data-desktop={desktop ? 'true' : 'false'}
      aria-label="顶部工具与 Agent 灵动岛栏"
    >
      <div className="fm-tb-leading">
        {desktop && platform === 'macos' && !windowState.fullscreen && (
          <div className="fm-tb-macos-spacer" aria-hidden="true" />
        )}
        <WindowControls platform={platform} buttons={leadingButtons} maximized={windowState.maximized} />
      </div>

      <div className="fm-tb-center">
        <DynamicIsland
          agentStatus={agentStatus}
          onOpenSearch={onOpenSearch}
          onNavigateHome={onNavigateHome}
          onJumpToProject={onJumpToProject}
        />
      </div>

      <div className="fm-tb-trailing">
        <div className="fm-tb-social" aria-label="关注与源码">
          <span className="fm-tb-social-note">欢迎关注作者</span>
          <HintTooltip label="GitHub 仓库" meta="LuFering/FengMotion" side="bottom" sideOffset={8}>
            <a
              className="fm-tb-gh"
              href="https://github.com/LuFering/FengMotion"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="在 GitHub 关注 FengMotion"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M9 19c-4 1.2-4-2-5.5-2.5M15 21v-3.4a3 3 0 0 0-.9-2.4c3-.3 6.1-1.5 6.1-6.7a5.2 5.2 0 0 0-1.4-3.6 4.8 4.8 0 0 0-.1-3.6s-1.1-.3-3.6 1.4a12.4 12.4 0 0 0-6.4 0C6.2 1.2 5.1 1.5 5.1 1.5a4.8 4.8 0 0 0-.1 3.6A5.2 5.2 0 0 0 3.6 8.7c0 5.2 3.1 6.4 6.1 6.7a3 3 0 0 0-.9 2.3V21" />
              </svg>
              <span>GitHub</span>
            </a>
          </HintTooltip>
        </div>

        <span className="fm-tb-sep" aria-hidden="true" />

        <HintTooltip label="快速搜索" kbd={[isMac ? '⌘' : 'Ctrl', 'K']} side="bottom" sideOffset={8}>
          <Button
            variant="ghost"
            type="button"
            className="fm-tb-icon-btn"
            aria-label="快速搜索（Ctrl K）"
            onClick={onOpenSearch}
          >
            <UiIcon icon={SemIcons.search} size="md" strokeWidth={1.5} />
          </Button>
        </HintTooltip>

        {onChangeTheme && (
          <HintTooltip
            label={`切换至${nextTheme.label}`}
            meta={`当前：${activeTheme.label}`}
            side="bottom"
            sideOffset={8}
          >
            <Button
              variant="ghost"
              type="button"
              className="fm-tb-icon-btn fm-tb-theme-btn"
              aria-label={`切换主题：当前${activeTheme.label}，点击切换至${nextTheme.label}`}
              onClick={() => onChangeTheme(nextTheme.id)}
            >
              <UiIcon icon={activeTheme.icon} size="md" strokeWidth={1.5} />
            </Button>
          </HintTooltip>
        )}

        <WindowControls platform={platform} buttons={trailingButtons} maximized={windowState.maximized} />
      </div>
    </header>
  )
}
