import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useSlidingIndicator } from '@/shared/hooks/useSlidingIndicator'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '@/shared/ui/popover'
import { HintTooltip } from '@/shared/ui/tooltip'
import { PartnerContext, useAgents } from '../agents/context'
import { useBotStore } from '../model/botStore'
import { scoutDraftKey, taskKey, useBotDrafts } from '../model/botDrafts'
import { availableMembers } from '../model/members'
import { partnerActivity, type PartnerLive } from '../model/partnerActivity'
import { PartnerPortrait, PartnerPresence, PartnerSummary } from './PartnerPresence'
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

function Contacts({ members, global, selected, projectId, choose, live, inspect }: Props & {
  members: Bot[]; live: PartnerLive[]; inspect: (id: string) => void
}) {
  const { drafts } = useBotDrafts()
  const { runs } = useBotStore()
  const { active } = useAgents()
  const track = useSlidingIndicator({ activeKey: selected ?? global, deps: [members], selector: '[aria-pressed="true"]' })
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
      const signal = live.find(item => item.bot === bot)
      const status = signal ?? (row && runStateView(row.state))
      const role = title === name ? specialty : title.slice(name.length + 3)
      const action = signal && !active
      return <div key={bot.id} className="agent-contact-row">
        <Button variant="ghost" aria-pressed={selected === bot.id} aria-description={specialty} onClick={() => choose(bot)}>
          {signal ? <PartnerPortrait item={signal} /> : <MemberFace bot={bot} size={40} />}
          <HintTooltip label={title} meta={specialty} side="right"><strong>{name}</strong></HintTooltip>
          <small>{action ? role : signal ? signal.label : status && status.s !== 'idle' && status.s !== 'done'
            ? <><i className="fm-dot" data-s={status.s} />{status.label}</>
            : draft && (draft.text || Object.values(draft.values).some(Boolean)) ? '有草稿' : role}</small>
        </Button>
        {action && <Button size="xs" className="agent-contact-inspect" variant="ghost"
          aria-label={'在灵动岛查看' + name + '，' + signal.label} onClick={() => inspect(signal.id)}>
          <span>{signal.label}</span><UiIcon icon={SemIcons.chevronRight} size="xs" />
        </Button>}
      </div>
    })}
  </nav>
}

/** 常驻入口只展开一个名单。浏览名单不创建成员、不启动项目任务流。 */
export function BotContacts(props: Props) {
  const { previews, scope, active } = useAgents()
  const { signals, reading, inspect } = useContext(PartnerContext)
  const { bots } = useBotStore()
  const members = useMemo(() => availableMembers(bots, previews), [bots, previews])
  const selected = members.find(bot => bot.id === props.selected)
  const others = members.filter(bot => bot !== selected && identity(bot).portrait)
  const portraits = selected ? [selected, ...others.slice(0, 2)] : others.slice(0, 3)
  const [open, show] = useState(false)
  const [hover, setHover] = useState(false)
  const [focus, setFocus] = useState(false)
  const pending = useRef<string | undefined>(undefined)
  const projectId = props.projectId ?? scope.projectId
  const project = projectId ? scope.projects.find(p => p.id === projectId) : scope.projects[0]
  const live = useMemo(() => partnerActivity(members, project?.id, signals, active), [members, project?.id, signals, active])
  const hasLive = live.length > 0
  useEffect(() => {
    if (!hasLive || !(open || hover || focus)) return
    reading(true)
    return () => reading(false)
  }, [reading, hasLive, open, hover, focus])
  return <Popover open={open} onOpenChange={show}>
    <PopoverAnchor asChild><div className="agent-partners" data-live={hasLive}
      onPointerEnter={e => { if (e.pointerType === 'mouse') setHover(true) }} onPointerLeave={() => setHover(false)}
      onFocus={e => setFocus(e.target.matches(':focus-visible'))} onBlur={() => setFocus(false)}>
      <PartnerPresence live={live} />
      <PopoverTrigger asChild>
        <Button variant="ghost" className="agent-contact-trigger" aria-label="创作搭档" aria-description={hasLive
          ? live.map(item => item.name + '，' + item.label).join('。') : '打开全局 Bot 或项目对话'}>
          {hasLive ? <PartnerSummary live={live} /> : <>
            <HintTooltip label="创作搭档" meta="打开全局 Bot 或项目对话" side="bottom">
              <span className="agent-faces" aria-hidden="true">
                {portraits.length ? portraits.map(b => <MemberFace key={b.id} bot={b} size={24} />)
                  : <UiIcon icon={SemIcons.bot} size="md" />}
              </span>
            </HintTooltip>
            <span className="agent-contact-label">创作搭档</span>
          </>}
          <UiIcon icon={SemIcons.chevronDown} size="xs" />
        </Button>
      </PopoverTrigger>
    </div></PopoverAnchor>
    <PopoverContent align="start" aria-label="切换创作搭档" className="agent-contact-pop" collisionPadding={12}
      onCloseAutoFocus={e => {
        if (!pending.current) return
        e.preventDefault()
        inspect(pending.current)
        pending.current = undefined
      }}
      onOpenAutoFocus={e => {
        const current = (e.target as HTMLElement).querySelector<HTMLElement>('[aria-pressed="true"]')
        if (current) { e.preventDefault(); current.focus() }
      }}>
      <div className="agent-contact-heading">创作搭档<span>{project?.name}</span></div>
      <Contacts {...props} members={members} live={live} projectId={project?.id}
        inspect={id => { pending.current = id; show(false) }} choose={bot => { show(false); props.choose(bot) }} />
    </PopoverContent>
  </Popover>
}
