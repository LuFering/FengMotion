import type { ChatMessage as ContractMessage } from '@/api/contracts'
import { toViewMessage } from '@/features/chat/model/sessionMapping'
import type { CreationProgressLive } from '@/features/chat/services/creationTurnsStore'
import type { ChatMessage } from '@/features/chat/hooks/useChat'
import type { CreationTurn } from '@/features/chat/model/creationTurn'
import { buildThreadItems, creationThreadMessage } from '@/features/chat/model/threadItems'
import type { BotRun } from './types'

/** 只把已结束的回答放进主对话。创作任务的过程叙述永远不作为交付正文。 */
export function conversationItems(messages: ChatMessage[], turns: Map<string, CreationTurn>, activeUserId?: string) {
  const items = buildThreadItems(messages, (id) => id ? turns.get(id) ?? null : null, (turn, user): ChatMessage => ({
    id: 'turn-' + user.id, role: 'ai', text: turn.reply ?? '', taskId: user.id,
    at: turn.startedAt ?? undefined, stopped: turn.cancelled,
  }))
  return items.filter((item) => item.kind === 'user' || (
    !item.m.streaming && !item.turn?.running && (!activeUserId || activeUserId !== item.userMessageId)
  ))
}

/** 完整正文与交付版本一致才显示预览。读取资料等过程操作留在执行流。 */
export function matchesDelivery(run: BotRun | undefined, message: ChatMessage): run is BotRun {
  return run?.state === 'completed' && !message.streaming && !message.failed && !message.stopped
    && !!run.reply?.trim() && run.reply.trim() === message.text.trim()
}

/** 浮窗沿用工作台消息结构，首轮用户气泡展示其实际填入的要求，完整指令仍可从主对话展开。 */
export function executionMessages(messages: ChatMessage[], runs: BotRun[]) {
  const briefs = new Map(runs.filter((r) => r.turn === 'brief' && r.userText.trim()).map((r) => [r.userMessageId, r.userText]))
  return messages.map((m) => {
    const text = m.role === 'user' && briefs.get(m.id)
    return text ? { ...m, text } : m
  })
}

/** 先核对原始消息上的会话和请求，再转换为工作台视图。旧记录缺请求号时还需正文完全匹配。 */
export function storedBotReply(row: BotRun, messages?: ContractMessage[]) {
  const candidates = messages?.filter(m => m.role === 'assistant' && m.sessionId === row.sessionId && m.taskId === row.userMessageId)
  const exact = candidates?.find(m => m.render?.requestId === row.id)
  const legacy = candidates?.filter(m => !m.render?.requestId && row.reply?.trim() && m.text.trim() === row.reply.trim())
  const saved = exact ?? (legacy?.length === 1 ? legacy[0] : undefined)
  return saved && toViewMessage(saved, row.sessionId)
}

/** 终稿可能与过程叙述完全不同。旧偏移量不得切碎新稿件，工具和思考仍按原顺序留在稿件前。 */
export function botThreadMessage(row: BotRun, turn: CreationTurn | null, live: CreationProgressLive | null, saved?: ChatMessage): ChatMessage {
  if (live?.requestId !== row.id) live = null
  const base: ChatMessage = turn ? creationThreadMessage(turn, live, row.projectId, row.sessionId)
    : { id: 'turn-' + row.userMessageId, role: 'ai' as const, text: '', taskId: row.userMessageId, sessionId: row.sessionId }
  if (turn?.running) return base
  const aborted = row.state === 'cancelled' || row.state === 'failed'
  const text = aborted ? saved?.text || live?.text || turn?.narration || '' : row.reply ?? saved?.text ?? ''
  const tools = saved?.executedTools ?? live?.toolCalls
  const segments = saved?.thinkingSegments ?? live?.reasoningSegments
  const toolSource = saved?.executedTools ? saved.text : live?.text
  const reasoningSource = saved?.thinkingSegments ? saved.text : live?.text
  return {
    ...base, ...saved, text, streaming: false, diagnostics: saved?.diagnostics ?? live?.diagnostics,
    executedTools: toolSource === text ? tools : tools?.map(call => ({ ...call, textOffset: 0 })),
    thinkingSegments: reasoningSource === text ? segments : segments?.map(part => ({ ...part, textOffset: 0 })),
    stopped: row.state === 'cancelled' || saved?.stopped,
    failed: row.state === 'failed' ? row.error || '制作失败' : undefined,
  }
}
