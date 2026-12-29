import { useLayoutEffect, useRef, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { EyeTracker } from '@/features/workbench/components/EyeTracker'
import { ESCAPE_DURATION_MS, FLIGHT_START_MS } from '@/features/robot/robotPresence'

/** 只在飞行的几帧读两个落点，沿弧线衔接消失的闪星与落地。窗口改宽时也跟着落点走。 */
export function RobotFlight({ source, target }: { source: RefObject<HTMLButtonElement | null>; target: HTMLElement }) {
  const trail = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const dots = Array.from(trail.current!.children) as HTMLElement[]
    const start = performance.now() + FLIGHT_START_MS
    let frame = 0
    const draw = (now: number) => {
      if (!source.current || !target.isConnected) return
      const from = source.current.getBoundingClientRect()
      const to = target.getBoundingClientRect()
      const x = from.left + from.width / 2
      const y = from.top + from.height / 2
      const dx = to.left + to.width / 2 - x
      const dy = to.top + to.height / 2 - y
      const progress = (now - start) / (ESCAPE_DURATION_MS - FLIGHT_START_MS)
      dots.forEach((dot, i) => {
        const t = Math.max(0, Math.min(1, progress - i * .052))
        const arc = Math.sin(t * Math.PI)
        const left = x + dx * t - Math.min(68, dy * .2) * arc
        const top = y + dy * t * (.52 + .48 * t)
        const size = i === 0 ? Math.min(1, t * 6) * (.71 + .42 * t) : Math.min(1, t * 8) * (1 - i * .22)
        const turn = i === 0 ? -56 + 90 * t : t * 210
        dot.style.transform = `translate3d(${left}px,${top}px,0) rotate(${turn}deg) scale(${size})`
      })
      if (progress < 1) frame = requestAnimationFrame(draw)
    }
    const launch = window.setTimeout(() => { frame = requestAnimationFrame(draw) }, FLIGHT_START_MS)
    return () => { window.clearTimeout(launch); cancelAnimationFrame(frame) }
  }, [source, target])
  return createPortal(<div ref={trail} className="fm-robot-flight" aria-hidden="true">
    <EyeTracker size={30} shape="Ball" eyeScale={1.85} interactive={false} expression="wake" gazeTarget={{ x: .16, y: .29 }} />
    <i /><i /><i />
  </div>, document.body)
}
