import { PRODUCTION_NAMES } from '../../model/production'
import { useEffect, useRef, useState, type DragEvent } from 'react'
import { Background, BackgroundVariant, Handle, MarkerType, Position, ReactFlow, useReactFlow, useNodesInitialized,
  type Edge, type Node, type NodeProps, type ReactFlowProps, type XYPosition } from '@xyflow/react'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { Textarea } from '@/shared/ui/textarea'
import { MenuSelect } from '@/shared/components/MenuSelect'
import { useHarnessSelection } from '@/features/harness/hooks/useHarnessSelection'
import { HarnessModelPicker } from '@/features/harness/components/HarnessModelPicker'
import { CrewCard } from '@/features/bots/components/CrewCards'
import { useCrewAction } from '@/features/bots/components/crewContext'
import { roleTitle, type CrewRole } from '@/features/bots/model/projectTasks'
import { statusOf } from '@/shared/lib/status'
import { ProductionFace } from '../../model/productionMembers'
import type { ProductionMember, ProductionRole, ProductionStation } from '../../model/workflowTypes'
import { taskForNode, pinText, type Progress } from '../../model/production'
import type { Production } from '../../hooks/useProduction'
import { SourceStepCard } from '../SourceStepCard'
import { FmNodeView, LaneView } from '../WorkflowNodes'
import { ReworkEdge } from './ReworkEdge'
import { SignalEdge } from './SignalEdge'
import { canvasDuration } from '../../hooks/editor/canvasFrame'
import { newRequestId } from '../../model/sourceSkillRequests'
import '../../styles/production-canvas.css'

const edgeTypes = { signal: SignalEdge, rework: ReworkEdge }
const roles: CrewRole[] = ['script', 'polish', 'visual', 'subtitle', 'review']
const stationType = 'application/fengmotion-station'
const memberFor = (role: ProductionRole): ProductionMember => ({ role, botId: role })
const stationName = (s: ProductionStation) => s.member && s.member.role !== 'director' ? roleTitle(s.member.role) : '人工确认'

function StationNode({ data }: NodeProps) {
  const { item, state, open } = data as { item: ProductionStation; state?: Progress; open: () => void }
  const status = statusOf(state ?? 'idle')
  return <div className="production-station" data-state={status.s}>
    <Handle type="target" position={Position.Left} isConnectable={false} />
    <Button variant="ghost" className="production-station-title" onClick={open}>
      {item.member && <ProductionFace role={item.member.role} name={item.member.name} />}
      {stationName(item)}
    </Button>
    <div><span>{item.side === 'before' ? '前置' : '后置'} · {item.member?.name || (item.member ? PRODUCTION_NAMES[item.member.role] : '停点')}</span>
      <span><i className="fm-dot" data-s={status.s} /> {status.label}</span></div>
    <Button variant="outline" size="xs" className="nodrag" onClick={open}>{!item.member ? '查看确认' : '委托与成果'}</Button>
    <Handle type="source" position={Position.Right} isConnectable={false} />
  </div>
}
function MonitorNode({ data }: NodeProps) {
  const frame = data.frame as Production['monitor']
  return <div className="production-monitor" data-live={data.live || undefined}>
    {frame ? <img src={frame.url} alt={frame.label} /> : <span>完成制作后可查看真实画面</span>}
    <b>导演监视器 · {frame?.label ?? '待开机'}</b>
  </div>
}
function SkillLane({ data }: NodeProps) { return <div className="production-lane">原技能步骤 · 固定顺序 · v{String(data.revision)}</div> }
const nodeTypes = { fm: FmNodeView, lane: LaneView, 'skill-step': SourceStepCard, station: StationNode, monitor: MonitorNode, protected: SkillLane }

interface CanvasProps extends Omit<ReactFlowProps, 'onCopy'> {
  production: Production
  onRework: (text: string) => void
  onCopy?: (text: string) => void
  readyForAfter?: boolean
}
export function ProductionCanvas({ production: p, nodes = [], edges = [], onRework, onCopy, readyForAfter, children, ...rest }: CanvasProps) {
  const flow = useReactFlow()
  const initialized = useNodesInitialized()
  const [drag, setDrag] = useState<Record<string, XYPosition>>({})
  const [side, setSide] = useState<'before' | 'after'>('after')
  const [adding, setAdding] = useState(false)
  const focused = useRef(false)
  const { plan, workflow: wf, select, selected } = p
  const steps = nodes.filter(n => n.type === 'skill-step')
  const source = !!steps.length
  const before = plan.stations.filter(s => s.side === 'before')
  const after = plan.stations.filter(s => s.side === 'after')
  const main = nodes.find(n => n.data.defType === 'create')
  const start = source ? steps[0] : main
  const end = source ? steps.at(-1) : main
  const extents = nodes.filter(n => !n.hidden)
  const left = Math.min(...extents.map(n => n.position.x), 0)
  const right = Math.max(...extents.map(n => n.position.x + (n.measured?.width || 280)), 260)
  const top = Math.min(...extents.map(n => n.position.y), 0)
  const bottom = Math.max(...extents.map(n => n.position.y + (n.measured?.height || 164)), 100)
  const station = plan.stations.find(n => n.id === selected)
  const selectedNode = nodes.find(n => n.id === selected)
  const selectedType = selectedNode?.type === 'skill-step' ? 'skill-step' : selectedNode?.data.defType
  const editable = station || selectedType === 'create' || selectedType === 'review' || selectedType === 'skill-step'
  const inputNodes = nodes.map(n => {
    const type = n.type === 'skill-step' ? 'skill-step' : n.data.defType
    const state = p.progress[n.id]
    const status = state === 'waiting' ? 'awaiting_info' : state === 'done' ? 'completed' : state
    const data = { ...n.data }
    if (status && !p.active && !data.executionLabel && type !== 'skill-step') data.status = status
    if (type === 'create' && p.monitor) {
      data.monitor = p.monitor
      if (p.facts?.source.dirty || !data.renderFile) data.renderFile = undefined
    }
    if (type === 'create' || type === 'review' || type === 'skill-step') {
      const member = plan.members[n.id] ?? memberFor(type === 'review' ? 'review' : 'director')
      const name = member.name || PRODUCTION_NAMES[member.role]
      data.memberControl = <Button size="icon-xs" variant="outline" className="production-member nodrag nopan" aria-label={'设置执行成员 · ' + name} title={name + ' · ' + (member.engine?.model || '跟随当前模型')}
        onKeyDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); select(n.id); setAdding(false) }}><ProductionFace role={member.role} name={name} /></Button>
    }
    return { ...n, data }
  })
  const controlNodes: Node[] = []
  if (source) {
    controlNodes.push({ id: 'protected-steps', type: 'protected', position: { x: left - 22, y: top - 44 },
      style: { width: right - left + 44, height: bottom - top + 66, pointerEvents: 'none' }, zIndex: -1,
      selectable: false, draggable: false, deletable: false, data: { revision: wf?.sourceIntegrationRevision } })
    controlNodes.push({ id: 'production-monitor', type: 'monitor', position: { x: (left + right) / 2 - 126, y: bottom + 60 },
      selectable: false, draggable: false, deletable: false, data: { frame: p.monitor, live: p.active } })
  }
  const links: Edge[] = []
  const link = (from: string, to: string, rework = false) => links.push({ id: 'production:' + from + ':' + to, source: from, target: to,
    ...(from.startsWith('skill-step:') ? { sourceHandle: 'out' } : {}), ...(to.startsWith('skill-step:') ? { targetHandle: 'in' } : {}),
    type: rework ? 'rework' : 'smoothstep', data: rework ? { active: true, count: p.pins.length, onOpen: () => select(from) } : {},
    selectable: false, deletable: false, reconnectable: false, markerEnd: { type: MarkerType.ArrowClosed } })
  for (const group of [before, after]) group.forEach((item, i) => {
    const isBefore = item.side === 'before'
    const position = drag[item.id] ?? item.position ?? { x: isBefore ? left - 300 * (group.length - i) : right + 68 + 290 * i, y: (isBefore ? start : end)?.position.y ?? 0 }
    controlNodes.push({ id: item.id, type: 'station', position, connectable: false, deletable: false, draggable: !p.active,
      data: { item, state: p.progress[item.id], open: () => { select(item.id); setAdding(false) } } })
    if (i > 0) link(group[i - 1].id, item.id)
    if (start && isBefore && i === group.length - 1) link(item.id, start.id)
    if (end && !isBefore && i === 0) link(end.id, item.id)
    if (end && item.member?.role === 'review' && p.pins.length && p.review?.selection?.nodeId === item.id) link(item.id, end.id, true)
  })
  const reviewId = nodes.find(n => n.data.defType === 'review')?.id
  const issueTarget = [p.review?.selection?.nodeId, reviewId, end?.id].find(id => id && (plan.stations.some(s => s.id === id) || nodes.some(n => n.id === id)))
  const baseEdges = edges.map(edge => edge.type === 'rework' && p.pins.length ? { ...edge,
    data: { active: true, count: p.pins.length, onOpen: () => select(reviewId) } } : edge)
  useEffect(() => {
    if (!initialized || focused.current || !p.initialNodeId) return
    const id = p.initialNodeId
    const timer = window.setTimeout(() => {
      if (!flow.getNode(id)) return
      focused.current = true
      void flow.fitView({ nodes: [{ id }], padding: .45, maxZoom: 1, duration: canvasDuration() })
    }, 300)
    return () => clearTimeout(timer)
  }, [flow, initialized, p.initialNodeId])
  const add = (role: CrewRole | 'manual', position?: XYPosition) => {
    if (p.active || !start) return
    const id = 'station-' + newRequestId()
    const item: ProductionStation = { id, side, position, member: role === 'manual' ? undefined : memberFor(role) }
    p.save({ ...plan, stations: [...plan.stations, item] })
    setAdding(false); select(id)
    if (!position) window.setTimeout(() => void flow.fitView({ padding: .12, maxZoom: 1, duration: canvasDuration() }), 90)
  }
  const drop = (e: DragEvent) => {
    const role = e.dataTransfer.getData(stationType)
    if (!roles.includes(role as CrewRole) && role !== 'manual') return
    e.preventDefault(); e.stopPropagation()
    add(role as CrewRole | 'manual', flow.screenToFlowPosition({ x: e.clientX - 105, y: e.clientY - 52 }))
  }
  return <>
    <ReactFlow {...rest} nodes={[...controlNodes, ...inputNodes]} edges={[...baseEdges, ...links]} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
      onDragOver={e => { if (e.dataTransfer.types.includes(stationType)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy' } }} onDrop={drop}
      onNodeDragStart={(event, node, all) => { if (node.type !== 'station') rest.onNodeDragStart?.(event, node, all) }}
      onNodeDragStop={(event, node, all) => {
        if (node.type === 'station') {
          p.save({ ...plan, stations: plan.stations.map(item => item.id === node.id ? { ...item, position: node.position } : item) })
          setDrag({})
        } else rest.onNodeDragStop?.(event, node, all)
      }}
      onNodesChange={changes => {
        const move = changes.filter(c => c.type === 'position' && c.id.startsWith('station-'))
        if (move.length) setDrag(old => ({ ...old, ...Object.fromEntries(move.flatMap(c => c.type === 'position' && c.position ? [[c.id, c.position]] : [])) }))
        const base = changes.filter(c => 'id' in c && nodes.some(n => n.id === c.id))
        if (base.length) rest.onNodesChange?.(base)
      }}
      onPaneClick={e => { setAdding(false); select(undefined); rest.onPaneClick?.(e) }}>
      <Background variant={BackgroundVariant.Dots} gap={22} size={1.15} bgColor="var(--canvas)" />{children}
    </ReactFlow>
    {start && <div className="production-toolbar">
      {p.failed && <span role="status">项目进度暂不可用</span>}
      {!!p.pins.length && <Button size="sm" variant="outline" onClick={() => select(issueTarget)}>返工清单 · {p.pins.length}</Button>}
      <Button size="sm" variant="outline" aria-expanded={adding} onClick={() => { select(undefined); setAdding(!adding) }}>＋ 制片节点</Button>
    </div>}
    {adding && <aside className="production-inspector" aria-label="添加制片节点">
      <b>点选或拖入画布</b>
      <MenuSelect field label="顺序" ariaLabel="加入位置" value={side} onChange={s => setSide(s as typeof side)} options={[{ value: 'before', label: '制作之前' }, { value: 'after', label: '制作之后' }]} />
      {roles.map(role => <Button key={role} draggable variant="outline" disabled={p.active} onDragStart={e => e.dataTransfer.setData(stationType, role)} onClick={() => add(role)}>
        <ProductionFace role={role} />{PRODUCTION_NAMES[role]} · {roleTitle(role)}</Button>)}
      <Button draggable variant="outline" disabled={p.active} onDragStart={e => e.dataTransfer.setData(stationType, 'manual')} onClick={() => add('manual')}>人工确认停点</Button>
    </aside>}
    {selected && editable && <ProductionInspector key={selected} id={selected} p={p} station={station} readyForAfter={readyForAfter}
      type={String(selectedType)} onCopy={onCopy} onRework={onRework} />}
  </>
}

function ProductionInspector({ id, p, station, type, onRework, onCopy, readyForAfter }: {
  id: string; p: Production; station?: ProductionStation; type: string; onRework: CanvasProps['onRework']; onCopy?: CanvasProps['onCopy']; readyForAfter?: boolean
}) {
  const { plan, workflow: wf, crew, facts, active } = p
  const global = useHarnessSelection()
  const { run, pending, error } = useCrewAction()
  const [text, setText] = useState('')
  const [helper, setHelper] = useState('')
  const manual = !!station && !station.member
  const member = station?.member ?? plan.members[id] ?? memberFor(type === 'review' ? 'review' : 'director')
  const task = wf && taskForNode(wf, id, member, crew.items)
  const custom = crew.roster?.members.filter(m => m.botId.startsWith('member-')) ?? []
  const members: ProductionMember[] = [...(station || type === 'review' ? [] : [memberFor('director')]), ...roles.map(memberFor), ...custom]
  const helpers = crew.roster?.helpers?.filter(h => h.botId === member.botId) ?? []
  const chosen = helpers.find(h => h.skillId === helper)
  const update = (patch: Partial<ProductionStation>) => p.save({ ...plan, stations: plan.stations.map(s => s.id === id ? { ...s, ...patch } : s) })
  const assign = (m: ProductionMember) => {
    if (station) update({ member: m })
    else p.save({ ...plan, members: { ...plan.members, [id]: m } })
  }
  const dispatch = station || type === 'review'
  const copy = member.role === 'script' || member.role === 'polish'
  const source = facts?.source
  const group = plan.stations.filter(s => s.side === station?.side)
  const index = group.findIndex(s => s.id === id)
  const earlier = group.slice(0, Math.max(0, index)).some(s => p.progress[s.id] !== 'done')
  const blocked = !wf?.projectId ? '先关联制作项目' : !source ? '正在核对工作稿' : earlier ? '请先完成前面的制片节点'
    : station?.side === 'after' && !(readyForAfter ?? (facts?.hasDraft || source.version || source.dirty)) ? '请先完成制作' : ''
  const locked = active || pending || p.progress[id] === 'running'
  const move = (offset: number) => {
    const order = plan.stations.slice()
    const i = order.indexOf(station!), j = order.indexOf(group[index + offset])
    if (j < 0) return
    ;[order[i], order[j]] = [order[j], order[i]]
    p.save({ ...plan, stations: order })
  }
  return <aside className="production-inspector" aria-label="制片节点详情">
    <header><b>{station ? stationName(station) : '执行成员'}</b><Button size="xs" variant="ghost" onClick={() => p.select(undefined)}>关闭</Button></header>
    {manual ? <Button disabled={!!blocked || locked || !source || source.operationBusy} onClick={() => source && update({ confirmation: { projectId: source.projectId, version: source.version, sourceHash: source.sourceHash } })}>
      {p.progress[id] === 'done' ? '已确认当前工作稿' : '确认当前工作稿'}</Button> : <>
      <MenuSelect field label="成员" ariaLabel="节点执行成员" disabled={locked} value={member.botId} options={members.map(m => ({ value: m.botId, label: m.name || PRODUCTION_NAMES[m.role] }))}
        onChange={botId => { const next = members.find(m => m.botId === botId); if (next) { setHelper(''); assign({ role: next.role, name: next.name, botId, engine: member.engine }) } }} />
      {(!dispatch || copy || member.role === 'subtitle' || !!chosen) && <>
        <HarnessModelPicker selection={member.engine ?? global} onSelect={engine => assign({ ...member, engine })} variant="compact" disabled={locked} side="bottom" align="start" />
        {member.engine && <Button variant="ghost" size="xs" disabled={locked} onClick={() => assign({ ...member, engine: undefined })}>恢复跟随当前模型</Button>}
      </>}
      {!dispatch ? <small>制作由所选引擎按成员分工执行，沿用原步骤的写入范围。</small> : <>
        {copy && <Textarea aria-label="委托要求" placeholder="写下需求或原稿" value={text} maxLength={8000} onChange={e => setText(e.target.value)} />}
        {member.role === 'subtitle' && <label>每行字数<Input type="number" min={2} max={80} value={station?.maxChars ?? 16} disabled={!station || locked}
          onChange={e => update({ maxChars: Number(e.target.value) })} /></label>}
        {helpers.length > 0 && <MenuSelect label="辅助技能" ariaLabel="节点辅助技能" value={helper} onChange={setHelper} options={[{ value: '', label: '这次不用' }, ...helpers.map(h => ({ value: h.skillId, label: h.name }))]} />}
        <Button size="sm" disabled={!!blocked || locked || !!crew.error || (copy && !text.trim())} onClick={() => void run(() => crew.dispatch({
          botId: member.botId, ...member.engine, text: copy ? text : undefined, maxChars: member.role === 'subtitle' ? station?.maxChars ?? 16 : undefined,
          selection: { workflowId: wf?.id, nodeId: id, sourceHash: source?.sourceHash, ...(member.engine ? { nodeEngine: true } : {}), ...(chosen ? { helperId: chosen.skillId, helperRevision: chosen.revision } : {}) },
        }))}>委托{member.name || PRODUCTION_NAMES[member.role]}</Button>
        {(error || crew.error) && <p role="alert">{error || crew.error}</p>}
        {task && <CrewCard key={task.taskId} task={task} crew={{ ...crew, append: onCopy }} />}
      </>}
    </>}
    {blocked && <small>{blocked}</small>}
    {p.audioLabel && member.role === 'review' && <small>{p.audioLabel}</small>}
    {!!p.pins.length && <section className="production-pins"><b>待确认返工 · {p.pins.length} 项</b><p>{pinText(p.pins)}</p>
      <Button size="sm" variant="outline" disabled={active} onClick={() => { onRework(pinText(p.pins)); p.select(undefined) }}>带清单回到制作</Button></section>}
    {station && <footer>
      <Button size="xs" variant="outline" disabled={locked || index < 1} onClick={() => move(-1)}>前移</Button>
      <Button size="xs" variant="outline" disabled={locked || index === group.length - 1} onClick={() => move(1)}>后移</Button>
      <Button size="xs" variant="ghost" disabled={locked} onClick={() => { p.save({ ...plan, stations: plan.stations.filter(s => s.id !== id) }); p.select(undefined) }}>移除节点</Button>
    </footer>}
  </aside>
}
