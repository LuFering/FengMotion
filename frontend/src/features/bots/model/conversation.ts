import type { ChatMessage } from '@/features/chat/hooks/useChat'
import type { CreationTurn } from '@/features/chat/model/creationTurn'
import { buildThreadItems } from '@/features/chat/model/threadItems'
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
