import { useCallback, useSyncExternalStore } from 'react'
import { studioHttpApi } from '@/api'
import { creationSnapshot, watchCreation } from '@/features/chat/services/creationTurnsStore'
import { isRunningState, type CreationJobLike } from '@/features/chat/model/creationTurn'
import { chosenSketchId } from '@/features/chat/model/sketchChoice'
import type { ChatMessage } from '@/features/chat/hooks/useChat'

/** 工作台画面区要放的「等你确认的样图」。 */
export interface AwaitingSketch {
  requestId: string
  id: string
  label: string
  description?: string
  url: string
}

/**
 * 最近一轮结束在停点、留下了等用户选的样图（只看最新的一轮）：工作台画面区直接放大这张图，
 * 而不是写「等待你补充制作要求」。用户在对话里或画面上选过之后（下一条用户消息是样帧选择）就不再显示。
 *
 * <p>数据全部来自已有来源：创作任务列表（同一个共享 store，不另起轮询）里的 sketches 与会话消息。</p>
 */
export function useAwaitingSketch(projectId: string | null | undefined, sessionId: string | null | undefined,
                                  messages: ChatMessage[]): AwaitingSketch | null {
  const subscribe = useCallback((cb: () => void) => (projectId ? watchCreation(projectId, null, cb) : () => {}), [projectId])
  const snap = useSyncExternalStore(subscribe, () => creationSnapshot(projectId))
  if (!projectId) return null
  return awaitingSketchOf(projectId, sessionId, snap.jobs, messages)
}

/** 纯函数，便于测试。 */
export function awaitingSketchOf(projectId: string, sessionId: string | null | undefined, jobs: CreationJobLike[],
                                 messages: ChatMessage[]): AwaitingSketch | null {
  const ofSession = jobs.filter((j) => !sessionId || j.sessionId === sessionId)
  const latest = [...ofSession].sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0))[0]
  if (!latest || isRunningState(latest.state)) return null
  const sketch = latest.result?.sketches?.[0]
  if (!sketch) return null
  /* 这一轮之后用户已经说过话（选了样图或给了别的意见）：样图不再是「等你确认」 */
  const userIdx = messages.findIndex((m) => m.id === latest.userMessageId)
  if (userIdx >= 0) {
    const laterUser = messages.slice(userIdx + 1).find((m) => m.role === 'user')
    if (laterUser) return null
  } else if (messages.length > 0 && chosenSketchId(messages[messages.length - 1]?.text)) {
    return null
  }
  return {
    requestId: latest.requestId,
    id: sketch.id,
    label: sketch.label,
    description: sketch.description,
    url: studioHttpApi().http.url(`/projects/${encodeURIComponent(projectId)}/creation-jobs/${encodeURIComponent(latest.requestId)}/sketches/${encodeURIComponent(sketch.id)}`),
  }
}
