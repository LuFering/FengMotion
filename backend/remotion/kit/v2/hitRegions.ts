/**
 * 框架无关的命中框注册表（Hit-Region Registry）。
 *
 * 用于任意非 DOM/SVG 渲染层（Canvas2D、WebGL/Three.js、PixiJS、p5.brush、自定义着色器等）：
 * 绘图循环顺手将当前帧内主要物体的 2D 包围盒登记到宿主元素上（零额外 DOM 节点、零 React 重渲染），
 * 预览探针即可穿透全屏画布直接悬停、点选、显示遮挡层级，并带着精确包围盒与源码坐标交由工作台微调。
 *
 * 本模块是纯 TypeScript、零第三方依赖，可同时在 Node 单测与浏览器中执行。
 */

/** 矩形坐标；norm 模式为 0..1 归一化坐标，px 模式为 space 像素坐标。 */
export type HitRect = {
  x: number
  y: number
  w: number
  h: number
}

export type HitRegionKind = 'text' | 'shape' | 'image' | 'video' | 'character' | 'prop'

export type HitSpace = {
  width: number
  height: number
}

export interface HitRegion {
  /** 当前帧/场景内稳定的物体标识 */
  id: string
  /** 面向创作者的可读名称（如「咖啡杯」「主角 · 莉拉」） */
  label: string
  /** 包围盒 */
  rect: HitRect
  /** 坐标单位，默认 'norm'（0..1） */
  unit?: 'norm' | 'px'
  /** 当 unit === 'px' 时的参考画幅尺寸（例如 1920×1080） */
  space?: HitSpace
  /** 可选源码定位（形如 `src/business.ts:42:3`），未填时继承宿主元素的 data-fm-src */
  src?: string
  /** 叠放优先级，越大越靠前（默认 0） */
  z?: number
  /** 语义类型，供工作台分派 Bot 或展示标签 */
  kind?: HitRegionKind
  /** 若对象包含文字内容，可一并登记供搜索与批注引用 */
  text?: string
}

export interface NormalizedHitRegion extends Omit<HitRegion, 'unit' | 'space'> {
  rect: HitRect
  z: number
}

export interface HitRegionSnapshot {
  /** 当前对应的帧号；省略表示不限帧（不推荐用于动画场景） */
  frame?: number
  /** 可选全局参考像素尺寸 */
  space?: HitSpace
  /** 已归一化（0..1）的命中框列表 */
  regions: NormalizedHitRegion[]
}

export const HIT_REGIONS_PROP = '__fmHitRegions' as const

export interface HitRegionHost {
  [HIT_REGIONS_PROP]?: HitRegionSnapshot
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v))

/**
 * 将单个 HitRegion 归一化到 `[0, 1]` 范围内并裁切边界。
 * 对 NaN、负/零尺寸、完全越界或缺少有效 id/label 的条目返回 null。
 */
export function normalizeHitRegion(
  region: HitRegion | null | undefined,
  fallbackSpace?: HitSpace,
): NormalizedHitRegion | null {
  if (!region || typeof region.id !== 'string' || !region.id.trim()) return null
  if (typeof region.label !== 'string' || !region.label.trim()) return null
  const r = region.rect
  if (!r || !Number.isFinite(r.x) || !Number.isFinite(r.y) || !Number.isFinite(r.w) || !Number.isFinite(r.h)) {
    return null
  }
  if (r.w <= 0 || r.h <= 0) return null

  let x0 = r.x
  let y0 = r.y
  let x1 = r.x + r.w
  let y1 = r.y + r.h

  if (region.unit === 'px') {
    const space = region.space ?? fallbackSpace
    if (!space || !Number.isFinite(space.width) || !Number.isFinite(space.height) || space.width <= 0 || space.height <= 0) {
      return null
    }
    x0 /= space.width
    x1 /= space.width
    y0 /= space.height
    y1 /= space.height
  }

  x0 = clamp01(x0)
  y0 = clamp01(y0)
  x1 = clamp01(x1)
  y1 = clamp01(y1)
  const w = x1 - x0
  const h = y1 - y0
  if (w <= 0.0005 || h <= 0.0005) return null

  const z = typeof region.z === 'number' && Number.isFinite(region.z) ? region.z : 0
  return {
    id: region.id.trim(),
    label: region.label.trim().slice(0, 80),
    rect: { x: x0, y: y0, w, h },
    z,
    ...(region.src ? { src: region.src } : {}),
    ...(region.kind ? { kind: region.kind } : {}),
    ...(typeof region.text === 'string' && region.text.trim() ? { text: region.text.trim().slice(0, 400) } : {}),
  }
}

/** 将一批命中框归一化并挂到宿主元素上（如 `<canvas>` 或任意容器 `<div>`）。 */
export function registerHitRegions(
  host: Element | HitRegionHost | null | undefined,
  frame: number | undefined,
  regions: readonly HitRegion[],
  space?: HitSpace,
): NormalizedHitRegion[] {
  const normalized: NormalizedHitRegion[] = []
  for (const item of regions) {
    const norm = normalizeHitRegion(item, space)
    if (norm) normalized.push(norm)
  }
  if (host) {
    (host as HitRegionHost)[HIT_REGIONS_PROP] = {
      ...(typeof frame === 'number' && Number.isFinite(frame) ? { frame } : {}),
      ...(space ? { space } : {}),
      regions: normalized,
    }
  }
  return normalized
}

/** 清理宿主元素上的命中框快照。 */
export function clearHitRegions(host: Element | HitRegionHost | null | undefined): void {
  if (host && HIT_REGIONS_PROP in (host as object)) {
    delete (host as HitRegionHost)[HIT_REGIONS_PROP]
  }
}

/**
 * 面向 Canvas2D / WebGL / Pixi / p5 逐帧绘制循环的收集器。
 * 典型用法：`const hits = createHitCollector(frame, { width: 1920, height: 1080 })`，
 * 绘制每个物体后 `hits.add(...)`，帧尾 `hits.commit(canvasRef.current)`。
 */
export function createHitCollector(frame: number | undefined, space?: HitSpace) {
  const items: HitRegion[] = []
  return {
    add(region: HitRegion) {
      items.push(region)
    },
    clear() {
      items.length = 0
    },
    snapshot(): HitRegionSnapshot {
      const regions: NormalizedHitRegion[] = []
      for (const item of items) {
        const norm = normalizeHitRegion(item, space)
        if (norm) regions.push(norm)
      }
      return {
        ...(typeof frame === 'number' && Number.isFinite(frame) ? { frame } : {}),
        ...(space ? { space } : {}),
        regions,
      }
    },
    commit(host: Element | HitRegionHost | null | undefined) {
      return registerHitRegions(host, frame, items, space)
    },
  }
}

/**
 * 将 3D NDC 归一化设备坐标（x, y ∈ [-1, 1]，y 向上）转换为画布归一化 2D 坐标（x, y ∈ [0, 1]，y 向下）。
 * 配合 Three.js `vector.project(camera)` 使用，本函数不依赖 Three.js。
 */
export function projectPoint3D(ndcX: number, ndcY: number): { x: number; y: number } {
  return {
    x: (ndcX + 1) * 0.5,
    y: (1 - ndcY) * 0.5,
  }
}

/**
 * 由一组已投影的 2D 点（通常来自 3D 包围盒 8 个顶点经 `projectPoint3D` 转换后）生成裁切到 `[0, 1]` 的 `HitRect`。
 */
export function rectFromProjectedPoints(
  points: readonly { x: number; y: number }[],
): HitRect | null {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  let valid = 0
  for (const p of points) {
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue
    valid++
    if (p.x < minX) minX = p.x
    if (p.y < minY) minY = p.y
    if (p.x > maxX) maxX = p.x
    if (p.y > maxY) maxY = p.y
  }
  if (!valid) return null
  const x0 = clamp01(minX)
  const y0 = clamp01(minY)
  const x1 = clamp01(maxX)
  const y1 = clamp01(maxY)
  const w = x1 - x0
  const h = y1 - y0
  if (w <= 0.0005 || h <= 0.0005) return null
  return { x: x0, y: y0, w, h }
}
