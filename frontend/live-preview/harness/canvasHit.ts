/**
 * Canvas 透明像素穿透 + 连通域自动紧致框选（平台级免配置兜底）。
 *
 * 当分层 Canvas 未显式登记 `registerHitRegions` 时：
 * 1) 按帧缓存缩略 alpha 网格（160×90，单一复用离屏画布，零 GC 抖动）；
 * 2) 点击处若 alpha 低于 MIN_ALPHA，则穿透该透明覆盖层继续往下命中；
 * 3) 若命中有效像素，按连通域算出独立物体的紧致归一化包围盒；若铺满画幅则返回 'full' 交由上层非全屏物体优先。
 */
import type { LiveRect } from '../../src/features/workbench/model/livePreviewProtocol'

export const GRID_W = 160
export const GRID_H = 90
export const MIN_ALPHA = 14
export const SOLID_ALPHA = 48
export const FULL_COVERAGE_AREA = 0.82

export type AlphaBlobResult =
  | { kind: 'transparent' }
  | { kind: 'full' }
  | { kind: 'blob'; rect: LiveRect }

export type CanvasHitResult =
  | AlphaBlobResult
  | { kind: 'empty' }

let scratchCanvas: HTMLCanvasElement | null = null
let scratchCtx: CanvasRenderingContext2D | null = null
const canvasCache = new WeakMap<HTMLCanvasElement, { frame: number; w: number; h: number; alpha: Uint8Array; maxAlpha: number }>()
let visitedBuf = new Uint8Array(GRID_W * GRID_H)
let queueBuf = new Int32Array(GRID_W * GRID_H)

const clampInt = (v: number, min: number, max: number) => (v < min ? min : v > max ? max : v)
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

/**
 * 纯函数：在缩略 alpha 网格上探测归一化点 `(nx, ny)` 所属的连通区域包围盒。
 * 可直接在 Node 中做单元测试。
 */
export function detectAlphaBlob(
  alpha: Uint8Array,
  w: number,
  h: number,
  nx: number,
  ny: number,
): AlphaBlobResult {
  if (!alpha || w <= 0 || h <= 0 || alpha.length < w * h) return { kind: 'transparent' }
  if (!Number.isFinite(nx) || !Number.isFinite(ny)) return { kind: 'transparent' }

  const gx = clampInt(Math.floor(nx * w), 0, w - 1)
  const gy = clampInt(Math.floor(ny * h), 0, h - 1)

  // 在 3×3 邻域内寻找最强 alpha 作为种子，兼顾细描边与抗锯齿边缘
  let seedX = gx
  let seedY = gy
  let seedAlpha = 0
  for (let dy = -1; dy <= 1; dy++) {
    const yy = gy + dy
    if (yy < 0 || yy >= h) continue
    const row = yy * w
    for (let dx = -1; dx <= 1; dx++) {
      const xx = gx + dx
      if (xx < 0 || xx >= w) continue
      const a = alpha[row + xx]
      if (a > seedAlpha) {
        seedAlpha = a
        seedX = xx
        seedY = yy
      }
    }
  }
  if (seedAlpha < MIN_ALPHA) return { kind: 'transparent' }

  const threshold = seedAlpha >= SOLID_ALPHA ? SOLID_ALPHA : MIN_ALPHA
  const total = w * h
  if (visitedBuf.length < total) {
    visitedBuf = new Uint8Array(total)
    queueBuf = new Int32Array(total)
  } else {
    visitedBuf.fill(0, 0, total)
  }

  let head = 0
  let tail = 0
  const startIdx = seedY * w + seedX
  visitedBuf[startIdx] = 1
  queueBuf[tail++] = startIdx

  let minX = seedX
  let maxX = seedX
  let minY = seedY
  let maxY = seedY

  while (head < tail) {
    const idx = queueBuf[head++]
    const x = idx % w
    const y = (idx - x) / w
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y

    if (x > 0) {
      const n = idx - 1
      if (!visitedBuf[n] && alpha[n] >= threshold) { visitedBuf[n] = 1; queueBuf[tail++] = n }
    }
    if (x + 1 < w) {
      const n = idx + 1
      if (!visitedBuf[n] && alpha[n] >= threshold) { visitedBuf[n] = 1; queueBuf[tail++] = n }
    }
    if (y > 0) {
      const n = idx - w
      if (!visitedBuf[n] && alpha[n] >= threshold) { visitedBuf[n] = 1; queueBuf[tail++] = n }
    }
    if (y + 1 < h) {
      const n = idx + w
      if (!visitedBuf[n] && alpha[n] >= threshold) { visitedBuf[n] = 1; queueBuf[tail++] = n }
    }
  }

  // 外扩 1 格安全边距并归一化到 [0, 1]
  const x0 = clamp01((minX - 1) / w)
  const y0 = clamp01((minY - 1) / h)
  const x1 = clamp01((maxX + 2) / w)
  const y1 = clamp01((maxY + 2) / h)
  const rw = x1 - x0
  const rh = y1 - y0
  if (rw * rh >= FULL_COVERAGE_AREA) return { kind: 'full' }
  return { kind: 'blob', rect: { x: x0, y: y0, w: rw, h: rh } }
}

function sampleCanvasAlpha(canvas: HTMLCanvasElement, currentFrame: number) {
  const cached = canvasCache.get(canvas)
  if (cached && cached.frame === currentFrame) return cached
  if (canvas.width <= 0 || canvas.height <= 0) return null

  if (!scratchCanvas) {
    scratchCanvas = document.createElement('canvas')
    scratchCanvas.width = GRID_W
    scratchCanvas.height = GRID_H
    scratchCtx = scratchCanvas.getContext('2d', { willReadFrequently: true })
  }
  if (!scratchCtx) return null

  try {
    scratchCtx.clearRect(0, 0, GRID_W, GRID_H)
    scratchCtx.drawImage(canvas, 0, 0, GRID_W, GRID_H)
    const data = scratchCtx.getImageData(0, 0, GRID_W, GRID_H).data
    const count = GRID_W * GRID_H
    const alpha = cached && cached.alpha.length === count ? cached.alpha : new Uint8Array(count)
    let maxAlpha = 0
    for (let i = 0; i < count; i++) {
      const a = data[i * 4 + 3]
      alpha[i] = a
      if (a > maxAlpha) maxAlpha = a
    }
    const entry = { frame: currentFrame, w: GRID_W, h: GRID_H, alpha, maxAlpha }
    canvasCache.set(canvas, entry)
    return entry
  } catch {
    // tainted canvas / 不可读取的 WebGL 上下文：安全回退原有 DOM 命中
    return null
  }
}

/** 在浏览器内探测指定屏幕坐标处的 `<canvas>` 命中结果（带按帧缓存）。 */
export function probeCanvasAt(
  canvas: HTMLCanvasElement,
  clientX: number,
  clientY: number,
  currentFrame: number,
): CanvasHitResult | null {
  const box = canvas.getBoundingClientRect()
  if (box.width <= 0 || box.height <= 0) return null
  const nx = (clientX - box.left) / box.width
  const ny = (clientY - box.top) / box.height
  if (nx < 0 || nx > 1 || ny < 0 || ny > 1) return { kind: 'transparent' }

  const sample = sampleCanvasAlpha(canvas, currentFrame)
  if (!sample) return null
  if (sample.maxAlpha === 0) return { kind: 'empty' }
  return detectAlphaBlob(sample.alpha, sample.w, sample.h, nx, ny)
}
