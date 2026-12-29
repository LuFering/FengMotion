import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { MarkdownText } from '@/features/chat/components/MarkdownText'
import { creationPhaseLabel } from '@/features/chat/model/creationTurn'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { toast } from '@/shared/lib/toast'
import { Button } from '@/shared/ui/button'
import { useAgents } from '../agents/context'
import { threadOf } from '../model/botModel'
import { identity } from '../model/team'
import type { Bot, BotAdoption, BotRun, BotsPageProps } from '../model/types'
import { adoptRun, cancelBotRun, rereadBotRun, useStoppingRunIds } from '../services/botRunner'
import { MemberFace } from './BotParts'
import { CopyOutput } from './CrewCards'
import { fmtStamp, isActiveRun, requirementText, runStateView } from './botFormat'
import { useCrewAction } from './crewContext'

const greetings: Record<string, [string, string, string]> = {
  script: ['告诉我想拍什么、片子多长，我来安排画面和口播。', '设计开场的三秒', '写一版完整分镜'],
  polish: ['把原稿发给我，我来试试怎样念起来更自然。', '改成日常口吻', '压缩成 30 秒口播'],
  visual: ['给我一段场景描述，一起定下光线、色彩和构图。', '试试柔和胶片感', '用自然光拍出层次'],
  review: ['把你的疑问告诉我，我会对照项目里的文字资料帮你审稿。', '检查开头的节奏', '找出叙事断点'],
  subtitle: ['贴一段文稿给我，我来安排字幕的停顿和换行。', '每行最多 16 字', '只断句，不改原文'],
  architect: ['发来技能说明，我帮你梳理接入条件和制作步骤。', '检查依赖和限制', '列出每步的输入和交付物'],
}

type Props = {
  member: Bot
  projectId: string
  rows: BotRun[]
  adoptions: BotAdoption[]
  targetId?: string
  disabled: boolean
  onOpen: BotsPageProps['onOpenRun']
  suggest?: (idea: string) => void
  children: ReactNode
}

function Turn({ member, row, adopted, disabled, onOpen }: Pick<Props, 'member' | 'disabled' | 'onOpen'> & {
  row: BotRun; adopted: boolean
}) {
  const { perform } = useAgents()
  const { pending, run, error } = useCrewAction()
  const [expanded, expand] = useState(false)
  const stopping = useStoppingRunIds().has(row.id)
  const status = runStateView(row.state)
  const phase = isActiveRun(row) && row.phase && (['analyzing', 'working', 'editing', 'checking', 'rendering'].includes(row.phase)
    ? creationPhaseLabel(row.phase) : row.phase)
  const message = requirementText(row.userText)
  const adopt = () => run(async () => {
    await perform({ domain: 'studio', actor: 'specialist', projectId: row.projectId, memberId: member.id, title: '采用稿件', target: '项目方案', ceiling: 'ask',
      detail: '把这一版追加到项目方案。' }, () => adoptRun({ bot: member, run: row }))
    toast('已追加到项目方案')
  })
  return <article className="agent-turn">
    <div className="agent-question">
      <span className="sr-only">我</span>
      <p>{!expanded && message.length > 360 ? message.slice(0, 360) + '…' : message}</p>
      {message.length > 360 && <Button variant="ghost" size="xs" aria-expanded={expanded} onClick={() => expand(!expanded)}>
        {expanded ? '收起' : '展开全文'}
      </Button>}
    </div>
    <div className="agent-answer">
      <MemberFace bot={member} size={24} />
      <div className="agent-answer-body">
        <div className="agent-answer-meta">
          <strong>{identity(member).name}</strong>
          <span role="status"><i className="fm-dot" data-s={status.s} />{stopping ? '正在停止' : adopted ? '已写入项目方案' : phase || status.label}</span>
          <time dateTime={row.startedAt}>{fmtStamp(row.startedAt)}</time>
        </div>
        {row.reply ? <MarkdownText projectId={row.projectId} text={row.reply} /> : row.error && <p>{row.error}</p>}
        <div className="agent-answer-actions">
          {isActiveRun(row) && <Button variant="outline" size="xs" disabled={pending || stopping} onClick={() => void run(() => cancelBotRun(row))}>
            <UiIcon icon={SemIcons.stop} size="xs" />停止
          </Button>}
          {row.state === 'unknown' && <Button size="xs" variant="outline" onClick={() => rereadBotRun(row)}>重新读取状态</Button>}
          {row.reply && row.state === 'completed' && <>
            {!adopted && <Button size="xs" variant="outline" disabled={disabled || pending} onClick={() => void adopt()}>采用到项目</Button>}
            <CopyOutput text={row.reply} />
          </>}
          <Button size="xs" variant="ghost" onClick={() => onOpen(row.projectId, row.sessionId)}>
            打开会话<UiIcon icon={SemIcons.external} size="xs" />
          </Button>
        </div>
        {error && <p role="alert">{error}</p>}
      </div>
    </div>
  </article>
}

export function ProjectDialogue({ member, projectId, rows, adoptions, targetId, disabled, onOpen, suggest, children }: Props) {
  const { active, folded, review, setChatHost } = useAgents()
  const waiting = active?.memberId === member.id && active.phase === 'approval'
  const scroller = useRef<HTMLDivElement>(null)
  const target = useRef<HTMLDivElement>(null)
  const newest = useRef<HTMLDivElement>(null)
  const tail = useRef<HTMLDivElement>(null)
  const fromTask = !!children
  const latest = rows.at(-1)?.id
  const [all, reveal] = useState(false)
  const intro = member.templateId && Object.hasOwn(greetings, member.templateId) ? greetings[member.templateId] : undefined
  const [welcome, ...ideas] = intro ?? [identity(member).specialty || '把这次的任务交给我吧。']
  const missing = !!targetId && !rows.some(row => row.id === targetId)
  const start = all || (targetId && !missing) ? 0 : Math.max(rows.length - 4, 0)
  const current = threadOf(member, projectId)
  // 先定位最近一轮，深链进入时再对准来源。后续发送仍滚动到新消息。
  useLayoutEffect(() => {
    const el = scroller.current
    if (el && newest.current) el.scrollTop = newest.current.offsetTop
  }, [latest])
  useLayoutEffect(() => {
    const el = scroller.current
    if (el && target.current) el.scrollTop = target.current.offsetTop
  }, [targetId, fromTask])
  // 审批通过 Portal 挂入，读到卡片实际高度后只滚动当前对话。
  useLayoutEffect(() => {
    const el = scroller.current
    if (!waiting || !el || !tail.current) return
    const observer = new ResizeObserver(() => { el.scrollTop = el.scrollHeight })
    observer.observe(tail.current)
    return () => observer.disconnect()
  }, [waiting, folded])
  return <div className="agent-dialogue" aria-label="项目对话" role="region" ref={scroller}>
    {!missing && !rows.length && !fromTask && !waiting && <div className="agent-hello">
      <MemberFace bot={member} size={48} />
      <h2>你好，我是{identity(member).name}</h2>
      <p>{welcome}</p>
      {suggest && ideas.length > 0 && <div>{ideas.map(idea =>
        <Button key={idea} size="sm" variant="ghost" onClick={() => suggest(idea)}>{idea}<UiIcon icon={SemIcons.external} size="xs" /></Button>,
      )}</div>}
    </div>}
    {start > 0 && <Button variant="ghost" size="xs" className="agent-earlier" onClick={() => reveal(true)}>
      <UiIcon icon={SemIcons.history} size="xs" />更早的对话
    </Button>}
    {rows.slice(start).map((row, index) => <div key={row.id} ref={row.id === targetId ? target : row.id === latest ? newest : undefined}>
      {(index === 0 ? row.sessionId !== current : rows[start + index - 1].sessionId !== row.sessionId) &&
        <p className="agent-session-label">{row.sessionId === current ? '当前会话' : '历史会话'}</p>}
      <Turn member={member} row={row} disabled={disabled} onOpen={onOpen}
        adopted={adoptions.some(a => a.botId === member.id && a.projectId === projectId && a.runId === row.id)} />
    </div>)}
    {rows.length > 0 && rows.at(-1)?.sessionId !== current && <p className="agent-session-label">{current ? '当前会话' : '新会话'}</p>}
    {missing && <div ref={target} role="status">本项目中找不到指定的委托记录。</div>}
    {children && <div ref={target}>{children}</div>}
    {waiting && active.delegation && active.detail && <article className="agent-turn">
      <div className="agent-question"><p>{active.detail}</p></div>
    </article>}
    <div className="agent-approval-slot" ref={tail}>
      {waiting && folded && <Button variant="outline" size="sm" onClick={review}>
        <UiIcon icon={SemIcons.shield} size="sm" />查看审批
      </Button>}
      <div className="agent-chat-approval" ref={setChatHost} data-member={member.id} />
    </div>
  </div>
}
