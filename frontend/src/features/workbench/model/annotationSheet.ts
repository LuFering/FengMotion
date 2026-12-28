/**
 * 多目标画面批注的离屏截图拼图（供上传给创作作业，非界面组件）。
 *
 * 将 1–8 张 JPEG/PNG data URL 原帧（源图可能已按比例缩小）等比完整拼合为单张紧凑 JPEG：
 * - 按 `frameWidth × frameHeight` 原像素坐标把 `region` 映射到各帧画面，绘制高对比双层描边；
 * - 描边优先向外扩张并裁切在各自画面内，不遮挡目标内部也不跨入邻格；
 * - 每格顶部独立设置图外栏标明 `[序号]`（序号 1–8，可不连续），绝不覆盖画面与目标；
 * - 自动在候选中挑选高清晰度且紧凑的网格排布，确保输出最长边 ≤ 1600、data URL 长度 < 5,000,000。
 */

export interface AnnotationSheetRegion {
  x: number
  y: number
  width: number
  height: number
}

export interface AnnotationSheetFrame {
  index: number
  image: string
  frameWidth: number
  frameHeight: number
  region: AnnotationSheetRegion
}

export interface AnnotationSheetRect {
  x: number
  y: number
  width: number
  height: number
}

export interface AnnotationSheetTileLayout {
  index: number
  cardRect: AnnotationSheetRect
  headerRect: AnnotationSheetRect
  imageRect: AnnotationSheetRect
  regionRect: AnnotationSheetRect
  strokeRect: AnnotationSheetRect
  outerLineWidth: number
  innerLineWidth: number
}

export interface AnnotationSheetLayout {
  width: number
  height: number
  columns: number
  rows: number
  tiles: AnnotationSheetTileLayout[]
}

export interface DecodedFrameInput {
  index: number
  frameWidth: number
  frameHeight: number
  naturalWidth: number
  naturalHeight: number
  region: AnnotationSheetRegion
}

interface DecodedImage {
  source: HTMLImageElement
  width: number
  height: number
}

export const ANNOTATION_SHEET_MAX_FRAMES = 8
export const ANNOTATION_SHEET_MAX_SIDE = 1600
export const ANNOTATION_SHEET_MAX_DATA_URL_LENGTH = 5_000_000

const MIN_INDEX = 1
const MAX_INDEX = 8
const OUTER_PADDING = 12
const TILE_GAP = 12
const HEADER_HEIGHT = 28
const MIN_TILE_WIDTH = 72
const JPEG_DATA_URL_PREFIX = 'data:image/jpeg;base64,'
const SUPPORTED_DATA_URL_RE = /^data:image\/(?:jpeg|png);base64,([A-Za-z0-9+/=\r\n\t ]+)$/i

const QUALITY_STEPS = [0.86, 0.78, 0.7, 0.6, 0.5, 0.4] as const
const FALLBACK_MAX_SIDES = [1600, 1280, 960, 720, 480] as const

const SHEET_BG = '#111318'
const CARD_BG = '#090B0F'
const CARD_BORDER = '#333C4D'
const HEADER_BG = '#1A1F29'
const HEADER_DIVIDER = '#333C4D'
const BADGE_BG = '#FFE033'
const BADGE_FG = '#0B0D12'
const STROKE_OUTER = '#0B0D12'
const STROKE_INNER = '#FFE033'

function isFinitePositive(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

/** 校验全部输入帧与区域边界；任一异常立即抛出简明中文错误，不静默修复。 */
export function validateAnnotationSheetFrames(frames: unknown): AnnotationSheetFrame[] {
  if (!Array.isArray(frames) || frames.length === 0) {
    throw new Error('至少需要 1 张有效批注截图')
  }
  if (frames.length > ANNOTATION_SHEET_MAX_FRAMES) {
    throw new Error(`最多支持拼合 ${ANNOTATION_SHEET_MAX_FRAMES} 张批注截图`)
  }

  const seenIndexes = new Set<number>()
  const validated: AnnotationSheetFrame[] = []

  for (const raw of frames) {
    if (!raw || typeof raw !== 'object') {
      throw new Error('批注截图数据格式无效')
    }
    const frame = raw as Partial<AnnotationSheetFrame>
    if (
      typeof frame.index !== 'number' ||
      !Number.isInteger(frame.index) ||
      frame.index < MIN_INDEX ||
      frame.index > MAX_INDEX
    ) {
      throw new Error(`批注序号须为 ${MIN_INDEX}–${MAX_INDEX} 的整数`)
    }
    if (seenIndexes.has(frame.index)) {
      throw new Error(`存在重复的批注序号 [${frame.index}]`)
    }
    seenIndexes.add(frame.index)

    if (typeof frame.image !== 'string') {
      throw new Error(`批注 [${frame.index}] 缺少有效的 JPEG/PNG 截图`)
    }
    const trimmedImage = frame.image.trim()
    const match = SUPPORTED_DATA_URL_RE.exec(trimmedImage)
    if (!match || match[1].replace(/\s+/g, '').length === 0) {
      throw new Error(`批注 [${frame.index}] 缺少有效的 JPEG/PNG 截图`)
    }

    if (!isFinitePositive(frame.frameWidth) || !isFinitePositive(frame.frameHeight)) {
      throw new Error(`批注 [${frame.index}] 的原帧尺寸无效`)
    }

    const region = frame.region
    if (
      !region ||
      typeof region !== 'object' ||
      !isFiniteNumber(region.x) ||
      !isFiniteNumber(region.y) ||
      !isFinitePositive(region.width) ||
      !isFinitePositive(region.height)
    ) {
      throw new Error(`批注 [${frame.index}] 的框选区域无效`)
    }

    if (
      region.x < 0 ||
      region.y < 0 ||
      region.x + region.width > frame.frameWidth ||
      region.y + region.height > frame.frameHeight
    ) {
      throw new Error(`批注 [${frame.index}] 的框选区域超出原帧范围`)
    }

    validated.push({
      index: frame.index,
      image: trimmedImage,
      frameWidth: frame.frameWidth,
      frameHeight: frame.frameHeight,
      region: {
        x: region.x,
        y: region.y,
        width: region.width,
        height: region.height,
      },
    })
  }

  return validated
}

/** 计算描边矩形：优先贴着目标外侧画框不遮目标，同时夹在画面边界内确保四边完整可见。 */
export function computeRegionStrokeRect(
  imageRect: AnnotationSheetRect,
  regionRect: AnnotationSheetRect,
  outerLineWidth: number,
): AnnotationSheetRect {
  const half = outerLineWidth / 2
  const minX = imageRect.x + half
  const maxX = imageRect.x + imageRect.width - half
  const minY = imageRect.y + half
  const maxY = imageRect.y + imageRect.height - half

  const minVisibleSpan = outerLineWidth + 4

  const spanAxis = (start: number, length: number, lo: number, hi: number): [number, number] => {
    if (hi <= lo) {
      const mid = (lo + hi) / 2
      return [mid, 0]
    }
    let a = start - half
    let b = start + length + half
    if (b - a < minVisibleSpan) {
      const center = start + length / 2
      a = center - minVisibleSpan / 2
      b = center + minVisibleSpan / 2
    }
    a = Math.min(Math.max(a, lo), hi)
    b = Math.min(Math.max(b, lo), hi)
    if (b - a < minVisibleSpan) {
      const span = Math.min(minVisibleSpan, hi - lo)
      if (a <= lo) {
        a = lo
        b = lo + span
      } else if (b >= hi) {
        b = hi
        a = hi - span
      } else {
        const mid = (a + b) / 2
        a = Math.max(lo, mid - span / 2)
        b = Math.min(hi, a + span)
        a = Math.max(lo, b - span)
      }
    }
    return [a, Math.max(0, b - a)]
  }

  const [x, width] = spanAxis(regionRect.x, regionRect.width, minX, maxX)
  const [y, height] = spanAxis(regionRect.y, regionRect.height, minY, maxY)
  return { x, y, width, height }
}

interface CandidateGrid {
  columns: number
  rows: number
  rowGroups: DecodedFrameInput[][]
  imageHeight: number
  rowImageWidths: number[][]
  sheetWidth: number
  sheetHeight: number
  score: number
}

function solveRowMaxHeight(row: DecodedFrameInput[], availableWidth: number): number | null {
  if (availableWidth < row.length * MIN_TILE_WIDTH) return null
  let lo = 0
  let hi = availableWidth * 4 + 1
  for (let iter = 0; iter < 42; iter++) {
    const mid = (lo + hi) / 2
    let total = 0
    for (const item of row) {
      total += Math.max(MIN_TILE_WIDTH, mid * (item.frameWidth / item.frameHeight))
    }
    if (total <= availableWidth) {
      lo = mid
    } else {
      hi = mid
    }
  }
  return lo
}

function evaluateCandidateGrid(
  items: DecodedFrameInput[],
  columns: number,
  maxSide: number,
): CandidateGrid | null {
  const rowGroups: DecodedFrameInput[][] = []
  for (let i = 0; i < items.length; i += columns) {
    rowGroups.push(items.slice(i, i + columns))
  }
  const rows = rowGroups.length
  const availableTotalHeight = maxSide - OUTER_PADDING * 2 - rows * HEADER_HEIGHT - (rows - 1) * TILE_GAP
  const hMaxHeight = availableTotalHeight / rows
  if (hMaxHeight < 1) return null

  let hMaxWidth = Number.POSITIVE_INFINITY
  for (const row of rowGroups) {
    const availableRowWidth = maxSide - OUTER_PADDING * 2 - (row.length - 1) * TILE_GAP
    const rowMaxH = solveRowMaxHeight(row, availableRowWidth)
    if (rowMaxH === null) return null
    hMaxWidth = Math.min(hMaxWidth, rowMaxH)
  }

  let hNatural = 1
  for (const item of items) {
    const ar = item.frameWidth / item.frameHeight
    const itemNaturalH = Math.max(item.naturalHeight, item.naturalWidth / ar)
    if (itemNaturalH > hNatural) hNatural = itemNaturalH
  }

  let imageHeight = Math.max(1, Math.floor(Math.min(hMaxHeight, hMaxWidth, hNatural)))
  const computeWidths = (h: number): { rowWidths: number[][]; sheetWidth: number; imageArea: number } => {
    const rowWidths: number[][] = []
    let maxRowWidth = 0
    let imageArea = 0
    for (const row of rowGroups) {
      const widths: number[] = []
      let rowTotal = (row.length - 1) * TILE_GAP
      const maxSingleRowWidth = maxSide - OUTER_PADDING * 2 - (row.length - 1) * TILE_GAP
      for (const item of row) {
        const ar = item.frameWidth / item.frameHeight
        const rawW = Math.max(1, Math.round(h * ar))
        const clampedW = row.length === 1 && h === 1 ? Math.min(rawW, maxSingleRowWidth) : rawW
        widths.push(clampedW)
        rowTotal += Math.max(MIN_TILE_WIDTH, clampedW)
        imageArea += clampedW * h
      }
      rowWidths.push(widths)
      if (rowTotal > maxRowWidth) maxRowWidth = rowTotal
    }
    return { rowWidths, sheetWidth: maxRowWidth + OUTER_PADDING * 2, imageArea }
  }

  let measured = computeWidths(imageHeight)
  while (measured.sheetWidth > maxSide && imageHeight > 1) {
    imageHeight -= 1
    measured = computeWidths(imageHeight)
  }
  if (measured.sheetWidth > maxSide) return null

  const sheetHeight = OUTER_PADDING * 2 + rows * (HEADER_HEIGHT + imageHeight) + (rows - 1) * TILE_GAP
  if (sheetHeight > maxSide) return null

  const fillRatio = measured.imageArea / (measured.sheetWidth * sheetHeight)
  const score = measured.imageArea * fillRatio

  return {
    columns,
    rows,
    rowGroups,
    imageHeight,
    rowImageWidths: measured.rowWidths,
    sheetWidth: measured.sheetWidth,
    sheetHeight,
    score,
  }
}

/** 规划拼图布局：等比完整展示每帧，图外栏放 `[序号]`，在 `maxSide` 内兼顾清晰度与紧凑度。 */
export function planAnnotationSheetLayout(
  items: DecodedFrameInput[],
  maxSide = ANNOTATION_SHEET_MAX_SIDE,
): AnnotationSheetLayout {
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error('至少需要 1 张有效批注截图')
  }
  if (items.length > ANNOTATION_SHEET_MAX_FRAMES) {
    throw new Error(`最多支持拼合 ${ANNOTATION_SHEET_MAX_FRAMES} 张批注截图`)
  }
  if (!isFinitePositive(maxSide)) {
    throw new Error('拼图最大边长无效')
  }

  let best: CandidateGrid | null = null
  for (let cols = 1; cols <= items.length; cols++) {
    const candidate = evaluateCandidateGrid(items, cols, maxSide)
    if (!candidate) continue
    if (!best || candidate.score > best.score) {
      best = candidate
    }
  }

  if (!best) {
    throw new Error('无法在限定尺寸内排布批注截图')
  }

  const tiles: AnnotationSheetTileLayout[] = []
  let curY = OUTER_PADDING

  for (let r = 0; r < best.rowGroups.length; r++) {
    const row = best.rowGroups[r]
    const widths = best.rowImageWidths[r]
    let curX = OUTER_PADDING
    const cardHeight = HEADER_HEIGHT + best.imageHeight

    for (let c = 0; c < row.length; c++) {
      const item = row[c]
      const imageWidth = widths[c]
      const cardWidth = Math.max(MIN_TILE_WIDTH, imageWidth)
      const imageX = curX + Math.floor((cardWidth - imageWidth) / 2)
      const imageY = curY + HEADER_HEIGHT

      const cardRect: AnnotationSheetRect = {
        x: curX,
        y: curY,
        width: cardWidth,
        height: cardHeight,
      }
      const headerRect: AnnotationSheetRect = {
        x: curX,
        y: curY,
        width: cardWidth,
        height: HEADER_HEIGHT,
      }
      const imageRect: AnnotationSheetRect = {
        x: imageX,
        y: imageY,
        width: imageWidth,
        height: best.imageHeight,
      }

      const scaleX = imageRect.width / item.frameWidth
      const scaleY = imageRect.height / item.frameHeight
      const regionRect: AnnotationSheetRect = {
        x: imageRect.x + item.region.x * scaleX,
        y: imageRect.y + item.region.y * scaleY,
        width: item.region.width * scaleX,
        height: item.region.height * scaleY,
      }

      const minDim = Math.min(imageRect.width, imageRect.height)
      const baseInner = minDim >= 600 ? 3 : 2.5
      const innerLineWidth = Math.min(baseInner, Math.max(1, minDim / 4))
      const outerLineWidth = Math.min(innerLineWidth + 3, Math.max(2, minDim / 2))
      const strokeRect = computeRegionStrokeRect(imageRect, regionRect, outerLineWidth)

      tiles.push({
        index: item.index,
        cardRect,
        headerRect,
        imageRect,
        regionRect,
        strokeRect,
        outerLineWidth,
        innerLineWidth,
      })

      curX += cardWidth + TILE_GAP
    }

    curY += cardHeight + TILE_GAP
  }

  return {
    width: best.sheetWidth,
    height: best.sheetHeight,
    columns: best.columns,
    rows: best.rows,
    tiles,
  }
}

function decodeDataUrl(dataUrl: string, index: number): Promise<DecodedImage> {
  if (typeof Image !== 'function') {
    return Promise.reject(new Error('当前环境不支持图片解码'))
  }
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.decoding = 'async'
    let settled = false
    const fail = () => {
      if (settled) return
      settled = true
      reject(new Error(`批注 [${index}] 的截图解码失败`))
    }
    const succeed = () => {
      if (settled) return
      const width = img.naturalWidth || img.width
      const height = img.naturalHeight || img.height
      if (!(width > 0) || !(height > 0)) {
        fail()
        return
      }
      settled = true
      resolve({ source: img, width, height })
    }
    img.onload = () => {
      if (typeof img.decode === 'function') {
        img.decode().then(succeed, fail)
      } else {
        succeed()
      }
    }
    img.onerror = fail
    img.src = dataUrl
  })
}

function fillRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.min(radius, width / 2, height / 2)
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.lineTo(x + width - r, y)
  ctx.arcTo(x + width, y, x + width, y + r, r)
  ctx.lineTo(x + width, y + height - r)
  ctx.arcTo(x + width, y + height, x + width - r, y + height, r)
  ctx.lineTo(x + r, y + height)
  ctx.arcTo(x, y + height, x, y + height - r, r)
  ctx.lineTo(x, y + r)
  ctx.arcTo(x, y, x + r, y, r)
  ctx.closePath()
  ctx.fill()
}

function renderSheetCanvas(
  layout: AnnotationSheetLayout,
  images: DecodedImage[],
): HTMLCanvasElement {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    throw new Error('当前环境不支持画布拼图')
  }
  const canvas = document.createElement('canvas')
  canvas.width = layout.width
  canvas.height = layout.height
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    throw new Error('无法创建拼图画布上下文')
  }

  ctx.fillStyle = SHEET_BG
  ctx.fillRect(0, 0, layout.width, layout.height)

  for (let i = 0; i < layout.tiles.length; i++) {
    const tile = layout.tiles[i]
    const decoded = images[i]
    const { cardRect, headerRect, imageRect, strokeRect } = tile

    // 卡片底色
    ctx.fillStyle = CARD_BG
    ctx.fillRect(cardRect.x, cardRect.y, cardRect.width, cardRect.height)

    // 图外栏背景与分隔线（严格位于画面外部）
    ctx.fillStyle = HEADER_BG
    ctx.fillRect(headerRect.x, headerRect.y, headerRect.width, headerRect.height)
    ctx.fillStyle = HEADER_DIVIDER
    ctx.fillRect(headerRect.x, headerRect.y + headerRect.height - 1, headerRect.width, 1)

    // 高对比 [序号] 徽标（绘制在图外栏中，不遮画面）
    const label = `[${tile.index}]`
    ctx.font = '700 14px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", sans-serif'
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'center'
    const textWidth = typeof ctx.measureText === 'function' ? ctx.measureText(label).width : 26
    const badgeHeight = Math.max(16, headerRect.height - 8)
    const badgeWidth = Math.min(headerRect.width - 12, Math.max(38, Math.ceil(textWidth) + 14))
    const badgeX = headerRect.x + 6
    const badgeY = headerRect.y + Math.floor((headerRect.height - badgeHeight) / 2)

    ctx.fillStyle = BADGE_BG
    fillRoundedRect(ctx, badgeX, badgeY, badgeWidth, badgeHeight, 4)
    ctx.fillStyle = BADGE_FG
    ctx.fillText(label, badgeX + badgeWidth / 2, badgeY + badgeHeight / 2 + 0.5)

    // 等比完整绘制原帧
    ctx.save()
    ctx.beginPath()
    ctx.rect(imageRect.x, imageRect.y, imageRect.width, imageRect.height)
    ctx.clip()
    ctx.imageSmoothingEnabled = true
    if ('imageSmoothingQuality' in ctx) {
      ctx.imageSmoothingQuality = 'high'
    }
    ctx.drawImage(decoded.source, imageRect.x, imageRect.y, imageRect.width, imageRect.height)

    // 高对比双层描边框出目标（裁切在当前帧内，不侵占图外栏或邻格）
    ctx.lineJoin = 'miter'
    ctx.strokeStyle = STROKE_OUTER
    ctx.lineWidth = tile.outerLineWidth
    ctx.strokeRect(strokeRect.x, strokeRect.y, strokeRect.width, strokeRect.height)

    ctx.strokeStyle = STROKE_INNER
    ctx.lineWidth = tile.innerLineWidth
    ctx.strokeRect(strokeRect.x, strokeRect.y, strokeRect.width, strokeRect.height)
    ctx.restore()

    // 卡片细边框，清晰区分深色画面与邻格
    ctx.strokeStyle = CARD_BORDER
    ctx.lineWidth = 1
    ctx.strokeRect(cardRect.x + 0.5, cardRect.y + 0.5, cardRect.width - 1, cardRect.height - 1)
  }

  return canvas
}

function encodeCanvasAsJpeg(canvas: HTMLCanvasElement, quality: number): string {
  let dataUrl: string
  try {
    dataUrl = canvas.toDataURL('image/jpeg', quality)
  } catch {
    throw new Error('拼图导出 JPEG 失败')
  }
  if (
    typeof dataUrl !== 'string' ||
    !dataUrl.startsWith(JPEG_DATA_URL_PREFIX) ||
    dataUrl.length <= JPEG_DATA_URL_PREFIX.length
  ) {
    throw new Error('拼图导出 JPEG 失败')
  }
  return dataUrl
}

/**
 * 将 1–8 张带框选区域的原帧拼合为单张紧凑的 JPEG data URL，供创作作业上传。
 */
export async function buildAnnotationSheet(
  frames: Array<{
    index: number
    image: string
    frameWidth: number
    frameHeight: number
    region: { x: number; y: number; width: number; height: number }
  }>,
): Promise<string> {
  const validated = validateAnnotationSheetFrames(frames)

  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    throw new Error('当前环境不支持画布拼图')
  }

  const decodedImages = await Promise.all(
    validated.map((frame) => decodeDataUrl(frame.image, frame.index)),
  )

  const layoutInputs: DecodedFrameInput[] = validated.map((frame, i) => ({
    index: frame.index,
    frameWidth: frame.frameWidth,
    frameHeight: frame.frameHeight,
    naturalWidth: decodedImages[i].width,
    naturalHeight: decodedImages[i].height,
    region: frame.region,
  }))

  for (const maxSide of FALLBACK_MAX_SIDES) {
    const layout = planAnnotationSheetLayout(layoutInputs, maxSide)
    const canvas = renderSheetCanvas(layout, decodedImages)
    for (const quality of QUALITY_STEPS) {
      const dataUrl = encodeCanvasAsJpeg(canvas, quality)
      if (dataUrl.length < ANNOTATION_SHEET_MAX_DATA_URL_LENGTH) {
        return dataUrl
      }
    }
  }

  throw new Error('拼图体积超出上限，无法生成')
}
