/**
 * 画布布局（纯函数、无依赖）：编辑器「空间编排 / 整理」、新建模板的初始位置、首页缩略图共用。
 * 放在 model 下且不 import 别的模块，模板文件也能用而不形成循环引用。
 */

export type SpatialLayoutMode = 'stage' | 'orbit' | 'layered'

/**
 * 分层布局（编辑器「经典分层」与首页缩略图共用）：列 = 从源头数起的最长路径深度，
 * 同一列的节点从上往下排。默认每列整体垂直居中对齐最高的那一列；
 * align: 'top' 时各列顶边对齐（画布上卡片高矮不一，居中会排成锯齿）。纯函数，不改入参。
 */
export function layeredLayout(
  nodes: Array<{ id: string; height?: number; width?: number }>,
  edges: Array<{ source: string; target: string }>,
  opts: { width: number; height: number; colGap: number; rowGap: number; align?: 'center' | 'top' },
): { positions: Record<string, { x: number; y: number }>; columns: number; width: number; height: number } {
  const ids = new Set(nodes.map((n) => n.id))
  const levels = new Map<string, number>(), visiting = new Set<string>()
  const level = (id: string): number => {
    if (levels.has(id)) return levels.get(id)!
    if (visiting.has(id)) return 0
    visiting.add(id)
    const incoming = edges.filter((e) => e.target === id && ids.has(e.source))
    const depth = incoming.length ? Math.max(...incoming.map((e) => level(e.source))) + 1 : 0
    visiting.delete(id); levels.set(id, depth)
    return depth
  }
  const widths = new Map<number, number>()
  const cols = new Map<number, Array<{ id: string; h: number }>>()
  for (const node of nodes) {
    const col = level(node.id)
    widths.set(col, Math.max(widths.get(col) ?? 0, node.width ?? opts.width))
    cols.set(col, [...(cols.get(col) ?? []), { id: node.id, h: node.height ?? opts.height }])
  }
  const colHeight = (list: Array<{ h: number }>) => list.reduce((sum, n) => sum + n.h, 0) + Math.max(0, list.length - 1) * opts.rowGap
  const tallest = Math.max(0, ...[...cols.values()].map(colHeight))
  const positions: Record<string, { x: number; y: number }> = {}
  const columns = cols.size ? Math.max(...cols.keys()) + 1 : 0
  let width = 0
  for (let col = 0; col < columns; col++) {
    const list = cols.get(col) ?? []
    if (col > 0) width += opts.colGap
    const x = width
    width += widths.get(col) ?? opts.width
    let y = opts.align === 'top' ? 0 : (tallest - colHeight(list)) / 2
    for (const n of list) {
      positions[n.id] = { x, y: Math.round(y) }
      y += n.h + opts.rowGap
    }
  }
  return { positions, columns, width, height: tallest }
}

/** 节点卡片的设计尺寸（workflow-nodes.css）：按角色分化视觉体量 */
export const NODE_WIDTH = 240
const EST_WIDTH: Record<string, number> = { prompt: 234, refs: 234, capability: 234, create: 316, review: 242, delivery: 232, artifact: 236, gate: 232 }
const EST_HEIGHT: Record<string, number> = { prompt: 112, refs: 92, capability: 92, create: 224, review: 118, delivery: 84, artifact: 104, gate: 104 }
export const nodeWidthEstimate = (type: string) => EST_WIDTH[type] ?? NODE_WIDTH
export const nodeHeightEstimate = (type: string) => EST_HEIGHT[type] ?? 140

/** 列间距留给连线弯过去，行间距让同列卡片不贴在一起 */
export const CANVAS_LAYOUT = { width: NODE_WIDTH, colGap: 72, rowGap: 28 }

/** 按连线分层排一张图，返回每个节点的左上角（原点 0,0） */
export function canvasLayout(nodes: Array<{ id: string; type?: string; height?: number }>, edges: Array<{ source: string; target: string }>) {
  const sized = nodes.map((n) => ({ id: n.id, width: nodeWidthEstimate(n.type ?? ''), height: n.height ?? nodeHeightEstimate(n.type ?? '') }))
  return layeredLayout(sized, edges, { ...CANVAS_LAYOUT, height: 130, align: 'top' }).positions
}

const INPUT_TYPES = new Set(['prompt', 'refs', 'capability'])
const STAGE_TYPES = new Set(['create'])
const REVIEW_TYPES = new Set(['review', 'gate'])
const DELIVER_TYPES = new Set(['delivery'])

/**
 * 空间编排布局（纯函数，打破单一水平执行线）：
 * - `stage`（剧场汇流 · 默认）：左侧扇形供料翼 → 中央大监视器主舞台 → 右上交付出口 + 右下审片闭环；
 * - `orbit`（剪辑多轨）：上轨供料 → 中轨核心制作与交付 → 下轨审片反馈台（非编多轨空间叙事）；
 * - `layered`（经典分层）：沿用拓扑深度左至右分层排布。
 */
export function spatialLayout(
  nodes: Array<{ id: string; type?: string; height?: number }>,
  edges: Array<{ source: string; target: string }>,
  mode: SpatialLayoutMode = 'stage',
): Record<string, { x: number; y: number }> {
  if (mode === 'layered' || !nodes.length) return canvasLayout(nodes, edges)

  const inputs = nodes.filter((n) => INPUT_TYPES.has(n.type ?? ''))
  const stages = nodes.filter((n) => STAGE_TYPES.has(n.type ?? ''))
  const reviews = nodes.filter((n) => REVIEW_TYPES.has(n.type ?? ''))
  const deliveries = nodes.filter((n) => DELIVER_TYPES.has(n.type ?? ''))
  const others = nodes.filter(
    (n) => !INPUT_TYPES.has(n.type ?? '') && !STAGE_TYPES.has(n.type ?? '') && !REVIEW_TYPES.has(n.type ?? '') && !DELIVER_TYPES.has(n.type ?? ''),
  )

  // 非标准自由图（如全自定义未知节点）自动回退分层布局
  if (!stages.length && !inputs.length && !reviews.length && !deliveries.length) {
    return canvasLayout(nodes, edges)
  }

  const hOf = (n: { type?: string; height?: number }) => n.height ?? nodeHeightEstimate(n.type ?? '')
  const positions: Record<string, { x: number; y: number }> = {}

  if (mode === 'stage') {
    const gapY = 30
    const inputTotalH = inputs.reduce((s, n) => s + hOf(n), 0) + Math.max(0, inputs.length - 1) * gapY
    const stageTotalH = stages.reduce((s, n) => s + hOf(n), 0) + Math.max(0, stages.length - 1) * 32
    const rightStack = [...deliveries, ...reviews]
    const rightTotalH = rightStack.reduce((s, n) => s + hOf(n), 0) + Math.max(0, rightStack.length - 1) * 36
    const centerY = Math.max(inputTotalH, stageTotalH, rightTotalH, 320) / 2

    // 1. 左侧弧形供料翼（上下微前探、中间轻退，呈柔和聚光扇形汇入中枢）
    let iy = centerY - inputTotalH / 2
    const midIdx = (inputs.length - 1) / 2
    inputs.forEach((n, idx) => {
      const dist = inputs.length > 1 ? Math.abs(idx - midIdx) : 0
      const arcOffset = Math.round(dist * 22)
      positions[n.id] = { x: arcOffset, y: Math.round(iy) }
      iy += hOf(n) + gapY
    })

    // 2. 中央导演监视器舞台（独占视觉中枢）
    const stageX = inputs.length ? 336 : 0
    let sy = centerY - stageTotalH / 2
    stages.forEach((n) => {
      positions[n.id] = { x: stageX, y: Math.round(sy) }
      sy += hOf(n) + 32
    })

    // 3. 右侧升弧闭环：审片仪紧随主监视器右下方构成紧凑返工回环，封片印章舱在右上方优雅收尾
    const reviewX = stageX + (stages.length ? 404 : 0)
    const deliveryX = reviewX + (reviews.length ? 156 : 0)
    let dy = centerY - rightTotalH / 2 - 22
    deliveries.forEach((n) => {
      positions[n.id] = { x: deliveryX, y: Math.round(dy) }
      dy += hOf(n) + 34
    })
    let ry = centerY + 18
    reviews.forEach((n) => {
      positions[n.id] = { x: reviewX, y: Math.round(ry) }
      ry += hOf(n) + 34
    })

    // 4. 其余自由节点排在底部辅轨
    let ox = stageX
    const oy = Math.round(centerY + Math.max(inputTotalH, stageTotalH, rightTotalH) / 2 + 52)
    others.forEach((n) => {
      positions[n.id] = { x: ox, y: oy }
      ox += nodeWidthEstimate(n.type ?? '') + 40
    })

    return positions
  }

  // mode === 'orbit'：非编三轨空间编排（上轨供料 / 中轨核心制作→交付 / 下轨审片反馈）
  const trackGapX = 40
  let topX = 0
  inputs.forEach((n) => {
    positions[n.id] = { x: topX, y: 0 }
    topX += nodeWidthEstimate(n.type ?? '') + trackGapX
  })

  const maxInputH = inputs.reduce((m, n) => Math.max(m, hOf(n)), 0)
  const mainY = inputs.length ? Math.round(maxInputH + 46) : 0
  let mainX = inputs.length > 1 ? 44 : 0
  stages.forEach((n) => {
    positions[n.id] = { x: mainX, y: mainY }
    mainX += nodeWidthEstimate(n.type ?? '') + 96
  })
  deliveries.forEach((n) => {
    positions[n.id] = { x: mainX, y: mainY + 20 }
    mainX += nodeWidthEstimate(n.type ?? '') + 64
  })

  const maxMainH = [...stages, ...deliveries].reduce((m, n) => Math.max(m, hOf(n)), 0)
  const reviewY = mainY + Math.round((maxMainH || 240) + 42)
  let revX = inputs.length > 1 ? 132 : 56
  reviews.forEach((n) => {
    positions[n.id] = { x: revX, y: reviewY }
    revX += nodeWidthEstimate(n.type ?? '') + 56
  })
  others.forEach((n) => {
    positions[n.id] = { x: revX, y: reviewY }
    revX += nodeWidthEstimate(n.type ?? '') + 48
  })

  return positions
}
