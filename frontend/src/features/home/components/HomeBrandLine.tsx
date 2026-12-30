import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { BRAND_MARK, RESCUE_MS, nextRescue, type RescuePhase } from '@/features/robot/homeRescueModel'
import { attachRobotDock } from '@/features/robot/useRobotDock'
import { useReducedMotion } from '@/shared/hooks/useReducedMotion'
import { Button } from '@/shared/ui/button'

// 彩蛋只属于当前首页。离开时释放落点和计时器，下一次进入从原字标开始。
export function HomeBrandLine() {
  const reduced = useReducedMotion()
  const row = useRef<HTMLDivElement>(null)
  const stamp = useRef<HTMLDivElement>(null)
  const mark = useRef<HTMLButtonElement>(null)
  const [phase, move] = useState<'ready' | RescuePhase>('ready')
  if (reduced && phase !== 'ready' && phase !== 'resident' && phase !== 'hold') {
    move(phase === 'stow' ? 'resident' : 'hold')
  }
  useLayoutEffect(() => {
    if (phase === 'ready' || !row.current || !stamp.current || !mark.current) return
    return attachRobotDock({ kind: 'hero', rescue: phase, node: row.current, stamp: stamp.current, mark: mark.current })
  }, [phase])
  useEffect(() => {
    if (phase === 'ready' || phase === 'resident') return
    const settle = () => { if (document.hidden) move('resident') }
    const timer = window.setTimeout(() => move(nextRescue[phase]), RESCUE_MS[phase])
    document.addEventListener('visibilitychange', settle)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', settle)
    }
  }, [phase])
  return <div ref={row} className="hf-brandline" data-rescue={phase}
    style={{ '--wipe-time': RESCUE_MS.wipe + 'ms', '--stow-time': RESCUE_MS.stow + 'ms' } as CSSProperties}>
    <div className="hf-brandstamp" ref={stamp} inert={phase !== 'ready'}>
      <Button ref={mark} className="hf-brand-trigger" variant="ghost" size="icon" aria-label="FengMotion 标志"
        onClick={() => {
          if (phase !== 'ready') return
          move(reduced ? 'hold' : 'wipe')
        }}>
        <img src={BRAND_MARK} draggable={false} alt="" />
      </Button>
      <div className="hf-wordmark">
        <span className="hf-brandname">FengMotion</span>
        <span className="hf-brandsep" aria-hidden="true">|</span>
        <span className="hf-brandstart">开始创作</span>
      </div>
    </div>
  </div>
}
