export const BRAND_MARK = './assets/brand/fengmotion-mark.png'
export const RESCUE_MS = { wipe: 760, notice: 680, flight: 1160, land: 860, hold: 2000, stow: 680 } as const
export type RescuePhase = keyof typeof RESCUE_MS | 'resident'
export const nextRescue = { wipe: 'notice', notice: 'flight', flight: 'land', land: 'hold', hold: 'stow', stow: 'resident' } as const
export const CATCH = .64
export const HERO_SIZE = 72
export const HAND = { x: 58, y: -8 }

type Point = { x: number; y: number }
const unit = (t: number) => Math.max(0, Math.min(1, t))
const mix = (a: number, b: number, t: number) => a + (b - a) * t

/** 前半程俯冲接住从字标末端飞回的三角，后半程提起手臂、越过弧顶落地。 */
export function rescueFrame(progress: number, from: Point, to: Point, lost: Point, diameter: number) {
  const t = unit(progress)
  const dive = Math.min(1, t / CATCH)
  const land = unit((t - CATCH) / (1 - CATCH))
  const lift = Math.min(64, Math.max(12, (to.y - from.y) * .36))
  const x = mix(from.x, to.x - 50, 1 - (1 - dive) ** 2) + 50 * land - 32 * Math.sin(Math.PI * dive)
  const y = mix(from.y, to.y - lift, dive * (.72 + .28 * dive)) + lift * land ** 2 - 22 * Math.sin(Math.PI * land)
  const turn = -15 * Math.sin(Math.PI * dive) + 11 * Math.sin(Math.PI * land)
  const size = mix(30, diameter, 1 - (1 - dive) ** 3)
  const scale = size / HERO_SIZE
  const grab = unit((t - .23) / (CATCH - .23))
  const handX = x + HAND.x * scale
  const handY = y + HAND.y * scale
  const arc = Math.sin(grab * Math.PI)
  const mark = {
    x: mix(lost.x, handX, grab) + 24 * arc,
    y: mix(lost.y, handY, grab) - 72 * arc,
    scale: Math.min(1, grab * 4) * (1 + arc * .18),
    turn: -210 * (1 - grab),
  }
  return { x, y, scale, turn, mark, caught: t >= CATCH }
}
