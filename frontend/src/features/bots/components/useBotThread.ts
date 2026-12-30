import { useEffect, useRef, useState } from 'react'
import { studioHttpApi } from '@/api'
import type { ChatMessage as ContractMessage } from '@/api/contracts'
import type { ChatMessage as ViewMessage } from '@/features/chat/hooks/useChat'
import { errorMessage } from '@/shared/lib/errorMessage'
import type { BotRun } from '../model/types'
import { isTerminal } from '../model/botModel'
import { storedBotReply } from '../model/conversation'

export interface BotThreadState {
  messages: ViewMessage[]
  loaded: boolean
  error: string | null
  reload: () => void
}

async function readReplies(projectId: string, sessionId: string, signal: AbortSignal) {
  const items: ContractMessage[] = []
  const seen = new Set<string>()
  let cursor: string | undefined
  do {
    const page = await studioHttpApi().chat.listMessages(sessionId, { projectId, limit: 200, cursor, signal })
    items.push(...page.items.filter(m => m.sessionId === sessionId && m.role === 'assistant'))
    if (page.nextCursor && seen.has(page.nextCursor)) throw new Error('消息分页游标重复')
    if (page.nextCursor) seen.add(page.nextCursor)
    cursor = page.nextCursor ?? undefined
  } while (cursor)
  return items
}

type LoadedSession = { latest: string; messages: ContractMessage[] }
type History = { projectId: string; sessions: Map<string, LoadedSession>; error?: string }

/** 每条可见会话只读一次。新一轮结束后再刷新，工具明细不另存进本机 Bot 记录。 */
export function useBotReplies(projectId: string, runs: BotRun[]) {
  const [history, setHistory] = useState<History>()
  const cache = useRef<History>(undefined)
  const [tick, reload] = useState(0)
  const sessions = new Map<string, string>()
  for (const row of runs) {
    if (row.projectId === projectId && isTerminal(row.state)) sessions.set(row.sessionId, row.id)
  }
  const key = JSON.stringify([...sessions])
  useEffect(() => {
    const targets: [string, string][] = JSON.parse(key)
    if (!targets.length) return
    const controller = new AbortController()
    void (async () => {
      const previous = cache.current?.projectId === projectId ? cache.current.sessions : undefined
      const results = new Map<string, LoadedSession>()
      let error: string | undefined
      for (const [id, latest] of targets.reverse()) {
        if (controller.signal.aborted) return
        const old = previous?.get(id)
        try {
          results.set(id, old?.latest === latest ? old : { latest, messages: await readReplies(projectId, id, controller.signal) })
        } catch (cause) {
          if (old) results.set(id, old)
          error = errorMessage(cause, '读取执行过程失败')
        }
      }
      if (controller.signal.aborted) return
      cache.current = { projectId, sessions: results, error }
      setHistory(cache.current)
    })()
    return () => controller.abort()
  }, [projectId, key, tick])

  const current = history?.projectId === projectId ? history : undefined
  return {
    reply: (row: BotRun) => isTerminal(row.state) && current
      ? storedBotReply(row, current.sessions.get(row.sessionId)?.messages) : undefined,
    error: current?.error, retry: () => reload(n => n + 1),
  }
}
