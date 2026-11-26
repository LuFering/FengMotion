import { useRef, useState } from 'react'
import { newReviewId, readWorkbenchReview, saveWorkbenchReview, type WorkbenchReviewState } from '@/features/workbench/services/workbenchReviewService'

/**
 * 工作台的创作要求（原始需求 / 修正 / 保留说明），存本机。
 * 原先还有一份「看片意见」记录（record / resolve / reopen），界面早已不再显示、无读取方，R6-G1 停止写入；
 * 旧数据里的 opinions 字段仍按原格式读入校验（见 workbenchReviewService），不再增长。
 */
export function useWorkbenchReview(projectId: string, original: string) {
  const [state, setState] = useState(() => readWorkbenchReview(projectId))
  const stateRef = useRef(state)
  const [saved, setSaved] = useState(true)
  const commit = (change: (state: WorkbenchReviewState) => WorkbenchReviewState) => {
    const next = change({ ...stateRef.current, original: stateRef.current.original || original })
    stateRef.current = next
    setState(next)
    setSaved(saveWorkbenchReview(projectId, next))
  }
  const brief = { original: state.original || original, corrections: state.corrections, keepNotes: state.keepNotes }
  return {
    ...state, brief, saved,
    addCorrection(text: string) {
      if (!text.trim()) return
      commit((s) => ({ ...s, corrections: [...s.corrections, { id: newReviewId(), text: text.trim(), createdAt: new Date().toISOString() }] }))
    },
    setOriginal(original: string) { commit((s) => ({ ...s, original: original.trim() })) },
    setKeepNotes(keepNotes: string) { commit((s) => ({ ...s, keepNotes: keepNotes.trim() })) },
  }
}
export type WorkbenchReview = ReturnType<typeof useWorkbenchReview>
