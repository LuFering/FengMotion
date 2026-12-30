import { useContext } from 'react'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { HintTooltip } from '@/shared/ui/tooltip'
import { PartnerContext, useAgents } from '../agents/context'
import { DOMAINS } from '../agents/catalog'
import type { PartnerLive } from '../model/partnerActivity'
import { useTaskPreview } from './taskPreviewContext'
import { MemberFace } from './BotParts'

const glyphs = {
  working: <path d="M2.5 5v2M6 2.5v7M9.5 4v4" />,
  queued: <path d="M6 2.5V6l2.5 1.5" />,
  approval: <path d="M6 1.5 9.5 3v2.5q0 3-3.5 5-3.5-2-3.5-5V3Z" />,
  question: <path d="M3.7 4a2.3 2.3 0 1 1 4 1.5L6 7v.2M6 9.6v.1" />,
  review: <path d="M6 2v5M3.5 4.5 6 7l2.5-2.5M2.5 8.5v1h7v-1" />,
  failed: <path d="M6 2.3v4.4M6 9.3v.2" />,
  unknown: <path d="M2.5 6h.1M6 6h.1M9.5 6h.1" />,
  done: <path d="m2.5 6 2.4 2.5 4.7-5" />,
}

export function PartnerPortrait({ item }: { item: PartnerLive }) {
  return <span className="agent-live-portrait" aria-hidden="true">
    {item.bot ? <MemberFace bot={item.bot} size={24} />
      : <UiIcon icon={SemIcons[DOMAINS[item.domain].icon]} size="md" />}
    <span className="fm-dot agent-live-badge" data-s={item.s} data-mark={item.mark}>
      <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        {glyphs[item.mark]}
      </svg>
    </span>
  </span>
}

export function PartnerPresence({ live }: { live: PartnerLive[] }) {
  return live.slice(0, 3).map(item => <PartnerButton key={item.owner} item={item} />)
}

function PartnerButton({ item }: { item: PartnerLive }) {
  const { inspect } = useContext(PartnerContext)
  const { active, review } = useAgents()
  const preview = useTaskPreview(item.projectId, item.taskId)
  const locked = !!active && !(item.local && item.mark === 'approval')
  const action = locked ? '当前操作结束后可查看' : item.local ? '定位审批卡' : '在灵动岛查看'
  return <HintTooltip label={item.name + ' · ' + item.label} meta={action} side="bottom">
    <Button {...preview} variant="ghost" size="icon-sm" className="agent-live-bot" data-owner={item.owner} data-mark={item.mark}
      aria-label={[item.name, item.label, action].join('，')} aria-disabled={locked}
      onClick={locked ? undefined : item.local ? review : () => inspect(item.id)}>
      <PartnerPortrait item={item} />
    </Button>
  </HintTooltip>
}

export function PartnerSummary({ live }: { live: PartnerLive[] }) {
  const first = live[0]
  const waiting = live.some(item => item.s === 'waiting' || item.s === 'failed')
  const summary = first.mark === 'approval' ? '待审批' : waiting ? '待处理'
    : live.some(item => item.s === 'running') ? '协作中' : '已完成'
  return <>
    {live.length > 3 && <span className="agent-live-more agent-live-wide">+{live.length - 3}</span>}
    {live.length > 2 && <span className="agent-live-more agent-live-narrow">+{live.length - 2}</span>}
    <span className="agent-contact-label">
      {live.length === 1 ? <><strong>{first.name}</strong>{first.label}</> : summary}
    </span>
  </>
}
