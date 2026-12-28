import { publishSignal } from '@/shared/lib/islandSignals'
import { publishDiagnostic } from './runtimeSignals'
import { notifyCompletion } from '@/features/settings/model/notifications'
import type * as React from 'react'
import { studioHttpApi } from '@/api'
import type { ChatStreamOptions } from '@/api/streams'
import { announceRendered, setStreamOutcome } from '@/features/chat/services/creationTurnsStore'
import { outcomeFromRenderFrame } from '@/features/chat/model/creationTurn'
import { chatStreamManager } from '@/features/chat/services/chatStreamManager'
import { MODULE_FAILED_IDS } from '@/features/chat/model/conversationSession'
import { REPLY_STOPPED_NOTE } from '@/features/chat/model/conversationFormat'
import { userMessageForError } from '@/api/errors'
import type { JobView } from '@/features/chat/components/JobPanel'
import type { ChatState } from '@/features/chat/hooks/useChat'
import type { SessionsState } from '@/features/chat/hooks/useSessions'
import type { ContextBreakdown } from '@/api/contracts'

/**
 * 服务端会话的一轮回复流（SSE）—— 对话页与工作台共用的**唯一**实现。
 *
 * <p>消息本身（流式正文、思考、工具调用、清单、诊断、停止、失败）按消息 id 写进 chat；
 * 出片结论写进创作回合库（成片卡），出片通知只发一次；完成后重读历史换成服务端那条。
 * 「本轮」的页面级状态（阶段、用量、上下文、后台任务、提示）由调用方按需注入：
 * 对话页注入自己的状态，工作台只接提示。不注入的就不写。</p>
 */

export type AgentPhaseView = { phase: string; label?: string; callId?: string; arguments?: string; isError?: boolean } | null
export type ReplyUsage = { inputTokens?: number; outputTokens?: number; cacheReadTokens?: number; totalTokens?: number } | null

/** 本轮页面级状态的回写口；都可省略。 */
export interface ReplySinks {
  setAgentPhase?: React.Dispatch<React.SetStateAction<AgentPhaseView>>
  setBreakdown?: (value: ContextBreakdown | null) => void
  setContextUsed?: (value: number | null) => void
  setContextWindow?: (value: number | null) => void
  setJobs?: React.Dispatch<React.SetStateAction<JobView[]>>
  setPending?: (value: boolean) => void
  setPendingStartedAt?: (value: number | null) => void
  setReplyNote?: (value: string | null) => void
  setToolsTokens?: (value: number | null) => void
  setUnfinishedReply?: (value: boolean) => void
  setUsage?: React.Dispatch<React.SetStateAction<ReplyUsage>>
}

export type ReplyChat = Pick<ChatState, 'startAiMessage' | 'appendAiReasoning' | 'appendAiText' | 'setAiTodos' | 'addAiDiagnostic'
  | 'finishAiMessage' | 'settleAiMessage' | 'failAiMessage' | 'removeMessage' | 'recordToolCall' | 'stopAiMessage'>

export interface ReplyStreamInput {
  sessionId: string
  projectId: string | null | undefined
  /** 这一轮回答的用户消息 id：成片卡、失败标记都挂在它上面 */
  userMessageId: string | null | undefined
  chat: ReplyChat
  threads?: Pick<SessionsState, 'sessions' | 'adoptServerTitle'>
  /** 重读这条会话的历史（完成、停止、缓冲过期时调用） */
  loadMessages: (sessionId: string, options?: { force?: boolean }) => unknown
  /** 本轮交付文件的累积处；不传则内部自建 */
  deliverablesRef?: { current: { path: string; description?: string }[] }
  engine: ChatStreamOptions
  sinks?: ReplySinks
  /** 活跃会话守卫：返回 false 时仍照常把消息写入按 sessionId 隔离的 chat/manager，但跳过页面级 sinks 防止切会话串态。 */
  isActiveSession?: () => boolean
}

export interface ReplyStreamHandle {
  aiMessageId: string
}

const noop = () => {}

/** 发起一轮回复流并登记到 chatStreamManager（停止、在途判断都走管理器）。 */
export function startReplyStream(input: ReplyStreamInput): ReplyStreamHandle {
  const { sessionId, projectId, userMessageId, chat, threads, loadMessages, engine, isActiveSession } = input
  const s = input.sinks ?? {}
  const guardSink = <A extends unknown[]>(fn?: (...args: A) => void) => {
    if (!fn) return noop
    if (!isActiveSession) return fn
    return (...args: A) => { if (isActiveSession()) fn(...args) }
  }
  const setAgentPhase = guardSink(s.setAgentPhase)
  const setBreakdown = guardSink(s.setBreakdown)
  const setContextUsed = guardSink(s.setContextUsed)
  const setContextWindow = guardSink(s.setContextWindow)
  const setJobs = guardSink(s.setJobs)
  const setPending = guardSink(s.setPending)
  const setPendingStartedAt = guardSink(s.setPendingStartedAt)
  const setReplyNote = guardSink(s.setReplyNote)
  const setToolsTokens = guardSink(s.setToolsTokens)
  const setUnfinishedReply = guardSink(s.setUnfinishedReply)
  const setUsage = guardSink(s.setUsage)
  const deliverablesRef = input.deliverablesRef ?? { current: [] }
  const isServerSession = () => Boolean(threads?.sessions.some((t) => t.id === sessionId && t.origin === 'server'))

  setUnfinishedReply(false)
  const aiId = chat.startAiMessage({ demo: false, projectId: projectId ?? undefined, sessionId })
  let produced = false
  let receivedContextUsage = false
  /* 收到过 completed：失败时后端会先把已输出的内容存好并发 completed，再发 error，这时不再动这条消息 */
  let completedSeen = false
  const started = Date.now()
  let rendered = false
  let failed = false
  setPendingStartedAt(started)
  setPending(true)
  // 新的一轮从零开始记工具调用与产物：上一轮的记录属于上一条回复，留着会串味。
  deliverablesRef.current = []
  setUsage(null)
  const handle = studioHttpApi().chat.stream(sessionId, {
    /* 推理增量进「思考过程」块，不进正文 */
    onReasoning: (_messageId, delta, position) => {
      produced = true
      chat.appendAiReasoning(aiId, delta, position)
    },
    /* 这一轮改动了工程：后端自动渲染。结论挂到这一轮的成片卡上，出片后通知工作台刷新（只通知一次） */
    onRender: (render) => {
      rendered ||= render.state === 'rendered'
      const outcome = outcomeFromRenderFrame(render)
      if (outcome && projectId && userMessageId) setStreamOutcome(projectId, sessionId, userMessageId, outcome)
      else if (render.message) setReplyNote(render.message)
      if (render.state === 'rendered' && projectId) announceRendered(projectId, `stream:${userMessageId ?? aiId}:${render.version ?? ''}`, render.version)
    },
    onDelta: (_messageId, delta, replaceFrom) => {
      produced = true
      chat.appendAiText(aiId, delta, replaceFrom)
    },
    /* 任务清单整表替换：模型每次 todo_write 都给完整清单。 */
    onTodo: (todos) => chat.setAiTodos(aiId, todos),
    /* 压缩 / token 上限 / 重试：不改变正文，但解释了「为什么这次不对劲」。 */
    onReconnect: (attempt, limit, code) => {
      const prefix = code ? `HTTP ${code} · ` : ''
      publishSignal({ id: 'chat:' + aiId, projectId, source: 'health', status: 'done', stage: `${prefix}回复流重连中 ${attempt}/${limit}` })
    },
    onDiagnostic: (kind, detail) => {
      chat.addAiDiagnostic(aiId, kind, detail)
      publishDiagnostic(projectId, aiId, kind, detail)
    },
    onCompleted: (message) => {
      chatStreamManager.notifyCompleted(sessionId)
      produced = true
      completedSeen = true
      // 带上本轮工具记录：completed 到服务端消息读回之间有个异步空档，不先挂上去列表会闪空。
      chat.finishAiMessage(aiId, message.text, message.toolCalls, message.reasoning, message.todos,
                           deliverablesRef.current, message.reasoningSegments)
      /* 服务端会话的内容以服务端消息为准：刚落库的回复必须重读，否则下一次覆盖会把它冲掉。 */
      if (isServerSession()) void loadMessages(sessionId, { force: true })
    },
    onError: (error) => {
      failed = true
      chatStreamManager.notifyError(sessionId, error.message?.trim() || '回复流中断')
      const code = error.details?.rawCode
      if (code === 'turn_replay_expired') {
        /* 实时缓冲过期不等于没有结果：保留已有内容、结束流式态，读一次已保存的历史。 */
        chat.settleAiMessage(aiId)
        setPending(false)
        setPendingStartedAt(null)
        setAgentPhase(null)
        setReplyNote('实时连接断开太久，已改为读取已保存的消息记录。')
        void loadMessages(sessionId, { force: true })
        return
      }
      /* 已经输出了内容就保留并标失败；什么都还没输出时才撤掉空占位。completed 之后的 error 不动这条消息。 */
      if (!completedSeen) {
        if (produced) chat.failAiMessage(aiId, userMessageForError(error, '回复流中断了。'))
        else chat.removeMessage(aiId)
      }
      /* 记下这条失败，自动路径不再重试 —— 否则「最后一轮没有 AI 回复」又成立，会无限重起流。 */
      if (userMessageId) MODULE_FAILED_IDS.add(userMessageId)
      setPending(false)
      setPendingStartedAt(null)
      setAgentPhase(null)
      if (code === 'turn_not_running') {
        setUnfinishedReply(true)
        setReplyNote('这一轮没有完成，也没有保存回复（应用可能重启过）。')
        return
      }
      /* 回复上已经挂了失败说明，就不再在底部重复一遍 */
      if (produced && !completedSeen) return
      setReplyNote(error.isCapabilityGap
        ? 'Agent 暂时不可用：这条消息已保存在服务端，但没有收到回复。'
        : `没有拿到回复：${userMessageForError(error, '回复流中断了。')}`)
    },
    onStatus: (status) => {
      if (status.phase === 'tool') produced = true
      chat.recordToolCall(aiId, status)
      if (status.phase === 'thinking') {
        setAgentPhase({ phase: 'thinking' })
      } else if (status.phase === 'tool') {
        /* 同一 callId 的结果帧只翻转 isError，不把 name/label/arguments 清空（结果帧不带 name）。 */
        setAgentPhase((prev) => {
          const sameCall = prev?.phase === 'tool' && status.callId !== undefined && prev.callId === status.callId
          const name = status.name ?? (sameCall ? prev?.label : undefined)
          return {
            phase: 'tool',
            ...(name ? { label: name } : {}),
            ...(status.callId ? { callId: status.callId } : (sameCall && prev?.callId ? { callId: prev.callId } : {})),
            ...(status.arguments !== undefined
              ? { arguments: status.arguments }
              : (sameCall && prev?.arguments !== undefined ? { arguments: prev.arguments } : {})),
            ...(status.isError ? { isError: true } : {}),
          }
        })
      } else {
        setAgentPhase(null)
      }
    },
    onState: (state) => {
      if (state.phase === 'ended' && completedSeen && !rendered && !failed && Date.now() - started >= 60_000) {
        notifyCompletion('reply:' + sessionId + ':' + (userMessageId ?? aiId), '本轮对话已结束')
      }
      if (state.phase === 'ended' || state.phase === 'failed' || state.phase === 'aborted') {
        setPending(false)
        setAgentPhase(null)
        // 结束但没有产出任何内容：撤掉空占位，别留一个「正在回复…」看起来像卡死
        if (!produced) chat.removeMessage(aiId)
      }
    },
    /* 引擎给会话命了名：后端已落库，这里只把同一事实反映到界面。 */
    onTitle: (title) => threads?.adoptServerTitle(sessionId, title),
    onUsage: (u) => {
      /* 按桶累加：用户关心「这一轮总共花了多少」。缺失的桶保持 undefined，不显示成 0。 */
      setUsage((prev) => {
        const add = (a: number | undefined, b: number | undefined) =>
          a === undefined && b === undefined ? undefined : (a ?? 0) + (b ?? 0)
        const input = add(prev?.inputTokens, u.inputTokens)
        const output = add(prev?.outputTokens, u.outputTokens)
        const cacheRead = add(prev?.cacheReadTokens, u.cacheReadTokens)
        const total = add(prev?.totalTokens, u.totalTokens)
        return {
          ...(input !== undefined ? { inputTokens: input } : {}),
          ...(output !== undefined ? { outputTokens: output } : {}),
          ...(cacheRead !== undefined ? { cacheReadTokens: cacheRead } : {}),
          ...(total !== undefined ? { totalTokens: total } : {}),
        }
      })
      /* 上下文占用要「最后一次请求的 prompt 大小」，不是累加值；inputTokens 为 0 的样本跳过。 */
      const prompt = (u.inputTokens ?? 0) + (u.cacheReadTokens ?? 0) + (u.cacheWriteTokens ?? 0)
      if (!receivedContextUsage && (u.inputTokens ?? 0) > 0 && prompt > 0) setContextUsed(prompt)
    },
    onDeliverables: (f) => {
      /* 合并去重：同一 path 后到的覆盖前面的。 */
      const map = new Map(deliverablesRef.current.map((x) => [x.path, x]))
      for (const item of f.files) map.set(item.path, item)
      deliverablesRef.current = [...map.values()]
    },
    onJob: (j) => {
      /* 同一 jobId 会来两帧（running → 终态）：按 id 覆盖；startedAt 只在本机记一次。 */
      setJobs((prev) => {
        const at = prev.find((x) => x.jobId === j.jobId)
        const next: JobView = {
          jobId: j.jobId,
          kind: j.kind,
          label: j.label,
          status: j.status,
          startedAt: at?.startedAt ?? Date.now(),
          ...(j.durationMs !== undefined ? { durationMs: j.durationMs } : {}),
          ...(j.detail !== undefined ? { detail: j.detail } : {}),
        }
        return at ? prev.map((x) => (x.jobId === j.jobId ? next : x)) : [...prev, next]
      })
    },
    onStopped: () => {
      /* 服务端确认已停止。不再调用 chatStreamManager.stop（会重复打 /stop）。
         用户点击停止的那条路径由管理器登记「确认停止」并在别处清理过，这里与之去重；
         服务端主动推 stopped 时在这里清理：保留半截回复、标「已停止」，重读历史换成服务端那条。 */
      const confirmed = chatStreamManager.takeConfirmedStop(sessionId)
      if (!confirmed) {
        chat.stopAiMessage(aiId)
        setReplyNote(REPLY_STOPPED_NOTE)
        if (isServerSession()) void loadMessages(sessionId, { force: true })
      }
      setPending(false)
      setPendingStartedAt(null)
      setAgentPhase(null)
    },
    onBackground: (info) => {
      chatStreamManager.release(sessionId)
      /* 超时转后台 ≠ 失败：结束流式态、放中性说明，任务跑完落库后重读历史会换成服务端那条。 */
      chat.settleAiMessage(aiId)
      setPending(false)
      setPendingStartedAt(null)
      setAgentPhase(null)
      setReplyNote(info.message)
    },
    onContext: (c) => {
      /* 窗口、工具 schema、分档都是快照：覆盖即可，不累加。 */
      if (c.promptTokens !== undefined) {
        receivedContextUsage = true
        setContextUsed(c.promptTokens)
      }
      if (c.contextWindow !== undefined) setContextWindow(c.contextWindow)
      if (c.toolsTokens !== undefined) setToolsTokens(c.toolsTokens)
      if (c.breakdown !== undefined) setBreakdown(c.breakdown)
    },
  }, engine)
  chatStreamManager.register({
    sessionId,
    userMessageId: userMessageId ?? undefined,
    aiMessageId: aiId,
    stop: () => handle.close(),
    startedAt: Date.now(),
  })
  return { aiMessageId: aiId }
}
