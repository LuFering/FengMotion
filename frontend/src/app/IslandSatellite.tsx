import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { animate, motion, useMotionValue, useTransform } from 'motion/react'
import { Button } from '@/shared/ui/button'

// 两个半径 15 的圆心相距 36px，分开后留 6px 间隙。反向收起沿同一路径返回。
const satelliteSpace = 36
function bridge(distance: number) {
  if (distance <= 0 || distance >= satelliteSpace) return ''
  const mid = distance / 2
  const bend = 15 * (distance / satelliteSpace) ** 3
  const a = mid * .64, b = distance - a
  return [
    'M 0 0', 'C', a, 0, a, bend, mid, bend, 'S', b, 0, distance, 0,
    'V 30', 'C', b, 30, b, 30 - bend, mid, 30 - bend, 'S', a, 30, 0, 30, 'Z',
  ].join(' ')
}

interface SatelliteProps {
  open: boolean
  reduced: boolean
  label: string
  description?: string
  onActivate: () => void
  onPreview?: (preview: boolean) => void
  children: ReactNode
}

/** 右岛从主岛圆角背后滑出。连接处只在分合时绘制，两个点击区域均保持 30px 高。 */
export function IslandSatellite({ open, reduced, label, description, onActivate, onPreview, children }: SatelliteProps) {
  const distance = useMotionValue(0)
  const path = useTransform(distance, bridge)
  const visibility = useTransform(distance, x => x > 0 ? 'visible' : 'hidden')
  const fade = useTransform(distance, [28, 35], [1, 0])
  const show = useTransform(distance, [12, 32], [0, 1])
  const timer = useRef(0)
  useLayoutEffect(() => {
    const target = open ? satelliteSpace : 0
    if (reduced) { distance.jump(target); return }
    const animation = animate(distance, target, {
      type: 'spring', stiffness: 490, damping: 31, mass: .86, delay: open ? .085 : 0,
    })
    return () => animation.stop()
  }, [distance, open, reduced])
  useLayoutEffect(() => () => window.clearTimeout(timer.current), [open, label])
  const peek = () => {
    window.clearTimeout(timer.current)
    if (onPreview) timer.current = window.setTimeout(() => onPreview(true), 260)
  }
  const reset = () => {
    window.clearTimeout(timer.current)
    onPreview?.(false)
  }
  return (
    <motion.div className="fm-island-orbit" style={{ width: distance, visibility }} inert={!open}>
      <svg className="fm-island-bridge" width={satelliteSpace} height="30" aria-hidden="true">
        <motion.path d={path} style={{ opacity: fade }} />
      </svg>
      <Button variant="ghost" type="button" className="fm-island-satellite" disabled={!open}
        aria-label={label} aria-description={description}
        onPointerEnter={e => { if (e.pointerType === 'mouse') peek() }} onPointerLeave={reset}
        onFocus={e => { if (e.currentTarget.matches(':focus-visible')) peek() }} onBlur={reset}
        onClick={() => { reset(); onActivate() }}>
        <motion.span className="fm-island-bead" style={{ opacity: show }}>{children}</motion.span>
      </Button>
    </motion.div>
  )
}
