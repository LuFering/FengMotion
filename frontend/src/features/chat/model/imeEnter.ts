import type { SendKeyMode } from '@/features/settings/model/settings-model'

/**
 * 输入法（IME）回车判定 —— 首页、对话输入框、行内改名共用一套。
 *
 * <p>只看 `isComposing` 不够：
 * · Safari / 部分中文输入法在选词确认时，先派发 `compositionend`，再补发一次 Enter 的 keydown，
 *   此时 `isComposing` 已是 false，但 `keyCode` 仍是 229；
 * · 也有输入法连 229 都不给，只能靠「刚结束组字」的极短时间窗兜底。
 * 三条任一成立，这次 Enter 都是「选词确认」，不是「发送 / 提交」。</p>
 */

/** compositionend 之后这么久（ms）以内的 Enter 视为选词确认的余波；远短于人有意再按一次回车的间隔 */
export const IME_SETTLE_MS = 80

export interface EnterKeyLike {
  key: string
  shiftKey?: boolean
  ctrlKey?: boolean
  metaKey?: boolean
  altKey?: boolean
  isComposing?: boolean
  keyCode?: number
}

/** 保留默认模式下 Ctrl/⌘+Enter 也可提交的习惯。换行和组字留给输入框。 */
export function matchesSendKey(e: EnterKeyLike, mode: SendKeyMode): boolean {
  if (e.key !== 'Enter' || e.shiftKey || e.altKey) return false
  return mode === 'enter' || !!(e.ctrlKey || e.metaKey)
}

/**
 * 这次按键是不是输入法组字 / 选词确认中的 Enter。
 *
 * @param composing        宿主自己记录的组字状态（compositionstart → compositionend 之间为 true）
 * @param lastCompositionEnd 上一次 compositionend 的时间戳（ms），没有则为 null
 * @param now              当前时间戳（ms）
 */
export function isImeEnter(e: EnterKeyLike, composing: boolean, lastCompositionEnd: number | null, now: number): boolean {
  if (e.key !== 'Enter' && e.keyCode !== 229) return false
  if (composing || e.isComposing) return true
  if (e.keyCode === 229) return true
  return lastCompositionEnd !== null && now - lastCompositionEnd >= 0 && now - lastCompositionEnd < IME_SETTLE_MS
}

/** Enter 发送、Shift+Enter 换行，组字中的 Enter 一律不发送 */
export function isSubmitEnter(e: EnterKeyLike, composing: boolean, lastCompositionEnd: number | null, now: number): boolean {
  if (e.key !== 'Enter' || e.shiftKey) return false
  return !isImeEnter(e, composing, lastCompositionEnd, now)
}

/**
 * 组字状态追踪器：挂在一个输入元素上，记录 compositionstart / compositionend。
 * 供无法改动内部 keydown 的输入框（官方 LeiBox 在 Shadow DOM 里）与 React 输入框共用。
 */
export function createImeTracker(now: () => number = () => Date.now()) {
  let composing = false
  let lastEnd: number | null = null
  return {
    start() { composing = true },
    end() { composing = false; lastEnd = now() },
    /** 这次 keydown 是否是选词确认的 Enter */
    isImeEnter(e: EnterKeyLike) { return isImeEnter(e, composing, lastEnd, now()) },
    /** 这次 keydown 是否应当发送 / 提交 */
    isSubmitEnter(e: EnterKeyLike) { return isSubmitEnter(e, composing, lastEnd, now()) },
  }
}

export type ImeTracker = ReturnType<typeof createImeTracker>
