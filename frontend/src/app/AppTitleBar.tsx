import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { HintTooltip } from '@/shared/ui/tooltip'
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

type WindowControlAction = 'close' | 'minimize' | 'zoom'

function triggerWindowControl(action: WindowControlAction) {
  const bridge = (window as Window & {
    fengmotion?: { windowControl?: (act: WindowControlAction) => void }
  }).fengmotion
  if (bridge?.windowControl) {
    bridge.windowControl(action)
    return
  }
  if (action === 'zoom' && typeof document !== 'undefined') {
    if (document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => undefined)
    } else {
      void document.documentElement.requestFullscreen?.().catch(() => undefined)
    }
  }
}

/**
 * 全宽一体化桌面顶栏（40px，与左侧导航共用无割裂画布底板）：
 * - 左区：macOS 三色窗口控制栏
 * - 中上侧：灵动岛（内嵌对话台同源跟随光标机器人 EyeTracker，支持弹簧形变展开控制台）
 * - 右区：关注作者与 GitHub 源码入口 + 全局搜索 + 三主题快速切换图标簇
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

  return (
    <header className="fm-titlebar" data-slot="title-bar" aria-label="顶部工具与 Agent 灵动岛栏">
      <div className="fm-tb-leading">
        <div className="fm-traffic-lights" role="group" aria-label="窗口控制">
          <HintTooltip label="关闭窗口" side="bottom" sideOffset={8}>
            <button
              type="button"
              className="fm-tl-btn fm-tl-close"
              aria-label="关闭窗口"
              onClick={() => triggerWindowControl('close')}
            >
              <svg viewBox="0 0 8 8" aria-hidden="true">
                <path d="M2 2l4 4M6 2l-4 4" />
              </svg>
            </button>
          </HintTooltip>
          <HintTooltip label="最小化" side="bottom" sideOffset={8}>
            <button
              type="button"
              className="fm-tl-btn fm-tl-min"
              aria-label="最小化窗口"
              onClick={() => triggerWindowControl('minimize')}
            >
              <svg viewBox="0 0 8 8" aria-hidden="true">
                <path d="M1.75 4h4.5" />
              </svg>
            </button>
          </HintTooltip>
          <HintTooltip label="切换全屏" side="bottom" sideOffset={8}>
            <button
              type="button"
              className="fm-tl-btn fm-tl-zoom"
              aria-label="切换全屏"
              onClick={() => triggerWindowControl('zoom')}
            >
              <svg viewBox="0 0 8 8" aria-hidden="true">
                <path d="M2 4.8V2h2.8M6 3.2V6H3.2" />
              </svg>
            </button>
          </HintTooltip>
        </div>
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
      </div>
    </header>
  )
}
