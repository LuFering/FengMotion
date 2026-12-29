import { useContext, useEffect } from 'react'
import { AiMessageBlock } from '@/features/chat/components/conversation/AiMessageBlock'
import { ChecklistDrawer } from '@/features/chat/components/motion-blocks/Checklist'
import { TurnApprovals } from '@/features/chat/components/conversation/ApprovalCard'
import { LiveRunStatus } from '@/features/chat/components/conversation/LiveRunStatus'
import { useCreationTurns } from '@/features/chat/hooks/thread/useCreationTurns'
import type { ChatMessage } from '@/features/chat/hooks/useChat'
import { creationLiveAgentPhase, jobToTurn, outcomeFromStoredRender } from '@/features/chat/model/creationTurn'
import { extractStructuredToolForms } from '@/features/chat/model/questionForm'
import { sketchChoiceDisplay } from '@/features/chat/model/sketchChoice'
import { creationSnapshot, lastLiveProgressOf } from '@/features/chat/services/creationTurnsStore'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { PartnerContext, useAgents } from '../agents/context'
import { botThreadMessage, matchesDelivery } from '../model/conversation'
import type { Bot, BotRun, BotsPageProps } from '../model/types'
import { adoptRun, cancelBotRun, rereadBotRun, useStoppingRunIds } from '../services/botRunner'
import { CrewDisclosure } from './CrewDisclosure'
import { Answer, Question } from './Dialogue'
import { Manuscript } from './Manuscript'
import { isActiveRun, requirementText, runStateView } from './botFormat'
import { useCrewAction } from './crewContext'

/** 只订阅活跃的会话。已结束的回合从同一份作业快照过渡到会话历史，不重复拉流。 */
function useBotTurn(row: BotRun, stopping: boolean) {
  const active = isActiveRun(row)
  const { projectId, sessionId, userMessageId, id } = row
  const creation = useCreationTurns(active ? projectId : null, active ? sessionId : null)
  const current = creation.turnOf(userMessageId)
  const job = !active && creationSnapshot(projectId).jobs.find(j =>
    j.sessionId === sessionId && j.requestId === id && j.userMessageId === userMessageId)
  const settled = job ? jobToTurn(job) : null
  const running = current?.requestId === id && current.running ? current : null
  const turn = active ? running : settled && !settled.running
    ? { ...settled, awaitingInfo: row.state === 'awaiting_info' } : null
  const live = active ? creation.liveProgressOf(turn) : lastLiveProgressOf(projectId, sessionId, id)
  const pending = turn?.running ? live?.pendingApprovals?.filter(item =>
    item.projectId === projectId && item.sessionId === sessionId && item.requestId === id) : undefined
  const phase = turn?.running && live ? creationLiveAgentPhase({ ...live, pendingApprovals: pending }) : null
  const replying = !phase && !!live?.text && !turn?.queued && turn?.phase !== 'rendering'
  const { reportStage } = useContext(PartnerContext)
  const stage = !turn?.running ? undefined : stopping ? '正在停止' : pending?.length ? '等待审批'
    : phase?.phase === 'tool' ? '正在调用工具' : phase?.phase === 'thinking' ? '正在思考'
    : replying ? '正在回复' : undefined
  useEffect(() => {
    if (!stage || !reportStage) return
    reportStage({ projectId, sessionId, requestId: id, stage })
    return () => reportStage()
  }, [stage, reportStage, projectId, sessionId, id])
  return { turn, live, pending, phase: replying ? { phase: 'text' } : phase }
}

export function RunReply({ member, row, saved, adopted, disabled, onOpen, onLocate, quote, suggest, send, nextUserText, isLast }: {
  member: Bot; row: BotRun; saved?: ChatMessage; adopted: boolean; disabled: boolean
  onOpen: BotsPageProps['onOpenRun']; onLocate: BotsPageProps['onLocate']
  quote?: (id: string) => void; suggest?: (idea: string) => void
  send?: (text: string) => void; nextUserText?: string; isLast: boolean
}) {
  const { perform } = useAgents()
  const { pending, run, error } = useCrewAction()
  const stopping = useStoppingRunIds().has(row.id)
  const { turn, live, pending: approvals, phase } = useBotTurn(row, stopping)
  const active = isActiveRun(row)
  const m = botThreadMessage(row, turn, live, saved)
  const ready = matchesDelivery(row, m) && !turn?.sketches?.length && !m.render?.sketches?.length &&
    !extractStructuredToolForms(m.executedTools).length && !/<(question-form|ask-question)\b/i.test(m.text)
  const hasPaper = ready && (m.text.length > 140 || m.text.split('\n', 4).length > 3)
  const message = sketchChoiceDisplay(row.userText) ?? requirementText(row.userText)
  const open = () => onOpen(row.projectId, row.sessionId)
  const seek = (seconds: number) => onLocate({ projectId: row.projectId, sessionId: row.sessionId, seconds })
  const outcome = turn?.outcome ?? outcomeFromStoredRender(m.render)
  const readOnly = outcome?.kind === 'edited' && row.outputMode === 'ask'
  const adopt = () => run(() => perform({ domain: 'studio', actor: 'specialist', projectId: row.projectId,
    memberId: member.id, entryKey: 'run:' + row.id, title: '采用稿件', target: '项目方案', ceiling: 'ask',
    detail: '在项目方案末尾追加这一版，保留原有内容。' }, () => adoptRun({ bot: member, run: row })))
  const actions = <div className="agent-answer-actions">
    {active && <Button variant="outline" size="xs" disabled={pending || stopping} onClick={() => void run(() => cancelBotRun(row))}>
      <UiIcon icon={SemIcons.stop} size="xs" />{stopping ? '正在停止' : turn?.queued ? '取消排队' : '停止'}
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
    </>}
    <Button size="xs" variant="ghost" onClick={open}>打开会话<UiIcon icon={SemIcons.external} size="xs" /></Button>
  </div>
  return <>
    <Question text={message} />
    <Answer member={member} time={row.startedAt}>
      <div className={active ? 'cv3-col agent-live-reply' : 'cv3-col'}>
        {active && !turn && <LiveRunStatus phase={null} startedAt={null} hasText={false} afterUser
          label={stopping ? '正在停止' : runStateView(row.state).label} />}
        <AiMessageBlock m={m} turn={turn} projectId={row.projectId} livePhase={phase} expandLiveTools
          isLast={isLast} pending={disabled || active} nextUserText={nextUserText} send={send}
          onOpenWorkbench={open} onSeekTime={seek}
          outcome={readOnly || m.failed || m.stopped ? null : outcome}
          allowRenderDraft={false} actions={!active && actions}
          extra={m.todos?.length ? <ChecklistDrawer items={m.todos} /> : undefined}
          finalContent={hasPaper && <Manuscript text={m.text} projectId={row.projectId} onSeekTime={seek}
            script={member.templateId === 'script'} deliverable={member.deliverable} />} />
        <TurnApprovals pending={approvals} renderDetails={content => <CrewDisclosure label="查看详情">{content}</CrewDisclosure>} />
      </div>
      {active && actions}
      {row.state === 'unknown' && <p role="alert">{row.error || '暂时读不到运行结果。'}</p>}
      {error && <p role="alert">{error}</p>}
    </Answer>
  </>
}
