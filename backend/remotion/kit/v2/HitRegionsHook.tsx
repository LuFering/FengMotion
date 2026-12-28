import { useLayoutEffect, type RefObject } from 'react'
import { clearHitRegions, registerHitRegions, type HitRegion, type HitSpace } from './hitRegions'

/** React Hook：在绘制完成后同步注册当前帧命中框，组件卸载时自动清理。 */
export function useHitRegions(
  hostRef: RefObject<Element | null>,
  frame: number | undefined,
  regions: readonly HitRegion[],
  space?: HitSpace,
): void {
  useLayoutEffect(() => {
    const host = hostRef.current
    if (!host) return
    registerHitRegions(host, frame, regions, space)
    return () => {
      clearHitRegions(host)
    }
  }, [hostRef, frame, regions, space])
}
