/**
 * 画布取景：节点应该放进全幅无界画布的哪一块安全区。
 *
 * 画布铺满整个内容区，四周只有轻盈悬浮微岛（顶部左右身份/动作胶囊、底部微坞、
 * 按需浮出的左侧节点抽屉与右侧检查器）。所有「适应画布」都按避开当前可见浮岛
 * 后的安全区计算，节点不会被压在下面。
 */
import { prefersReducedMotion } from '@/shared/hooks/useReducedMotion'
import type { Edge, Node, ReactFlowInstance } from '@xyflow/react'

/** React Flow 的视口动画使用毫秒参数，需在每次手势开始时读取系统与应用设置。 */
export function canvasDuration(kind: 'micro' | 'panel' = 'panel'): number {
  if (prefersReducedMotion()) return 0
  return kind === 'micro' ? 140 : 220
}

type Flow = ReactFlowInstance<Node, Edge>
type FitOptions = Omit<NonNullable<Parameters<Flow['fitView']>[0]>, 'padding'>
export interface CanvasSafeArea { top: number; right: number; bottom: number; left: number }
export interface CanvasSize { width: number; height: number }

/** 画布四周的基础留白（像素） */
const EDGE = 44

/** 浮在画布右侧的检查器挡住的宽度；没打开时为 0 */
export function overlayInset(wrap: HTMLElement | null): number {
  if (!wrap) return 0
  const canvas = wrap.getBoundingClientRect()
  const el = wrap.closest('.wfe')?.querySelector<HTMLElement>('.wfe-inspector:not([hidden])')
  if (!el) return 0
  const rect = el.getBoundingClientRect()
  return rect.width > 0 && rect.left > canvas.left && rect.left < canvas.right ? Math.round(canvas.right - rect.left) : 0
}

/** 节点浮盘改为底部微坞上方紧凑浮卡，不再遮挡画布左侧。 */
export function leftOverlayInset(_wrap: HTMLElement | null): number {
  return 0
}

/** 画布里节点不该进入的四边距离：顶部让开悬浮胶囊、底部让开微坞、左右让开已打开浮岛 */
export function canvasSafeArea(wrap: HTMLElement | null): CanvasSafeArea {
  const area = { top: 68, right: EDGE, bottom: 88, left: EDGE }
  if (!wrap) return area
  const canvas = wrap.getBoundingClientRect()
  const dock = wrap.querySelector<HTMLElement>('.wfe-dock')?.getBoundingClientRect()
  if (dock && dock.height > 0) area.bottom = Math.max(82, Math.round(canvas.bottom - dock.top) + 32)
  const rightInset = overlayInset(wrap)
  if (rightInset) area.right = rightInset + 22
  const leftInset = leftOverlayInset(wrap)
  if (leftInset) area.left = leftInset + 22
  return area
}

/** 参与取景的节点：泳道是容器，隐藏的（未聚焦阶段）不算 */
export function layoutNodes(flow: Flow): Node[] {
  return flow.getNodes().filter((n) => n.type !== 'lane' && !n.hidden)
}

/** 按安全区适应画布；其余选项同 fitView */
export function fitCanvas(flow: Flow, wrap: HTMLElement | null, options: FitOptions = {}) {
  const s = canvasSafeArea(wrap)
  return flow.fitView({
    minZoom: 0.25,
    maxZoom: 1.05,
    ...options,
    padding: { top: `${s.top}px`, right: `${s.right}px`, bottom: `${s.bottom}px`, left: `${s.left}px` },
  })
}

/* 因为检查器 / 运行记录打开而缩小时记下原缩放，关上后最多回到这个缩放，不会越开越小 */
const zoomBeforeShrink = new WeakMap<HTMLElement, { zoom: number } & CanvasSize>()

/**
 * 可见区域从 prev 变成 next（检查器、运行记录、侧栏开合）：
 * 之前整张图都在视野里，就按新区域重新适配，返回 true；
 * 用户放大在看局部时不动缩放，返回 false，由调用方决定是否平移。
 */
export function reframeCanvas(flow: Flow, wrap: HTMLElement | null, prev: CanvasSize, next: CanvasSize): boolean {
  if (!wrap) return false
  const nodes = layoutNodes(flow)
  if (!nodes.length) return false
  const { x, y, zoom } = flow.getViewport()
  const b = flow.getNodesBounds(nodes)
  const wasWhole = b.x * zoom + x >= -2 && (b.x + b.width) * zoom + x <= prev.width + 2
    && b.y * zoom + y >= -2 && (b.y + b.height) * zoom + y <= prev.height + 2
  const shrinking = next.width < prev.width || next.height < prev.height
  const memory = zoomBeforeShrink.get(wrap)
  if (!wasWhole && !(memory && !shrinking)) return false
  let maxZoom = zoom
  if (shrinking) {
    if (!memory) zoomBeforeShrink.set(wrap, { zoom, ...prev })
  } else if (memory) {
    maxZoom = Math.min(1.05, Math.max(zoom, memory.zoom))
    if (next.width >= memory.width && next.height >= memory.height) zoomBeforeShrink.delete(wrap)
  }
  const s = canvasSafeArea(wrap)
  const fitZoom = Math.min((wrap.clientWidth - s.left - s.right) / b.width, (wrap.clientHeight - s.top - s.bottom) / b.height)
  const picked = nodes.find((n) => n.selected)
  if (fitZoom < READABLE_ZOOM && picked) {
    const near = new Set([picked.id])
    for (const e of flow.getEdges()) {
      if (e.source === picked.id) near.add(e.target)
      if (e.target === picked.id) near.add(e.source)
    }
    const focus = nodes.filter((n) => near.has(n.id))
    void fitCanvas(flow, wrap, { nodes: focus.map((n) => ({ id: n.id })), minZoom: READABLE_ZOOM, maxZoom: Math.max(READABLE_ZOOM, maxZoom) })
    return true
  }
  void fitCanvas(flow, wrap, { nodes: nodes.map((n) => ({ id: n.id })), maxZoom })
  return true
}

/** 让位重新取景时的最低缩放：再小节点标题和端口字就读不清 */
const READABLE_ZOOM = 0.6

/** 运行开始 / 失败时运行记录是否自动展开 */
export function roomForRunLog(): boolean {
  return window.innerWidth >= 1100 && window.innerHeight >= 760
}
