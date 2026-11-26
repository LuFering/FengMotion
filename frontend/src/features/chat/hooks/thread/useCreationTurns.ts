import { useCallback, useMemo, useSyncExternalStore } from 'react'
import { creationSnapshot, watchCreation, watchStreamOutcomes, streamOutcomesVersion, streamOutcomeOf, cancelCreationTurn } from '@/features/chat/services/creationTurnsStore'
import { turnsForSession, type CreationTurn, type RenderOutcome } from '@/features/chat/model/creationTurn'

/**
 * 一条会话里的创作回合（按触发它的用户消息 id）与出片结论。
 * 对话页与工作台左栏都用它：数据同一份，渲染同一套。
 */
export function useCreationTurns(projectId: string | null | undefined, sessionId: string | null | undefined) {
  const subscribe = useCallback((cb: () => void) => (projectId ? watchCreation(projectId, sessionId, cb) : () => {}), [projectId, sessionId])
  const snap = useSyncExternalStore(subscribe, () => creationSnapshot(projectId))
  useSyncExternalStore(watchStreamOutcomes, streamOutcomesVersion)

  const turns = useMemo(() => turnsForSession(snap.jobs, sessionId), [snap.jobs, sessionId])
  const progressText = sessionId ? snap.progress[sessionId] : undefined

  /** 这一轮的创作回合（没有就是普通对话轮） */
  const turnOf = useCallback((userMessageId: string | undefined): CreationTurn | null => (userMessageId ? turns.get(userMessageId) ?? null : null), [turns])

  /** 这一轮的出片结论：创作任务结果优先，其次流式 render 帧 */
  const outcomeOf = (userMessageId: string | undefined): RenderOutcome | null =>
    turnOf(userMessageId)?.outcome ?? streamOutcomeOf(projectId, sessionId, userMessageId)

  /** 运行中回合的阶段说明（只属于正在跑的那一次 requestId） */
  const progressOf = (turn: CreationTurn | null): string | null =>
    turn?.running && progressText && progressText.requestId === turn.requestId ? progressText.text : null

  const running = useMemo(() => [...turns.values()].find((t) => t.running) ?? null, [turns])

  const cancel = useCallback((turn: CreationTurn) => (projectId ? cancelCreationTurn(projectId, turn.requestId) : Promise.resolve()), [projectId])

  return { loaded: snap.loaded, turnOf, outcomeOf, progressOf, running, cancel }
}

export type CreationTurns = ReturnType<typeof useCreationTurns>
