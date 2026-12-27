import { useEffect, useRef, type ReactNode } from 'react'
import { useSendShortcut } from '@/features/chat/hooks/composer/useSendShortcut'
import { Button } from '@/shared/ui/button'
import { Textarea } from '@/shared/ui/textarea'
import { HintTooltip } from '@/shared/ui/tooltip'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { identity, type ComposerDraft } from '../model/team'
import type { Bot, BotsPageProps } from '../model/types'

interface AssignmentProps {
  bot: Bot
  project: BotsPageProps['projects'][number]
  draft: ComposerDraft
  disabled: boolean
  onConfirm: () => void
  onDraft: (draft: ComposerDraft) => void
  running: boolean
}

/** 一份草稿只有一个入口。进入分配时保留原编辑器、选区和已填要求，只替换提交动作。 */
export function Assignment({ bot, project, draft, disabled, onConfirm, onDraft, running, children, tools, block, source, shortcut }: AssignmentProps & {
  children: ReactNode
  tools?: ReactNode
  shortcut: string | string[]
  block?: string | null
  source?: string
}) {
  const assigning = !!draft.assigning
  const root = useRef<HTMLElement>(null)
  const toggle = () => {
    onDraft({ ...draft, assigning: !assigning })
    requestAnimationFrame(() => root.current?.querySelector('textarea')?.focus({ preventScroll: true }))
  }
  return (
    <section ref={root} className={assigning ? 'bt-entry bt-assignment' : 'bt-entry'} aria-label={assigning ? '待确认的任务' : '输入要求'}>
      {assigning && <header className="bt-assignment-head">
        <UiIcon icon={SemIcons.checkSquare} size="md" />
        <div>
          <strong>{bot.deliverable || '项目任务'}</strong><span>{project.name}</span>
          <p>{identity(bot).name} 负责 · {draft.source ? '来自' + draft.source.label : source || '手动输入'}</p>
        </div>
        <HintTooltip label="收起任务确认，保留草稿" side="top">
          <Button type="button" variant="ghost" size="icon-sm" aria-label="收起任务确认" disabled={running} onClick={toggle}>
            <UiIcon icon={SemIcons.close} size="xs" />
          </Button>
        </HintTooltip>
      </header>}
      {children}
      <footer className="bt-entry-foot">
        {tools}
        {assigning ? (
          <div className="bt-confirm">
            <span data-warn={bot.outputMode === 'draft' || undefined}>
              <UiIcon icon={bot.outputMode === 'ask' ? SemIcons.chat : SemIcons.edit} size="xs" />
              {bot.outputMode === 'ask' ? '只回复，不改工作稿' : '会直接修改工作稿'}
            </span>
            <Button type="button" size="sm" className="bt-adopt-btn" disabled={disabled || running} onClick={onConfirm}>
              {running ? '正在分配…' : '确认分配'}
            </Button>
          </div>
        ) : (
          <>
            <Button type="button" variant="ghost" size="sm" className="bt-assign" disabled={running} onClick={toggle}>
              <UiIcon icon={SemIcons.checkSquare} size="sm" />分配任务
            </Button>
            <HintTooltip label={block ?? '发送'} kbd={disabled || running ? undefined : shortcut} side="top">
              <Button type="button" size="icon-sm" className="bt-send" aria-label={running ? '正在发送' : '发送'}
                      disabled={disabled || running} onClick={onConfirm}>
                <UiIcon icon={running ? SemIcons.loading : SemIcons.arrowUp} size="sm" className={running ? 'animate-spin' : undefined} />
              </Button>
            </HintTooltip>
          </>
        )}
      </footer>
    </section>
  )
}

export function FollowupAssignment(props: AssignmentProps) {
  const editor = useRef<HTMLTextAreaElement>(null)
  const { compositionProps, onSendKeyDown, shortcut } = useSendShortcut()
  useEffect(() => { editor.current?.focus() }, [])
  return (
    <Assignment {...props} shortcut={shortcut} source="当前对话">
      <Textarea className="bt-main-input" ref={editor} rows={2} aria-label="任务要求" value={props.draft.text} disabled={props.running}
        placeholder="补充这次的任务要求…" onChange={(event) => props.onDraft({ ...props.draft, text: event.target.value })}
        {...compositionProps}
        onKeyDown={event => onSendKeyDown(event, () => {
          if (!props.disabled && !props.running) props.onConfirm()
        })} />
    </Assignment>
  )
}
