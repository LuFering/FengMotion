import { useState, useCallback, useSyncExternalStore, useMemo } from 'react'
import { loadSettings, subscribeSettings } from '@/features/settings/model/settings-model'
import { selectedPermission } from '@/features/chat/model/sendPlan'
import type { SessionDraft } from '@/features/chat/model/draft/draftTypes'
import {
  clearSessionDraft, draftKey, flushSessionDraftText, getSessionDraft, listeners, setSessionDraft,
} from '@/features/chat/model/draft/draftStore'

function emptyDraft(): SessionDraft {
  return { text: '', attachments: [], targetSnapshot: null, continuationScopeMode: null, pendingSubmission: null, updatedAt: Date.now() }
}

/* 草稿存储的实现按职责拆在 model/draft/ 下（类型、等价判断、本机持久化、逐字段版本、存储本体），
   这里只放 React hook，并转出原有接口，旧的 import 路径不用改。 */
export type { DraftAttachment, TargetSnapshot, SessionDraft } from '@/features/chat/model/draft/draftTypes'
export type { EditableField, FieldVersions } from '@/features/chat/model/draft/draftVersions'
export { isEquivalentSnapshotForTest } from '@/features/chat/model/draft/draftEquivalence'
export {
  draftKey, getSessionDraft, setSessionDraft, currentFieldVersions, noteDraftInput,
  clearSentPartsOnly, markDraftSent, flushSessionDraftText, clearSessionDraft,
} from '@/features/chat/model/draft/draftStore'

/** React Hook：用于组件绑定指定会话的草稿 */
export function useSessionDraft(projectId?: string | null, sessionId?: string | null) {
  const key = draftKey(projectId, sessionId)
  // 首次制作还没有会话，按项目订阅与写入相同的 __draft__ 键。全局未选中时仍用占位。
  const active = Boolean(projectId || sessionId)
  const [blank] = useState(emptyDraft)
  const subscribe = useCallback((notify: () => void) => {
    if (!active) return () => {}
    let group = listeners.get(key)
    if (!group) {
      group = new Set()
      listeners.set(key, group)
    }
    group.add(notify)
    return () => {
      group.delete(notify)
      if (!group.size) listeners.delete(key)
    }
  }, [key, active])
  // Store 每次有效修改都发布新对象。渲染时按当前键同步读，切项目不会先露出上一条会话的文字。
  const read = useCallback(() => active ? getSessionDraft(projectId, sessionId) : blank, [active, sessionId, projectId, blank])
  const stored = useSyncExternalStore(subscribe, read, () => blank)
  const preference = useSyncExternalStore(subscribeSettings, () => loadSettings().defaultPermissionMode)
  const draft = useMemo(() => ({ ...stored, permissionMode: selectedPermission(stored, preference) }), [stored, preference])

  const updateDraft = useCallback(
    (updater: Partial<SessionDraft> | ((prev: SessionDraft) => Partial<SessionDraft>)) => {
      return setSessionDraft(projectId, sessionId, updater)
    },
    [projectId, sessionId]
  )

  const flushText = useCallback(
    (text: string) => {
      flushSessionDraftText(projectId, sessionId, text)
    },
    [projectId, sessionId]
  )

  const clear = useCallback(() => {
    clearSessionDraft(projectId, sessionId)
  }, [projectId, sessionId])

  return useMemo(
    () => ({
      draft,
      updateDraft,
      flushText,
      clearDraft: clear,
      key,
    }),
    [draft, updateDraft, flushText, clear, key]
  )
}
