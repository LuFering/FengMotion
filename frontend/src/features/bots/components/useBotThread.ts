import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { creationSnapshot, watchCreation } from '@/features/chat/services/creationTurnsStore'
import { turnsForSession } from '@/features/chat/model/creationTurn'
import { studioHttpApi } from '@/api'
import type { ChatMessage as ContractMessage } from '@/api/contracts'
import { errorMessage } from '@/shared/lib/errorMessage'
import { toViewMessage } from '@/features/chat/model/sessionMapping'
import type { ChatMessage as ViewMessage } from '@/features/chat/hooks/useChat'

export interface BotThreadState {
  messages: ViewMessage[]
  /** 已读回过一次（含失败） */
  loaded: boolean
  error: string | null
  reload: () => void
}

/**
 * 读取 Bot 对话线这条会话的真实服务端消息（与工作台同一份 `GET /chat-sessions/{id}/messages` + toViewMessage）。
 * 运行中不轮询消息：运行中那一轮由创作回合（useCreationTurns）合成显示；
 * `refreshKey` 变化（运行结束、发出新消息）时重读一次，让真实回复接替合成条目。
 */
export function useBotThread(projectId: string, sessionId: string | null, refreshKey: string): BotThreadState {
  const [state, setState] = useState<{ sid: string | null; messages: ViewMessage[]; loaded: boolean; error: string | null }>(
    { sid: null, messages: [], loaded: false, error: null },
  )
  const [tick, setTick] = useState(0)
  const reload = useCallback(() => setTick((n) => n + 1), [])
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    abortRef.current?.abort()
    if (!sessionId) return
    const controller = new AbortController()
    abortRef.current = controller
    void (async () => {
      try {
        const items: ContractMessage[] = []
        const seen = new Set<string>()
        let cursor: string | undefined
        do {
          const page = await studioHttpApi().chat.listMessages(sessionId, { projectId, limit: 200, cursor, signal: controller.signal })
          items.push(...page.items)
          if (page.nextCursor && seen.has(page.nextCursor)) throw new Error('消息分页游标重复')
          if (page.nextCursor) seen.add(page.nextCursor)
          cursor = page.nextCursor ?? undefined
        } while (cursor)
        if (controller.signal.aborted) return
        const messages = items.filter((m) => m.role !== 'system').map((m) => toViewMessage(m, sessionId))
          .sort((a, b) => (a.at ?? 0) - (b.at ?? 0))
        setState({ sid: sessionId, messages, loaded: true, error: null })
      } catch (error) {
        if (controller.signal.aborted) return
        /* 读失败就是失败：保留上一次读到的消息，但如实标出 */
        setState((prev) => ({ sid: sessionId, messages: prev.sid === sessionId ? prev.messages : [], loaded: true, error: errorMessage(error, '读不到这段对话') }))
      }
    })()
    return () => controller.abort()
  }, [projectId, sessionId, refreshKey, tick])

  if (!sessionId) return { messages: [], loaded: true, error: null, reload }
  if (state.sid !== sessionId) return { messages: [], loaded: false, error: null, reload }
  return { messages: state.messages, loaded: state.loaded, error: state.error, reload }
}

/** 主页面只订阅作业状态，流式增量留给工作台消息线程。关闭浮窗时继续跟踪同一会话。 */
export function useBotTurns(projectId: string, sessionId: string | null) {
  const subscribe = useCallback((notify: () => void) =>
    sessionId ? watchCreation(projectId, sessionId, notify) : () => {}, [projectId, sessionId])
  const read = useCallback(() => creationSnapshot(projectId).jobs, [projectId])
  const jobs = useSyncExternalStore(subscribe, read, read)
  return useMemo(() => turnsForSession(jobs, sessionId), [jobs, sessionId])
}
