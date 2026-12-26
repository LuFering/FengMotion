import { useEffect, useEffectEvent, useRef, useState, type MouseEvent, type PointerEvent } from 'react'
import { animate, useMotionValue } from 'motion/react'

const switchDistance = 28
const direction = (dx: number) => Math.abs(dx) >= switchDistance ? -Math.sign(dx) : 0

/** 越过阈值先预览，拖回原位即可撤销。只有松手才真正翻页。 */
export function useIslandSwipe(enabled: boolean, reduced: boolean, step: (delta: number) => void) {
  const line = useRef<HTMLDivElement>(null)
  const drag = useRef<{ id: number; start: number; moved: boolean } | null>(null)
  const [preview, setPreview] = useState(0)
  if (!enabled && preview) setPreview(0)
  const suppressClick = useRef(false)
  const x = useMotionValue(0)
  const move = useEffectEvent(step)

  useEffect(() => {
    if (!enabled) return
    const el = line.current!
    let total = 0, last = 0, advanced = false
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey || Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return
      e.preventDefault()
      // 一次触控板滑动的惯性尾帧不重复翻页。
      if (e.timeStamp - last > 160 || total * e.deltaX < 0) {
        total = 0
        advanced = false
      }
      last = e.timeStamp
      total += e.deltaX * (e.deltaMode === 1 ? 16 : 1)
      if (!advanced && Math.abs(total) >= switchDistance) {
        advanced = true
        move(Math.sign(total))
      }
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => {
      el.removeEventListener('wheel', wheel)
      drag.current = null
      x.jump(0)
    }
  }, [enabled, x])

  const finish = (e: PointerEvent<HTMLButtonElement>) => {
    const active = drag.current
    if (!active || active.id !== e.pointerId) return
    drag.current = null
    if (!active.moved) {
      // 捕获指针后，即使在按钮外松手，浏览器也可能把 click 送回按钮。
      const box = e.currentTarget.getBoundingClientRect()
      suppressClick.current = e.type !== 'pointerup' || e.clientX < box.left || e.clientX >= box.right
        || e.clientY < box.top || e.clientY >= box.bottom
      return
    }
    setPreview(0)
    if (reduced) x.jump(0)
    else void animate(x, 0, { type: 'spring', stiffness: 550, damping: 35 })
    const delta = direction(e.clientX - active.start)
    if (e.type === 'pointerup' && delta) step(delta)
  }
  return {
    line, x, preview,
    events: enabled ? {
      onPointerDown(e: PointerEvent<HTMLButtonElement>) {
        if (!e.isPrimary || e.button !== 0) return
        e.currentTarget.setPointerCapture(e.pointerId)
        suppressClick.current = false
        drag.current = { id: e.pointerId, start: e.clientX, moved: false }
      },
      onPointerMove(e: PointerEvent<HTMLButtonElement>) {
        const active = drag.current
        if (!active || active.id !== e.pointerId) return
        const dx = e.clientX - active.start
        if (!active.moved && Math.abs(dx) < 5) return
        if (!active.moved) x.stop()
        active.moved = true
        suppressClick.current = true
        const delta = direction(dx)
        if (preview !== delta) setPreview(delta)
        if (!reduced) x.set(delta ? 0 : 14 * Math.tanh(dx / 34))
      },
      onPointerUp: finish,
      onPointerCancel: finish,
      onLostPointerCapture: finish,
      onClickCapture(e: MouseEvent<HTMLButtonElement>) {
        if (suppressClick.current && e.detail) {
          e.preventDefault()
          e.stopPropagation()
        }
        suppressClick.current = false
      },
    } : {},
  }
}
