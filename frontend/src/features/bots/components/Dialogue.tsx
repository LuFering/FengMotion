import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { MarkdownText } from '@/features/chat/components/MarkdownText'
import { StreamedText } from '@/features/chat/components/StreamedText'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { useAgents } from '../agents/context'
import { identity } from '../model/team'
import type { Bot } from '../model/types'
import { MemberFace } from './BotParts'
import { fmtStamp } from './botFormat'

export function LiveText({ projectId, text }: { projectId: string; text: string }) {
  return <div className="agent-live-reply">
    <StreamedText text={text} live>{visible =>
      <MarkdownText text={visible} projectId={projectId} streaming />}
    </StreamedText>
  </div>
}

export function Question({ text }: { text: string }) {
  const [expanded, expand] = useState(false)
  const short = text.split('\n', 6).join('\n').slice(0, 320)
  return <div className="agent-question">
    <span className="sr-only">我</span>
    <p>{!expanded && text.length > short.length ? short.trimEnd() + '…' : text}</p>
    {text.length > short.length && <Button variant="ghost" size="xs" aria-expanded={expanded} onClick={() => expand(!expanded)}>
      {expanded ? '收起' : '展开全文'}<UiIcon icon={expanded ? SemIcons.chevronUp : SemIcons.chevronDown} size="xs" />
    </Button>}
  </div>
}

export function Answer({ member, time, meta, children }: {
  member?: Bot; time?: string; meta?: ReactNode; children: ReactNode
}) {
  return <div className="agent-answer">
    {member ? <MemberFace bot={member} size={24} /> : <span className="agent-face" aria-hidden="true" />}
    <div className="agent-answer-body">
      <div className="agent-answer-meta">
        <strong>{member ? identity(member).name : '全局 Bot'}</strong>
        {time && <time dateTime={time}>{fmtStamp(time)}</time>}
        {meta}
      </div>
      {children}
    </div>
  </div>
}

export function Activity({ children }: { children: ReactNode }) {
  return <span className="agent-activity" role="status">
    <span aria-hidden="true"><i /><i /><i /></span>{children}
  </span>
}

/** 每个对话仅有一个审批落点。卡片由 AgentNotice 挂载，尺寸确定后仅在对话内滚动。 */
export function ApprovalSlot({ member, project, registry, idle }: { idle?: boolean; member?: string; project?: string; registry?: string }) {
  const { active, review, folded, setChatHost } = useAgents()
  const slot = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const host = slot.current
    const el = host?.closest('.agent-dialogue')
    if (!host || !el || active?.phase !== 'approval') return
    const observer = new ResizeObserver(() => {
      const box = host.getBoundingClientRect()
      if (!box.height) return
      const view = el.getBoundingClientRect()
      el.scrollTop += Math.max(0, box.bottom - view.bottom + 16) || Math.min(0, box.top - view.top - 16)
    })
    observer.observe(host)
    return () => observer.disconnect()
  }, [active?.id, active?.phase, folded])
  return <div className="agent-approval-slot" ref={slot}>
    {!idle && active?.phase === 'approval' && folded && <Button variant="outline" size="sm" onClick={review}>
      <UiIcon icon={SemIcons.shield} size="sm" />查看审批 · {active.title}
    </Button>}
    <div ref={setChatHost} className="agent-chat-approval" data-project={project} data-member={member} data-registry={registry} />
  </div>
}
