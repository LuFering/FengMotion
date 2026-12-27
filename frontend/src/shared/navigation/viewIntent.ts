import { createContext, useContext, useEffect, useRef, type PointerEvent } from 'react'
import type { ViewId } from './views'

export type ViewIntent = ViewId | 'library' | 'settings'
export const ViewIntentContext = createContext<(target: ViewIntent) => void>(() => {})

/** 键盘与鼠标都可以预取。导航守卫和业务请求仍然只由实际打开触发。 */
export function useViewIntent() {
  const prepare = useContext(ViewIntentContext)
  const timer = useRef<number | undefined>(undefined)
  const cancel = () => window.clearTimeout(timer.current)
  useEffect(() => cancel, [prepare])
  const now = (target: ViewIntent) => { cancel(); prepare(target) }
  return (target: ViewIntent) => ({
    onPointerEnter: (event: PointerEvent) => {
      cancel()
      if (event.pointerType === 'mouse') timer.current = window.setTimeout(() => prepare(target), 130)
    },
    onPointerLeave: cancel,
    onPointerCancel: cancel,
    onPointerDown: () => now(target),
    onFocus: () => now(target),
  })
}
