import { isRestoringDraftImages } from '@/features/chat/model/draft/draftImages'
import { createContext, useEffect, useState } from 'react'
import type { SessionDraft, TargetSnapshot, useSessionDraft } from '@/features/chat/hooks/useDraftStore'
import { changeAnnotationItem, noteInstructions, type Replacement } from '../../model/annotationItems'

type PickState = {
  key: string
  index: number
  instruction: string
  snapshot: TargetSnapshot
  text: string
}

export const AnnotationItemsContext = createContext<ReturnType<typeof useAnnotationItems> | null>(null)

/** 重选是临时状态。直到浮窗确认前，原编号、文字、选区和截图一起保留。 */
export function useAnnotationItems(
  session: ReturnType<typeof useSessionDraft>,
  apply: (draft: SessionDraft, targetChanged: boolean) => void,
  begin: (index: number, source: boolean) => void,
  shortcuts = true,
) {
  const { draft, key } = session
  // 开始重选时重挂浮窗并带入原文。确认成功时保留组件，交给原来的关闭回调收起。
  const [selectionKey, setSelectionKey] = useState(0)
  const [pending, setPending] = useState<PickState | null>(null)
  const picking = pending && pending.key === key && pending.text === draft.text &&
    pending.snapshot === draft.targetSnapshot ? pending : null
  if (pending && !picking) {
    setPending(null)
    setSelectionKey(key => key + 1)
  }

  function cancel() {
    setPending(null)
    setSelectionKey(key => key + 1)
  }
  useEffect(() => {
    if (!shortcuts || !picking) return
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing && !event.defaultPrevented) {
        event.preventDefault()
        cancel()
      }
    }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [picking, shortcuts])

  function change(index: number, instruction: string | null, replacement?: Replacement) {
    if ((replacement || instruction === null) && isRestoringDraftImages(key)) {
      throw new Error('正在恢复批注截图，请稍后再调整目标。')
    }
    const next = session.updateDraft(current => {
      if (current.targetSnapshot !== draft.targetSnapshot || current.text !== draft.text) {
        throw new Error('草稿已变化，请重新打开批注。')
      }
      return changeAnnotationItem(current, index, instruction, replacement)
    })
    setPending(null)
    apply(next, instruction === null || !!replacement)
  }

  function start(index: number) {
    if (isRestoringDraftImages(key)) throw new Error('正在恢复批注截图，请稍后再重选。')
    const snapshot = draft.targetSnapshot
    if (!snapshot) return
    const instruction = noteInstructions(draft)[index]
    if (!instruction) throw new Error('找不到这条批注，请重新打开详情。')
    setSelectionKey(old => old + 1)
    setPending({ key, index, instruction, snapshot, text: draft.text })
    begin(index, !!snapshot.sourceNotes)
  }

  function replace(instruction: string, target: Replacement) {
    if (!picking) throw new Error('重选已取消，请重新打开批注。')
    change(picking.index, instruction, target)
  }

  return { picking, selectionKey, cancel, change, start, replace }
}
