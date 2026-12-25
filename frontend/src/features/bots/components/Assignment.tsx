import { Button } from '@/shared/ui/button'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { identity, type ComposerDraft } from '../model/team'
import type { Bot, BotsPageProps } from '../model/types'
import { MemberFace } from './BotParts'

export function Assignment({ bot, project, draft, summary, disabled, onConfirm, onAdjust, onCancel }: {
  bot: Bot
  project: BotsPageProps['projects'][number]
  draft: ComposerDraft
  summary: string
  disabled: boolean
  onConfirm: () => void
  onAdjust: () => void
  onCancel: () => void
}) {
  return (
    <section className="bt-assignment" aria-label="待确认的任务">
      <div className="bt-assignment-head">
        {project.cover ? <img src={project.cover} alt="" /> : <MemberFace bot={bot} size={40} />}
        <div>
          <strong>{project.name} · {bot.deliverable || '新任务'}</strong>
          <p>{[identity(bot).name + ' 负责', draft.values.duration, bot.outputMode === 'ask' ? '只回复' : '会修改工作稿', draft.source && '来自' + draft.source.label].filter(Boolean).join(' · ')}</p>
        </div>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="收起任务确认" onClick={onCancel}>
          <UiIcon icon={SemIcons.close} size="xs" />
        </Button>
      </div>
      <p>{summary.trim() || '在下方输入任务要求，再确认分配。'}</p>
      <div className="bt-adopt">
        <Button type="button" size="sm" className="bt-adopt-btn" disabled={disabled} onClick={onConfirm}>确认分配</Button>
        <Button type="button" variant="ghost" size="sm" className="bt-read" onClick={onAdjust}>调整要求</Button>
      </div>
    </section>
  )
}
