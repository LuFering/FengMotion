/**
 * 预览窗口里的探针：悬停描边、点选、框选，读出真实元素信息报给工作台。
 *
 * 选中框画在预览窗口自己里面（而不是工作台那层）：元素会动、会缩放旋转，
 * 在同一个页面里按帧变化、样式和尺寸变化测量，暂停静止时不轮询。
 *
 * 元素 → 源码：每个 JSX 元素打包时都被标上 data-fm-src（见 ../annotate.mjs）。
 * 自定义组件收到的同名 prop 留在 React 组件树里，沿 fiber 往上读就是整条「谁调用了谁」的链。
 */
import type { PlayerRef } from '@remotion/player'
import type { LiveChainItem, LiveCommand, LiveElementInfo, LiveRect, LiveSourceInfo } from '../../src/features/workbench/model/livePreviewProtocol'
import { CANVAS_ATTR, SAMPLE_ATTR, isLiveShortcut, post } from './bridge'
import { probeCanvasAt } from './canvasHit'
import * as registry from './registry'

const DRAG_THRESHOLD = 5
const ACC = '#3b8cf8'

/* React 内部字段：DOM 节点上挂着它对应的 fiber。React 17–19 都是这个前缀 */
export type Fiber = {
  type: unknown
  memoizedProps: Record<string, unknown> | null
  return: Fiber | null
  child: Fiber | null
  sibling: Fiber | null
  stateNode: unknown
}
export function fiberOf(node: Element): Fiber | null {
  const key = Object.keys(node).find((k) => k.startsWith('__reactFiber$'))
  return key ? ((node as unknown as Record<string, Fiber>)[key] ?? null) : null
}
/** 可交互组件的显示名是 withInteractivitySchema(AbsoluteFillInner)：还原成用户写的 AbsoluteFill */
function cleanName(name: string): string {
  const inner = /^withInteractivitySchema\((.+)\)$/.exec(name)?.[1] ?? name
  return inner.replace(/^<(.+)>$/, '$1').replace(/Inner$/, '') || name
}
export function nameOf(type: unknown): string {
  return cleanName(rawName(type))
}
function rawName(type: unknown): string {
  if (typeof type === 'string') return type
  const t = type as { displayName?: string; name?: string; render?: { displayName?: string; name?: string }; type?: unknown } | null
  if (!t) return 'Component'
  return t.displayName || t.name || t.render?.displayName || t.render?.name || (t.type ? rawName(t.type) : 'Component')
}
function primitives(props: Record<string, unknown> | null): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {}
  if (!props) return out
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith('data-') || key.startsWith('aria-') || /^on[A-Z]/.test(key) || key === 'key' || key === 'ref' || key === 'className') continue
    if (typeof value === 'string') out[key] = value.length > 300 ? `${value.slice(0, 300)}…` : value
    else if (typeof value === 'number' || typeof value === 'boolean') out[key] = value
  }
  return out
}

/**
 * 片段里装的是哪个组件：从片段的外层节点往下找第一个「项目源码里写的」组件（跳过 AbsoluteFill 这类包装）。
 * 片段不在当前时间范围内时没有节点，返回 null，等它出现时再补。
 */
export function componentNameInside(host: Element | null | undefined): string | null {
  if (!host) return null
  const start = fiberOf(host)
  const queue: Fiber[] = start?.child ? [start.child] : []
  let guard = 0
  while (queue.length && guard++ < 300) {
    const f = queue.shift()!
    const src = f.memoizedProps?.['data-fm-src']
    if (src && typeof f.type !== 'string') {
      const name = nameOf(f.type)
      if (name && !/^(AbsoluteFill|Sequence|Series|Fragment|Component)$/.test(name)) return name
    }
    if (f.child) queue.push(f.child)
    if (f.sibling) queue.push(f.sibling)
  }
  return null
}

/**
 * 片段名：沿组件树找到每个 <Sequence>，取它唯一子元素的组件名（<Sequence><Hook/></Sequence> → Hook）。
 * 不在当前时间范围内的片段不渲染子节点，但 props.children 里的元素一直在，所以不用等播到它。
 * 按「局部起点 : 时长」建索引，对应到登记的片段上。
 */
export function sequenceNamesFromTree(): Map<string, string[]> {
  const out = new Map<string, string[]>()
  const root = canvas()
  const start = root ? fiberOf(root) : null
  const stack: Fiber[] = start?.child ? [start.child] : []
  let guard = 0
  while (stack.length && guard++ < 8000) {
    const f = stack.pop()!
    if (typeof f.type !== 'string' && /^(Sequence|Series\.Sequence)$/.test(nameOf(f.type))) {
      const props = f.memoizedProps ?? {}
      const child = props.children as { type?: unknown } | null | undefined
      const name = child && typeof child === 'object' && !Array.isArray(child) && child.type && typeof child.type !== 'string'
        ? nameOf(child.type) : null
      if (!props.name && name && !/^(AbsoluteFill|Sequence|Series|Fragment|Component)$/.test(name)) {
        const key = `${Number(props.from ?? 0)}:${Number(props.durationInFrames ?? Infinity)}`
        out.set(key, [...(out.get(key) ?? []), name])
      }
    }
    if (f.sibling) stack.push(f.sibling)
    if (f.child) stack.push(f.child)
  }
  return out
}

/** 组件链上的一层：fiber + 它在页面上的元素（组件取它最外层的那些 DOM 节点） */
export interface Level { item: LiveChainItem; fiber: Fiber }

export function chainOf(node: Element): Level[] {
  const levels: Level[] = []
  let fiber = fiberOf(node)
  let guard = 0
  while (fiber && guard++ < 400) {
    const props = fiber.memoizedProps
    if (props && (CANVAS_ATTR in props || SAMPLE_ATTR in props)) break
    const src = typeof props?.['data-fm-src'] === 'string' ? (props['data-fm-src'] as string) : null
    if (src && fiber.type && (typeof fiber.type === 'string' || typeof fiber.type === 'function' || typeof fiber.type === 'object')) {
      const prev = levels[levels.length - 1]
      /* 同一处源码可能对应好几层 fiber（forwardRef、memo 包装）：只留最外的 */
      if (prev && prev.item.src === src) {
        prev.fiber = fiber
        if (typeof fiber.type !== 'string') { prev.item.kind = 'component'; prev.item.name = nameOf(fiber.type) }
        Object.assign(prev.item.props, primitives(props))
      } else {
        levels.push({ fiber, item: { name: nameOf(fiber.type), kind: typeof fiber.type === 'string' ? 'host' : 'component', src, props: primitives(props) } })
      }
    }
    fiber = fiber.return
  }
  return levels
}

/** 组件在页面上占的元素：往下找最外层的 DOM 节点（组件可能渲染好几个并列节点） */
export function hostsOf(fiber: Fiber): Element[] {
  if (fiber.stateNode instanceof Element) return [fiber.stateNode]
  const out: Element[] = []
  const walk = (f: Fiber | null) => {
    for (let c = f; c; c = c.sibling) {
      if (c.stateNode instanceof Element) out.push(c.stateNode)
      else walk(c.child)
      if (out.length > 50) return
    }
  }
  walk(fiber.child)
  return out
}

function unionRect(elements: Element[]): DOMRect | null {
  let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity
  for (const el of elements) {
    const box = el.getBoundingClientRect()
    if (box.width <= 0 && box.height <= 0) continue
    l = Math.min(l, box.left); t = Math.min(t, box.top); r = Math.max(r, box.right); b = Math.max(b, box.bottom)
  }
  return Number.isFinite(l) ? new DOMRect(l, t, r - l, b - t) : null
}

const canvas = () => document.querySelector(`[${CANVAS_ATTR}]`) as HTMLElement | null

/* ── 预览服务的源码接口（同源 + 令牌，见 ../server.mjs） ── */
const TOKEN = (window as unknown as { __fmToken?: string }).__fmToken ?? ''
async function callApi<T>(route: string, body: unknown): Promise<T> {
  const res = await fetch(`/api/${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-fm-token': TOKEN }, body: JSON.stringify(body) })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = (data as { error?: { code?: string; message?: string } }).error
    throw Object.assign(new Error(err?.message || '源码接口出错'), { code: err?.code ?? 'internal' })
  }
  return data as T
}

/** 刷新后要选回的元素：记最里层的源码位置和层级（源码改了之后，同一个元素的位置不变） */
const RESTORE_KEY = 'fm-live-selection'

/* React 的单位规则：这些样式写数字时不带单位，其余数字按 px */
const UNITLESS = new Set(['lineHeight', 'fontWeight', 'opacity', 'zIndex', 'flex', 'flexGrow', 'flexShrink', 'order', 'scale', 'zoom'])
const cssName = (key: string) => key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)

/** 选择最内层源码节点，组件聚合仅用于时间线。 */
function pickElement(target: Element, root: HTMLElement): Element | null {
  const el = target.closest('[data-fm-src]')
  return el && root.contains(el) ? el : null
}

const coversCanvas = (box: DOMRect, bounds: DOMRect) =>
  Math.max(0, Math.min(box.right, bounds.right) - Math.max(box.left, bounds.left)) *
  Math.max(0, Math.min(box.bottom, bounds.bottom) - Math.max(box.top, bounds.top)) >= bounds.width * bounds.height * .9

const hasColor = (color: string) => color !== 'transparent' && !/^(?:rgba\(.+,|.+\/)\s*0(?:\.0+)?\s*\)$/.test(color)
function hasPaint(el: Element, style: CSSStyleDeclaration) {
  if (/^(img|video|canvas|svg|picture)$/i.test(el.tagName)) return true
  for (const child of el.childNodes) {
    if (child.nodeType === Node.TEXT_NODE && child.textContent?.trim() && hasColor(style.color)) return true
  }
  if (el instanceof SVGGraphicsElement && (style.fill !== 'none' || style.stroke !== 'none')) return true
  return hasColor(style.backgroundColor) || style.backgroundImage !== 'none' ||
    ['top', 'right', 'bottom', 'left'].some(side => parseFloat(style.getPropertyValue(`border-${side}-width`)) > 0 &&
      hasColor(style.getPropertyValue(`border-${side}-color`)))
}

/* ── 框架无关的命中框读取（与 @fengmotion/kit/hitRegions 约定一致） ── */
interface HitRegionEntry {
  id: string
  label: string
  rect: LiveRect
  z: number
  src?: string
  kind?: string
  text?: string
}
type HitCandidate =
  | { kind: 'dom'; node: Element }
  | { kind: 'region'; host: Element; region: HitRegionEntry }

const clamp01 = (v: number) => Math.max(0, Math.min(1, v))

function readHostHitRegions(el: Element, currentFrame: number): HitRegionEntry[] {
  const snap = (el as unknown as { __fmHitRegions?: { frame?: number; space?: { width: number; height: number }; regions?: Array<{ id?: string; label?: string; rect?: LiveRect; unit?: 'norm' | 'px'; space?: { width: number; height: number }; src?: string; z?: number; kind?: string; text?: string }> } }).__fmHitRegions
  if (!snap || !Array.isArray(snap.regions) || !snap.regions.length) return []
  if (typeof snap.frame === 'number' && snap.frame !== currentFrame) return []
  const fallbackSpace = snap.space ?? (el instanceof HTMLCanvasElement && el.width > 0 && el.height > 0
    ? { width: el.width, height: el.height }
    : { width: 1920, height: 1080 })
  const out: HitRegionEntry[] = []
  for (const raw of snap.regions) {
    if (!raw || typeof raw.id !== 'string' || !raw.id.trim() || typeof raw.label !== 'string' || !raw.label.trim() || !raw.rect) continue
    let { x, y, w, h } = raw.rect
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) continue
    let x1 = x + w
    let y1 = y + h
    if (raw.unit === 'px') {
      const sp = raw.space ?? fallbackSpace
      if (!sp || sp.width <= 0 || sp.height <= 0) continue
      x /= sp.width; x1 /= sp.width; y /= sp.height; y1 /= sp.height
    }
    x = clamp01(x); y = clamp01(y); x1 = clamp01(x1); y1 = clamp01(y1)
    if (x1 - x <= 0.0005 || y1 - y <= 0.0005) continue
    out.push({
      id: raw.id.trim(),
      label: raw.label.trim().slice(0, 80),
      rect: { x, y, w: x1 - x, h: y1 - y },
      z: typeof raw.z === 'number' && Number.isFinite(raw.z) ? raw.z : 0,
      ...(raw.src ? { src: raw.src } : {}),
      ...(raw.kind ? { kind: raw.kind } : {}),
      ...(typeof raw.text === 'string' && raw.text.trim() ? { text: raw.text.trim().slice(0, 400) } : {}),
    })
  }
  return out
}

function regionScreenBox(host: Element, rect: LiveRect): DOMRect {
  const box = host.getBoundingClientRect()
  return new DOMRect(box.left + rect.x * box.width, box.top + rect.y * box.height, rect.w * box.width, rect.h * box.height)
}

function pointInBox(box: DOMRect, x: number, y: number) {
  return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom
}

/** 结合 DOM 绘制栈与任意非 DOM 宿主注册的 HitRegion，返回按视觉从前到后排序的候选。 */
function hitCandidates(root: HTMLElement, clientX: number, clientY: number, currentFrame: number): HitCandidate[] {
  const opacity = new Map<Element, number>()
  const effectiveOpacity = (el: Element): number => {
    const cached = opacity.get(el)
    if (cached !== undefined) return cached
    const style = getComputedStyle(el)
    const own = style.visibility === 'hidden' || style.display === 'none' ? 0 : Number(style.opacity)
    const value = el === root || !el.parentElement ? own : own * effectiveOpacity(el.parentElement)
    opacity.set(el, value)
    return value
  }
  const seenNodes = new Set<Element>()
  const seenRegions = new Set<string>()
  const out: HitCandidate[] = []
  const fallbackTransparentNodes: Element[] = []
  for (const node of document.elementsFromPoint(clientX, clientY)) {
    if (node === root || !root.contains(node) || node.matches('audio') || node.closest('.fmp-layer')) continue
    if (effectiveOpacity(node) <= .02 || !hasPaint(node, getComputedStyle(node))) continue
    const el = pickElement(node, root)
    if (!el) continue
    const box = el.getBoundingClientRect()
    if (!box.width || !box.height) continue
    // 检查当前绘制节点及其宿主上注册的非 DOM 命中框（按 z 降序，同 z 后注册优先）
    let matchedExplicitRegion = false
    const owners = node === el ? [node] : [node, el]
    for (const owner of owners) {
      const regions = readHostHitRegions(owner, currentFrame)
      if (!regions.length) continue
      const matched = regions
        .map((region, idx) => ({ region, idx }))
        .filter(({ region }) => pointInBox(regionScreenBox(owner, region.rect), clientX, clientY))
        .sort((a, b) => b.region.z - a.region.z || b.idx - a.idx)
      for (const { region } of matched) {
        const key = `${region.id}`
        if (seenRegions.has(key)) continue
        seenRegions.add(key)
        matchedExplicitRegion = true
        out.push({ kind: 'region', host: owner, region })
      }
    }
    // 未显式注册命中框的 <canvas>：透明像素自动穿透，非透明独立物体自动紧致框选
    if (node instanceof HTMLCanvasElement && !matchedExplicitRegion) {
      const hit = probeCanvasAt(node, clientX, clientY, currentFrame)
      if (hit?.kind === 'transparent' || hit?.kind === 'empty') {
        fallbackTransparentNodes.push(el)
        continue
      }
      if (hit?.kind === 'blob') {
        const seqName = sequenceOf(node)?.name?.trim()
        const rawLabel = seqName || hitName(el) || '画布物体'
        const label = rawLabel === '全幅图层' || rawLabel.toLowerCase() === 'canvas' ? '画布物体' : rawLabel
        const key = `auto:${label}@${Math.round(hit.rect.x * 100)},${Math.round(hit.rect.y * 100)}`
        if (!seenRegions.has(key)) {
          seenRegions.add(key)
          out.push({
            kind: 'region',
            host: node,
            region: {
              id: key,
              label,
              rect: hit.rect,
              z: 0,
              kind: 'shape',
              ...(el.getAttribute('data-fm-src') ? { src: el.getAttribute('data-fm-src')! } : {}),
            },
          })
        }
      }
    }
    if (!seenNodes.has(el)) {
      seenNodes.add(el)
      out.push({ kind: 'dom', node: el })
    }
  }
  if (out.length === 0 && fallbackTransparentNodes.length > 0) {
    out.push({ kind: 'dom', node: fallbackTransparentNodes[0] })
  }
  return out
}

function preferredCandidate(root: HTMLElement, candidates: HitCandidate[]): HitCandidate | null {
  const bounds = root.getBoundingClientRect()
  const nonFull = candidates.find((c) => {
    const box = c.kind === 'region' ? regionScreenBox(c.host, c.region.rect) : c.node.getBoundingClientRect()
    return !coversCanvas(box, bounds)
  })
  return nonFull ?? candidates[0] ?? null
}

/** 使用浏览器的绘制顺序，包含不同 CSS 层叠上下文内的兄弟节点。 */
function hitStack(root: HTMLElement, clientX: number, clientY: number) {
  const opacity = new Map<Element, number>()
  const effectiveOpacity = (el: Element): number => {
    const cached = opacity.get(el)
    if (cached !== undefined) return cached
    const style = getComputedStyle(el)
    const own = style.visibility === 'hidden' || style.display === 'none' ? 0 : Number(style.opacity)
    const value = el === root || !el.parentElement ? own : own * effectiveOpacity(el.parentElement)
    opacity.set(el, value)
    return value
  }
  const stack = new Set<Element>()
  for (const node of document.elementsFromPoint(clientX, clientY)) {
    if (node === root || !root.contains(node) || node.matches('audio') || node.closest('.fmp-layer')) continue
    if (effectiveOpacity(node) <= .02 || !hasPaint(node, getComputedStyle(node))) continue
    const el = pickElement(node, root)
    if (!el) continue
    const box = el.getBoundingClientRect()
    if (!box.width || !box.height) continue
    stack.add(el)
  }
  return [...stack]
}

// 仅在暂停点选或打开当前帧列表时临时纳入 pointer-events:none 的可见图层，不修改工程样式。
function withPaintedLayers<T>(read: () => T): T {
  const rule = document.createElement('style')
  rule.textContent = '[data-fm-canvas] * { pointer-events: auto !important }'
  document.head.append(rule)
  try { return read() } finally { rule.remove() }
}

function preferredHit(root: HTMLElement, stack: Element[]) {
  const bounds = root.getBoundingClientRect()
  return stack.find(el => !coversCanvas(el.getBoundingClientRect(), bounds)) ?? stack[0] ?? null
}

export function hitElementAt(clientX: number, clientY: number): Element | null {
  const root = canvas()
  return root && preferredHit(root, hitStack(root, clientX, clientY))
}

function hitName(node: Element) {
  const label = node.getAttribute('aria-label') || node.getAttribute('alt') ||
    [...node.childNodes].find(n => n.nodeType === Node.TEXT_NODE && n.textContent?.trim())?.textContent?.trim()
  if (label) return label.slice(0, 32)
  const root = canvas()
  if (root && coversCanvas(node.getBoundingClientRect(), root.getBoundingClientRect())) return '全幅图层'
  return labelOf(chainOf(node), 0, node)
}

/** 只在暂停后打开列表时探测。相交区域以浏览器命中栈为准，互不遮挡的元素可以同级。 */
function frameDepth(root: HTMLElement, sources: string[]): Record<string, number> {
  const wanted = new Set(sources)
  const owners = new Map<Element, string>()
  const boxes = new Map<string, DOMRect>()
  const bounds = root.getBoundingClientRect()
  for (const node of root.querySelectorAll('[data-fm-src]')) {
    const direct = node.getAttribute('data-fm-src')!
    const src = wanted.has(direct) ? direct : chainOf(node).find(l => l.item.src && wanted.has(l.item.src))?.item.src
    if (!src) continue
    const box = node.getBoundingClientRect()
    if (!box.width || !box.height || box.right <= bounds.left || box.left >= bounds.right ||
        box.bottom <= bounds.top || box.top >= bounds.bottom) continue
    owners.set(node, src)
    const previous = boxes.get(src)
    if (!previous || box.width * box.height > previous.width * previous.height) boxes.set(src, box)
  }

  const above = new Map<string, Set<string>>()
  const visited = new Set<string>()
  const sample = (a: DOMRect, b: DOMRect) => {
    const x = Math.max(a.left, b.left, bounds.left), right = Math.min(a.right, b.right, bounds.right)
    const y = Math.max(a.top, b.top, bounds.top), bottom = Math.min(a.bottom, b.bottom, bounds.bottom)
    if (right <= x || bottom <= y) return
    const cx = (x + right) / 2, cy = (y + bottom) / 2
    const key = Math.round(cx) + ',' + Math.round(cy)
    if (visited.has(key)) return
    visited.add(key)
    const stack = new Set<string>()
    for (const node of hitStack(root, cx, cy)) {
      const src = owners.get(node)
      if (!src || stack.has(src)) continue
      const front = above.get(src) ?? new Set<string>()
      for (const other of stack) front.add(other)
      above.set(src, front)
      stack.add(src)
    }
  }
  const rects = [...boxes.values()]
  for (const rect of rects) sample(rect, bounds)
  // 限制大工程的额外命中测试，重叠片段也取交集中心，避免只检测到各自的中心。
  for (let i = 0; i < rects.length && visited.size < 240; i++) {
    for (let j = 0; j < i && visited.size < 240; j++) sample(rects[i], rects[j])
  }
  const depths: Record<string, number> = {}
  for (let depth = 1; above.size; depth++) {
    const front = [...above].filter(([, blockers]) => !blockers.size)
    if (!front.length) break // 多实例交错时没有唯一顺序，保留未标序状态。
    for (const [src] of front) {
      depths[src] = depth
      above.delete(src)
      for (const blockers of above.values()) blockers.delete(src)
    }
  }
  return depths
}

function normalize(box: DOMRect): LiveRect | null {
  const root = canvas()?.getBoundingClientRect()
  if (!root || root.width <= 0 || root.height <= 0) return null
  return { x: (box.left - root.left) / root.width, y: (box.top - root.top) / root.height, w: box.width / root.width, h: box.height / root.height }
}

/** 包住元素的最内层片段 */
function sequenceOf(el: Element) {
  let best: registry.SequenceEntry | null = null
  let bestDepth = -1
  for (const seq of registry.getSequences().values()) {
    if (!registry.isTimelineSequence(seq)) continue
    const host = seq.refForOutline?.current
    if (!host || !host.contains(el)) continue
    let depth = 0
    for (let n: Element | null = host; n; n = n.parentElement) depth++
    if (depth > bestDepth) { best = seq; bestDepth = depth }
  }
  const placement = best && registry.timelinePlacement(best)
  return best && placement && { id: best.id, ...placement, src: registry.sequenceSource(best),
    name: registry.displayNameOf(best.id) ?? registry.sequenceName(best), type: best.type }
}

/* ── 叠加层：悬停框、选中框、框选 ── */
function makeOverlay() {
  const style = document.createElement('style')
  style.textContent = `
.fmp-layer{position:fixed;inset:0;z-index:2147483000;pointer-events:none}
.fmp-box{position:fixed;box-sizing:border-box;border-radius:3px;display:none}
.fmp-hover{border:1px dashed rgba(255,255,255,.85);box-shadow:0 0 0 1px rgba(0,0,0,.35);background:rgba(255,255,255,.05)}
.fmp-sel{border:1.5px solid ${ACC};background:rgba(59,140,248,.08);box-shadow:0 0 0 1px rgba(0,0,0,.3),0 0 0 4px rgba(59,140,248,.18)}
.fmp-sel i{position:absolute;width:7px;height:7px;border:1.5px solid ${ACC};border-radius:1.5px;background:#fff}
.fmp-sel i:nth-child(1){top:-4.5px;left:-4.5px}.fmp-sel i:nth-child(2){top:-4.5px;right:-4.5px}
.fmp-sel i:nth-child(3){bottom:-4.5px;left:-4.5px}.fmp-sel i:nth-child(4){bottom:-4.5px;right:-4.5px}
.fmp-tag{position:absolute;bottom:calc(100% + 4px);left:-1px;max-width:260px;overflow:hidden;padding:1px 6px;border-radius:4px;background:rgba(15,16,20,.85);color:#fff;font:500 11px/16px Inter,-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;white-space:nowrap;text-overflow:ellipsis}
.fmp-sel .fmp-tag{background:${ACC}}
.fmp-region{border:1.5px dashed ${ACC};background:rgba(59,140,248,.1)}
`
  document.head.appendChild(style)
  const layer = document.createElement('div')
  layer.className = 'fmp-layer'
  const hover = document.createElement('div'); hover.className = 'fmp-box fmp-hover'
  const hoverTag = document.createElement('span'); hoverTag.className = 'fmp-tag'; hover.appendChild(hoverTag)
  const sel = document.createElement('div'); sel.className = 'fmp-box fmp-sel'
  sel.innerHTML = '<i></i><i></i><i></i><i></i>'
  const region = document.createElement('div'); region.className = 'fmp-box fmp-region'
  layer.append(hover, sel, region)
  document.body.appendChild(layer)
  const place = (el: HTMLElement, box: DOMRect | null) => {
    if (!box || box.width <= 0 || box.height <= 0) { el.style.display = 'none'; return }
    el.style.display = 'block'
    el.style.left = `${box.left}px`; el.style.top = `${box.top}px`
    el.style.width = `${box.width}px`; el.style.height = `${box.height}px`
  }
  return { layer, hover, hoverTag, sel, region, place, style }
}

/** 选中框上的名字：最近的组件名，后面跟一小段文字 */
function labelOf(levels: Level[], level: number, el: Element | null) {
  const item = levels[level]?.item
  const comp = levels.slice(level).find((l) => l.item.kind === 'component')?.item
  const name = item?.kind === 'component' ? item.name : comp?.name ?? item?.name ?? el?.tagName.toLowerCase() ?? '元素'
  const text = (el?.textContent ?? '').replace(/\s+/g, ' ').trim()
  return text ? `${name} · ${text.length > 18 ? `${text.slice(0, 18)}…` : text}` : name
}

export function installProbe({ player, durationInFrames }: { player: PlayerRef; durationInFrames: number }) {
  const ui = makeOverlay()
  let press: { x: number; y: number; pointerId: number; dragging: boolean; startNorm: { x: number; y: number } } | null = null
  /* 当前选中：组件链 + 选中的层级，可选挂载画布 HitRegion，或归一化框选矩形 */
  let selection: { levels: Level[]; level: number; host: Element; hitRegion?: HitRegionEntry; regionHost?: Element } | null = null
  let overlap: { token: number; frame: number; candidates: HitCandidate[]; x: number; y: number } | null = null
  let region: LiveRect | null = null
  let raf = 0

  const playing = () => player.isPlaying()

  const candidateKey = (c: HitCandidate) => c.kind === 'region' ? `region:${c.region.id}` : `dom:${c.node.getAttribute('data-fm-src') ?? ''}`
  const candidateSrc = (c: HitCandidate) => c.kind === 'region' ? (c.region.src ?? c.host.getAttribute('data-fm-src') ?? '') : (c.node.getAttribute('data-fm-src') ?? '')
  const candidateName = (c: HitCandidate) => c.kind === 'region' ? c.region.label : hitName(c.node)

  const describe = (levels: Level[], level: number, host: Element, activeRegion?: HitRegionEntry, regionHost?: Element): LiveElementInfo | null => {
    const isRegion = Boolean(activeRegion && regionHost && level === 0)
    const fiber = !isRegion ? levels[level]?.fiber : undefined
    const hosts = !isRegion && fiber ? hostsOf(fiber) : [host]
    const box = isRegion ? regionScreenBox(regionHost!, activeRegion!.rect) : unionRect(hosts.length ? hosts : [host])
    const rect = box && normalize(box)
    if (!rect) return null
    const first = (hosts[0] ?? host) as HTMLElement
    const cs = getComputedStyle(first)
    const text = isRegion
      ? (activeRegion!.text ?? '')
      : hosts.map((h) => h.textContent ?? '').join(' ').replace(/\s+/g, ' ').trim()
    const currentKey = activeRegion ? `region:${activeRegion.id}` : `dom:${host.getAttribute('data-fm-src') ?? ''}`
    return {
      src: isRegion ? (activeRegion!.src ?? levels[level]?.item.src ?? host.getAttribute('data-fm-src')) : (levels[level]?.item.src ?? host.getAttribute('data-fm-src')),
      tag: isRegion ? (activeRegion!.kind ?? 'hit-region') : first.tagName.toLowerCase(),
      chain: levels.map((l) => l.item),
      ...(isRegion ? {
        hitRegion: {
          id: activeRegion!.id,
          label: activeRegion!.label,
          ...(activeRegion!.kind ? { kind: activeRegion!.kind } : {}),
          ...(activeRegion!.src ? { src: activeRegion!.src } : {}),
        },
      } : {}),
      overlap: overlap && overlap.frame === player.getCurrentFrame() ? {
        token: overlap.token,
        index: overlap.candidates.findIndex((c) => candidateKey(c) === currentKey),
        items: overlap.candidates.map((c) => ({
          src: candidateSrc(c),
          name: candidateName(c),
          ...(c.kind === 'region' ? { hitRegionId: c.region.id } : {}),
        })),
      } : undefined,
      text: text.length > 400 ? `${text.slice(0, 400)}…` : text,
      style: {
        fontSize: cs.fontSize, fontFamily: cs.fontFamily, fontWeight: cs.fontWeight, color: cs.color,
        lineHeight: cs.lineHeight, letterSpacing: cs.letterSpacing, opacity: cs.opacity, textAlign: cs.textAlign,
        backgroundColor: cs.backgroundColor,
      },
      rect,
      box: { x: box!.left, y: box!.top, w: box!.width, h: box!.height },
      level,
      sequence: sequenceOf(first),
      frame: player.getCurrentFrame(),
    }
  }

  /** 读出组件链上每一层在源码里写死的属性，挂到链上 */
  const withSource = async (levels: Level[]) => {
    const srcs = [...new Set(levels.map((l) => l.item.src).filter((s): s is string => Boolean(s)))]
    if (srcs.length === 0) return
    try {
      const { elements } = await callApi<{ elements: Record<string, LiveSourceInfo | null> }>('inspect', { srcs })
      for (const l of levels) l.item.source = l.item.src ? elements[l.item.src] ?? null : null
    } catch { /* 读不到就只能看、不能改 */ }
  }


  const regionBox = (rect: LiveRect) => {
    const bounds = canvas()?.getBoundingClientRect()
    if (!bounds) return null
    return new DOMRect(bounds.left + rect.x * bounds.width, bounds.top + rect.y * bounds.height,
      rect.w * bounds.width, rect.h * bounds.height)
  }
  let lastBox = ''
  const track = () => {
    if (raf || (!selection && !region)) return
    raf = requestAnimationFrame(() => {
      raf = 0
      const isRegion = Boolean(selection?.hitRegion && selection.regionHost && selection.level === 0)
      const fiber = !isRegion ? selection?.levels[selection.level]?.fiber : undefined
      const hosts = !isRegion && fiber ? hostsOf(fiber) : []
      const box = region
        ? regionBox(region)
        : isRegion
          ? regionScreenBox(selection!.regionHost!, selection!.hitRegion!.rect)
          : selection ? unionRect(hosts.length ? hosts : [selection.host]) : null
      ui.place(region ? ui.region : ui.sel, box)
      if (box) {
        const key = `${Math.round(box.left)},${Math.round(box.top)},${Math.round(box.width)},${Math.round(box.height)}`
        if (key !== lastBox) { lastBox = key; post({ type: 'selection-box', box: { x: box.left, y: box.top, w: box.width, h: box.height } }) }
      }
    })
  }
  const resize = new ResizeObserver(track)

  let selectSeq = 0
  const select = async (host: Element, clientX: number, clientY: number, level = 0, fromTimeline = false, stack?: HitCandidate[], activeRegion?: HitRegionEntry, regionHost?: Element) => {
    resetPreview()
    const baseLevels = chainOf(host)
    const levels: Level[] = activeRegion
      ? [{
          item: {
            name: activeRegion.label,
            kind: 'hit-region',
            src: activeRegion.src ?? host.getAttribute('data-fm-src'),
            props: { id: activeRegion.id, ...(activeRegion.kind ? { kind: activeRegion.kind } : {}) },
          },
        }, ...baseLevels]
      : baseLevels
    const mine = ++selectSeq
    overlap = stack ? { token: mine, frame: player.getCurrentFrame(), candidates: stack, x: clientX, y: clientY } : null
    region = null
    ui.region.style.display = 'none'
    resize.disconnect()
    resize.observe(regionHost ?? host)
    selection = {
      levels,
      level: Math.min(level, Math.max(0, levels.length - 1)),
      host,
      ...(activeRegion ? { hitRegion: activeRegion, regionHost: regionHost ?? host } : {}),
    }
    ui.hover.style.display = 'none'
    lastBox = ''
    track()
    await withSource(levels)
    if (mine !== selectSeq || !selection) return
    const info = describe(levels, selection.level, host, activeRegion, regionHost ?? host)
    if (!info) { clear(); return }
    remember()
    post({ type: 'select', fromTimeline, element: info, client: { x: clientX, y: clientY } })
  }
  const selectCandidate = (cand: HitCandidate, clientX: number, clientY: number, stack?: HitCandidate[]) => {
    if (cand.kind === 'region') {
      const root = canvas()
      const domHost = (root && pickElement(cand.host, root)) ?? cand.host
      return select(domHost, clientX, clientY, 0, false, stack, cand.region, cand.host)
    }
    return select(cand.node, clientX, clientY, 0, false, stack)
  }

  const remember = () => {
    if (!selection) { sessionStorage.removeItem(RESTORE_KEY); return }
    const src = selection.levels[0]?.item.src ?? selection.host.getAttribute('data-fm-src')
    if (src) sessionStorage.setItem(RESTORE_KEY, JSON.stringify({ src, level: selection.level }))
  }

  /* ── 拖动中的即时预览：直接改那几个节点的行内样式，松手写回源码后整页刷新 ── */
  const overrides = new Map<HTMLElement, Map<string, string>>()
  const previewStyle = (level: number, key: string, value: string | number) => {
    if (!selection) return
    const fiber = selection.levels[level]?.fiber
    const hosts = (fiber ? hostsOf(fiber) : [selection.host]) as HTMLElement[]
    const css = cssName(key)
    const text = typeof value === 'number' && !UNITLESS.has(key) ? `${value}px` : String(value)
    for (const el of hosts) {
      if (!(el instanceof HTMLElement)) continue
      let saved = overrides.get(el)
      if (!saved) { saved = new Map(); overrides.set(el, saved) }
      if (!saved.has(css)) saved.set(css, el.style.getPropertyValue(css))
      el.style.setProperty(css, text)
    }
    track()
  }
  const resetPreview = () => {
    for (const [el, saved] of overrides) for (const [css, value] of saved) {
      if (value) el.style.setProperty(css, value); else el.style.removeProperty(css)
    }
    overrides.clear()
    track()
  }

  const commit = async (cmd: Extract<LiveCommand, { type: 'commit' }>) => {
    try {
      const result = await callApi<{ edits: number; changed: boolean }>('edit', {
        src: cmd.src, path: cmd.path, value: cmd.value, expect: cmd.expect, expectCode: cmd.expectCode ?? null, fileHash: cmd.fileHash,
      })
      remember()
      /* 源码变了预览服务会重建并通知刷新；没变化就把预览撤掉 */
      if (!result.changed) resetPreview()
      post({ type: 'commit-result', ok: true, edits: result.edits, changed: result.changed })
    } catch (error) {
      resetPreview()
      const e = error as { code?: string; message?: string }
      post({ type: 'commit-result', ok: false, code: e.code, message: e.message, edits: -1 })
    }
  }
  const undo = async () => {
    try {
      const result = await callApi<{ edits: number }>('undo', {})
      remember()
      post({ type: 'commit-result', ok: true, edits: result.edits, changed: true })
    } catch (error) {
      const e = error as { code?: string; message?: string }
      post({ type: 'commit-result', ok: false, code: e.code, message: e.message, edits: -1 })
    }
  }
  void callApi<{ edits: number }>('state', {}).then((r) => post({ type: 'edits', edits: r.edits })).catch(() => undefined)

  /* 刷新后选回刚才的元素：源码改完整页刷新，用户不该每改一次都要重新点一遍 */
  const restore = () => {
    const saved = sessionStorage.getItem(RESTORE_KEY)
    if (!saved) return
    let target: { src: string; level: number }
    try { target = JSON.parse(saved) } catch { return }
    let tries = 0
    const mine = selectSeq
    const attempt = () => {
      if (mine !== selectSeq || playing()) return
      const el = canvas()?.querySelector(`[data-fm-src="${CSS.escape(target.src)}"]`)
      if (el && el.getBoundingClientRect().width > 0) {
        const box = el.getBoundingClientRect()
        void select(el, box.right, box.top, target.level)
        return
      }
      if (tries++ < 40) requestAnimationFrame(attempt)
    }
    requestAnimationFrame(attempt)
  }
  restore()

  const clear = (silent = false) => {
    resetPreview()
    selectSeq++
    selection = null
    overlap = null
    region = null
    resize.disconnect()
    sessionStorage.removeItem(RESTORE_KEY)
    cancelAnimationFrame(raf)
    raf = 0
    ui.sel.style.display = 'none'
    ui.region.style.display = 'none'
    if (!silent) post({ type: 'deselect' })
  }

  const inCanvas = (x: number, y: number) => {
    const box = canvas()?.getBoundingClientRect()
    return Boolean(box && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom)
  }
  const normAt = (x: number, y: number) => {
    const box = canvas()!.getBoundingClientRect()
    return { x: Math.min(1, Math.max(0, (x - box.left) / box.width)), y: Math.min(1, Math.max(0, (y - box.top) / box.height)) }
  }

  let hoverRaf = 0
  let hoverPoint = { x: 0, y: 0 }
  const onLeave = () => {
    cancelAnimationFrame(hoverRaf)
    hoverRaf = 0
    ui.hover.style.display = 'none'
  }
  const hover = () => {
    hoverRaf = 0
    const { x, y } = hoverPoint
    const root = canvas()
    const cand = !playing() && root && inCanvas(x, y)
      ? withPaintedLayers(() => preferredCandidate(root, hitCandidates(root, x, y, player.getCurrentFrame())))
      : null
    if (!cand) { ui.hover.style.display = 'none'; return }
    if (cand.kind === 'region') {
      if (selection?.hitRegion?.id === cand.region.id && selection.level === 0) { ui.hover.style.display = 'none'; return }
      ui.hoverTag.textContent = cand.region.label
      ui.place(ui.hover, regionScreenBox(cand.host, cand.region.rect))
      return
    }
    const el = cand.node
    if (selection?.host === el && !selection.hitRegion && selection.level === 0) { ui.hover.style.display = 'none'; return }
    ui.hoverTag.textContent = labelOf(chainOf(el), 0, el)
    ui.place(ui.hover, el.getBoundingClientRect())
  }
  // 视频不截获指针。首击由常驻 iframe 接住，松手过早时等代理交还画面再按新帧命中。
  let proxy = false
  let deferredUp: PointerEvent | null = null
  const onDown = (e: PointerEvent) => {
    if (e.button !== 0 || press) return
    if (proxy) post({ type: 'proxy-interact' })
    onLeave()
    if (!inCanvas(e.clientX, e.clientY)) { if (selection || region) clear(); return }
    // 阻止浏览器默认选中文字后，显式把键盘焦点从宿主输入框移到画布。
    window.focus()
    e.preventDefault()
    e.stopPropagation()
    press = { x: e.clientX, y: e.clientY, pointerId: e.pointerId, dragging: false, startNorm: normAt(e.clientX, e.clientY) }
    /* 拿不到指针（极少数合成事件）也不影响点选 */
    try { (proxy ? document.documentElement : e.target as Element).setPointerCapture?.(e.pointerId) } catch { /* 忽略 */ }
  }
  const onMove = (e: PointerEvent) => {
    if (press && press.pointerId === e.pointerId) {
      if (!press.dragging && Math.hypot(e.clientX - press.x, e.clientY - press.y) > DRAG_THRESHOLD) {
        press.dragging = true
        if (playing()) player.pause()
        clear()
        ui.hover.style.display = 'none'
      }
      if (press.dragging) {
        ui.place(ui.region, new DOMRect(Math.min(press.x, e.clientX), Math.min(press.y, e.clientY), Math.abs(e.clientX - press.x), Math.abs(e.clientY - press.y)))
      }
      return
    }
    if (proxy || playing() || press) return
    hoverPoint = { x: e.clientX, y: e.clientY }
    if (!hoverRaf) hoverRaf = requestAnimationFrame(hover)
  }
  const onCancel = (e: PointerEvent) => {
    if (press?.pointerId !== e.pointerId) return
    if (press.dragging) ui.region.style.display = 'none'
    press = null
  }
  const onUp = (e: PointerEvent) => {
    const p = press
    if (!p || p.pointerId !== e.pointerId) return
    if (proxy) {
      e.preventDefault()
      e.stopPropagation()
      deferredUp = e
      return
    }
    press = null
    e.preventDefault()
    e.stopPropagation()
    if (playing()) player.pause()
    if (p.dragging) {
      const end = normAt(e.clientX, e.clientY)
      const rect = { x: Math.min(p.startNorm.x, end.x), y: Math.min(p.startNorm.y, end.y), w: Math.abs(end.x - p.startNorm.x), h: Math.abs(end.y - p.startNorm.y) }
      if (rect.w < 0.01 || rect.h < 0.01) { ui.region.style.display = 'none'; return }
      const box = regionBox(rect)
      if (!box) { clear(); return }
      region = rect
      lastBox = ''
      ui.place(ui.region, box)
      post({ type: 'region', rect, frame: player.getCurrentFrame(), client: { x: e.clientX, y: e.clientY },
        box: { x: box.left, y: box.top, w: box.width, h: box.height } })
      return
    }
    const root = canvas()
    if (!root) return
    const stack = withPaintedLayers(() => hitCandidates(root, e.clientX, e.clientY, player.getCurrentFrame()))
    const picked = preferredCandidate(root, stack)
    if (picked) void selectCandidate(picked, e.clientX, e.clientY, stack)
    else clear()
  }
  const onClick = (e: MouseEvent) => { if (inCanvas(e.clientX, e.clientY)) { e.preventDefault(); e.stopPropagation() } }

  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing || e.altKey || !isLiveShortcut(e)) return
    if (e.target instanceof HTMLElement && (e.target.isContentEditable ||
      e.target.closest('input, textarea, select, [role="textbox"]'))) return
    e.preventDefault()
    const { key, code, ctrlKey, metaKey, shiftKey, repeat } = e
    post({ type: 'shortcut', key, code, ctrlKey, metaKey, shiftKey, repeat })
  }

  const onState = () => {
    if (playing()) {
      onLeave()
      if (selection || region) clear()
    }
  }

  const onMessage = (e: MessageEvent) => {
    if (e.source !== window.parent) return
    const cmd = e.data as LiveCommand
    if (!cmd || cmd.fm !== 'live') return
    if (cmd.type === 'proxy') {
      proxy = cmd.active
      if (proxy) {
        onLeave()
        if (selection || region) clear()
      } else if (deferredUp) {
        const pending = deferredUp
        deferredUp = null
        onUp(pending)
      }
    }
    else if (cmd.type === 'clear-selection') clear(true)
    else if (cmd.type === 'seek' && Math.round(cmd.frame) !== player.getCurrentFrame()
      && (selection || ui.region.style.display === 'block')) clear()
    else if (cmd.type === 'frame-depth' && !playing() && cmd.frame === player.getCurrentFrame()) {
      const root = canvas()
      if (root) post({ type: 'frame-depth', frame: cmd.frame, requestId: cmd.requestId,
        depths: withPaintedLayers(() => frameDepth(root, cmd.sources)) })
    }
    else if (cmd.type === 'select-overlap' && overlap && !playing() && cmd.token === overlap.token &&
        player.getCurrentFrame() === overlap.frame && Number.isInteger(cmd.index)) {
      const { candidates, x, y } = overlap
      const cand = candidates[cmd.index]
      if (!cand) return
      const targetEl = cand.kind === 'region' ? cand.host : cand.node
      if (targetEl?.isConnected && canvas()?.contains(targetEl)) void selectCandidate(cand, x, y, candidates)
    }
    else if (cmd.type === 'select-level' && selection) {
      resetPreview()
      selection.level = Math.max(0, Math.min(cmd.level, selection.levels.length - 1))
      const info = describe(selection.levels, selection.level, selection.host, selection.hitRegion, selection.regionHost)
      if (!info) return
      lastBox = ''
      track()
      remember()
      post({ type: 'select', element: info, client: { x: info.box.x + info.box.w, y: info.box.y } })
    }
    else if (cmd.type === 'preview-style') previewStyle(cmd.level, cmd.key, cmd.value)
    else if (cmd.type === 'preview-reset') resetPreview()
    else if (cmd.type === 'commit') void commit(cmd)
    else if (cmd.type === 'undo') void undo()
    else if (cmd.type === 'select-seq') {
      /* 从时间线点选 <Sequence> 片段：跳到合理帧并定位高亮对应画面容器（单 Canvas 透明层尝试自动框选物体） */
      clear(true)
      const mine = selectSeq
      player.pause()
      player.seekTo(Math.max(0, Math.min(durationInFrames - 1, cmd.frame)))
      let tries = 0
      const find = () => {
        if (mine !== selectSeq || playing()) return
        const entry = registry.getSequences().get(cmd.seqId)
        const host = entry?.refForOutline?.current
        if (host && host.getBoundingClientRect().width > 0) {
          const innerCanvas = host instanceof HTMLCanvasElement ? host : host.querySelector('canvas')
          const box = host.getBoundingClientRect()
          if (innerCanvas && !readHostHitRegions(innerCanvas, player.getCurrentFrame()).length) {
            const cx = box.left + box.width * 0.5
            const cy = box.top + box.height * 0.5
            const hit = probeCanvasAt(innerCanvas, cx, cy, player.getCurrentFrame())
            if (hit?.kind === 'blob') {
              const label = registry.displayNameOf(cmd.seqId) || entry?.displayName || registry.sequenceName(entry!) || '画布物体'
              const reg: HitRegionEntry = {
                id: `auto-seq:${cmd.seqId}`,
                label,
                rect: hit.rect,
                z: 0,
                kind: 'shape',
                ...(host.getAttribute('data-fm-src') ? { src: host.getAttribute('data-fm-src')! } : {}),
              }
              void select(host, box.right, box.top, 0, true, undefined, reg, innerCanvas)
              return
            }
          }
          void select(host, box.right, box.top, 0, true)
          return
        }
        if (tries++ < 12) requestAnimationFrame(find)
      }
      requestAnimationFrame(() => requestAnimationFrame(find))
    }
    else if (cmd.type === 'select-src') {
      /* 从轨道选元素：跳到它出现的那一帧，等画面更新后找到它（组件调用处没有自己的节点，就找链上含它的那个） */
      clear(true)
      const mine = selectSeq
      player.pause()
      player.seekTo(Math.max(0, Math.min(durationInFrames - 1, cmd.frame)))
      let tries = 0
      const find = () => {
        if (mine !== selectSeq || playing()) return
        const root = canvas()
        const direct = root?.querySelector(`[data-fm-src="${CSS.escape(cmd.src)}"]`)
        let el: Element | null = direct && direct.getBoundingClientRect().width > 0 ? direct : null
        let level = 0
        if (!el && root) {
          for (const node of root.querySelectorAll('[data-fm-src]')) {
            if (node.getBoundingClientRect().width <= 0) continue
            const i = chainOf(node).findIndex((l) => l.item.src === cmd.src)
            if (i >= 0) { el = node; level = i; break }
          }
        }
        if (el) {
          const box = el.getBoundingClientRect()
          void select(el, box.right, box.top, level, true)
          return
        }
        if (tries++ < 12) requestAnimationFrame(find)
      }
      requestAnimationFrame(() => requestAnimationFrame(find))
    }
  }

  document.addEventListener('pointerdown', onDown, true)
  document.addEventListener('pointermove', onMove, true)
  document.addEventListener('pointercancel', onCancel, true)
  document.addEventListener('pointerup', onUp, true)
  document.addEventListener('click', onClick, true)
  document.addEventListener('pointerleave', onLeave)
  window.addEventListener('keydown', onKey)
  // 在播放器处理 seek 前比较帧号，同帧同步不应清掉批注。
  window.addEventListener('message', onMessage, true)
  player.addEventListener('frameupdate', track)
  window.addEventListener('resize', track)
  player.addEventListener('play', onState)
  player.addEventListener('pause', onState)
  return () => {
    document.removeEventListener('pointerdown', onDown, true)
    document.removeEventListener('pointermove', onMove, true)
    document.removeEventListener('pointercancel', onCancel, true)
    document.removeEventListener('pointerup', onUp, true)
    document.removeEventListener('click', onClick, true)
    document.removeEventListener('pointerleave', onLeave)
    window.removeEventListener('keydown', onKey)
    window.removeEventListener('message', onMessage, true)
    player.removeEventListener('frameupdate', track)
    window.removeEventListener('resize', track)
    player.removeEventListener('play', onState)
    player.removeEventListener('pause', onState)
    cancelAnimationFrame(raf)
    onLeave()
    selectSeq++
    resize.disconnect()
    ui.layer.remove()
    ui.style.remove()
  }
}
