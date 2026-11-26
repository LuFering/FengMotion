import { useState } from 'react'
import type * as React from 'react'
import { createImeTracker } from '@/features/chat/model/imeEnter'

/**
 * React 输入框的输入法守卫：把 compositionProps 展开到 textarea / input 上，
 * keydown 里用 isSubmitEnter 判断「这次 Enter 是不是真要发送 / 提交」。
 * 判定规则见 model/imeEnter.ts（isComposing、keyCode 229、compositionend 余波三条）。
 */
export function useImeGuard() {
  const [tracker] = useState(() => createImeTracker())
  const pick = (e: React.KeyboardEvent) => ({
    key: e.key,
    shiftKey: e.shiftKey,
    isComposing: e.nativeEvent.isComposing,
    keyCode: e.nativeEvent.keyCode,
  })
  return {
    compositionProps: {
      onCompositionStart: () => tracker.start(),
      onCompositionEnd: () => tracker.end(),
    },
    /** Enter 且非 Shift、非组字：应当发送 / 提交 */
    isSubmitEnter: (e: React.KeyboardEvent) => tracker.isSubmitEnter(pick(e)),
    /** 组字或选词确认中的 Enter：调用方应当什么都不做 */
    isImeEnter: (e: React.KeyboardEvent) => tracker.isImeEnter(pick(e)),
  }
}
