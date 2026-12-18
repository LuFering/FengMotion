import { memo } from 'react'
import type * as React from 'react'
import { ARTIFACT_KIND_MAP, defForNode, type WfEdgeInstance, type WfNodeInstance } from '@/features/workflow/model/workflowTemplates'
import { NODE_COPY } from '@/features/workflow/model/editorNodes'
import { nodeCategory } from '@/features/workflow/model/nodeCategories'
import { layeredLayout } from '@/features/workflow/model/graphLayout'

/* 每个节点是一格「小分镜」：上面 56×36 的画框（约 16:10），下面一行 10px 名称 */
const FRAME = { w: 56, h: 36 }
const NODE = { width: FRAME.w, height: 50, colGap: 18, rowGap: 10 }
/* 节点太多（分阶段工作流 22 个）时只画小方格和连线，不放字 */
const COMPACT = { width: 18, height: 12, colGap: 9, rowGap: 5 }
const COMPACT_ABOVE = 8
/* 目录行流程条（variant="strip"）：一律小方格不放字，比 COMPACT 大一号，在 50px 高的缩略框里按约 1:1 画清 */
const STRIP = { width: 22, height: 14, colGap: 10, rowGap: 6 }

export interface PreviewStepStatus {
  id: string
  status: string
  checkpoint?: boolean
}

function laneLayout(all: WfNodeInstance[], items: WfNodeInstance[]) {
  const lanes = all.filter((n) => n.type === 'lane').sort((a, b) => a.position.y - b.position.y)
  if (!lanes.length) return null
  const laneById = new Map(lanes.map((l, i) => [l.id, i]))
  const rowOf = (n: WfNodeInstance) => {
    const own = n.parentId ? laneById.get(n.parentId) : undefined
    if (own !== undefined) return own
    let best = 0, dist = Infinity
    lanes.forEach((l, i) => {
      const top = l.position.y, bottom = top + (l.height ?? 148)
      const d = n.position.y < top ? top - n.position.y : n.position.y > bottom ? n.position.y - bottom : 0
      if (d < dist) { dist = d; best = i }
    })
    return best
  }
  const absX = (n: WfNodeInstance) => n.position.x + (n.parentId ? all.find((l) => l.id === n.parentId)?.position.x ?? 0 : 0)
  const rows = lanes.map(() => [] as WfNodeInstance[])
  for (const n of items) rows[rowOf(n)].push(n)
  const filled = rows.filter((r) => r.length).map((r) => r.sort((a, b) => absX(a) - absX(b)))
  const positions: Record<string, { x: number; y: number }> = {}
  const cols: Record<string, number> = {}
  filled.forEach((row, r) => row.forEach((n, c) => {
    positions[n.id] = { x: c * (COMPACT.width + COMPACT.colGap), y: r * (COMPACT.height + COMPACT.rowGap) }
    cols[n.id] = c
  }))
  const maxCols = Math.max(...filled.map((r) => r.length))
  return {
    positions, cols, rowOf: (id: string) => Math.round(positions[id].y / (COMPACT.height + COMPACT.rowGap)),
    width: maxCols * COMPACT.width + (maxCols - 1) * COMPACT.colGap,
    height: filled.length * COMPACT.height + (filled.length - 1) * COMPACT.rowGap,
  }
}

const labelOf = (node: WfNodeInstance) =>
  NODE_COPY[node.type]?.title
  ?? (node.type === 'artifact' ? ARTIFACT_KIND_MAP[String(node.params.kind ?? '')]?.label : undefined)
  ?? defForNode(node, { includeLegacy: true })?.label
  ?? node.type

function FrameGlyph({ type }: { type: string }) {
  const { w, h } = FRAME
  const box = <rect className="wf-sb-frame" x="0.5" y="0.5" width={w - 1} height={h - 1} rx="4" />
  switch (type) {
    case 'prompt':
      return <>{box}<path className="wf-sb-ink" d="M9 11h36M9 17h30M9 23h20" /></>
    case 'refs':
      return <>{[0, 1, 2, 3].map((i) => <rect key={i} className="wf-sb-tile" data-i={i} x={i % 2 ? 29 : 1} y={i < 2 ? 1 : 19} width="26" height="16" rx="3" />)}</>
    case 'capability':
      return <><rect className="wf-sb-frame" x="9.5" y="2.5" width="37" height="22" rx="3" opacity=".45" /><rect className="wf-sb-frame" x="5.5" y="6.5" width="45" height="25" rx="3" opacity=".7" /><rect className="wf-sb-frame" x="1.5" y="10.5" width="53" height="25" rx="3" /><path className="wf-sb-mark" d="M22 23l4 -4 4 4 4 -4" /></>
    case 'create':
      return <><rect className="wf-sb-screen" x="0.5" y="0.5" width={w - 1} height={h - 1} rx="4" /><path className="wf-sb-play" d="M24 12.5v11l9 -5.5z" /></>
    case 'review':
      return <><rect className="wf-sb-screen" x="0.5" y="0.5" width={w - 1} height={h - 1} rx="4" /><path className="wf-sb-mark" d="M8 13v-5h6M42 8h6v5M48 23v5h-6M14 28h-6v-5" /></>
    case 'delivery':
      return <><rect className="wf-sb-done" x="0.5" y="0.5" width={w - 1} height={h - 1} rx="4" /><path className="wf-sb-mark" d="M21 18.5l5 5 9 -10" /></>
    case 'artifact':
      return <><path className="wf-sb-frame" d="M14.5 .5h20l7 7v28h-27z" /><path className="wf-sb-ink" d="M19 15h18M19 21h18M19 27h11" /></>
    case 'gate':
      return <path className="wf-sb-gate" d="M28 3l15 15 -15 15 -15 -15z" />
    default:
      return box
  }
}

function stepStateTone(status?: string): 'done' | 'running' | 'waiting' | 'failed' | 'idle' {
  switch (status) {
    case 'completed': return 'done'
    case 'running': return 'running'
    case 'awaiting_confirmation':
    case 'needs_input': return 'waiting'
    case 'failed':
    case 'cancelled':
    case 'stale': return 'failed'
    default: return 'idle'
  }
}

/**
 * 来源技能微型步骤图：不再在极小方框里塞残缺中文，改用与通用分镜图一致的几何节点 + 蛇形连线，
 * 突出真实步骤数、确认点位置（菱形徽记）及来自后端的实时完成进度。
 */
function SkillStepsMiniMap({ nodes, stepStatuses }: {
  nodes: WfNodeInstance[]
  stepStatuses?: PreviewStepStatus[]
}) {
  const count = nodes.length
  const cols = count <= 5 ? count : count <= 8 ? 4 : 5
  const rows = Math.ceil(count / cols)
  const cellW = 28
  const cellH = 16
  const colGap = 16
  const rowGap = 14
  const pad = 4

  const statusById = new Map<string, PreviewStepStatus>()
  stepStatuses?.forEach((s) => statusById.set(s.id, s))

  const coords = nodes.map((node, i) => {
    const r = Math.floor(i / cols)
    const rev = r % 2 === 1
    const c = rev ? cols - 1 - (i % cols) : i % cols
    const stepId = typeof node.params.stepId === 'string'
      ? node.params.stepId
      : node.id.startsWith('skill-step:') ? node.id.slice('skill-step:'.length) : node.id
    const live = statusById.get(stepId)
    const checkpoint = live ? !!live.checkpoint : Boolean(node.params.checkpoint)
    return {
      id: node.id,
      x: c * (cellW + colGap),
      y: r * (cellH + rowGap),
      row: r,
      col: c,
      rev,
      checkpoint,
      tone: stepStateTone(live?.status),
    }
  })

  const width = cols * cellW + (cols - 1) * colGap
  const height = rows * cellH + (rows - 1) * rowGap

  return (
    <svg
      className="wf-graph-preview"
      data-skill-steps
      viewBox={`${-pad} ${-pad} ${width + pad * 2} ${height + pad * 2}`}
      preserveAspectRatio="xMidYMid meet"
      aria-hidden="true"
      style={{ '--nw': width + pad * 2 } as React.CSSProperties}
    >
      {coords.slice(1).map((curr, idx) => {
        const prev = coords[idx]
        const sameRow = prev.row === curr.row
        let d: string
        if (sameRow) {
          const leftToRight = curr.x > prev.x
          const x1 = leftToRight ? prev.x + cellW + 1 : prev.x - 1
          const x2 = leftToRight ? curr.x - 1 : curr.x + cellW + 1
          const y = prev.y + cellH / 2
          d = `M${x1},${y} L${x2},${y}`
        } else {
          const x = prev.x + cellW / 2
          const y1 = prev.y + cellH + 1
          const y2 = curr.y - 1
          d = `M${x},${y1} L${x},${y2}`
        }
        const done = prev.tone === 'done'
        return (
          <g key={`${prev.id}->${curr.id}`}>
            <path className="wf-sb-edge" data-done={done || undefined} d={d} />
            <path className="wf-sb-trace" pathLength={1} style={{ '--col': Math.min(idx, 8) * 0.55 } as React.CSSProperties} d={d} />
          </g>
        )
      })}
      {coords.map((item, idx) => (
        <g
          key={item.id}
          className="wf-sb wf-sb-step"
          data-tone={item.tone}
          data-cp={item.checkpoint || undefined}
          transform={`translate(${item.x},${item.y})`}
          style={{ '--col': Math.min(idx, 8) * 0.55 } as React.CSSProperties}
        >
          <rect className="wf-sb-step-box" x="0.5" y="0.5" width={cellW - 1} height={cellH - 1} rx="4" />
          {item.tone === 'done'
            ? <path className="wf-sb-step-check" d="M10.5 8.2l2.4 2.4 4.6-5" />
            : item.checkpoint
              ? <path className="wf-sb-step-cp" d="M14 4.2l3.8 3.8-3.8 3.8-3.8-3.8z" />
              : <line className="wf-sb-step-bar" x1="8" y1="8" x2="20" y2="8" />}
        </g>
      ))}
    </svg>
  )
}

/* 目录行流程条：方格按节点类别着色（--cat-*，见 workflow.css），检查点画成菱形 */
function StripGraph({ items, pos, paths, colOf, width, height }: {
  items: WfNodeInstance[]
  pos: Record<string, { x: number; y: number }>
  paths: { id: string; col: number; d: string }[]
  colOf: (id: string) => number
  width: number
  height: number
}) {
  const pad = 2, w = STRIP.width, h = STRIP.height
  return (
    <svg className="wf-graph-preview" data-strip
         viewBox={`${-pad} ${-pad} ${width + pad * 2} ${height + pad * 2}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true"
         style={{ '--nw': width + pad * 2 } as React.CSSProperties}>
      {paths.map((p) => <g key={p.id}><path className="wf-sb-edge" d={p.d} /><path className="wf-sb-trace" pathLength={1} style={{ '--col': p.col } as React.CSSProperties} d={p.d} /></g>)}
      {items.map((node) => {
        const { x, y } = pos[node.id]
        return (
          <g key={node.id} className="wf-sb" data-cat={nodeCategory(node.type)} transform={`translate(${x},${y})`} style={{ '--col': colOf(node.id) } as React.CSSProperties}>
            {node.type === 'gate'
              ? <path className="wf-sb-gate" d={`M${w / 2} 0.5L${w / 2 + h / 2 - 0.5} ${h / 2}L${w / 2} ${h - 0.5}L${w / 2 - h / 2 + 0.5} ${h / 2}Z`} />
              : <rect className="wf-sb-cell" x="0.5" y="0.5" width={w - 1} height={h - 1} rx="3" />}
          </g>
        )
      })}
    </svg>
  )
}

/**
 * 工作流结构缩略图：不挂 React Flow、不读保存的坐标，按连线关系重新分层排，
 * 所以同一种结构不管用户在画布上怎么摆，卡片上看起来都一样整齐。
 */
export const WorkflowGraphPreview = memo(function WorkflowGraphPreview({ nodes, edges, stepStatuses, variant }: {
  nodes: WfNodeInstance[]
  edges: WfEdgeInstance[]
  stepStatuses?: PreviewStepStatus[]
  /* strip：目录行流程条；不传时与原来完全一致（新建页预设卡片在用） */
  variant?: 'strip'
}) {
  if (nodes.length && nodes.every((node) => node.type === 'skill-step')) {
    return <SkillStepsMiniMap nodes={nodes} stepStatuses={stepStatuses} />
  }
  const items = nodes.filter((n) => n.type !== 'lane' && !n.hidden)
  if (!items.length) {
    return <div className="wf-graph-empty"><svg viewBox="0 0 56 36" aria-hidden="true"><rect x="0.5" y="0.5" width="55" height="35" rx="4" /><path d="M24 18h8m-4-4v8" /></svg><span>空白画布</span></div>
  }
  const strip = variant === 'strip'
  const lanes = laneLayout(nodes, items)
  if (lanes) {
    const ids = new Set(items.map((n) => n.id))
    const links = edges.filter((e) => ids.has(e.source) && ids.has(e.target) && lanes.rowOf(e.source) === lanes.rowOf(e.target))
    if (strip) {
      /* 目录条是横长格子：阶段改为从左到右一列一个，同阶段的节点往下叠 */
      const pos: Record<string, { x: number; y: number }> = {}
      for (const n of items) pos[n.id] = { x: lanes.rowOf(n.id) * (STRIP.width + STRIP.colGap), y: lanes.cols[n.id] * (STRIP.height + STRIP.rowGap) }
      const stages = Math.max(...items.map((n) => lanes.rowOf(n.id))) + 1
      const depth = Math.max(...items.map((n) => lanes.cols[n.id])) + 1
      const paths = links.map((edge) => {
        const a = pos[edge.source], b = pos[edge.target]
        return { id: edge.id, col: lanes.rowOf(edge.source), d: `M${a.x + STRIP.width / 2},${a.y + STRIP.height + 1} L${b.x + STRIP.width / 2},${b.y - 1}` }
      })
      return <StripGraph items={items} pos={pos} paths={paths} colOf={(id) => lanes.rowOf(id)}
        width={stages * STRIP.width + (stages - 1) * STRIP.colGap} height={depth * STRIP.height + (depth - 1) * STRIP.rowGap} />
    }
    const pad = 2, midY = COMPACT.height / 2
    return (
      <svg className="wf-graph-preview" data-compact data-lanes
           viewBox={`${-pad} ${-pad} ${lanes.width + pad * 2} ${lanes.height + pad * 2}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true"
           style={{ '--nw': lanes.width + pad * 2 } as React.CSSProperties}>
        {links.map((edge) => {
          const a = lanes.positions[edge.source], b = lanes.positions[edge.target]
          const d = `M${a.x + COMPACT.width + 1},${a.y + midY} L${b.x - 1},${b.y + midY}`
          return <g key={edge.id}><path className="wf-sb-edge" d={d} /><path className="wf-sb-trace" pathLength={1} style={{ '--col': lanes.cols[edge.source] } as React.CSSProperties} d={d} /></g>
        })}
        {items.map((node) => {
          const { x, y } = lanes.positions[node.id]
          const w = COMPACT.width, h = COMPACT.height
          return (
            <g key={node.id} className="wf-sb" data-cat={nodeCategory(node.type)} transform={`translate(${x},${y})`} style={{ '--col': lanes.cols[node.id] } as React.CSSProperties}>
              {node.type === 'gate'
                ? <path className="wf-sb-gate" d={`M${w / 2} 0.5L${w / 2 + h / 2 - 0.5} ${h / 2}L${w / 2} ${h - 0.5}L${w / 2 - h / 2 + 0.5} ${h / 2}Z`} />
                : <rect className="wf-sb-cell" x="0.5" y="0.5" width={w - 1} height={h - 1} rx="2.5" />}
            </g>
          )
        })}
      </svg>
    )
  }
  if (strip) {
    const ids = new Set(items.map((n) => n.id))
    const links = edges.filter((e) => ids.has(e.source) && ids.has(e.target))
    const layout = layeredLayout(items, links, STRIP)
    const colOf = (id: string) => Math.round(layout.positions[id].x / (STRIP.width + STRIP.colGap))
    const midY = STRIP.height / 2
    const paths = links.map((edge) => {
      const a = layout.positions[edge.source], b = layout.positions[edge.target]
      const x1 = a.x + STRIP.width, y1 = a.y + midY, x2 = b.x, y2 = b.y + midY
      const c = Math.max(4, (x2 - x1) / 2)
      return { id: edge.id, col: colOf(edge.source), d: `M${x1 + 1.5},${y1} C${x1 + c},${y1} ${x2 - c},${y2} ${x2 - 1.5},${y2}` }
    })
    return <StripGraph items={items} pos={layout.positions} paths={paths} colOf={colOf} width={layout.width} height={layout.height} />
  }
  const compact = items.length > COMPACT_ABOVE
  const size = compact ? COMPACT : NODE
  const midY = compact ? COMPACT.height / 2 : FRAME.h / 2
  const ids = new Set(items.map((n) => n.id))
  const links = edges.filter((e) => ids.has(e.source) && ids.has(e.target))
  const layout = layeredLayout(items, links, size)
  const pad = 2
  const colOf = (id: string) => Math.round(layout.positions[id].x / (size.width + size.colGap))
  return (
    <svg className="wf-graph-preview" data-compact={compact || undefined}
         viewBox={`${-pad} ${-pad} ${layout.width + pad * 2} ${layout.height + pad * 2}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true"
         style={{ '--nw': layout.width + pad * 2 } as React.CSSProperties}>
      {links.map((edge) => {
        const a = layout.positions[edge.source], b = layout.positions[edge.target]
        const x1 = a.x + size.width, y1 = a.y + midY, x2 = b.x, y2 = b.y + midY
        const c = Math.max(5, (x2 - x1) / 2)
        const d = `M${x1 + 2},${y1} C${x1 + c},${y1} ${x2 - c},${y2} ${x2 - 2},${y2}`
        return <g key={edge.id}><path className="wf-sb-edge" d={d} /><path className="wf-sb-trace" pathLength={1} style={{ '--col': colOf(edge.source) } as React.CSSProperties} d={d} /></g>
      })}
      {items.map((node) => {
        const { x, y } = layout.positions[node.id]
        return (
          <g key={node.id} className="wf-sb" data-cat={nodeCategory(node.type)} transform={`translate(${x},${y})`} style={{ '--col': colOf(node.id) } as React.CSSProperties}>
            {compact
              ? <rect className="wf-sb-cell" x="0.5" y="0.5" width={size.width - 1} height={size.height - 1} rx="2.5" />
              : <><FrameGlyph type={node.type} /><text x={FRAME.w / 2} y={FRAME.h + 10} textAnchor="middle">{labelOf(node).slice(0, 5)}</text></>}
          </g>
        )
      })}
    </svg>
  )
})
