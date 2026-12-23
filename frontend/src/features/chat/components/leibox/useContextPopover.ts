import { useEffect, useId, useRef, useState } from 'react'

/** 上下文用量按需展开。指针可移入卡片，触屏和键盘可显式开关。 */
export function useContextPopover(enabled: boolean) {
  const panelId = useId()
  const ringRef = useRef<HTMLButtonElement>(null)
  const popRef = useRef<HTMLDivElement>(null)
  const timer = useRef<number | null>(null)
  const [open, setOpen] = useState(false)
  const ctxOpen = enabled && open
  if (!enabled && open) setOpen(false)

  const cancelTimer = () => {
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = null
  }
  const openCtx = () => {
    cancelTimer()
    if (!ctxOpen) timer.current = window.setTimeout(() => setOpen(true), 120)
  }
  const closeCtx = () => {
    cancelTimer()
    timer.current = window.setTimeout(() => {
      if (!popRef.current?.contains(document.activeElement)) setOpen(false)
    }, 160)
  }
  const dismissCtx = () => { cancelTimer(); setOpen(false) }
  const toggleCtx = () => { cancelTimer(); setOpen(value => !value) }

  useEffect(() => {
    if (!ctxOpen) return
    const dismissOutside = (event: PointerEvent) => {
      const path = event.composedPath()
      if ((ringRef.current && path.includes(ringRef.current)) || (popRef.current && path.includes(popRef.current))) return
      dismissCtx()
    }
    document.addEventListener('pointerdown', dismissOutside, true)
    return () => document.removeEventListener('pointerdown', dismissOutside, true)
  }, [ctxOpen])
  useEffect(() => () => cancelTimer(), [enabled])

  return { ctxOpen, ringRef, popRef, panelId, openCtx, closeCtx, toggleCtx, dismissCtx, cancelTimer }
}
