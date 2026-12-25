import type { PlacementRect } from './annotationPlacement'

function isFiniteRect(rect: PlacementRect): boolean {
  return (
    Number.isFinite(rect.left) &&
    Number.isFinite(rect.top) &&
    Number.isFinite(rect.right) &&
    Number.isFinite(rect.bottom)
  )
}

/**
 * 计算时间线片段或时间段在滚动视口内的可见交集矩形，用于对齐就地悬浮批注工具。
 * 任一坐标非有限值、完全被视口裁切或可见区域面积为零时返回 null。
 */
export function visibleTimelineAnchor(
  target: PlacementRect,
  viewport: PlacementRect,
): PlacementRect | null {
  if (!isFiniteRect(target) || !isFiniteRect(viewport)) {
    return null
  }
  const left = Math.max(target.left, viewport.left)
  const right = Math.min(target.right, viewport.right)
  const top = Math.max(target.top, viewport.top)
  const bottom = Math.min(target.bottom, viewport.bottom)
  if (right <= left || bottom <= top) {
    return null
  }
  return { left, top, right, bottom }
}
