import { useContext, useEffect, useState } from 'react'
import { MarkdownText } from '@/features/chat/components/MarkdownText'
import { useCreationTurns } from '@/features/chat/hooks/thread/useCreationTurns'
import { TurnApprovals } from '@/features/chat/components/conversation/ApprovalCard'
import { CrewDisclosure } from './CrewDisclosure'
import { creationLiveAgentPhase, creationPhaseLabel } from '@/features/chat/model/creationTurn'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { PartnerContext, useAgents } from '../agents/context'
import { Manuscript } from './Manuscript'
import type { Bot, BotRun, BotsPageProps } from '../model/types'
import { adoptRun, cancelBotRun, rereadBotRun, useStoppingRunIds } from '../services/botRunner'
import { CopyOutput } from './CrewCards'
import { Activity, Answer, LiveText, Question } from './Dialogue'
import { fmtElapsed, fmtTimer, isActiveRun, requirementText, runStateView } from './botFormat'
import { useNow } from './botHooks'
import { useCrewAction } from './crewContext'

function phaseName(phase: string) {
  if (phase === 'working') return '正在创作'
  return ['analyzing', 'editing', 'checking', 'rendering'].includes(phase) ? creationPhaseLabel(phase) : phase
}

function LiveReply({ row, stopping }: { row: BotRun; stopping: boolean }) {
  const creation = useCreationTurns(row.projectId, row.sessionId)
  const turn = creation.turnOf(row.userMessageId)
  const current = turn?.running && turn.requestId === row.id ? turn : null
  const text = creation.progressOf(current)
  const live = creation.liveProgressOf(current)
  const pending = live?.pendingApprovals?.filter(item =>
    item.projectId === row.projectId && item.sessionId === row.sessionId && item.requestId === row.id)
  const phase = creationLiveAgentPhase({ ...live, pendingApprovals: pending })
  const activity = pending?.length ? '等待审批' : phase?.phase === 'tool' ? '正在调用工具'
    : phase?.phase === 'thinking' ? '正在思考' : phase?.phase === 'diagnostic' ? phase.label
    : text && row.phase !== 'rendering' ? '正在回复' : undefined
  const { reportStage } = useContext(PartnerContext)
  // 只同步简短动作，模型正文、工具参数、错误详情都留在本会话。
  const stage = stopping ? '正在停止' : !pending?.length && phase?.phase === 'diagnostic' ? undefined : activity
  useEffect(() => {
    if (!stage || !reportStage) return
    reportStage({ projectId: row.projectId, sessionId: row.sessionId, requestId: row.id, stage })
    return () => reportStage()
  }, [stage, reportStage, row.projectId, row.sessionId, row.id])
  return <>
    <Process row={row} stopping={stopping} activity={activity} />
    {text && <LiveText projectId={row.projectId} text={text} />}
    <TurnApprovals pending={pending} renderDetails={content => <CrewDisclosure label="查看详情">{content}</CrewDisclosure>} />
  </>
}

function Process({ row, stopping, activity }: { row: BotRun; stopping: boolean; activity?: string }) {
  const [open, toggle] = useState(false)
  const active = isActiveRun(row)
  const now = useNow(active)
  const duration = active ? fmtTimer(Math.max(0, now - Date.parse(row.startedAt))) : fmtElapsed(row.startedAt, row.finishedAt)
  const phases = [...new Set([...(row.phases ?? []), row.phase].filter((p): p is string => !!p))]
  const status = runStateView(row.state)
  const current = stopping ? '正在停止' : activity || (row.phase ? phaseName(row.phase) : status.label)
  const summary = active && current === '等待审批' ? <span role="status"><i className="fm-dot" data-s="waiting" />{current}</span> : active ? <Activity>{current}</Activity> :
    <span role="status"><i className="fm-dot" data-s={status.s} />{status.label}</span>
  return <div className="agent-process">
    <Button variant="ghost" size="xs" aria-expanded={open} onClick={() => toggle(!open)}>
      {summary}{duration && <span>{duration}</span>}
      <UiIcon icon={open ? SemIcons.chevronUp : SemIcons.chevronDown} size="xs" />
    </Button>
    {open && <ol aria-label="执行过程">
      {row.engine?.model && <li><UiIcon icon={SemIcons.bot} size="xs" />{row.engine.model}</li>}
      {phases.map(p => <li key={p}><i />{phaseName(p)}</li>)}
      <li><i className="fm-dot" data-s={status.s} />{stopping ? '正在停止' : status.label}</li>
    </ol>}
  </div>
}

export function RunReply({ member, row, adopted, disabled, onOpen, quote, suggest }: {
  member: Bot; row: BotRun; adopted: boolean; disabled: boolean; onOpen: BotsPageProps['onOpenRun']
  quote?: (id: string) => void; suggest?: (idea: string) => void
}) {
  const { perform } = useAgents()
  const { pending, run, error } = useCrewAction()
  const stopping = useStoppingRunIds().has(row.id)
  const ready = row.state === 'completed' && !!row.reply?.trim()
  const message = requirementText(row.userText)
  const adopt = () => run(() => perform({ domain: 'studio', actor: 'specialist', projectId: row.projectId,
    memberId: member.id, entryKey: 'run:' + row.id, title: '采用稿件', target: '项目方案', ceiling: 'ask',
    detail: '在项目方案末尾追加这一版，保留原有内容。' }, () => adoptRun({ bot: member, run: row })))
  return <>
    <Question text={message} />
    <Answer member={member} time={row.startedAt}>
      {isActiveRun(row) ? <LiveReply row={row} stopping={stopping} /> : <Process row={row} stopping={stopping} />}
      {ready ? <Manuscript text={row.reply!} projectId={row.projectId} script={member.templateId === 'script'} deliverable={member.deliverable} /> :
        row.error ? <p role="alert">{row.error}</p> : row.reply && <MarkdownText projectId={row.projectId} text={row.reply} />}
      <div className="agent-answer-actions">
        {isActiveRun(row) && <Button variant="outline" size="xs" disabled={pending || stopping} onClick={() => void run(() => cancelBotRun(row))}>
          <UiIcon icon={SemIcons.stop} size="xs" />停止
        </Button>}
        {row.state === 'unknown' && <Button size="xs" variant="outline" onClick={() => rereadBotRun(row)}>重新读取状态</Button>}
        {suggest && (row.state === 'failed' || row.state === 'cancelled') &&
          <Button size="xs" variant="outline" onClick={() => suggest(message)}>放回草稿</Button>}
        {ready && <>
          {adopted ? <span className="agent-adopted" role="status"><i className="fm-dot" data-s="done" />已写入项目方案</span> :
            <Button size="sm" disabled={disabled || pending} onClick={() => void adopt()}>
              <UiIcon icon={SemIcons.check} size="xs" />采用到项目
            </Button>}
          {quote && <Button size="sm" variant="outline" onClick={() => quote(row.id)}>
            <UiIcon icon={SemIcons.edit} size="xs" />继续修改
          </Button>}
          <CopyOutput text={row.reply!} />
        </>}
        <Button size="xs" variant="ghost" onClick={() => onOpen(row.projectId, row.sessionId)}>
          打开会话<UiIcon icon={SemIcons.external} size="xs" />
        </Button>
      </div>
      {error && <p role="alert">{error}</p>}
    </Answer>
  </>
}
