import type { ReactNode } from 'react'
import { Clock, List, MessageSquare01 } from '@untitledui/icons'
import type { UntIcon } from '@/shared/icons/UiIcon'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/shared/ui/tooltip'
import { Button } from '@/shared/ui/button'
import { type SideTab } from '@/features/workbench/model/workbenchConsole'

/* 控制台三个页签：对话 / 版本 / 记录。
   「记录」合并了原「执行记录」与「修改审阅」（沿用 sideTab 的 'task' 取值，'review' 也归到这里）；
   「创作要求」改为项目菜单里打开的抽屉，不再是页签。
   项目名、会话切换与「↗完整对话」在上方项目栏同一行（WorkbenchProjectBar）。 */
export const CONSOLE_TABS: { id: 'chat' | 'versions' | 'task'; label: string; icon: UntIcon }[] = [
  { id: 'chat', label: '对话', icon: MessageSquare01 },
  { id: 'versions', label: '版本', icon: Clock },
  { id: 'task', label: '记录', icon: List },
]

export function consoleTabOf(sideTab: SideTab): 'chat' | 'versions' | 'task' {
  if (sideTab === 'versions') return 'versions'
  if (sideTab === 'task' || sideTab === 'review') return 'task'
  return 'chat'
}

/** 控制台页签栏：三个常驻入口，任何子视图（含编辑态）下都在。 */
export function ConsoleChrome({ sideTab, onChange, editing = false, trailing }: {
  sideTab: SideTab
  onChange: (v: SideTab) => void
  /** 正在编辑场景：左栏下方是编辑器的属性栏，不高亮任何页签，点任一页签即退出编辑并切过去 */
  editing?: boolean
  trailing?: ReactNode
}) {
  const current = consoleTabOf(sideTab)
  return (
    <div className="fw-ing-hd fw-panel-hd wb-console-tabs">
      <div className="wb-console-tablist" role="tablist" aria-label="控制台视图">
        {CONSOLE_TABS.map((t) => {
          const active = !editing && current === t.id
          return (
            <Tooltip key={t.id}>
              <TooltipTrigger asChild>
                <Button variant="ghost" type="button" role="tab" aria-selected={active} aria-label={t.label}
                        tabIndex={active || (editing && t.id === 'chat') ? 0 : -1}
                        className="wb-console-tab" data-active={active || undefined}
                        onClick={() => onChange(t.id)}
                        onKeyDown={(event) => {
                          const index = CONSOLE_TABS.findIndex(tab => tab.id === t.id)
                          const next = event.key === 'ArrowRight' ? (index + 1) % CONSOLE_TABS.length
                            : event.key === 'ArrowLeft' ? (index + CONSOLE_TABS.length - 1) % CONSOLE_TABS.length
                            : event.key === 'Home' ? 0 : event.key === 'End' ? CONSOLE_TABS.length - 1 : null
                          if (next === null) return
                          event.preventDefault()
                          onChange(CONSOLE_TABS[next].id)
                          event.currentTarget.closest('[role="tablist"]')?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus()
                        }}>
                  <span className="wb-console-tab-text">{t.label}</span>
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom" sideOffset={6}>{editing ? `退出编辑，打开${t.label}` : t.label}</TooltipContent>
            </Tooltip>
          )
        })}
      </div>
      {trailing}
    </div>
  )
}
