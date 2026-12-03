import { useEffect, useRef } from 'react'
import type * as React from 'react'
import { chatStreamManager } from '@/features/chat/services/chatStreamManager'
import { startReplyStream } from '@/features/chat/services/serverReplyStream'
import type { JobView } from '@/features/chat/components/JobPanel'
import type { Session } from '@/features/chat/hooks/useSessions'
import type { HarnessModel, HarnessDescriptor } from '@/api/harnesses'
import type { ConversationProps } from '@/features/chat/Conversation'
import type { ChatMessage } from '@/features/chat/hooks/useChat'
import type { ContextBreakdown } from '@/api/contracts'

export interface UseServerReplyArgs {
  /** 屏幕上当前会话的 id（Conversation 每次渲染更新）：迟到的回调据此判断还能不能写本轮状态 */
  activeSessionRef: React.RefObject<string | null>
  activeThread: Session | null
  backendModels: HarnessModel[]
  chat: ConversationProps['chat']
  clearRoundTrace: () => void
  deliverablesRef: React.RefObject<{ path: string; description?: string }[]>
  effectiveEffort: string | null
  effectiveModel: string
  harnessId: string
  lastUserId: string | null
  loadMessages: (sessionId: string, options?: { force?: boolean }) => Promise<void>
  messages: ChatMessage[]
  props: ConversationProps
  selectedHarness: HarnessDescriptor | undefined
  setAgentPhase: React.Dispatch<React.SetStateAction<{ phase: string; label?: string; callId?: string; arguments?: string; isError?: boolean } | null>>
  setBreakdown: React.Dispatch<React.SetStateAction<ContextBreakdown | null>>
  setContextUsed: React.Dispatch<React.SetStateAction<number | null>>
  setContextWindow: React.Dispatch<React.SetStateAction<number | null>>
  setJobs: React.Dispatch<React.SetStateAction<JobView[]>>
  setPending: React.Dispatch<React.SetStateAction<boolean>>
  setPendingStartedAt: React.Dispatch<React.SetStateAction<number | null>>
  setReplyNote: React.Dispatch<React.SetStateAction<string | null>>
  setStopping: React.Dispatch<React.SetStateAction<boolean>>
  setToolsTokens: React.Dispatch<React.SetStateAction<number | null>>
  setUnfinishedReply: React.Dispatch<React.SetStateAction<boolean>>
  setUsage: React.Dispatch<React.SetStateAction<{ inputTokens?: number; outputTokens?: number; cacheReadTokens?: number; totalTokens?: number } | null>>
  streamStopRef: React.RefObject<(() => void) | null>
}

/** 对话区发起服务端会话的一轮回复，并把回复流的各类事件写回消息与本轮状态；同时提供停止入口。 */
export function useServerReply({ activeSessionRef, activeThread, backendModels, chat, deliverablesRef, effectiveEffort, effectiveModel, harnessId, lastUserId, loadMessages, props, selectedHarness, setAgentPhase: setAgentPhaseRaw, setBreakdown: setBreakdownRaw, setContextUsed: setContextUsedRaw, setContextWindow: setContextWindowRaw, setJobs: setJobsRaw, setPending: setPendingRaw, setPendingStartedAt: setPendingStartedAtRaw, setReplyNote: setReplyNoteRaw, setStopping: setStoppingRaw, setToolsTokens: setToolsTokensRaw, setUnfinishedReply: setUnfinishedReplyRaw, setUsage: setUsageRaw, streamStopRef }: UseServerReplyArgs) {
  /**
   * 服务端会话的回复流（SSE）。
   *
   * 后端端点已就绪，但 Agent 进程还没接：服务端会如实返回 `agent_unavailable`。
   * 这种情况**不是**「回复失败」，而是「还没有能力回复」—— 界面要说清楚差在哪，
   * 不能显示成红色的「这条回复没有完成」（那会让人以为重试就能好），
   * 更不能编一段回复顶上。所以这里单独用 `replyNote` 状态渲染，不走 `failed`。
   *
   * 真接上 Agent 之后这里不用改：delta/completed 走与演示适配器同一套收尾逻辑。
   */
  /* 一轮回复的回调可能在用户切到别的会话之后才到。阶段、用量、上下文、后台任务、提示这些是
     组件级的「本轮」状态，只属于屏幕上那条会话：写之前核对这一轮的会话还在屏幕上，
     否则 A 会话的阶段和用量会出现在 B 会话里。消息本身按 id 写，不受影响。 */
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  const scoped = (sessionId: string) => {
    const guard = <A extends unknown[]>(fn: (...args: A) => void) => (...args: A) => {
      if (mountedRef.current && activeSessionRef.current === sessionId) fn(...args)
    }
    return {
      setAgentPhase: guard(setAgentPhaseRaw), setBreakdown: guard(setBreakdownRaw), setContextUsed: guard(setContextUsedRaw),
      setContextWindow: guard(setContextWindowRaw), setJobs: guard(setJobsRaw), setPending: guard(setPendingRaw),
      setPendingStartedAt: guard(setPendingStartedAtRaw), setReplyNote: guard(setReplyNoteRaw), setStopping: guard(setStoppingRaw),
      setToolsTokens: guard(setToolsTokensRaw), setUnfinishedReply: guard(setUnfinishedReplyRaw), setUsage: guard(setUsageRaw),
    }
  }
  /* attach：只接上还在跑（或刚跑完）的那一轮，不新开；rerun：用户点了「重新执行」 */
  const startServerReply = (mode: { attach?: boolean; rerun?: boolean } = {}) => {
    const sessionId = props.activeSessionId
    if (!sessionId) return
    /* 开新一轮前只需断掉本地旧流，**不能**调 streamStopRef —— 它内部会请求后端 /stop。
       旧连接由 chatStreamManager 在 register 新流时接管。 */
    streamStopRef.current = null
    /* 流处理与工作台共用同一份实现（serverReplyStream）；这里只注入本页的「本轮」状态。 */
    startReplyStream({
      sessionId,
      projectId: activeThread?.projectId,
      userMessageId: lastUserId,
      chat,
      threads: props.threads,
      loadMessages,
      deliverablesRef,
      engine: { harness: selectedHarness?.id ?? harnessId, model: backendModels.length ? effectiveModel : undefined, reasoningEffort: effectiveEffort ?? undefined,
        attach: mode.attach, rerun: mode.rerun },
      sinks: scoped(sessionId),
    })
    streamStopRef.current = () => stopReply(sessionId)
  }
  /** 停止某条会话正在进行的回复。切回仍在跑的会话时，Conversation 用它补上停止入口。 */
  const stopReply = (sessionId: string) => {
    const { setReplyNote, setStopping } = scoped(sessionId)
      /* 停止必须打到后端，而且**不能在这里顺手 close()**：
         管理器会在后端确认后自行断开本地流。这里若提前 close，
         就变成「先断 SSE、再等后端」—— 与设计相反：
         · 停止失败时，用户再也收不到仍在生成的那条回复；
         · 后端确认时，stopped 事件也可能因为连接已断而收不到，半截回复留在界面上。
         所以这里只发起停止请求，本地收尾交给管理器与事件流。 */
      setStopping(true)
      void chatStreamManager.stop(sessionId).then((outcome) => {
        setStopping(false)
        /* 按后端真实答复分开说，不把 stopped:false 当成「已停止」：
           · stopped：管理器已断流并广播，这里不必再做什么；
           · supersededRound：后端停掉了，但那条回复已经不在了（刚跑完或
             已换新一轮），本地没有需要收尾的东西，如实说明；
           · not_running：后端没找到在跑的进程（可能刚好跑完，也可能是停止
             早于进程登记）—— 保持连接，让真实终态自己到达，并重新读一次历史；
           · failed：请求没送达，后端状态未知，同样保持连接。 */
        if (outcome.supersededRound) {
          setReplyNote('这次停止针对的回复已经结束了；如果还有新的回复在生成，请再点一次停止。')
          void props.threads.loadMessages(sessionId, { force: true })
        } else if (outcome.status === 'not_running') {
          setReplyNote('这次没有停止到正在运行的回复；回复可能继续，也可能已经结束。已重新读取会话，请以最新回复为准。')
          void props.threads.loadMessages(sessionId, { force: true })
        } else if (outcome.status === 'failed') {
          setReplyNote(`停止请求没有送达（${(outcome.error ?? '').slice(0, 60)}）。回复可能继续，请再点一次停止或稍后重新读取会话确认。`)
        }
      })
  }
  return { startServerReply, stopReply }
}
