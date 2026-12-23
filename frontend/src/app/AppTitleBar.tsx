import { useEffect, useState } from 'react'
import { UiIcon, SemIcons, STATUS_ICONS } from '@/shared/icons/UiIcon'
import { ThemePreview } from '@/shared/components/fm/ThemePreview'
import { Button } from '@/shared/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/shared/ui/tooltip'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/popover'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/shared/ui/dropdown-menu'
import type { Settings } from '@/features/settings/model/settings-model'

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

const ACTIVITY_STATUS = {
  running: { label: '执行中', icon: STATUS_ICONS.running },
  waiting: { label: '待补充', icon: STATUS_ICONS.waiting },
  failed: { label: '失败', icon: STATUS_ICONS.failed },
  completed: { label: '已完成', icon: STATUS_ICONS.done },
  cancelled: { label: '已取消', icon: STATUS_ICONS.idle },
} as const

const THEME_OPTIONS: readonly {
  id: Settings['theme']
  label: string
  icon: typeof SemIcons.sun
}[] = [
  { id: 'dark', label: '深色模式', icon: SemIcons.moon },
  { id: 'light', label: '浅色模式', icon: SemIcons.sun },
  { id: 'tactile', label: '纸感模式', icon: SemIcons.fileText },
]

function formatElapsed(startedAt: number | null, now: number): string {
  if (!startedAt || !Number.isFinite(startedAt)) return ''
  const sec = Math.max(0, Math.floor((now - startedAt) / 1000))
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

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
 * - 中上侧：全局 Agent 实时状态中枢（空闲态安静融入并承载 Ctrl K 快捷检索，执行态实时显示流光进度）
 * - 右区：全局搜索 + 三主题快速切换图标簇
 */
export function AppTitleBar({
  onOpenSearch,
  theme,
  onChangeTheme,
  agentStatus,
  onJumpToProject,
}: AppTitleBarProps) {
  const [popoverOpen, setPopoverOpen] = useState(false)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (agentStatus.state !== 'running' || !agentStatus.startedAt) return
    const tick = window.requestAnimationFrame(() => setNow(Date.now()))
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => { window.cancelAnimationFrame(tick); window.clearInterval(timer) }
  }, [agentStatus.state, agentStatus.startedAt])

  const activeTheme = THEME_OPTIONS.find((item) => item.id === theme) ?? THEME_OPTIONS[0]
  const isRunning = agentStatus.state === 'running'
  const isFailed = agentStatus.state === 'failed'
  const isWaiting = agentStatus.state === 'waiting'
  const elapsed = isRunning ? formatElapsed(agentStatus.startedAt, now) : ''

  return (
    <header className="fm-titlebar" data-slot="title-bar" aria-label="顶部工具与 Agent 状态栏">
      <div className="fm-tb-leading">
        <div className="fm-traffic-lights" role="group" aria-label="窗口控制">
          <button
            type="button"
            className="fm-tl-btn fm-tl-close"
            aria-label="关闭窗口"
            title="关闭"
            onClick={() => triggerWindowControl('close')}
          >
            <svg viewBox="0 0 8 8" aria-hidden="true">
              <path d="M2 2l4 4M6 2l-4 4" />
            </svg>
          </button>
          <button
            type="button"
            className="fm-tl-btn fm-tl-min"
            aria-label="最小化窗口"
            title="最小化"
            onClick={() => triggerWindowControl('minimize')}
          >
            <svg viewBox="0 0 8 8" aria-hidden="true">
              <path d="M1.75 4h4.5" />
            </svg>
          </button>
          <button
            type="button"
            className="fm-tl-btn fm-tl-zoom"
            aria-label="切换全屏"
            title="全屏"
            onClick={() => triggerWindowControl('zoom')}
          >
            <svg viewBox="0 0 8 8" aria-hidden="true">
              <path d="M2 4.8V2h2.8M6 3.2V6H3.2" />
            </svg>
          </button>
        </div>
      </div>

      <div className="fm-tb-center">
        <div className="fm-agent-bar-shell" data-state={agentStatus.state}>
          {isRunning && <span className="fm-agent-bar-glow" aria-hidden="true" />}

          {agentStatus.state === 'idle' ? (
            <div className="fm-agent-bar" data-state="idle">
              <Popover open={popoverOpen} onOpenChange={setPopoverOpen}>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    className="fm-agent-state-chip"
                    aria-label="查看 Agent 实时状态"
                    title="Agent 状态总览"
                  >
                    <span className="fm-agent-dot" data-state="idle" aria-hidden="true" />
                    <span>Agent 空闲</span>
                  </button>
                </PopoverTrigger>
                <AgentStatusPopoverContent
                  agentStatus={agentStatus}
                  now={now}
                  onJump={(projectId) => {
                    setPopoverOpen(false)
                    onJumpToProject?.(projectId)
                  }}
                />
              </Popover>

              <span className="fm-agent-sep" aria-hidden="true" />

              <button
                type="button"
                className="fm-agent-search-trigger"
                aria-label="搜索项目与页面（Ctrl K）"
                onClick={onOpenSearch}
              >
                <UiIcon icon={SemIcons.search} size="xs" />
                <span className="fm-agent-search-placeholder">搜索项目与页面…</span>
                <kbd className="fm-agent-kbd">Ctrl K</kbd>
              </button>
            </div>
          ) : (
            <Popover open={popoverOpen} onOpenChange={setPopoverOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  className="fm-agent-bar fm-agent-bar-live"
                  data-state={agentStatus.state}
                  aria-label={`Agent 实时状态：${agentStatus.headline}`}
                >
                  <span className="fm-agent-dot" data-state={agentStatus.state} aria-hidden="true" />
                  {agentStatus.projectName && (
                    <span className="fm-agent-project">{agentStatus.projectName}</span>
                  )}
                  {agentStatus.projectName && <span className="fm-agent-mid-dot" aria-hidden="true">·</span>}
                  <span className="fm-agent-headline">{agentStatus.items[0]?.mock && '演示 · '}{agentStatus.headline}</span>
                  {agentStatus.runningCount > 1 && (
                    <span className="fm-agent-multi">+{agentStatus.runningCount - 1}</span>
                  )}
                  {elapsed && <span className="fm-agent-elapsed">{elapsed}</span>}
                  {isFailed && <span className="fm-agent-alert-tag">需处理</span>}
                  {isWaiting && <span className="fm-agent-alert-tag">待补充</span>}
                </button>
              </PopoverTrigger>
              <AgentStatusPopoverContent
                agentStatus={agentStatus}
                now={now}
                onJump={(projectId) => {
                  setPopoverOpen(false)
                  onJumpToProject?.(projectId)
                }}
              />
            </Popover>
          )}
        </div>
      </div>

      <div className="fm-tb-trailing">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              type="button"
              className="fm-tb-icon-btn"
              aria-label="快速搜索（Ctrl K）"
              onClick={onOpenSearch}
            >
              <UiIcon icon={SemIcons.search} size="md" strokeWidth={1.5} />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={6}>快速搜索 (Ctrl+K)</TooltipContent>
        </Tooltip>

        {onChangeTheme && (
          <DropdownMenu>
            <Tooltip>
              <TooltipTrigger asChild>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    type="button"
                    className="fm-tb-icon-btn"
                    aria-label={`切换主题（当前：${activeTheme.label}）`}
                  >
                    <UiIcon icon={activeTheme.icon} size="md" strokeWidth={1.5} />
                  </Button>
                </DropdownMenuTrigger>
              </TooltipTrigger>
              <TooltipContent side="bottom" sideOffset={6}>主题：{activeTheme.label}</TooltipContent>
            </Tooltip>
            <DropdownMenuContent align="end" sideOffset={6} className="fm-tb-theme-menu">
              <DropdownMenuRadioGroup aria-label="主题" value={theme} onValueChange={(value) => {
                const next = THEME_OPTIONS.find((option) => option.id === value)
                if (next && next.id !== theme) onChangeTheme(next.id)
              }}>
                {THEME_OPTIONS.map((item) => (
                  <DropdownMenuRadioItem key={item.id} value={item.id} className="fm-tb-theme-item">
                    <ThemePreview theme={item.id} />
                    <span>{item.label}</span>
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </header>
  )
}

function AgentStatusPopoverContent({
  agentStatus,
  now,
  onJump,
}: {
  agentStatus: ShellAgentStatus
  now: number
  onJump: (projectId: string) => void
}) {
  return (
    <PopoverContent className="fm-agent-popover" aria-label="Agent 实时状态" align="center" sideOffset={8} collisionPadding={12}>
      <div className="fm-agent-pop-head">
        <span className="fm-agent-pop-title">Agent 实时状态</span>
        <span className="fm-agent-pop-meta">
          {agentStatus.state === 'failed' ? '需处理' : agentStatus.state === 'waiting' ? '等待补充' : agentStatus.runningCount > 0 ? `${agentStatus.runningCount} 个执行中` : '当前空闲'}
        </span>
      </div>

      {agentStatus.items.length === 0 ? (
        <div className="fm-agent-pop-empty">
          <UiIcon icon={STATUS_ICONS.idle} size="md" />
          <p>暂无运行中的 Agent 任务</p>
          <span>开始创作或渲染后，可在这里查看进度。</span>
        </div>
      ) : (
        <ul className="fm-agent-pop-list">
          {agentStatus.items.map((item) => {
            const status = ACTIVITY_STATUS[item.status]
            const itemElapsed = item.status === 'running' ? formatElapsed(item.startedAt ?? null, now) : ''
            return (
              <li key={item.id} className="fm-agent-pop-row" data-status={item.status}>
                <span className="fm-agent-pop-ico" aria-hidden="true">
                  <UiIcon icon={status.icon} size="md" />
                </span>
                <div className="fm-agent-pop-copy">
                  <div className="fm-agent-pop-top">
                    <strong>{item.mock && '演示 · '}{item.projectName}</strong>
                    <small>{status.label}{itemElapsed && <time>{itemElapsed}</time>}</small>
                  </div>
                  <p title={item.stageText}>{item.stageText}</p>
                  {item.detail && <span className="fm-agent-pop-detail">{item.detail}</span>}
                </div>
                {item.projectId && (
                  <Button
                    variant="ghost"
                    size="sm"
                    type="button"
                    className="fm-agent-pop-jump"
                    aria-label={`查看 ${item.projectName}`}
                    onClick={() => onJump(item.projectId!)}
                  >
                    查看
                  </Button>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </PopoverContent>
  )
}
