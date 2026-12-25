import { lazy, Suspense, useMemo } from 'react'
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
import { TASK_STATE_VIEW } from './botFormat'
import type { BotThreadState } from './useBotThread'

const ExecutionThread = lazy(() => import('@/features/workbench/components/rightpanel/RightPanelThread')
  .then(({ ExecutionThread }) => ({ default: ExecutionThread })))

/** 每条项目会话独立挂载，收起右栏不影响当前作业。 */
export function BotExecution({ bot, projectId, sessionId, thread, runs, task, status, running, stopping, queued, label, onClose,
  onCancel, onOpenWorkbench, onRetry, onSend, followSignal }: {
  bot: Bot
  projectId: string
  sessionId: string
  thread: BotThreadState
  runs: BotRun[]
  task: BotTaskState
  status: string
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
  const latest = runs.at(-1)
  const state = running ? 'running' : TASK_STATE_VIEW[task].s
  const messages = useMemo(() => executionMessages(thread.messages, runs), [thread.messages, runs])
  const readOnly = useMemo(() => new Set(runs.filter((r) => r.outputMode === 'ask').map((r) => r.userMessageId)), [runs])
  const who = identity(bot)
  const face = useMemo(() => <MemberFace bot={bot} size={24} />, [bot])
  return (
    <>
      <header className="bt-flow-head">
        <MemberFace bot={bot} size={40} />
        <div>
          <h2>{who.name} · 执行流</h2>
          <p>
            <i className="fm-dot" data-s={state} aria-hidden="true" />
            {running ? [bot.deliverable, label].filter(Boolean).join(' · ') : status}
          </p>
        </div>
        {running && !queued && (onCancel || stopping) && (
          <HintTooltip label="停止当前任务" side="bottom">
            <Button type="button" variant="ghost" size="icon-sm" disabled={stopping} aria-label="停止当前任务"
                    onClick={() => onCancel?.().catch((e: unknown) => toast(e instanceof Error ? e.message : '没能停止'))}>
              <UiIcon icon={stopping ? SemIcons.loading : SemIcons.stop} size="xs" />
            </Button>
          </HintTooltip>
        )}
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
      <Suspense fallback={<ChatSkeleton rows={3} />}>
        <ExecutionThread projectId={projectId} messages={messages}
          currentSession={{ id: sessionId, origin: 'server', messagesLoaded: thread.loaded, messagesError: thread.error ?? undefined }}
          execution={{ author: who.name, face, readOnly, scrollKey: 'bot-flow:' + sessionId, startedAt: latest ? Date.parse(latest.startedAt) : undefined, onCancel }}
          executionPhase={latest?.phase ? creationPhaseLabel(latest.phase) : label} realModifyBusy={running}
          onRetryMessages={thread.reload} send={onSend} retryLastRound={onRetry} followSignal={followSignal} />
      </Suspense>
    </>
  )
}
