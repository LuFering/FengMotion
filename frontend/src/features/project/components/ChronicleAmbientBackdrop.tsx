import { useEffect, useRef } from 'react'
import { useReducedMotion } from '@/shared/hooks/useReducedMotion'
import { getLocalTimePhase, getWindowLight, getLocalTimeZone } from '../model/localTimePhase'
import type { WindowScene } from '../model/windowScene'
import { prepareBambooGlow, prepareBlossomPetals, prepareRain, prepareSnow, prepareWaterCaustics } from './scenery'
import { prepareWindowLight } from './windowLight'

const HAS_GLASS_LAYER: Record<WindowScene, boolean> = {
  mist: false,
  leaves: false,
  bamboo: true,
  water: true,
  blossom: true,
  snow: true,
  rain: true,
  moon: false,
}

export function ChronicleAmbientBackdrop({ now, scene }: { now: Date; scene: WindowScene }) {
  const leaves = useRef<HTMLCanvasElement>(null)
  const glass = useRef<HTMLCanvasElement>(null)
  const elapsed = useRef(0)
  const reduced = useReducedMotion()
  const light = getWindowLight(now)
  const lamps = scene === 'rain' || scene === 'bamboo' ? light.lamps : 0
  const snowfall = scene === 'snow' || scene === 'blossom' ? light.night + light.twilight * 0.3 : 0
  const waterDir = scene === 'water' ? light.direction : 0
  const waterNight = scene === 'water' ? light.night : 0
  const waterTwilight = scene === 'water' ? light.twilight : 0

  useEffect(() => {
    const ctx = leaves.current?.getContext('2d')
    if (!ctx) return
    let frame = 0
    let last = 0
    let paint: (time: number) => void
    const tick = (at: number) => {
      if (at - last >= 1000 / 30 - 1) {
        if (last) elapsed.current += Math.min(at - last, 100) / 1000
        last = at
        paint(elapsed.current)
      }
      frame = requestAnimationFrame(tick)
    }
    const sync = () => {
      cancelAnimationFrame(frame)
      last = 0
      if (document.hidden || !ctx.canvas.clientWidth || !ctx.canvas.clientHeight) return
      const branches = prepareWindowLight(ctx, scene)
      const pane = glass.current?.getContext('2d')
      const outside = pane && (
        scene === 'rain' ? prepareRain(pane, lamps)
          : scene === 'snow' ? prepareSnow(pane, snowfall)
            : scene === 'bamboo' ? prepareBambooGlow(pane, lamps)
              : scene === 'water' ? prepareWaterCaustics(pane, waterDir, waterNight, waterTwilight)
                : scene === 'blossom' ? prepareBlossomPetals(pane, snowfall)
                  : null
      )
      paint = time => {
        branches(time)
        outside?.(time)
      }
      paint(elapsed.current)
      if (!reduced) frame = requestAnimationFrame(tick)
    }

    const size = new ResizeObserver(sync)
    size.observe(ctx.canvas)
    const theme = new MutationObserver(sync)
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    document.addEventListener('visibilitychange', sync)
    return () => {
      cancelAnimationFrame(frame)
      size.disconnect()
      theme.disconnect()
      document.removeEventListener('visibilitychange', sync)
    }
  }, [scene, reduced, lamps, snowfall, waterDir, waterNight, waterTwilight])

  return (
    <div className="pj-ambient-sticky" aria-hidden="true">
      <div className="pj-ambient" data-scene={scene} data-time-phase={getLocalTimePhase(now)}
        data-local-time-zone={getLocalTimeZone()} data-still={reduced || undefined}
        style={{
          '--pj-direction': light.direction,
          '--pj-night': light.night,
          '--pj-twilight': light.twilight,
          '--pj-stretch': light.stretch,
          '--pj-fog': light.fog,
          '--pj-moon': light.moon,
        } as React.CSSProperties}>
        {scene === 'moon' && <div className="pj-full-moon" />}
        {scene === 'mist' && <div className="pj-mist-ridges" />}
        {scene === 'bamboo' && <div className="pj-lattice" />}
        <canvas ref={leaves} className="pj-leaf-shadow" />
        {(scene === 'mist' || scene === 'moon') && <div className="pj-cloudbank" />}
        {HAS_GLASS_LAYER[scene] && <canvas ref={glass} className="pj-precipitation" />}
      </div>
    </div>
  )
}
