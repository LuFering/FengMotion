import { useMemo, useState } from 'react'
import { useSlidingIndicator } from '@/shared/hooks/useSlidingIndicator'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { statusOf } from '@/shared/lib/status'
import { Button } from '@/shared/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/popover'
import { HintTooltip } from '@/shared/ui/tooltip'
import { useAgents } from '../agents/context'
import { useBotStore } from '../model/botStore'
import { scoutDraftKey, taskKey, useBotDrafts } from '../model/botDrafts'
import { availableMembers } from '../model/members'
import { identity } from '../model/team'
import type { Bot, BotRun } from '../model/types'
import { MemberFace } from './BotParts'
import { runStateView } from './botFormat'
import '../styles/contacts.css'

type Props = {
  selected?: string
  global?: boolean
  projectId?: string
  choose: (bot?: Bot) => void
}

function Contacts({ members, global, selected, projectId, choose }: Props & { members: Bot[] }) {
  const { drafts } = useBotDrafts()
  const { runs } = useBotStore()
  const { active } = useAgents()
  const track = useSlidingIndicator({ activeKey: selected ?? global, deps: [members] })
  const recent = new Map<string, BotRun>()
  for (const row of runs) {
    if (row.projectId === projectId && row.startedAt > (recent.get(row.botId)?.startedAt ?? '')) recent.set(row.botId, row)
  }
  return <nav aria-label="创作搭档" className="agent-contacts fm-slide" ref={track}>
    <span className="fm-slide-thumb" aria-hidden="true" />
    <Button variant="ghost" aria-pressed={!!global} onClick={() => choose()}>
      <span aria-hidden="true" className="agent-face" />
      <strong>全局 Bot</strong><small>{active?.actor === '全局 Bot' ? active.step : '应用助手'}</small>
    </Button>
    {members.map(bot => {
      const { name, title, specialty } = identity(bot)
      const draft = projectId && drafts[bot.templateId === 'environment' ? scoutDraftKey(projectId) : taskKey(projectId, bot.id)]
      const row = recent.get(bot.id)
      const status = active?.memberId === bot.id
        ? { s: statusOf(active.phase === 'approval' ? 'waiting' : 'running').s, label: active.step }
        : row && runStateView(row.state)
      const role = title === name ? specialty : title.slice(name.length + 3)
      return <Button key={bot.id} variant="ghost" aria-pressed={selected === bot.id}
        aria-description={specialty} onClick={() => choose(bot)}>
        <MemberFace bot={bot} size={40} />
        <HintTooltip label={title} meta={specialty} side="right"><strong>{name}</strong></HintTooltip>
        <small>{status && status.s !== 'idle' && status.s !== 'done'
          ? <><i className="fm-dot" data-s={status.s} />{status.label}</>
          : draft && (draft.text || Object.values(draft.values).some(Boolean)) ? '有草稿' : role}</small>
      </Button>
    })}
  </nav>
}

/** 常驻入口只展开一个名单。浏览名单不创建成员、不启动项目任务流。 */
export function BotContacts(props: Props) {
  const { previews, scope } = useAgents()
  const { bots } = useBotStore()
  const members = useMemo(() => availableMembers(bots, previews), [bots, previews])
  const portraits = members.filter(bot => identity(bot).portrait).slice(0, 3)
  const [open, show] = useState(false)
  const project = scope.projects.find(p => p.id === (props.projectId ?? scope.projectId)) ?? scope.projects[0]
  return <Popover open={open} onOpenChange={show}>
    <PopoverTrigger asChild>
      <Button variant="ghost" className="agent-contact-trigger" aria-label="创作搭档" aria-description="打开全局 Bot 或项目对话">
        <HintTooltip label="创作搭档" meta="打开全局 Bot 或项目对话" side="bottom">
          <span className="agent-faces" aria-hidden="true">
            {portraits.length ? portraits.map(b => <MemberFace key={b.id} bot={b} size={24} />)
              : <UiIcon icon={SemIcons.bot} size="md" />}
          </span>
        </HintTooltip>
        <span className="agent-contact-label">创作搭档</span>
        <UiIcon icon={SemIcons.chevronDown} size="xs" />
      </Button>
    </PopoverTrigger>
    <PopoverContent align="start" aria-label="切换创作搭档" className="agent-contact-pop" collisionPadding={12}
      onOpenAutoFocus={e => {
        const current = (e.target as HTMLElement).querySelector<HTMLElement>('[aria-pressed="true"]')
        if (current) { e.preventDefault(); current.focus() }
      }}>
      <div className="agent-contact-heading">创作搭档<span>{project?.name}</span></div>
      <Contacts {...props} members={members} projectId={project?.id} choose={bot => { show(false); props.choose(bot) }} />
    </PopoverContent>
  </Popover>
}
