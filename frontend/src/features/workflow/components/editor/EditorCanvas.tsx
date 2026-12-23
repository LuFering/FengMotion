import { useState } from 'react'
import type * as React from 'react'
import { defForNode, pfDefaultParams, PF_NODE_DEFS, GATE_DEFS, STRUCTURED_STAGES } from '@/features/workflow/model/workflowTemplates'
import { NODE_COPY, type FmNode } from '@/features/workflow/model/editorNodes'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { spatialLayout, type SpatialLayoutMode } from '@/features/workflow/model/graphLayout'
import { ReactFlow, Background, BackgroundVariant, MiniMap, type Edge, type ReactFlowInstance, type Node } from '@xyflow/react'
import { FmNodeView, LaneView, ConnectMenuView, type ConnectCandidate } from '@/features/workflow/components/WorkflowNodes'
import { ReworkEdge } from '@/features/workflow/components/editor/ReworkEdge'
import { SignalEdge } from '@/features/workflow/components/editor/SignalEdge'
import { canvasDuration, fitCanvas } from '@/features/workflow/hooks/editor/canvasFrame'
import { useGraphEditing } from '@/features/workflow/hooks/editor/useGraphEditing'
import { useDisplayedGraph } from '@/features/workflow/hooks/editor/useDisplayedGraph'
import { useEditorHistory } from '@/features/workflow/hooks/editor/useEditorHistory'

const edgeTypes = { signal: SignalEdge, rework: ReworkEdge }

const LAYOUT_MODES: { mode: SpatialLayoutMode; label: string; title: string }[] = [
  { mode: 'stage', label: '剧场', title: '剧场汇流：左扇形供料 → 中央主监视器 → 右双翼审片闭环' },
  { mode: 'orbit', label: '多轨', title: '剪辑多轨：上供料轨 · 中制作交付轨 · 下审片反馈轨' },
  { mode: 'layered', label: '分层', title: '经典拓扑分层：按依赖深度左至右排列' },
]

const nodeTypes = { fm: FmNodeView, lane: LaneView }

export interface EditorCanvasProps {
  activeStage: number | null
  addNode: ReturnType<typeof useGraphEditing>['addNode']
  compact: boolean
  linking: ReturnType<typeof useGraphEditing>['linking']
  connectCandidates: ReturnType<typeof useGraphEditing>['connectCandidates']
  connectMenu: ReturnType<typeof useGraphEditing>['connectMenu']
  displayedNodes: ReturnType<typeof useDisplayedGraph>['displayedNodes']
  edges: Edge[]
  flow: ReactFlowInstance<Node, Edge>
  focusStage: (index: number | null) => void
  isStructured: boolean
  isValidConnection: ReturnType<typeof useGraphEditing>['isValidConnection']
  layoutMode: SpatialLayoutMode
  setLayoutMode: React.Dispatch<React.SetStateAction<SpatialLayoutMode>>
  markDirty: ReturnType<typeof useEditorHistory>['markDirty']
  nodes: FmNode[]
  onConnect: ReturnType<typeof useGraphEditing>['onConnect']
  onConnectEnd: ReturnType<typeof useGraphEditing>['onConnectEnd']
  onConnectStart: ReturnType<typeof useGraphEditing>['onConnectStart']
  panelOpen: boolean
  pickConnectCandidate: ReturnType<typeof useGraphEditing>['pickConnectCandidate']
  redo: ReturnType<typeof useEditorHistory>['redo']
  redoStack: ReturnType<typeof useEditorHistory>['redoStack']
  setCompact: React.Dispatch<React.SetStateAction<boolean>>
  setConnectMenu: ReturnType<typeof useGraphEditing>['setConnectMenu']
  setEdges: React.Dispatch<React.SetStateAction<Edge[]>>
  setLeftTab: React.Dispatch<React.SetStateAction<'nodes' | 'pending' | 'stages'>>
  setNodes: React.Dispatch<React.SetStateAction<FmNode[]>>
  setPanelOpen: React.Dispatch<React.SetStateAction<boolean>>
  setRunNotice: React.Dispatch<React.SetStateAction<string>>
  setZoom: React.Dispatch<React.SetStateAction<number>>
  undo: ReturnType<typeof useEditorHistory>['undo']
  undoStack: ReturnType<typeof useEditorHistory>['undoStack']
  visibleEdges: ReturnType<typeof useDisplayedGraph>['visibleEdges']
  wrapRef: React.RefObject<HTMLDivElement | null>
  zoom: number
}

/**
 * 全幅无界画布：整块内容区 100% 是无限编排画布，所有操作收敛为悬浮微控件；
 * 支持三种空间编排形态切换、双击空白处原地添加节点、拖线智能磁吸与按需小地图。
 */
export function EditorCanvas({
  activeStage,
  addNode,
  compact,
  linking,
  connectCandidates,
  connectMenu,
  displayedNodes,
  edges,
  flow,
  focusStage,
  isStructured,
  isValidConnection,
  layoutMode,
  setLayoutMode,
  markDirty,
  nodes,
  onConnect,
  onConnectEnd,
  onConnectStart,
  panelOpen,
  pickConnectCandidate,
  redo,
  redoStack,
  setCompact,
  setConnectMenu,
  setEdges,
  setLeftTab,
  setNodes,
  setPanelOpen,
  setRunNotice,
  setZoom,
  undo,
  undoStack,
  visibleEdges,
  wrapRef,
  zoom,
}: EditorCanvasProps) {
  const [minimapOpen, setMinimapOpen] = useState(false)
  const [quickAdd, setQuickAdd] = useState<{ x: number; y: number; flowPos: { x: number; y: number } } | null>(null)

  const applyLayout = (mode: SpatialLayoutMode) => {
    setLayoutMode(mode)
    markDirty()
    if (isStructured) {
      setNodes((prev) => prev.map((n) => {
        if (n.type === 'lane') return { ...n, position: { x: 0, y: Number(n.data.params.stage) * 350 }, style: { width: 1240, height: 300 } }
        if (n.parentId) {
          const peers = prev.filter((p) => p.parentId === n.parentId)
          return { ...n, position: { x: 24 + peers.findIndex((p) => p.id === n.id) * 300, y: 64 } }
        }
        if (n.data.defType === 'gate') {
          const stage = GATE_DEFS[String(n.data.params.gate)]?.afterStage ?? 0
          return { ...n, position: { x: 944, y: stage * 350 + 64 } }
        }
        return n
      }))
    } else {
      setNodes((prev) => {
        const positions = spatialLayout(
          prev.map((n) => ({ id: n.id, type: n.data.defType, height: n.measured?.height })),
          edges.filter((e) => e.id !== '__rework-hint__'),
          mode,
        )
        return prev.map((n) => ({ ...n, position: positions[n.id] ?? n.position }))
      })
    }
    window.setTimeout(() => { void fitCanvas(flow, wrapRef.current, { duration: canvasDuration() }) }, 60)
  }

  const quickAddCandidates: ConnectCandidate[] = PF_NODE_DEFS.map((d) => ({
    key: `quick:${d.type}`,
    defType: d.type,
    label: NODE_COPY[d.type]?.title ?? d.label,
    sub: NODE_COPY[d.type]?.description ?? d.description,
    portId: d.type,
    params: pfDefaultParams(d.type),
  }))

  return (
    <div
      className="wfe-canvas"
      ref={wrapRef}
      data-compact={compact || undefined}
      data-layout={layoutMode}
      data-linking={linking?.portType}
      data-linking-from={linking?.handleType}
      onDoubleClick={(e) => {
        if (isStructured) return
        const target = e.target as HTMLElement | null
        if (!target?.closest('.react-flow__pane')) return
        const rect = wrapRef.current?.getBoundingClientRect()
        if (!rect) return
        const x = Math.min(Math.max(16, e.clientX - rect.left), Math.max(16, rect.width - 260))
        const y = Math.min(Math.max(60, e.clientY - rect.top), Math.max(60, rect.height - 320))
        setQuickAdd({
          x,
          y,
          flowPos: flow.screenToFlowPosition({ x: e.clientX - 110, y: e.clientY - 60 }),
        })
      }}
      onDragOver={(e) => {
        if (Array.from(e.dataTransfer.types).includes('application/fengmotion-node')) {
          e.preventDefault()
          e.dataTransfer.dropEffect = 'copy'
        }
      }}
      onDrop={(e) => {
        const raw = e.dataTransfer.getData('application/fengmotion-node')
        if (!raw) return
        e.preventDefault()
        try {
          const value = JSON.parse(raw) as { type?: string; params?: Record<string, unknown> }
          if (!value.type || !defForNode({ type: value.type, params: value.params ?? {} })) return
          addNode(value.type!, value.params ?? pfDefaultParams(value.type!), flow.screenToFlowPosition({ x: e.clientX - 110, y: e.clientY - 40 }))
          if (window.innerWidth < 1000) setPanelOpen(false)
        } catch {
          setRunNotice('无法添加该节点，请从节点库重试。')
        }
      }}
    >
      {/* 极轻画布中心光晕（无遮挡，纯背景氛围） */}
      <div className="wfe-canvas-aura" aria-hidden="true" />

      {isStructured && activeStage !== null && (
        <div className="wfe-stage-context">
          <span>阶段 {String(activeStage + 1).padStart(2, '0')} / 08</span>
          <h2>{STRUCTURED_STAGES[activeStage].label}</h2>
          <p>{STRUCTURED_STAGES[activeStage].question}</p>
          <div>
            <button type="button" aria-label="上个阶段" disabled={activeStage === 0} onClick={() => focusStage(activeStage - 1)}>
              <UiIcon icon={SemIcons.chevronLeft} size="sm" />
            </button>
            <button type="button" aria-label="下个阶段" disabled={activeStage === 7} onClick={() => focusStage(activeStage + 1)}>
              <UiIcon icon={SemIcons.expand} size="sm" />
            </button>
          </div>
        </div>
      )}

      {/* 底部悬浮微坞：添加节点 · 撤销重做 · 空间编排形态 · 整理 · 缩放适应 · 小地图 */}
      <div className="wfe-dock" role="toolbar" aria-label="画布工具">
        <button
          type="button"
          className="wfe-dock-add"
          data-active={panelOpen || undefined}
          aria-pressed={panelOpen}
          onClick={() => {
            setPanelOpen((v) => !v)
            if (!panelOpen) setLeftTab(isStructured ? 'stages' : 'nodes')
          }}
          title="添加节点或资源（/，或双击画布空白处）"
          aria-label="添加节点"
        >
          <UiIcon icon={SemIcons.plus} size="sm" />
          <span>节点</span>
        </button>
        <i aria-hidden="true" />
        <button type="button" onClick={undo} disabled={!undoStack.current.length} title="撤销（Ctrl+Z）" aria-label="撤销">
          <UiIcon icon={SemIcons.undo} size="sm" />
        </button>
        <button type="button" onClick={redo} disabled={!redoStack.current.length} title="重做（Ctrl+Shift+Z）" aria-label="重做">
          <UiIcon icon={SemIcons.redo} size="sm" />
        </button>
        {!isStructured && (
          <>
            <i aria-hidden="true" />
            <div className="wfe-layout-seg" role="group" aria-label="空间编排形态">
              {LAYOUT_MODES.map((item) => (
                <button
                  key={item.mode}
                  type="button"
                  aria-pressed={layoutMode === item.mode}
                  title={item.title}
                  onClick={() => applyLayout(item.mode)}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </>
        )}
        <button type="button" onClick={() => applyLayout(layoutMode)} title="按当前形态整理节点位置" aria-label="整理">
          <UiIcon icon={SemIcons.grid} size="sm" />
        </button>
        <i aria-hidden="true" />
        <button type="button" onClick={() => { void flow.zoomOut({ duration: canvasDuration('micro') }) }} aria-label="缩小" title="缩小">
          <UiIcon icon={SemIcons.minus} size="sm" />
        </button>
        <button type="button" className="wfe-dock-zoom" onClick={() => { void flow.zoomTo(1, { duration: canvasDuration('micro') }) }} title="恢复 100%">
          {Math.round(zoom * 100)}%
        </button>
        <button type="button" onClick={() => { void flow.zoomIn({ duration: canvasDuration('micro') }) }} aria-label="放大" title="放大">
          <UiIcon icon={SemIcons.plus} size="sm" />
        </button>
        <button type="button" onClick={() => { void fitCanvas(flow, wrapRef.current, { duration: canvasDuration() }) }} title="适应画布（F）" aria-label="适应画布">
          <UiIcon icon={SemIcons.maximize} size="sm" />
        </button>
        <i aria-hidden="true" />
        <button
          type="button"
          data-active={minimapOpen || undefined}
          aria-pressed={minimapOpen}
          onClick={() => setMinimapOpen((v) => !v)}
          title="切换画布小地图"
          aria-label="画布小地图"
        >
          <UiIcon icon={SemIcons.scan} size="sm" />
        </button>
      </div>

      {nodes.length === 0 && (
        <div className="wfe-empty-canvas">
          <UiIcon icon={SemIcons.workflow} size="xl" />
          <h2>从第一个节点开始</h2>
          <p>双击画布空白处，或点底部「+ 节点」拖入创作节点并连接数据流。</p>
          <button
            type="button"
            className="wfe-btn is-primary"
            onClick={() => { setPanelOpen(true); setLeftTab('nodes') }}
          >
            <UiIcon icon={SemIcons.plus} size="sm" />添加节点
          </button>
        </div>
      )}

      <ReactFlow
        nodes={displayedNodes}
        edges={visibleEdges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodeDragStart={() => markDirty()}
        onMove={(_, vp) => { setCompact(vp.zoom < 0.55); setZoom(Math.round(vp.zoom * 100) / 100) }}
        onNodesChange={(changes) => {
          setNodes((prev) => {
            let next = [...prev]
            for (const c of changes) {
              if (c.type === 'position' && c.position) next = next.map((n) => (n.id === c.id ? { ...n, position: c.position!, dragging: c.dragging } : n))
              if (c.type === 'select') next = next.map((n) => (n.id === c.id ? { ...n, selected: c.selected } : n))
              if (c.type === 'dimensions' && c.dimensions) next = next.map((n) => (n.id === c.id ? { ...n, measured: c.dimensions } : n))
              if (c.type === 'remove') {
                const removed = next.find((n) => n.id === c.id)
                next = next.filter((n) => n.id !== c.id)
                if (removed?.type === 'lane') {
                  next = next.map((n) =>
                    n.parentId === c.id
                      ? { ...n, parentId: undefined, position: { x: n.position.x + removed.position.x, y: n.position.y + removed.position.y } }
                      : n,
                  )
                }
              }
            }
            return next
          })
          if (changes.some((c) => c.type === 'remove')) markDirty()
        }}
        onEdgesChange={(changes) => {
          setEdges((prev) => {
            let next = [...prev]
            for (const c of changes) {
              if (c.type === 'select') next = next.map((e) => (e.id === c.id ? { ...e, selected: c.selected } : e))
              if (c.type === 'remove') next = next.filter((e) => e.id !== c.id)
            }
            return next
          })
          if (changes.some((c) => c.type === 'remove')) markDirty()
        }}
        onConnect={onConnect}
        onConnectStart={onConnectStart}
        onConnectEnd={onConnectEnd}
        isValidConnection={isValidConnection}
        deleteKeyCode={['Backspace', 'Delete']}
        zoomOnDoubleClick={false}
        minZoom={0.22}
        maxZoom={1.65}
        onPaneClick={() => {
          setQuickAdd(null)
          setNodes((prev) => prev.map((n) => ({ ...n, selected: false })))
          setEdges((prev) => prev.map((e) => ({ ...e, selected: false })))
        }}
        proOptions={{ hideAttribution: true }}
        colorMode="system"
        ariaLabelConfig={{ 'node.a11yDescription.default': '拖动节点调整位置，按 Delete 删除。', 'edge.a11yDescription.default': '连接节点的输入与输出。' }}
      >
        <Background variant={BackgroundVariant.Dots} gap={22} size={1.15} bgColor="var(--canvas)" />
        {minimapOpen && (
          <MiniMap
            className="wfe-minimap"
            pannable
            zoomable
            nodeStrokeWidth={2}
            nodeColor={(n) => (n.data?.defType === 'create' ? 'var(--acc)' : 'color-mix(in srgb, var(--tx) 28%, transparent)')}
            maskColor="color-mix(in srgb, var(--canvas) 72%, transparent)"
          />
        )}
      </ReactFlow>

      {connectMenu && (
        <ConnectMenuView
          x={connectMenu.x}
          y={connectMenu.y}
          portType={connectMenu.portType}
          fromSource={connectMenu.handleType === 'source'}
          candidates={connectCandidates}
          onPick={pickConnectCandidate}
          onClose={() => setConnectMenu(null)}
        />
      )}

      {quickAdd && (
        <ConnectMenuView
          x={quickAdd.x}
          y={quickAdd.y}
          heading="在此处添加节点"
          candidates={quickAddCandidates}
          onPick={(c) => {
            addNode(c.defType, c.params, quickAdd.flowPos)
            setQuickAdd(null)
          }}
          onClose={() => setQuickAdd(null)}
        />
      )}
    </div>
  )
}
