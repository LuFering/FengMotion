import { useRef, type KeyboardEvent } from 'react'
import { Button } from '@/shared/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/shared/ui/dropdown-menu'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { BOT_STAGE_LABEL, type Bot, type BotTaskState, type BotTemplate } from '../model/types'
import { identity, type ComposerDraft } from '../model/team'
import { BotAvatar, MemberFace } from './BotParts'
import { projectTaskState, projectTaskTitle, type ProjectBotTask } from '../model/projectTasks'
import { TASK_STATE_VIEW } from './botFormat'

export interface TaskItem {
  bot: Bot
  task: BotTaskState
  draft?: ComposerDraft
  dispatch?: ProjectBotTask
}

export function NewBotMenu({ templates, onCreate, trigger, side = 'top' }: {
  templates: BotTemplate[]
  onCreate: (template: BotTemplate | null) => void
  trigger: React.ReactElement
  side?: 'top' | 'bottom'
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent align="start" side={side} className="fm-menu bt-new-menu">
        <DropdownMenuLabel className="fm-menu-group">添加新成员</DropdownMenuLabel>
        {templates.map((t) => (
          <DropdownMenuItem key={t.id} className="bt-new-item" onSelect={() => onCreate(t)}>
            <BotAvatar icon={t.icon} tone={t.tone} size={28} />
            <span className="bt-new-txt"><b>{t.name}</b><small>{BOT_STAGE_LABEL[t.stage]} · 交付{t.deliverable}</small></span>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem className="bt-new-item" onSelect={() => onCreate(null)}>
          <span className="bt-new-blank" aria-hidden="true"><UiIcon icon={SemIcons.plus} size="xs" /></span>
          <span className="bt-new-txt"><b>自己定义一个</b><small>从空白开始</small></span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** 任务栏：↑/↓/Home/End 在所有行之间移动，Enter 进入对话。 */
export function BotTaskList({ items, selectedId, onSelect, templates, onCreate }: {
  items: TaskItem[]
  selectedId: string | null
  onSelect: (id: string, assign?: boolean) => void
  templates: BotTemplate[]
  onCreate: (template: BotTemplate | null) => void
}) {
  const listRef = useRef<HTMLDivElement>(null)
  const tabStop = items.some((i) => i.bot.id === selectedId) ? selectedId : items[0]?.bot.id

  const focusRow = (id: string) => requestAnimationFrame(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-bot-id="${CSS.escape(id)}"]`)?.focus()
  })
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, id: string) => {
    const index = items.findIndex((i) => i.bot.id === id)
    const last = items.length - 1
    const next = event.key === 'ArrowDown' ? Math.min(last, index + 1)
      : event.key === 'ArrowUp' ? Math.max(0, index - 1)
      : event.key === 'Home' ? 0
      : event.key === 'End' ? last
      : -1
    if (next >= 0) {
      event.preventDefault()
      focusRow(items[next].bot.id)
    } else if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault()
      onSelect(id)
    }
  }

  return (
    <aside className="bt-tasks" aria-label="项目成员">
      <header>
        <h2>项目成员</h2>
        <NewBotMenu templates={templates} onCreate={onCreate} side="bottom" trigger={
          <Button type="button" variant="ghost" size="icon-sm" aria-label="添加成员">
            <UiIcon icon={SemIcons.plus} size="sm" />
          </Button>
        } />
      </header>
      <div ref={listRef} className="bt-task-scroll">
        {items.map(({ bot, task, draft, dispatch }) => {
          const pending = draft?.assigning && task !== 'running'
          const auto = dispatch && !pending && task !== 'running' ? dispatch : null
          const view = auto ? projectTaskState(auto) : pending ? { s: 'waiting', label: '待确认' } : TASK_STATE_VIEW[task]
          return (
            <Button type="button" variant="ghost" className="bt-task" key={bot.id}
                    tabIndex={tabStop === bot.id ? 0 : -1} data-bot-id={bot.id} aria-pressed={bot.id === selectedId}
                    data-selected={bot.id === selectedId || undefined} onKeyDown={(e) => onKeyDown(e, bot.id)}
                    onClick={() => onSelect(bot.id)}>
              <MemberFace bot={bot} size={40} />
              <span className="bt-task-body">
                <span className="bt-task-name">{identity(bot).title}</span>
                <span className="bt-task-state" data-s={view.s}>
                  <i className="fm-dot" data-s={view.s} aria-hidden="true" />
                  <span>{auto ? projectTaskTitle(auto) + ' · ' + view.label : task === 'idle' && !pending ? '待分配任务' : bot.deliverable + ' · ' + view.label}</span>
                </span>
              </span>
            </Button>
          )
        })}
      </div>
      {selectedId && <footer>
        <Button type="button" variant="ghost" size="sm" onClick={() => onSelect(selectedId, true)}>
          <UiIcon icon={SemIcons.checkSquare} size="sm" />给当前成员分配任务
        </Button>
      </footer>}
    </aside>
  )
}
