import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { EyeTracker } from '@/features/workbench/components/EyeTracker'
import { Button } from '@/shared/ui/button'
import { HintTooltip } from '@/shared/ui/tooltip'
import { HeroCape } from './HeroCape'
import { BRAND_MARK, HERO_SIZE, RESCUE_MS, rescueFrame } from './homeRescueModel'
import { RobotArrivalAvatar } from './RobotArrivalAvatar'
import type { RobotIdleState } from './useRobotIdle'
import type { HeroDock } from './useRobotDock'
import './home-rescue.css'

type FlightProps = { dock: HeroDock; source: RefObject<HTMLButtonElement | null> }
type HeroProps = { label: string; onSummon: () => void; disabled: boolean }
type HomeProps = HeroProps & { idle: RobotIdleState; reduced: boolean; onEngage: (engaged: boolean) => void }
type Pose = 'fly' | 'catch' | 'land' | 'hold' | 'stow'

function Hero({ pose, controls }: { pose: Pose; controls?: HeroProps }) {
  const [greeting, greet] = useState(false)
  const expression = pose === 'fly' ? 'focused' : pose === 'catch' ? 'starry' : pose === 'land' ? 'delighted'
    : pose === 'stow' ? 'happy' : greeting ? 'wink' : 'neutral'
  const gaze = pose === 'fly' ? { x: .34, y: .16 } : pose === 'catch' ? { x: .32, y: -.1 } : null
  return <div className="fm-home-hero" data-pose={pose}>
    <HeroCape />
    <EyeTracker size={HERO_SIZE} shape="Ball" eyes="Slant" eyeScale={1.6}
      follow={26} bounce={24} interactive={false} within="#app" expression={expression} gazeTarget={gaze} />
    <HeroCape front />
    <svg className="fm-hero-gloves" viewBox="0 0 72 72" aria-hidden="true">
      <path d="M7 49Q-1 45-3 51C-6 59 5 65 11 60Q15 57 11 52Q12 49 7 49Z" />
      <path d="M7 49Q3 55 10 54M-1 54l-1 3M2 56l-1 3" fill="none" />
      <g className="fm-hero-reach">
        <path d="M66 55Q79 62 89 51" strokeWidth="6" fill="none" />
        <path d="M80 51Q76 42 81 41Q84 41 86 46L99 44Q105 43 103 48Q103 53 94 56Q85 59 80 51Z" />
        <path d="M102 49l-6 2m5-6-6 2" fill="none" />
      </g>
    </svg>
    {pose !== 'fly' && <span className="fm-hero-logo" aria-hidden="true">
      <img src={BRAND_MARK} draggable={false} alt="" />
      {pose === 'land' && <svg viewBox="0 0 24 24">
        <path d="M10 0Q10 10 19 11Q10 12 10 22Q9 12 0 11Q9 10 10 0M20 0l1 3 3 1-3 1-1 3-1-3-3-1 3-1Z" />
      </svg>}
    </span>}
    {controls && <HintTooltip label={controls.label} side="top">
      <Button className="fm-hero-call" variant="ghost" size="icon" aria-label={controls.label}
        disabled={controls.disabled} onClick={controls.onSummon}
        onPointerEnter={() => greet(true)} onPointerLeave={() => greet(false)} />
    </HintTooltip>}
  </div>
}

function center(rect: DOMRect) {
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
}

function RescueFlight({ dock, source }: FlightProps) {
  const robot = useRef<HTMLDivElement>(null)
  const logo = useRef<HTMLImageElement>(null)
  const [caught, catchMark] = useState(false)
  useLayoutEffect(() => {
    const start = performance.now()
    let frame = 0
    let held = false
    function draw(now: number) {
      if (!source.current || !robot.current || !logo.current || !dock.node.isConnected) return
      const t = (now - start) / RESCUE_MS.flight
      const from = center(source.current.getBoundingClientRect())
      const to = center(dock.node.getBoundingClientRect())
      const stamp = dock.stamp.getBoundingClientRect()
      const diameter = robot.current.offsetWidth
      const pose = rescueFrame(t, from, to, { x: stamp.right, y: to.y }, diameter)
      const { x, y, scale, turn, mark } = pose
      robot.current.style.transform = `translate3d(${x}px,${y}px,0) rotate(${turn}deg) scale(${scale * HERO_SIZE / diameter})`
      if (!held && pose.caught) {
        held = true
        catchMark(true)
      }
      if (!held) logo.current.style.transform = `translate3d(${mark.x}px,${mark.y}px,0) rotate(${mark.turn}deg) scale(${mark.scale * scale})`
      if (t < 1) frame = requestAnimationFrame(draw)
    }
    draw(start)
    return () => cancelAnimationFrame(frame)
  }, [source, dock])
  return createPortal(<div className="fm-rescue-flight" aria-hidden="true">
    <div className="fm-rescue-flyer" ref={robot}><Hero pose={caught ? 'catch' : 'fly'} /></div>
    <img ref={logo} className="fm-rescue-mark" src={BRAND_MARK} hidden={caught} alt="" />
  </div>, document.body)
}

export function HomeRescue({ dock, source, ...controls }: FlightProps & HomeProps) {
  if (dock.rescue === 'flight') return <RescueFlight dock={dock} source={source} />
  if (dock.rescue === 'wipe' || dock.rescue === 'notice') return null
  return createPortal(<div className="fm-rescue-seat">
    {dock.rescue === 'resident'
      ? <div className="fm-home-hero" data-pose="rest"><RobotArrivalAvatar kind="home" {...controls} /></div>
      : <Hero pose={dock.rescue} controls={controls} />}
  </div>, dock.node)
}
