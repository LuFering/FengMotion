/**
 * 截帧 / 框选的产出数据（契约 frontend-cross-module.md §12.2、§12.4）。
 *
 * <p>一次指认 = 播放头时间 atMs + 画面原尺寸 frameWidth × frameHeight（视频像素）
 * + 可选的框选区域 region（视频像素）+ 那一帧的截图。字段名与创作任务请求的 scope 一致，
 * F3 组装请求时直接取用，不再从提示文字里反推。</p>
 *
 * <p>坐标一律按「真实画面可见矩形」换算：画面在舞台里等比缩放、可能左右或上下留黑，
 * 先算出画面实际占的矩形，再把屏幕坐标映射到画面原尺寸。窗口缩放后重新量矩形即可。</p>
 */

export interface PixelRect { x: number; y: number; width: number; height: number }
export interface NormRectLike { x: number; y: number; w: number; h: number }
export interface Box { left: number; top: number; width: number; height: number }

/** 一次截帧 / 框选的结果 */
export interface FrameCapture {
  kind: 'frame' | 'region'
  /** 播放头时间（毫秒，整数） */
  atMs: number
  /** 画面原尺寸（视频像素） */
  frameWidth: number
  frameHeight: number
  /** 框选区域（视频像素，整数，已夹在画面内）；kind=frame 时没有 */
  region?: PixelRect
  /** 那一帧的 JPEG data URL */
  image: string
  /** 截自哪种画面：成片视频 / 实时预览 */
  source: 'film' | 'live'
}

/* ── 按目标 id 查截帧结果 ──
   目标引用（AgentReference）只带归一化 bbox 和秒数；视频像素与截图在这里按 id 登记，
   发送层（F3）组装 scope 时用 frameCaptureFor(target.id) 取，不用从文字里反推。
   只留最近 8 次，避免截图长期占内存。 */
const registry = new Map<string, FrameCapture>()
const REGISTRY_LIMIT = 8

export function rememberFrameCapture(id: string, capture: FrameCapture): void {
  registry.delete(id)
  registry.set(id, capture)
  while (registry.size > REGISTRY_LIMIT) registry.delete(registry.keys().next().value as string)
}

/** 目标引用 id 对应的截帧结果；没有（旧草稿、已淘汰）返回 null */
export function frameCaptureFor(id: string | null | undefined): FrameCapture | null {
  return id ? registry.get(id) ?? null : null
}

/**
 * 截帧结果 → 契约 §12.2 的 scope 片段（不含 baseVersion，由发送层补）。
 * kind=region 带 region；两种都带 atMs、frameWidth、frameHeight。
 */
export function scopeFromCapture(c: FrameCapture): { kind: 'frame' | 'region'; atMs: number; frameWidth: number; frameHeight: number; region?: PixelRect } {
  return c.region
    ? { kind: 'region', atMs: c.atMs, frameWidth: c.frameWidth, frameHeight: c.frameHeight, region: c.region }
    : { kind: 'frame', atMs: c.atMs, frameWidth: c.frameWidth, frameHeight: c.frameHeight }
}

/** 画面在容器里等比缩放后实际占的矩形（扣掉留黑） */
export function visibleMediaRect(box: Box, naturalWidth: number, naturalHeight: number): Box | null {
  if (!(box.width > 0) || !(box.height > 0) || !(naturalWidth > 0) || !(naturalHeight > 0)) return null
  const scale = Math.min(box.width / naturalWidth, box.height / naturalHeight)
  const width = naturalWidth * scale
  const height = naturalHeight * scale
  return { left: box.left + (box.width - width) / 2, top: box.top + (box.height - height) / 2, width, height }
}

/** 屏幕点 → 画面归一化坐标（0–1，夹在画面内）；visible 是 visibleMediaRect 的结果 */
export function normPointIn(visible: Box, clientX: number, clientY: number): { x: number; y: number } {
  return {
    x: Math.min(1, Math.max(0, (clientX - visible.left) / visible.width)),
    y: Math.min(1, Math.max(0, (clientY - visible.top) / visible.height)),
  }
}

/** 屏幕点是否落在画面上（落在留黑里返回 false） */
export function pointInMedia(visible: Box, clientX: number, clientY: number): boolean {
  return clientX >= visible.left && clientX <= visible.left + visible.width && clientY >= visible.top && clientY <= visible.top + visible.height
}

/** 两个屏幕点拉出的框 → 归一化矩形（自动排序两角，夹在画面内） */
export function normRectBetween(visible: Box, a: { x: number; y: number }, b: { x: number; y: number }): NormRectLike {
  const p = normPointIn(visible, a.x, a.y)
  const q = normPointIn(visible, b.x, b.y)
  return { x: Math.min(p.x, q.x), y: Math.min(p.y, q.y), w: Math.abs(q.x - p.x), h: Math.abs(q.y - p.y) }
}

/** 归一化矩形 → 视频像素矩形（整数，四舍五入后再夹回画面内，宽高至少 1） */
export function toPixelRegion(rect: NormRectLike, frameWidth: number, frameHeight: number): PixelRect {
  const x0 = Math.min(frameWidth - 1, Math.max(0, Math.round(rect.x * frameWidth)))
  const y0 = Math.min(frameHeight - 1, Math.max(0, Math.round(rect.y * frameHeight)))
  const x1 = Math.min(frameWidth, Math.max(x0 + 1, Math.round((rect.x + rect.w) * frameWidth)))
  const y1 = Math.min(frameHeight, Math.max(y0 + 1, Math.round((rect.y + rect.h) * frameHeight)))
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
}

/** 视频像素矩形 → 归一化矩形（画框、对比视图回显用） */
export function toNormRegion(region: PixelRect, frameWidth: number, frameHeight: number): NormRectLike {
  return { x: region.x / frameWidth, y: region.y / frameHeight, w: region.width / frameWidth, h: region.height / frameHeight }
}

/** 框太小（任一边不到画面的 1%）当成误触 */
export function regionTooSmall(rect: NormRectLike): boolean {
  return rect.w < 0.01 || rect.h < 0.01
}

/** 秒 → 毫秒整数（截帧时间的唯一写法） */
export function toAtMs(seconds: number): number {
  return Math.max(0, Math.round(seconds * 1000))
}

/** 实时预览按帧号截：帧 → 毫秒 */
export function frameToAtMs(frame: number, fps: number): number {
  return fps > 0 ? toAtMs(frame / fps) : 0
}

/** 组装产出字段：region 只在框选时出现 */
export function buildFrameCapture(input: { source: 'film' | 'live'; seconds: number; frameWidth: number; frameHeight: number; image: string; rect?: NormRectLike | null }): FrameCapture {
  const base = { atMs: toAtMs(input.seconds), frameWidth: input.frameWidth, frameHeight: input.frameHeight, image: input.image, source: input.source }
  return input.rect
    ? { kind: 'region', ...base, region: toPixelRegion(input.rect, input.frameWidth, input.frameHeight) }
    : { kind: 'frame', ...base }
}

/**
 * 打开项目时画面停在哪一帧：片头淡入时第 0 帧是纯黑，看上去像没加载。
 * 给出采样点的平均亮度（0–255），返回第一个「有内容」的采样时间；都黑就返回 null（调用方保持 0）。
 */
export function firstContentTime(samples: { t: number; luma: number }[], threshold = 12): number | null {
  for (const s of samples) if (s.luma > threshold) return s.t
  return null
}

/** canvas 像素数据的平均亮度（Rec.601） */
export function averageLuma(data: ArrayLike<number>): number {
  let sum = 0
  let n = 0
  for (let i = 0; i + 2 < data.length; i += 4) { sum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]; n++ }
  return n ? sum / n : 0
}
