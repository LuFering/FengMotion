/**
 * 画布取景：节点应该放进画布的哪一块。
 *
 * 画布上压着两样东西：底部的「添加节点 / 缩放」工具条，以及窄窗时浮在右侧的检查器。
 * 所有「适应画布」都按去掉它们之后的安全区来算，节点不会被压在下面；
 * 检查器 / 运行记录开合让可用区域变化时，原来整张图都看得见，就重新适配到新区域。
 */
import type { Edge, Node, ReactFlowInstance } from '@xyflow/react'

type Flow = ReactFlowInstance<Node, Edge>
type FitOptions = Omit<NonNullable<Parameters<Flow['fitView']>[0]>, 'padding'>
export interface CanvasSafeArea { top: number; right: number; bottom: number; left: number }
export interface CanvasSize { width: number; height: number }

/** 画布四周的基础留白（像素） */
const EDGE = 40

/** 浮在画布右侧的检查器挡住的宽度；检查器挤在画布旁边（宽窗）或没打开时为 0 */
export function overlayInset(wrap: HTMLElement | null): number {
  if (!wrap) return 0
  const canvas = wrap.getBoundingClientRect()
  const el = wrap.closest('.wfe')?.querySelector<HTMLElement>('.wfe-inspector:not([hidden])')
  if (!el) return 0
  const rect = el.getBoundingClientRect()
  return rect.width > 0 && rect.left > canvas.left && rect.left < canvas.right ? Math.round(canvas.right - rect.left) : 0
}

/** 画布里节点不该进入的四边距离：底部让开工具条，右侧让开浮动检查器 */
export function canvasSafeArea(wrap: HTMLElement | null): CanvasSafeArea {
  const area = { top: EDGE, right: EDGE, bottom: EDGE, left: EDGE }
  if (!wrap) return area
  const canvas = wrap.getBoundingClientRect()
  const dock = wrap.querySelector<HTMLElement>('.wfe-dock')?.getBoundingClientRect()
  if (dock && dock.height > 0) area.bottom = Math.max(EDGE, Math.round(canvas.bottom - dock.top) + 20)
  const inset = overlayInset(wrap)
  if (inset) area.right = inset + 24
  return area
}

/** 参与取景的节点：泳道是容器，隐藏的（未聚焦阶段）不算 */
export function layoutNodes(flow: Flow): Node[] {
  return flow.getNodes().filter((n) => n.type !== 'lane' && !n.hidden)
}

/** 按安全区适应画布；其余选项同 fitView */
export function fitCanvas(flow: Flow, wrap: HTMLElement | null, options: FitOptions = {}) {
  const s = canvasSafeArea(wrap)
  return flow.fitView({ minZoom: 0.2, maxZoom: 1, ...options, padding: { top: `${s.top}px`, right: `${s.right}px`, bottom: `${s.bottom}px`, left: `${s.left}px` } })
}

/* 因为检查器 / 运行记录打开而缩小时记下原缩放，关上后最多回到这个缩放，不会越开越小 */
const zoomBeforeShrink = new WeakMap<HTMLElement, { zoom: number } & CanvasSize>()

/**
 * 可见区域从 prev 变成 next（检查器、运行记录、侧栏开合）：
 * 之前整张图都在视野里，就按新区域重新适配，返回 true；
 * 用户放大在看局部时不动缩放，返回 false，由调用方决定是否平移。
 * 不带动画：紧接着的「露出选中节点」要读到最终视口。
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
  /* 上次让位时只取了局部：区域恢复时照样回到整图 */
  if (!wasWhole && !(memory && !shrinking)) return false
  let maxZoom = zoom
  if (shrinking) {
    if (!memory) zoomBeforeShrink.set(wrap, { zoom, ...prev })
  } else if (memory) {
    maxZoom = Math.min(1, Math.max(zoom, memory.zoom))
    if (next.width >= memory.width && next.height >= memory.height) zoomBeforeShrink.delete(wrap)
  }
  /* 整张图放进新区域要缩到读不清（窄窗开检查器）：只取选中节点和它的直接上下游，缩放不低于可读下限 */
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

/** 运行开始 / 失败时运行记录是否自动展开：窄窗或矮窗只留标题行（带节点进度），画布不被压扁；用户可以自己展开 */
export function roomForRunLog(): boolean {
  return window.innerWidth >= 1100 && window.innerHeight >= 760
}
