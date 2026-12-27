import { useState } from 'react'
import { Button } from '@/shared/ui/button'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { roleTitle } from '@/features/bots/model/projectTasks'
import { layeredLayout } from '../model/graphLayout'
import { NODE_COPY } from '../model/editorNodes'
import { nodeCategory } from '../model/nodeCategories'
import { PRODUCTION_NAMES, productionMember } from '../model/production'
import { ProductionFace } from '../model/productionMembers'
import type { ProductionMember, ProductionPlan } from '../model/workflowTypes'
import type { WfGraph } from '../model/workflowTemplates'

const size = { width: 108, height: 88, colGap: 44, rowGap: 28 }
const icons: Record<string, keyof typeof SemIcons> = {
  prompt: 'fileText', refs: 'image', capability: 'layers', create: 'creations', review: 'scan',
  delivery: 'fileVerified', 'skill-step': 'puzzle', station: 'bot', manual: 'checkSquare',
}

interface Entry {
  id: string
  type: string
  title: string
  detail: string
  member?: ProductionMember
}

// 制片节点和技能步骤仅用于预览。保留原图的分支与跨级连接，不改写工作流定义。
function overview(graph: WfGraph, plan?: ProductionPlan) {
  const items: Entry[] = graph.nodes.filter(n => !n.hidden && n.type !== 'lane').map(n => {
    return {
      id: n.id, type: n.type,
      title: String(n.params.title || NODE_COPY[n.type]?.title || n.params.label || n.type),
      detail: String(n.params.instruction || NODE_COPY[n.type]?.description || ''),
      member: productionMember(plan, n.id, n.type),
    }
  })
  const edges: Array<{ source: string; target: string }> = [...graph.edges]
  const steps = items.filter(n => n.type === 'skill-step')
  const main = items.find(n => n.type === 'create')
  for (const side of ['before', 'after'] as const) {
    const first = side === 'before'
    const anchor = (first ? steps[0] : steps.at(-1)) ?? main
    const extra = (plan?.stations ?? []).filter(s => s.side === side).map(({ id, member }) => ({
      id, member, type: member ? 'station' : 'manual',
      title: member && member.role !== 'director' ? roleTitle(member.role) : '人工确认',
      detail: (first ? '前置' : '后置') + (member ? '成员任务' : '确认工作稿'),
    }))
    const chain = first ? [...extra, anchor] : [anchor, ...extra]
    chain.forEach((n, i) => {
      const prev = chain[i - 1]
      if (n && prev) edges.push({ source: prev.id, target: n.id })
    })
    if (first) items.unshift(...extra)
    else items.push(...extra)
  }
  const ids = new Set(items.map(item => item.id))
  const links = edges.filter(e => ids.has(e.source) && ids.has(e.target))
  const layout = layeredLayout(items, links, size)
  items.sort((a, b) => layout.positions[a.id].x - layout.positions[b.id].x)
  return { ...layout, items, links }
}

export function WorkflowOverview({ graph, plan, onLocate }: {
  graph: WfGraph; plan?: ProductionPlan; onLocate?: (id: string) => void
}) {
  const [selected, select] = useState('')
  const { positions, items, links, width, height } = overview(graph, plan)
  if (!items.length) return <div className="flow-blank"><UiIcon icon={SemIcons.workflow} size="lg" />画布中还没有节点</div>
  const current = items.find(n => n.id === selected) ?? items.find(n => n.type === 'create') ?? items[0]
  const byId = new Map(items.map(n => [n.id, n.title]))
  const member = current.member
  const memberName = member && (member.name || PRODUCTION_NAMES[member.role])
  return <section className="flow-map" aria-label="流程预览">
    <div className="flow-map-title"><b>流程结构</b><small>{items.length} 个节点 · {links.length} 条连线</small></div>
    <div className="flow-map-scroll">
      <div className="flow-plot" style={{ width, height }}>
        <svg aria-hidden="true" width={width} height={height}>
          {links.map(({ source, target }, index) => {
            const a = positions[source], b = positions[target]
            const x = a.x + size.width, y = a.y + size.height / 2
            const end = b.y + size.height / 2
            const mid = (x + b.x) / 2
            const route = b.x - x > size.colGap || b.x <= a.x
            const d = route
              ? `M${x},${y} C${x + 30},${y} ${x},-30 ${x + 36},-30 H${b.x - 36} C${b.x},-30 ${b.x - 30},${end} ${b.x},${end}`
              : `M${x},${y} C${mid},${y} ${mid},${end} ${b.x},${end}`
            return <g key={index} data-current={current.id === source || current.id === target}>
              <path d={d} /><circle cx={x} cy={y} r="3" /><path d={`M${b.x - 7},${end - 4}l5,4 -5,4`} />
            </g>
          })}
        </svg>
        {items.map(n => <Button key={n.id} variant="ghost" className="flow-node" aria-pressed={n.id === current.id}
          style={{ left: positions[n.id].x, top: positions[n.id].y, width: size.width, height: size.height }}
          data-cat={n.type === 'skill-step' || n.type === 'station' ? 'make' : nodeCategory(n.type)} onClick={() => select(n.id)}>
          <span><UiIcon icon={SemIcons[icons[n.type] ?? 'workflow']} size="lg" /></span><b>{n.title}</b>
          <small aria-hidden="true">{links.some(e => e.target === n.id) && '来自 '}{links.filter(e => e.target === n.id).map(e => byId.get(e.source)).join('、') || '起点'}</small>
        </Button>)}
      </div>
    </div>
    <div className="flow-inspect" aria-live="polite">
      <div><b>{current.title}</b>{member && <span><ProductionFace role={member.role} name={memberName} />{memberName}</span>}
        {current.detail && <p>{current.detail}</p>}</div>
      {onLocate && <Button size="sm" variant="outline" onClick={() => onLocate(current.id)}>定位节点<UiIcon icon={SemIcons.external} size="sm" /></Button>}
    </div>
  </section>
}
