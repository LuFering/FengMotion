import { useSyncExternalStore } from 'react'
import type { ComposerDraft } from './team'

/** 在工作台与 Bot 之间往返时，保留每位成员的未发送文字与发送状态。只驻留在当前窗口内存。 */
export const taskKey = (projectId: string, botId: string) => JSON.stringify([projectId, botId])
export const scoutDraftKey = (projectId: string) => JSON.stringify(['app', projectId, 'scout'])

interface DraftState {
  drafts: Record<string, ComposerDraft>
  sending: Record<string, boolean>
  sendErrors: Record<string, string | null>
}

let snapshot: DraftState = { drafts: {}, sending: {}, sendErrors: {} }
const listeners = new Set<() => void>()
export const getBotDrafts = () => snapshot
function subscribe(notify: () => void) {
  listeners.add(notify)
  return () => { listeners.delete(notify) }
}

export function useBotDrafts() {
  return useSyncExternalStore(subscribe, getBotDrafts, getBotDrafts)
}

function updateBotDrafts(change: (prev: DraftState) => Partial<DraftState>) {
  snapshot = { ...snapshot, ...change(snapshot) }
  listeners.forEach((notify) => notify())
}

export function setDrafts(change: (prev: DraftState['drafts']) => DraftState['drafts']) {
  updateBotDrafts(({ drafts }) => ({ drafts: change(drafts) }))
}

/** 输入事件只更新当前文字，不把挂载时的分配卡、镜头来源写回新草稿。 */
export function setBotDraftText(key: string, text: string, mountedText: string) {
  if (text === mountedText) return
  const current = snapshot.drafts[key]
  if ((current?.text ?? '') === text) return
  setDrafts((drafts) => ({ ...drafts, [key]: { ...current, values: current?.values ?? {}, text } }))
}

/** 发出的一份与等待期间新写的下一句分开。快捷追问和提问卡提交不消费输入框。 */
export function beginBotSend(key: string, consumeDraft: boolean) {
  const submitted = snapshot.drafts[key]
  updateBotDrafts((s) => ({ sending: { ...s.sending, [key]: true }, sendErrors: { ...s.sendErrors, [key]: null } }))
  return (error: string | null) => {
    const { drafts, sending, sendErrors } = snapshot
    const current = drafts[key]
    const next = { ...drafts }
    if (consumeDraft && !error) {
      if (current?.text && current.text !== submitted?.text) next[key] = { ...current, assigning: false }
      else delete next[key]
    }
    updateBotDrafts(() => ({ drafts: next, sending: { ...sending, [key]: false }, sendErrors: { ...sendErrors, [key]: error } }))
  }
}
