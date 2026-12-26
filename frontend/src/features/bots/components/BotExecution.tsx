import { lazy, Suspense, useMemo, useState } from 'react'
import { Button } from '@/shared/ui/button'
import { HintTooltip } from '@/shared/ui/tooltip'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { toast } from '@/shared/lib/toast'
import { creationPhaseLabel } from '@/features/chat/model/creationTurn'
import { ChatSkeleton } from '@/features/chat/components'
import { executionMessages } from '../model/conversation'
import { identity } from '../model/team'
import type { Bot, BotRun, BotTaskState } from '../model/types'
import { MemberFace } from './BotParts'
import { fmtElapsed, fmtStamp, fmtTimer, isActiveRun, requirementText, runStateView, TASK_STATE_VIEW } from './botFormat'
import { useNow } from './botHooks'
import { rereadBotRun } from '../services/botRunner'
import type { BotThreadState } from './useBotThread'

const ExecutionThread = lazy(() => import('@/features/workbench/components/rightpanel/RightPanelThread')
  .then(({ ExecutionThread }) => ({ default: ExecutionThread })))

/** 每条项目会话独立挂载，收起右栏不影响当前作业。 */
export function BotExecution({ bot, projectId, sessionId, thread, runs, task, projectName, adoptedAt, running, stopping, queued, label, onClose,
  onCancel, onOpenWorkbench, onRetry, onSend, followSignal }: {
  bot: Bot
  projectId: string
  sessionId: string
  thread: BotThreadState
  runs: BotRun[]
  task: BotTaskState
  projectName: string
  adoptedAt?: string
  running: boolean
  stopping: boolean
  queued: boolean
  label: string
  onClose: () => void
  onCancel?: () => Promise<void>
  onOpenWorkbench: () => void
  onRetry?: () => void
  onSend?: (text: string) => void
  followSignal: number
}) {
  const [expanded, setExpanded] = useState(false)
  const latest = runs.at(-1)
  const current = !running || isActiveRun(latest) ? latest : undefined
  const now = useNow(running && !queued && !!current)
  const elapsed = current && (running && !queued ? fmtTimer(now - Date.parse(current.startedAt)) : fmtElapsed(current.startedAt, current.finishedAt))
  const state = running ? TASK_STATE_VIEW.running : adoptedAt ? TASK_STATE_VIEW.adopted
    : latest ? runStateView(latest.state) : TASK_STATE_VIEW[task]
  const retryable = current?.state === 'failed' || current?.state === 'cancelled'
  const waiting = current?.state === 'awaiting_info'
  const canStop = running && !queued && (onCancel || stopping)
  const lastPhase = current?.phases?.filter((phase) => ['analyzing', 'working', 'editing', 'checking', 'rendering'].includes(phase)).at(-1)
  const messages = useMemo(() => executionMessages(thread.messages, runs), [thread.messages, runs])
  const readOnly = useMemo(() => new Set(runs.filter((r) => r.outputMode === 'ask').map((r) => r.userMessageId)), [runs])
  const who = identity(bot)
  const face = useMemo(() => <MemberFace bot={bot} size={24} />, [bot])
  return (
    <>
      <header className="bt-flow-head">
        <MemberFace bot={bot} size={40} />
        <div>
          <h2>{who.name} · {bot.deliverable || '手动任务'}</h2>
          <p>手动分配{current && ' · ' + fmtStamp(current.startedAt)}</p>
        </div>
        <HintTooltip label="在工作台打开" side="bottom">
          <Button type="button" variant="ghost" size="icon-sm" aria-label="在工作台打开"
                  onClick={onOpenWorkbench}>
            <UiIcon icon={SemIcons.external} size="sm" />
          </Button>
        </HintTooltip>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="收起执行流" onClick={onClose}>
          <UiIcon icon={SemIcons.close} size="sm" />
        </Button>
      </header>
      <Button type="button" size="sm" variant="ghost" className="bt-flow-toggle" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        <UiIcon icon={expanded ? SemIcons.back : SemIcons.listView} size="sm" />{expanded ? '返回本轮进度' : '查看完整执行记录'}
        <UiIcon icon={SemIcons.chevronRight} size="xs" />
      </Button>
      {!expanded ? <section className="bt-flow-summary" aria-label="本轮进度">
        <div className="bt-flow-state" role="status">
          <i className="fm-dot" data-s={state.s} aria-hidden="true" />{running ? label : state.label}
          {elapsed && <span className="num">{elapsed}</span>}
        </div>
        <p className="bt-flow-project"><UiIcon icon={SemIcons.folder} size="xs" />{projectName}</p>
        {current && <>
          <div><h3>{current.turn === 'brief' ? '任务要求' : '本轮补充'}</h3>
            <p className="bt-flow-excerpt">{requirementText(current.userText)}</p>
          </div>
          {retryable && lastPhase && <p>最后阶段 · {creationPhaseLabel(lastPhase).replace(/^正在/, '')}</p>}
          {current.state === 'failed' && current.error && <p className="bt-err">{current.error}</p>}
          {current.state === 'unknown' && <p>{current.error || '暂时读不到这次任务的结果。'}</p>}
          {waiting && <p>请在对话中补充信息，确认后继续。</p>}
          {adoptedAt && <div><h3>稿件采用</h3><p>已写入项目方案 · {fmtStamp(adoptedAt)}</p></div>}
          <div><h3>工作稿</h3><p>{current.outputMode === 'ask' ? '本轮只回复，未写入工作稿。'
            : running ? '本轮允许直接修改工作稿。' : '本轮允许直接修改，请到工作台核对实际改动。'}</p></div>
        </>}
        {thread.error && <p className="bt-err" role="alert">{thread.error}</p>}
        <div className="bt-flow-buttons">
          {canStop && <Button type="button" size="sm" variant="outline" disabled={stopping} aria-label="停止当前任务"
            onClick={() => onCancel?.().catch((e: unknown) => toast(e instanceof Error ? e.message : '没能停止'))}>
            <UiIcon icon={stopping ? SemIcons.loading : SemIcons.stop} size="xs" />{stopping ? '正在停止…' : '停止当前任务'}
          </Button>}
          {thread.error && <Button type="button" size="sm" variant="outline" onClick={thread.reload}>重新读取</Button>}
          {current?.state === 'unknown' && <Button type="button" size="sm" variant="outline" onClick={() => rereadBotRun(current)}>重新读取状态</Button>}
          {retryable && onRetry && <Button type="button" size="sm" variant="outline" onClick={onRetry}>
            <UiIcon icon={SemIcons.refresh} size="xs" />重新执行
          </Button>}
          {(waiting || current?.state === 'completed') && <Button type="button" size="sm" variant="outline" onClick={onClose}>
            {waiting ? '回到对话回答' : '查看本轮交付'}<UiIcon icon={SemIcons.chevronRight} size="xs" />
          </Button>}
        </div>
      </section> : <Suspense fallback={<ChatSkeleton rows={3} />}>
        <ExecutionThread projectId={projectId} messages={messages}
          currentSession={{ id: sessionId, origin: 'server', messagesLoaded: thread.loaded, messagesError: thread.error ?? undefined }}
          execution={{ author: who.name, face, readOnly, scrollKey: 'bot-flow:' + sessionId, startedAt: latest ? Date.parse(latest.startedAt) : undefined, onCancel }}
          executionPhase={latest?.phase ? creationPhaseLabel(latest.phase) : label} realModifyBusy={running}
          onRetryMessages={thread.reload} send={onSend} retryLastRound={onRetry} followSignal={followSignal} />
      </Suspense>}
    </>
  )
}
