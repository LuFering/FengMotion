import { useState } from 'react'
import { Button } from '@/shared/ui/button'
import { Checkbox } from '@/shared/ui/checkbox'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { handoffContent, identity, nextMember } from '../model/team'
import type { Bot, BotRun } from '../model/types'
import type { TaskItem } from './BotTaskList'
import { MemberFace } from './BotParts'
import { plainFirstLine } from './botFormat'

/** 选择的是稿件的接收人。展开内容只读，准备草稿后在各自的对话里确认。 */
export function BotHandoff({ from, run, items, onPrepare, onClose }: {
  from: Bot
  run: BotRun
  items: TaskItem[]
  onPrepare: (ids: string[]) => void
  onClose: () => void
}) {
  const [selected, setSelected] = useState<string[]>(() => {
    const next = nextMember(from, items.filter((item) => item.task !== 'running').map((item) => item.bot))
    return next ? [next.id] : []
  })
  const recipients = items.filter(({ bot }) => bot.id !== from.id)
  const chosen = recipients.filter(({ bot, task }) => task !== 'running' && selected.includes(bot.id))
  return (
    <>
      <header className="bt-handoff-head">
        <h2>分工协作</h2>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="收起分工协作" onClick={onClose}>
          <UiIcon icon={SemIcons.close} size="sm" />
        </Button>
      </header>
      <div className="bt-handoff-scroll">
        <div className="bt-handoff-origin">
          <MemberFace bot={from} size={48} />
          <div>
            <b>{identity(from).name} · {from.deliverable || '已采用稿件'}</b>
            <p>{plainFirstLine(run.userText) || '已采用到项目'}</p>
          </div>
        </div>
        <h3>交给谁继续？<small>可多选</small></h3>
        {recipients.map(({ bot, task, draft }) => {
          const content = handoffContent(from, run, bot)
          if (!content) return null
          const busy = task === 'running'
          const ready = draft?.source?.id === run.id
          const checked = !busy && selected.includes(bot.id)
          const input = content.excerpt === '分镜口播' ? '仅取口播' : content.excerpt ? '仅取润色稿' : '接收全文'
          const summary = busy ? '正在执行其他任务' : ready ? '沿用现有草稿' : input
          return (
            <div key={bot.id} className="bt-recipient" data-checked={checked || undefined}>
              <label>
                <MemberFace bot={bot} size={40} />
                <span>
                  <b>{identity(bot).title}</b>
                  <small>{summary} · {bot.deliverable ? '交付' + bot.deliverable : '按要求创作'}</small>
                </span>
                <Checkbox checked={checked} disabled={busy} aria-label={identity(bot).title}
                  onCheckedChange={(value) => setSelected((ids) => value ? [...ids, bot.id] : ids.filter((id) => id !== bot.id))} />
              </label>
              {checked && !ready && (
                <details>
                  <summary><UiIcon icon={SemIcons.chevronDown} size="xs" />
                    {draft ? '预览追加内容' : '预览交接内容'}
                  </summary>
                  <p>{content.text}</p>
                </details>
              )}
            </div>
          )
        })}
      </div>
      <footer className="bt-handoff-foot">
        <p>在「项目成员」里逐一确认后发送。</p>
        <Button type="button" disabled={!chosen.length} onClick={() => onPrepare(chosen.map(({ bot }) => bot.id))}>
          {chosen.length ? `准备 ${chosen.length} 份草稿` : '选择协作成员'}
          <UiIcon icon={SemIcons.forward} size="sm" />
        </Button>
      </footer>
    </>
  )
}
