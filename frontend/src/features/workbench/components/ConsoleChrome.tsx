import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel } from '@/shared/ui/dropdown-menu'
import type { ChatMessage } from '@/features/chat/hooks/useChat'
import { useRef, useState, type ReactNode } from 'react'
import { UiIcon, SemIcons, type IconSource } from '@/shared/icons/UiIcon'
import { HintTooltip, Tooltip, TooltipContent, TooltipTrigger } from '@/shared/ui/tooltip'
import { Button } from '@/shared/ui/button'
import { type SideTab } from '@/features/workbench/model/workbenchConsole'

/* 控制台页签：对话 / 版本 / 创作单。记录由工具按钮打开。
   「记录」合并了原「执行记录」与「修改审阅」（沿用 sideTab 的 'task' 取值，'review' 也归到这里）。
   会话切换在 trailing，回合菜单只导航当前会话。 */
const CONSOLE_TABS: { id: 'chat' | 'sheet' | 'versions'; label: string; icon: IconSource; hint: string }[] = [
  { id: 'chat', label: '对话', icon: SemIcons.chat, hint: '讨论想法或修改视频' },
  { id: 'versions', label: '版本', icon: SemIcons.layers, hint: '回看或对比成片' },
  { id: 'sheet', label: '创作单', icon: SemIcons.queue, hint: '查看工作流、要求和引用' },
]

function consoleTabOf(sideTab: SideTab): 'chat' | 'sheet' | 'versions' | 'task' {
  if (sideTab === 'versions' || sideTab === 'sheet') return sideTab
  if (sideTab === 'task' || sideTab === 'review') return 'task'
  return 'chat'
}

/** 收起时保留上次视图入口，也可以直接进入其他页签。 */
export function ConsoleRail({ sideTab, onOpen }: { sideTab: SideTab; onOpen: (tab?: SideTab) => void }) {
  return (
    <aside className="wb-console-rail" aria-label="工作台侧栏">
      <HintTooltip label="展开控制台" side="left">
        <Button type="button" className="wb-console-toggle" variant="ghost" size="icon-sm"
          aria-label="展开控制台" onClick={() => onOpen()}>
          <UiIcon icon={SemIcons.panelRight} size="md" />
        </Button>
      </HintTooltip>
      {CONSOLE_TABS.map(tab => (
        <Tooltip key={tab.id}>
          <TooltipTrigger asChild>
            <Button type="button" variant="ghost" size="icon-sm" aria-label={`打开${tab.label}`}
              aria-current={consoleTabOf(sideTab) === tab.id || undefined} onClick={() => onOpen(tab.id)}>
              <UiIcon icon={tab.icon} size="md" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="left">{tab.label}</TooltipContent>
        </Tooltip>
      ))}
    </aside>
  )
}

/** 控制台页签栏：三个常驻入口，任何子视图（含编辑态）下都在。 */
export function ConsoleChrome({ rounds, onRevealRound, sideTab, onChange, editing = false, trailing }: {
  rounds: ChatMessage[]
  onRevealRound: (id: string) => void
  sideTab: SideTab
  onChange: (v: SideTab) => void
  /** 正在编辑场景：左栏下方是编辑器的属性栏，不高亮任何页签，点任一页签即退出编辑并切过去 */
  editing?: boolean
  trailing?: ReactNode
}) {
  const current = consoleTabOf(sideTab)
  const selectedRound = useRef<string | null>(null)
  const tabList = useRef<HTMLDivElement>(null)
  const [tip, setTip] = useState<SideTab | null>(null)
  return (
    <div className="fw-ing-hd fw-panel-hd wb-console-tabs">
      <div ref={tabList} className="wb-console-tablist" role="tablist" aria-label="控制台视图">
        {CONSOLE_TABS.map((t) => {
          const active = !editing && current === t.id
          return (
            <Tooltip key={t.id} open={tip === t.id} onOpenChange={open => {
              // 容器过窄只显示图标时才补页签名，自动聚焦文字页签不再挡住对话。
              const label = tabList.current?.querySelector<HTMLElement>('.wb-console-tab-text')
              setTip(open && (editing || label?.offsetWidth === 0) ? t.id : null)
            }}>
              <TooltipTrigger asChild>
                <Button variant="ghost" type="button" role="tab" aria-selected={active} aria-label={t.label}
                        tabIndex={active || ((editing || current === 'task') && t.id === 'chat') ? 0 : -1}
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
                  <UiIcon icon={t.icon} size="sm" active={active} />
                  <span className="wb-console-tab-text">{t.label}</span>
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom" sideOffset={6}>{editing ? `退出编辑，打开${t.label}` : t.hint}</TooltipContent>
            </Tooltip>
          )
        })}
      </div>
      <div className="wb-console-heading">
        {!editing && current === 'chat' && rounds.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="ghost" size="xs" aria-label={`跳转对话，共 ${rounds.length} 轮`}>
                <span>{rounds.length} 轮</span><UiIcon icon={SemIcons.collapse} size="xs" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="wb-round-menu" onCloseAutoFocus={event => {
              // 选择回合后把焦点交给原话。按 Escape 退出时保留菜单默认归焦。
              const id = selectedRound.current
              if (id == null) return
              selectedRound.current = null
              event.preventDefault()
              onRevealRound(id)
            }}>
              <DropdownMenuLabel>跳转到对话</DropdownMenuLabel>
              {rounds.map((round, index) => (
                <DropdownMenuItem key={round.id} onSelect={() => { selectedRound.current = round.id }}>
                  <span>第 {index + 1} 轮</span>
                  <span className="truncate">{round.text || '附件'}</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      <HintTooltip label="查看执行记录" side="bottom">
        <Button type="button" variant="ghost" size="icon-sm" className="wb-console-toggle-btn"
          aria-label="查看执行记录" aria-pressed={!editing && current === 'task'} onClick={() => onChange('task')}>
          <UiIcon icon={SemIcons.clock} size="sm" />
        </Button>
      </HintTooltip>
      {trailing}
    </div>
  )
}

/** 版本与记录复用标题层和加载态，切换页签时首行位置不变。 */
export function HistoryHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="wb-history-heading">
      <h2>{title}</h2>
      {children}
    </div>
  )
}

export function HistoryLoading({ label }: { label: string }) {
  return (
    <div className="wb-history-loading" role="status" aria-label={label}>
      {[78, 62, 70].map(width => (
        <div key={width} aria-hidden="true">
          <span className="fm-skeleton-line" style={{ width: width + '%' }} />
          <span className="fm-skeleton-line" />
        </div>
      ))}
    </div>
  )
}
