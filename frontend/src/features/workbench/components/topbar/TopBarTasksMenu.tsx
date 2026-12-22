import type * as React from 'react'
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuItem } from '@/shared/ui/dropdown-menu'
import { Tooltip, TooltipTrigger, TooltipContent } from '@/shared/ui/tooltip'
import { UiIcon, SemIcons, STATUS_ICONS } from '@/shared/icons/UiIcon'
import type { StatusIconKey } from '@/shared/icons/UiIcon'

export interface TopBarTasksMenuProps {
  activeTaskSummary: { title: string; state: string; error?: string } | null | undefined
  isAnyMenuOpen: boolean
  isTaskRunning: boolean
  onOpenTasks: () => void
  setTasksMenuOpen: React.Dispatch<React.SetStateAction<boolean>>
  tasksMenuOpen: boolean
}

/**
 * 任务摘要 → 状态微标。有报错就是失败；否则以「是否在跑」为准，
 * 不去猜 state 文案（它是自由文本，中英文都可能出现）。
 */
export function taskStateIcon(summary: { state: string; error?: string } | null | undefined, isTaskRunning: boolean): StatusIconKey {
  if (!summary) return 'idle'
  if (summary.error) return 'failed'
  return isTaskRunning ? 'running' : 'done'
}

/** 工作台顶栏的任务菜单：图标上标出是否有任务在跑，展开显示当前渲染/生成任务的状态，并可打开完整任务面板。 */
export function TopBarTasksMenu({ activeTaskSummary, isAnyMenuOpen, isTaskRunning, onOpenTasks, setTasksMenuOpen, tasksMenuOpen }: TopBarTasksMenuProps) {
  return (
    <DropdownMenu open={tasksMenuOpen} onOpenChange={setTasksMenuOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="wb-topbar-icon-btn relative"
              aria-label="查看渲染任务与生成进度"
            >
              <UiIcon icon={SemIcons.queue} size="md" />
              {isTaskRunning && (
                <span
                  className="wb-topbar-task-running-dot"
                  aria-label="正在生成中"
                />
              )}
            </button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        {!isAnyMenuOpen && (
          <TooltipContent side="bottom" sideOffset={6}>
            {isTaskRunning ? '生成任务进行中，点击查看进度' : '查看渲染任务与生成进度'}
          </TooltipContent>
        )}
      </Tooltip>

      <DropdownMenuContent align="end" className="wb-topbar-menu">
        <DropdownMenuLabel className="wb-topbar-menu-label">
          <span>渲染与生成任务</span>
          {/* 空闲时只在正文说一句，表头不再重复「空闲」 */}
          {isTaskRunning && (
            <span className="wb-topbar-menu-state">
              <UiIcon icon={STATUS_ICONS.running} size="xs" />
              正在执行
            </span>
          )}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <div className="wb-topbar-info-section">
          {activeTaskSummary ? (
            <>
              <div className="wb-topbar-info-row">
                <span className="wb-topbar-info-key">当前任务</span>
                <span className="wb-topbar-info-val truncate max-w-[140px]">
                  {activeTaskSummary.title}
                </span>
              </div>
              <div className="wb-topbar-info-row">
                <span className="wb-topbar-info-key">状态</span>
                <span className="wb-topbar-info-val wb-topbar-menu-state">
                  <UiIcon icon={STATUS_ICONS[taskStateIcon(activeTaskSummary, isTaskRunning)]} size="xs" />
                  {activeTaskSummary.state}
                </span>
              </div>
              {activeTaskSummary.error && (
                <div className="fm-hint wb-topbar-menu-error" data-tone="error" role="alert">
                  <UiIcon icon={STATUS_ICONS.failed} size="xs" />
                  <span>{activeTaskSummary.error}</span>
                </div>
              )}
            </>
          ) : (
            <div className="wb-topbar-menu-empty">
              <UiIcon icon={STATUS_ICONS.idle} size="xs" />
              没有排队或运行中的任务
            </div>
          )}
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          className="wb-topbar-menu-item text-[var(--acc-fg,var(--acc))]"
          onClick={onOpenTasks}
        >
          <span>打开完整任务与日志面板 ›</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
