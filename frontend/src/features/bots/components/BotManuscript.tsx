import { useState, type ReactNode } from 'react'
import { MarkdownText } from '@/features/chat/components/MarkdownText'
import { MenuSelect } from '@/shared/components/MenuSelect'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { toast } from '@/shared/lib/toast'
import type { Bot, BotRun } from '../model/types'
import { fmtStamp, requirementText } from './botFormat'

/** 只展示当前会话中本机留存的完成稿，采用和复制都使用同一份原文。 */
export function BotManuscript({ bot, runs, extraFor, onRevise }: {
  bot: Bot
  runs: BotRun[]
  onRevise: () => void
  extraFor: (id: string) => ReactNode
}) {
  const [picked, setPicked] = useState('')
  const drafts = runs.filter((r) => r.state === 'completed' && r.reply?.trim()).reverse()
  const run = drafts.find((r) => r.id === picked) ?? drafts[0]
  if (!run?.reply) return null
  const text = run.reply
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      toast('已复制稿件')
    } catch { toast('未能复制，请选中正文后复制') }
  }
  return (
    <div className="bt-paper-scroll" key={run.id}>
      <article className="bt-paper bt-manuscript">
        <div className="bt-doc-tools">
          {drafts.length > 1 ?
            <MenuSelect label="" ariaLabel="本次对话的稿件" quiet alwaysShowValue value={run.id} onChange={setPicked}
                      options={drafts.map((r, i) => ({ value: r.id, label: (i ? '较早稿件 ' + i : '最新稿件') + ' · ' + fmtStamp(r.finishedAt ?? r.startedAt) }))} />
            : <span>最新稿件 · {fmtStamp(run.finishedAt ?? run.startedAt)}</span>}
          <Button type="button" variant="ghost" size="sm" className="bt-copy-doc" onClick={copy}>
            <UiIcon icon={SemIcons.copy} size="xs" />复制原文
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={onRevise}>
            继续修改<UiIcon icon={SemIcons.chevronRight} size="xs" />
          </Button>
        </div>
        <h2>{bot.deliverable || '创作结果'}</h2>
        <details className="bt-request">
          <summary>
            <UiIcon icon={SemIcons.chevronRight} size="xs" />
            <span>{requirementText(run.userText) || '查看本轮要求'}</span>
            <span>本轮要求</span>
          </summary>
          {requirementText(run.userText || run.prompt)}
        </details>
        {bot.templateId === 'subtitle' ? <div className="bt-lines">{text}</div> :
          <MarkdownText text={text} projectId={run.projectId} />}
        {extraFor(run.userMessageId)}
        {run !== drafts[0] && <p className="bt-inline">正在回看较早的稿件。继续对话时，Bot 仍会看到后面的修改。</p>}
      </article>
    </div>
  )
}
