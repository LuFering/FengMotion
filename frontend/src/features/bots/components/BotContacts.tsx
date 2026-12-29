import { useContext, useState } from 'react'
import { createPortal } from 'react-dom'
import { useSlidingIndicator } from '@/shared/hooks/useSlidingIndicator'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { statusOf } from '@/shared/lib/status'
import { Button } from '@/shared/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/popover'
import { HintTooltip } from '@/shared/ui/tooltip'
import { BotRailContext, useAgents } from '../agents/context'
import { DOMAINS, type Domain } from '../agents/catalog'
import { taskKey, useBotDrafts } from '../model/botDrafts'
import { identity } from '../model/team'
import type { Bot, BotRun } from '../model/types'
import { MemberFace } from './BotParts'
import { runStateView } from './botFormat'
import { StudioGlyph } from './StudioGlyph'

type Props = {
  members: Bot[]
  member?: Bot
  domain?: Domain
  projectId?: string
  runs: BotRun[]
  choose: (bot?: Bot) => void
}

function Contacts({ members, member, domain, projectId, runs, choose }: Props) {
  const { drafts } = useBotDrafts()
  const { active } = useAgents()
  const selected = domain === 'studio' ? member?.id : domain === 'environment'
    ? members.find(b => b.templateId === domain)?.id : undefined
  const track = useSlidingIndicator({ activeKey: selected, deps: [members, domain] })
  const recent = new Map<string, BotRun>()
  for (const row of runs) {
    if (row.projectId === projectId && row.startedAt > (recent.get(row.botId)?.startedAt ?? '')) recent.set(row.botId, row)
  }
  return <nav aria-label="创作搭档" className="agent-contacts fm-slide" ref={track}>
    <span className="fm-slide-thumb" aria-hidden="true" />
    <Button variant="ghost" aria-pressed={!domain} onClick={() => choose()}>
      <span aria-hidden="true" className="agent-face" />
      <strong>全局 Bot</strong><small>{active?.actor === '全局 Bot' ? active.step : '应用助手'}</small>
    </Button>
    {members.map(bot => {
      const { name, title, specialty } = identity(bot)
      const draft = projectId && drafts[taskKey(projectId, bot.id)]
      const row = recent.get(bot.id)
      const status = active?.memberId === bot.id
        ? { s: statusOf(active.phase === 'approval' ? 'waiting' : 'running').s, label: active.step }
        : row && runStateView(row.state)
      const role = title === name ? specialty : title.slice(name.length + 3)
      return <HintTooltip key={bot.id} label={title} meta={specialty}>
        <Button variant="ghost" aria-pressed={selected === bot.id} onClick={() => choose(bot)}>
          <MemberFace bot={bot} size={40} />
          <strong>{name}</strong>
          <small>{status && status.s !== 'idle' && status.s !== 'done'
            ? <><i className="fm-dot" data-s={status.s} />{status.label}</>
            : draft && (draft.text || Object.values(draft.values).some(Boolean)) ? '有草稿' : role}</small>
        </Button>
      </HintTooltip>
    })}
  </nav>
}

/** 宽窗借用已有导航栏，折叠或窄窗仍可从当前对话的标题寻找搭档。 */
export function BotContacts(props: Props) {
  const rail = useContext(BotRailContext)
  const [open, show] = useState(false)
  const [expanded, expand] = useState(true)
  const { domain, members, member } = props
  const contact = domain === 'studio' ? member : domain === 'environment' ? members.find(b => b.templateId === domain) : undefined
  const name = contact ? identity(contact).name : domain ? DOMAINS[domain].name : '全局 Bot'
  return <>
    {rail && createPortal(<>
      <div className="hm-rail-recent-head">
        <Button size="xs" variant="ghost" className="agent-contact-toggle" aria-expanded={expanded} onClick={() => expand(!expanded)}>
          创作搭档<UiIcon icon={expanded ? SemIcons.chevronDown : SemIcons.chevronRight} size="xs" />
        </Button>
      </div>
      {expanded && <Contacts {...props} />}
    </>, rail)}
    <Popover open={open} onOpenChange={show}>
      <PopoverTrigger asChild>
        <Button variant="ghost" className="agent-contact-title" aria-label={'切换搭档，当前为' + name}>
          {contact ? <MemberFace bot={contact} size={24} /> : domain ? <StudioGlyph domain={domain} />
            : !rail && <span className="agent-faces">{members.filter(bot => identity(bot).portrait).slice(0, 3).map(b =>
              <MemberFace key={b.id} bot={b} size={24} />)}</span>}
          <strong>{name}</strong><UiIcon icon={SemIcons.chevronDown} size="xs" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" aria-label="切换创作搭档" className="agent-contact-pop" collisionPadding={12}>
        <Contacts {...props} choose={bot => { show(false); props.choose(bot) }} />
      </PopoverContent>
    </Popover>
  </>
}
