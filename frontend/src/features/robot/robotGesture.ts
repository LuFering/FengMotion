/** 位移用饱和曲线收住，尤其限制下方距离，避免压住欢迎语。 */
export function pullOffset(dx: number, dy: number) {
  const vertical = dy > 0 ? 10 : 28
  return {
    x: 42 * Math.tanh(dx / 80),
    y: vertical * Math.tanh(dy / (vertical * 2)),
    turn: 18 * Math.tanh(dx / 82),
  }
}

export const TAP_FACES = ['bashful', 'starry', 'delighted', 'wink'] as const
export const HOLD_MS = 520
export const DRAG_PX = 6

export function releaseFace(distance: number, held: boolean) {
  if (distance >= 84) return 'dizzy'
  if (distance >= DRAG_PX) return 'delighted'
  return held ? 'hearts' : null
}
