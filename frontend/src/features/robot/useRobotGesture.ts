import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type MouseEvent } from 'react'
import { DRAG_PX, HOLD_MS, TAP_FACES, pullOffset, releaseFace } from './robotGesture'
import type { RobotExpression } from './robotIdle'

type Offset = ReturnType<typeof pullOffset>
type Gesture = {
  phase: 'press' | 'pull' | 'rebound' | 'greet'
  expression: RobotExpression
  offset?: Offset
}
type Press = { id: number; x: number; y: number; held: boolean; timer: number }
type Pointer = PointerEvent<HTMLButtonElement>

export function useRobotGesture(enabled: boolean, onTap?: () => void) {
  const [gesture, set] = useState<Gesture | null>(null)
  const index = useRef(0)
  const press = useRef<Press | null>(null)
  const suppress = useRef(false)
  if (gesture && !enabled) set(null)

  const cancel = () => {
    if (press.current) suppress.current = true
    window.clearTimeout(press.current?.timer)
    press.current = null
    set(null)
  }
  useEffect(() => {
    if (!enabled) return
    window.addEventListener('blur', cancel)
    document.addEventListener('visibilitychange', cancel)
    return () => {
      window.removeEventListener('blur', cancel)
      document.removeEventListener('visibilitychange', cancel)
      window.clearTimeout(press.current?.timer)
      press.current = null
    }
  }, [enabled])
  useEffect(() => {
    if (!gesture || gesture.phase === 'press' || gesture.phase === 'pull') return
    const timer = window.setTimeout(() => set(null), gesture.phase === 'rebound' ? 1350 : 1080)
    return () => window.clearTimeout(timer)
  }, [gesture])

  const cancelPress = (e: Pointer) => {
    if (press.current?.id !== e.pointerId) return
    cancel()
  }
  const handlers = {
    onPointerDown(e: Pointer) {
      if (!e.isPrimary || e.button !== 0 || press.current) return
      suppress.current = false
      e.currentTarget.setPointerCapture(e.pointerId)
      set({ phase: 'press', expression: 'squint' })
      const timer = window.setTimeout(() => {
        if (!press.current) return
        press.current.held = true
        set({ phase: 'press', expression: 'hearts' })
      }, HOLD_MS)
      press.current = { id: e.pointerId, x: e.clientX, y: e.clientY, held: false, timer }
    },
    onPointerMove(e: Pointer) {
      const origin = press.current
      if (origin?.id !== e.pointerId) return
      const dx = e.clientX - origin.x
      const dy = e.clientY - origin.y
      const distance = Math.hypot(dx, dy)
      if (distance < DRAG_PX && !suppress.current) return
      window.clearTimeout(origin.timer)
      suppress.current = true
      set({ phase: 'pull', expression: distance > 70 ? 'squeezed' : 'peek', offset: pullOffset(dx, dy) })
    },
    onPointerUp(e: Pointer) {
      const origin = press.current
      if (origin?.id !== e.pointerId) return
      window.clearTimeout(origin.timer)
      press.current = null
      const dx = e.clientX - origin.x
      const dy = e.clientY - origin.y
      const distance = Math.hypot(dx, dy)
      const expression = releaseFace(distance, origin.held)
      suppress.current ||= !!expression
      if (distance >= DRAG_PX && expression) set({ phase: 'rebound', expression, offset: pullOffset(dx, dy) })
      else if (suppress.current) set({ phase: 'greet', expression: expression ?? 'wink' })
      else set(null)
    },
    onPointerCancel: cancelPress,
    onLostPointerCapture: cancelPress,
    onClick(e: MouseEvent<HTMLButtonElement>) {
      // 键盘、辅助技术产生的 click 始终有效。拖动与长按有自己的松手反馈。
      if (e.detail && suppress.current) { suppress.current = false; return }
      set({ phase: 'greet', expression: TAP_FACES[index.current++ % TAP_FACES.length] })
      onTap?.()
    },
  }
  const pull = gesture?.offset
  const style = pull && {
    '--pull-x': pull.x + 'px', '--pull-y': pull.y + 'px', '--pull-turn': pull.turn + 'deg',
  } as CSSProperties
  return { gesture, style, handlers, cancel }
}
