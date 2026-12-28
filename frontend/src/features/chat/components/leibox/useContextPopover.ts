import { useEffect, useId, useRef, useState } from 'react'

/** 上下文用量按需展开。指针可移入卡片，触屏和键盘可显式开关。 */
export function useContextPopover(enabled: boolean) {
  const panelId = useId()
  const ringRef = useRef<HTMLButtonElement>(null)
  const popRef = useRef<HTMLDivElement>(null)
  const timer = useRef<number | null>(null)
  const [open, setOpen] = useState<'hover' | 'pinned' | null>(null)
  const ctxOpen = enabled && Boolean(open)
  if (!enabled && open) setOpen(null)

  const cancelTimer = () => {
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = null
  }
  const openCtx = () => {
    cancelTimer()
    if (!ctxOpen) timer.current = window.setTimeout(() => setOpen(value => value ?? 'hover'), 120)
  }
  const closeCtx = () => {
    cancelTimer()
    timer.current = window.setTimeout(() => {
      if (!popRef.current?.contains(document.activeElement)) setOpen(value => value === 'hover' ? null : value)
    }, 160)
  }
  const dismissCtx = () => { cancelTimer(); setOpen(null) }
  // 悬停预览后第一次点击应固定卡片，避免指针移向压缩按钮时卡片消失。
  const pinCtx = () => { cancelTimer(); setOpen('pinned') }
  const toggleCtx = () => { cancelTimer(); setOpen(value => value === 'pinned' ? null : 'pinned') }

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

  return { ctxOpen, ringRef, popRef, panelId, pinCtx, openCtx, closeCtx, toggleCtx, dismissCtx, cancelTimer }
}
