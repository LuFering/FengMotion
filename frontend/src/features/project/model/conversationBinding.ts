/** A selected route and its conversation must refer to the same project. */
export interface ConversationBinding<T> {
  projectId: string | null
  sessionId: string | null
  status: 'ready' | 'empty' | 'loading' | 'mismatch'
  thread: T | null
}

export function resolveConversationBinding<T extends { id: string; projectId: string | null }>(
  projectId: string | null,
  sessionId: string | null,
  sessions: readonly T[],
): ConversationBinding<T> {
  const thread = sessions.find((session) => session.id === sessionId) ?? null
  const status = !sessionId ? 'empty' : !thread ? 'loading' : thread.projectId !== projectId ? 'mismatch' : 'ready'
  return { projectId, sessionId, status, thread: status === 'ready' ? thread : null }
}

/** Check the live selection as well, so a callback retained by an old composer cannot send after navigation. */
export function conversationSendBlock(current: ConversationBinding<unknown>, bound = current): string | null {
  if (current.projectId !== bound.projectId || current.sessionId !== bound.sessionId) {
    return '发送目标已切换，请在当前对话重新发送。'
  }
  if (current.status === 'loading' || current.status === 'mismatch') {
    return '正在切换项目对话，请稍后再发送。'
  }
  if (current.projectId && current.status === 'empty') {
    return '请先在当前项目新建或选择对话，再发送制作需求。'
  }
  return null
}
