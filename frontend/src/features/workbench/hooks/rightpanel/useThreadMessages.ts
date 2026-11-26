import type * as React from 'react'
import { useMemo } from 'react'
import type { ChatMessage } from '@/features/chat/hooks/useChat'
import type { ChatStreamStatus, ChatReasoningSegment } from '@/api/types/stream'
import type { ChatMessageToolCall } from '@/api/types/chat'
import type { Session } from '@/features/chat/hooks/useSessions'

export interface UseThreadMessagesArgs {
  chat: { messages: ChatMessage[]; draft: string; setDraft: React.Dispatch<React.SetStateAction<string>>; addUserMessage: (text: string, taskId?: string, projectId?: string, sessionId?: string) => string; setMessageTaskId: (messageId: string, taskId: string) => void; addAiMessage: (m: { text: string; thinking?: string; toolCalls?: { label: string; detail: string }[]; plan?: string[]; changes?: { file: string; change: string }[] }) => void; appendMessage: (m: ChatMessage) => void; clearChat: () => void; replaceMessages: (next: ChatMessage[]) => void; startAiMessage: (options?: { demo?: boolean; projectId?: string; sessionId?: string }) => string; appendAiText: (messageId: string, delta: string, replaceFrom?: number) => void; appendAiReasoning: (messageId: string, delta: string, position?: { textOffset: number; order: number }) => void; setAiTodos: (messageId: string, todos: { content: string; status: 'pending' | 'in_progress' | 'completed' }[]) => void; recordToolCall: (messageId: string, status: ChatStreamStatus) => void; addAiDiagnostic: (messageId: string, kind: 'compaction' | 'max-tokens' | 'retry' | 'interrupted', detail?: string) => void; finishAiMessage: (messageId: string, text: string, executedTools?: ChatMessageToolCall[], reasoning?: string, todos?: { content: string; status: 'pending' | 'in_progress' | 'completed' }[], deliverables?: { path: string; description?: string }[], reasoningSegments?: ChatReasoningSegment[]) => void; failAiMessage: (messageId: string, note: string) => void; stopAiMessage: (messageId: string) => void; removeMessage: (messageId: string) => void }
  currentSession: Session | null | undefined
  projectId: string
}

/** 工作台右栏的消息线程（只合并本会话、本项目尚未落库的本地消息）。用量随每条 AI 回复的操作条显示（与对话页一致），不在消息流中间常驻整条图例。 */
export function useThreadMessages({ chat, currentSession, projectId }: UseThreadMessagesArgs) {
  const messages = useMemo(() => {
    if (!currentSession) {
      // 当前工程尚无已建会话：严格隔离，绝不混入全局或其它工程消息
      return []
    }
    const sessionMsgs = currentSession.messages.filter((m) => m.id !== 'intro')
    // 严格白名单：必须明确带上当前会话 id 和当前项目 id，杜绝同项目不同会话串味
    const pendingLocal = chat.messages.filter(
      (m) =>
        m.id !== 'intro' &&
        m.projectId === projectId &&
        m.sessionId === currentSession.id &&
        !sessionMsgs.some((x) => x.id === m.id),
    )
    const combined = [...sessionMsgs]
    for (const m of pendingLocal) {
      if (!combined.some((x) => x.id === m.id)) {
        combined.push(m)
      }
    }
    return combined.sort((a, b) => (a.at ?? 0) - (b.at ?? 0))
  }, [currentSession, chat.messages, projectId])

  return { messages }
}
