export interface PlacementRect {
  left: number
  top: number
  right: number
  bottom: number
}

export interface PlacementSize {
  width: number
  height: number
}

export type AnnotationBarSide = 'above' | 'below'

export interface AnnotationBarPlacement {
  left: number
  top: number
  side: AnnotationBarSide
}

export const ANNOTATION_BAR_GAP = 12
export const ANNOTATION_BAR_VIEWPORT_MARGIN = 10

interface AxisRange {
  min: number
  max: number
  fits: boolean
}

interface VerticalCandidate {
  top: number
  side: AnnotationBarSide
  overlap: number
  inStage: boolean
  displacement: number
}

function finite(value: number, fallback = 0): number {
  return Number.isFinite(value) ? value : fallback
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

function normalizeRect(rect: PlacementRect): PlacementRect {
  const left = finite(rect.left)
  const right = finite(rect.right)
  const top = finite(rect.top)
  const bottom = finite(rect.bottom)
  return {
    left: Math.min(left, right),
    right: Math.max(left, right),
    top: Math.min(top, bottom),
    bottom: Math.max(top, bottom),
  }
}

function viewportAxisRange(viewportSpan: number, barSpan: number, margin: number): AxisRange {
  if (viewportSpan < barSpan) {
    return { min: 0, max: 0, fits: false }
  }
  if (viewportSpan >= barSpan + margin * 2) {
    return { min: margin, max: viewportSpan - margin - barSpan, fits: true }
  }
  const pad = (viewportSpan - barSpan) / 2
  return { min: pad, max: pad, fits: true }
}

function stageAxisRange(
  stageStart: number,
  stageEnd: number,
  viewportRange: AxisRange,
  barSpan: number,
): AxisRange | null {
  if (!viewportRange.fits) return null
  const minEdge = Math.max(stageStart, viewportRange.min)
  const maxEdge = Math.min(stageEnd, viewportRange.max + barSpan)
  if (maxEdge - minEdge < barSpan) return null
  return { min: minEdge, max: maxEdge - barSpan, fits: true }
}

function pickExactVertical(
  anchor: PlacementRect,
  barH: number,
  range: AxisRange,
  gap: number,
): { top: number; side: AnnotationBarSide } | null {
  const belowTop = anchor.bottom + gap
  if (belowTop >= range.min && belowTop <= range.max) {
    return { top: belowTop, side: 'below' }
  }
  const aboveTop = anchor.top - gap - barH
  if (aboveTop >= range.min && aboveTop <= range.max) {
    return { top: aboveTop, side: 'above' }
  }
  return null
}

function pickTightNonOverlappingVertical(
  anchor: PlacementRect,
  barH: number,
  range: AxisRange,
  gap: number,
): { top: number; side: AnnotationBarSide } | null {
  const belowLow = Math.max(range.min, anchor.bottom)
  const belowHigh = Math.min(range.max, anchor.bottom + gap)
  const belowTop = belowLow <= belowHigh ? belowHigh : null
  const belowGap = belowTop === null ? -1 : belowTop - anchor.bottom

  const aboveLow = Math.max(range.min, anchor.top - gap - barH)
  const aboveHigh = Math.min(range.max, anchor.top - barH)
  const aboveTop = aboveLow <= aboveHigh ? aboveLow : null
  const aboveGap = aboveTop === null ? -1 : anchor.top - (aboveTop + barH)

  if (belowTop !== null && (aboveTop === null || belowGap >= aboveGap)) {
    return { top: belowTop, side: 'below' }
  }
  if (aboveTop !== null) {
    return { top: aboveTop, side: 'above' }
  }
  return null
}

function verticalOverlap(barTop: number, barH: number, anchor: PlacementRect): number {
  return Math.max(0, Math.min(barTop + barH, anchor.bottom) - Math.max(barTop, anchor.top))
}

function isBetterCandidate(next: VerticalCandidate, best: VerticalCandidate): boolean {
  if (next.overlap !== best.overlap) return next.overlap < best.overlap
  if (next.inStage !== best.inStage) return next.inStage
  if (next.displacement !== best.displacement) return next.displacement < best.displacement
  return next.side === 'below' && best.side === 'above'
}

function pickFallbackVertical(
  anchor: PlacementRect,
  barH: number,
  viewportRange: AxisRange,
  stageRange: AxisRange | null,
  gap: number,
): { top: number; side: AnnotationBarSide } {
  const belowDesired = anchor.bottom + gap
  const aboveDesired = anchor.top - gap - barH

  const makeCandidate = (
    desiredTop: number,
    side: AnnotationBarSide,
    range: AxisRange,
    inStage: boolean,
  ): VerticalCandidate => {
    const top = clamp(desiredTop, range.min, range.max)
    return {
      top,
      side,
      overlap: verticalOverlap(top, barH, anchor),
      inStage,
      displacement: Math.abs(top - desiredTop),
    }
  }

  const candidates: VerticalCandidate[] = [
    makeCandidate(belowDesired, 'below', viewportRange, false),
    makeCandidate(aboveDesired, 'above', viewportRange, false),
  ]
  if (stageRange) {
    candidates.push(
      makeCandidate(belowDesired, 'below', stageRange, true),
      makeCandidate(aboveDesired, 'above', stageRange, true),
    )
  }

  let best = candidates[0]
  for (let i = 1; i < candidates.length; i += 1) {
    if (isBetterCandidate(candidates[i], best)) {
      best = candidates[i]
    }
  }
  return { top: best.top, side: best.side }
}

/**
 * 计算画面批注悬浮长条的视口像素定位。
 * 默认在选中目标正下方留 12px，放不下时优先上方；
 * 尽量约束在舞台内以免跨到右侧对话区或底部时间线，舞台放不下时退回视口内并保留 10px 边距，
 * 优先不遮挡选中目标，并对小窗、点选和大选区保持安全。
 */
export function placeAnnotationBar(
  anchor: PlacementRect,
  size: PlacementSize,
  viewport: PlacementSize,
  stage?: PlacementRect,
): AnnotationBarPlacement {
  const safeAnchor = normalizeRect(anchor)
  const barW = Math.max(0, finite(size.width))
  const barH = Math.max(0, finite(size.height))
  const vpW = Math.max(0, finite(viewport.width))
  const vpH = Math.max(0, finite(viewport.height))

  const hasValidStage =
    stage !== undefined &&
    Number.isFinite(stage.left) &&
    Number.isFinite(stage.top) &&
    Number.isFinite(stage.right) &&
    Number.isFinite(stage.bottom) &&
    Math.abs(stage.right - stage.left) > 0 &&
    Math.abs(stage.bottom - stage.top) > 0
  const safeStage = hasValidStage ? normalizeRect(stage) : null

  const vpX = viewportAxisRange(vpW, barW, ANNOTATION_BAR_VIEWPORT_MARGIN)
  const vpY = viewportAxisRange(vpH, barH, ANNOTATION_BAR_VIEWPORT_MARGIN)

  const stageX = safeStage ? stageAxisRange(safeStage.left, safeStage.right, vpX, barW) : null
  const stageY = safeStage ? stageAxisRange(safeStage.top, safeStage.bottom, vpY, barH) : null

  const idealLeft = (safeAnchor.left + safeAnchor.right) / 2 - barW / 2
  const activeX = stageX ?? vpX
  const left = clamp(idealLeft, activeX.min, activeX.max)

  let vertical: { top: number; side: AnnotationBarSide } | null = null
  if (stageY) {
    vertical =
      pickExactVertical(safeAnchor, barH, stageY, ANNOTATION_BAR_GAP) ??
      pickTightNonOverlappingVertical(safeAnchor, barH, stageY, ANNOTATION_BAR_GAP)
  }
  if (!vertical && vpY.fits) {
    vertical =
      pickExactVertical(safeAnchor, barH, vpY, ANNOTATION_BAR_GAP) ??
      pickTightNonOverlappingVertical(safeAnchor, barH, vpY, ANNOTATION_BAR_GAP)
  }
  if (!vertical) {
    vertical = pickFallbackVertical(safeAnchor, barH, vpY, stageY, ANNOTATION_BAR_GAP)
  }

  return { left, top: vertical.top, side: vertical.side }
}
