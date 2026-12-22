/**
 * 工作流编辑器（无界片场画布版）
 *
 * 拆除全部四边固定横竖栏：整块内容浮岛 100% 归还给无限画布，
 * 身份、操作、节点库、检查器与运行日志全部以微型悬浮浮岛按需呈现，不遮挡、不挤压画布。
 */
import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { ReactFlowProvider, useReactFlow, useNodesInitialized, type Edge } from '@xyflow/react'
import { type FmNode, RUN_STATUS_TXT } from '@/features/workflow/model/editorNodes'
import type { SpatialLayoutMode } from '@/features/workflow/model/graphLayout'
import '@xyflow/react/dist/style.css'
import '@/features/workflow/styles/skill-presets.css'
import { type WorkflowLegacyDrafts } from '@/features/workflow/model/workflowTemplates'

import { workflowService, type WorkflowDef, type WorkflowRun, type WfArtifact } from '@/features/workflow/services/workflowService'
import { workflowEditSignature } from '@/features/workflow/services/workflowProjectBinding'
import type { TaskEvent } from '@/api/studioApi'
import { WorkflowProjectApplication } from '@/features/workflow/components/WorkflowProjectApplication'
import { WorkflowSkillConnection } from '@/features/workflow/components/WorkflowSkillConnection'
import { SourceSkillWorkflowEditor } from '@/features/workflow/components/SourceSkillWorkflowEditor'
import { WorkflowDraftsPanel } from '@/features/workflow/components/WorkflowDraftsPanel'
import { hasLegacyDrafts } from '@/features/workflow/services/workflowMigration'
import { upgradeLegacyPromptLayout, upgradeLegacyStructuredLayout } from '@/features/workflow/services/workflowGraph'
import { useNavigationGuard } from '@/shared/navigation/navigationGuardContext'
import { documentsStatus, subscribeDocuments } from '@/shared/local-documents/localDocuments'
import { workflowRunLabel } from '@/features/workflow/services/workflowPresentation'
import { nid, toRfEdge } from '@/features/workflow/model/editorStorage'
import { runCapability } from '@/features/workflow/services/workflowCapabilities'
import { EditorMoreMenu } from '@/features/workflow/components/editor/EditorMoreMenu'
import { useDisplayedGraph } from '@/features/workflow/hooks/editor/useDisplayedGraph'
import { useEditorArtifacts } from '@/features/workflow/hooks/editor/useEditorArtifacts'
import { useEditorRun } from '@/features/workflow/hooks/editor/useEditorRun'
import { useGraphEditing } from '@/features/workflow/hooks/editor/useGraphEditing'
import { useEditorEffects } from '@/features/workflow/hooks/editor/useEditorEffects'
import { useEditorHistory } from '@/features/workflow/hooks/editor/useEditorHistory'
import { EditorRunDrawer } from '@/features/workflow/components/editor/EditorRunDrawer'
import { EditorInspectorPanel } from '@/features/workflow/components/editor/EditorInspectorPanel'
import { EditorCanvas } from '@/features/workflow/components/editor/EditorCanvas'
import { EditorBuildPanel } from '@/features/workflow/components/editor/EditorBuildPanel'
import { canvasSafeArea, fitCanvas, layoutNodes, overlayInset, reframeCanvas } from '@/features/workflow/hooks/editor/canvasFrame'
import { useProjectWorkflowBinding } from '@/features/workflow/hooks/useProjectWorkflowBinding'
import { useProjects } from '@/features/project/hooks/useProjects'

/** 节点库开关（只记用户手动的开 / 关，本机，不上传） */
const PANEL_OPEN_KEY = 'fm-wf-library-open'

export function WorkflowEditor(props: EditorInnerProps) {
  const definition = workflowService.getWorkflow(props.workflowId)
  if (definition?.sourceSkillId && definition.sourceIntegrationRevision && !definition.skillPresetId) {
    return <SourceSkillWorkflowEditor key={props.workflowId} {...props} />
  }
  return (
    <ReactFlowProvider>
      <EditorInner {...props} />
    </ReactFlowProvider>
  )
}

/** 工作流定义 → 画布节点。模块级纯函数：引用稳定，可放进 hook 依赖而不引起重建。 */
function mapNodes(wf: WorkflowDef | null): FmNode[] {
  if (!wf) return []
  return (wf.path === 'structured' ? upgradeLegacyStructuredLayout(wf.nodes) : upgradeLegacyPromptLayout(wf.nodes, wf.edges)).map((n) => ({
    id: n.id,
    type: n.type === 'lane' ? 'lane' : 'fm',
    position: n.position,
    parentId: n.parentId,
    hidden: n.hidden,
    style: n.type === 'lane' ? { width: n.width ?? 1020, height: n.height ?? 148 } : undefined,
    data: { defType: n.type, params: n.params, status: 'idle' as const },
  })) as FmNode[]
}

/** 方向键微移选中的节点（与 React Flow 原生键盘步进一致：5px，Shift 20px）。 */
export function nudgeSelectedNodes(nodes: FmNode[], key: string, shift = false): FmNode[] {
  const step = shift ? 20 : 5
  const dx = key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0
  const dy = key === 'ArrowUp' ? -step : key === 'ArrowDown' ? step : 0
  if (!dx && !dy) return nodes
  let changed = false
  const next = nodes.map((n) => {
    if (!n.selected) return n
    changed = true
    return { ...n, position: { x: n.position.x + dx, y: n.position.y + dy } }
  })
  return changed ? next : nodes
}

/** 折叠 / 展开一条泳道，并同步子节点显隐与泳道高度（纯函数，便于撤销与测试）。 */
export function toggleLaneInNodes(nodes: FmNode[], laneId: string): FmNode[] {
  const lane = nodes.find((n) => n.id === laneId)
  if (!lane) return nodes
  const collapsed = !lane.data.params.collapsed
  return nodes.map((n) => {
    if (n.id === laneId) {
      return {
        ...n,
        data: { ...n.data, params: { ...n.data.params, collapsed } },
        style: { ...n.style, height: collapsed ? 44 : 300 },
      }
    }
    if (n.parentId === laneId) return { ...n, hidden: collapsed }
    return n
  })
}

export interface EditorInnerProps { workflowId: string; onBack: () => void; onOpenProject?: (projectId: string) => void; onOpenWorkbench?: (projectId: string) => void }

function EditorInner({ workflowId, onBack, onOpenProject }: EditorInnerProps) {
  const savingState = useSyncExternalStore(subscribeDocuments, documentsStatus, documentsStatus)
  const navigation = useNavigationGuard()
  const initial = useMemo(() => workflowService.getWorkflow(workflowId), [workflowId])
  const [workflow, setWorkflow] = useState<WorkflowDef | null>(initial)
  const projects = useProjects()
  const projectBinding = useProjectWorkflowBinding(workflow?.projectId)
  const [projectOpen, setProjectOpen] = useState(false)
  const [name, setName] = useState(initial?.name ?? '')
  const [nodes, setNodes] = useState<FmNode[]>(() => mapNodes(initial))
  const [edges, setEdges] = useState<Edge[]>(() =>
    (initial?.edges ?? []).map((e) => toRfEdge(e, initial?.nodes ?? [])),
  )
  const [dirty, setDirty] = useState(false)
  const [runNotice, setRunNotice] = useState('')
  const [layoutMode, setLayoutMode] = useState<SpatialLayoutMode>('stage')
  const [leftTab, setLeftTab] = useState<'stages' | 'nodes' | 'pending'>(initial?.path === 'structured' ? 'stages' : 'nodes')
  const [panelOpen, setPanelOpen] = useState(() => {
    if (window.innerWidth < 760) return false
    try { return localStorage.getItem(PANEL_OPEN_KEY) === '1' } catch { return false }
  })
  const setPanelOpenByUser = (next: boolean | ((prev: boolean) => boolean)) => {
    setPanelOpen((prev) => {
      const open = typeof next === 'function' ? next(prev) : next
      try { localStorage.setItem(PANEL_OPEN_KEY, open ? '1' : '0') } catch { /* ignore */ }
      if (open) {
        setNodes((list) => list.some((n) => n.selected) ? list.map((n) => ({ ...n, selected: false })) : list)
        setEdges((list) => list.some((e) => e.selected) ? list.map((e) => ({ ...e, selected: false })) : list)
      }
      return open
    })
  }
  const [activeStage, setActiveStage] = useState<number | null>(initial?.path === 'structured' ? 0 : null)
  const [zoom, setZoom] = useState(1)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [drawerTab, setDrawerTab] = useState<'events' | 'outputs' | 'artifacts' | 'history'>('events')
  const [nodeQuery, setNodeQuery] = useState('')
  const [inspectorTab, setInspectorTab] = useState<'params' | 'inputs' | 'outputs'>('params')
  const [historyVersion, setHistoryVersion] = useState(0)
  const [running, setRunning] = useState(false)
  const [liveEvents, setLiveEvents] = useState<TaskEvent[]>([])
  const [lastRun, setLastRun] = useState<WorkflowRun | null>(() => workflowService.listRuns(workflowId)[0] ?? null)
  const [activeRunLabel, setActiveRunLabel] = useState('')
  const [viewing, setViewing] = useState<WfArtifact | null>(null)
  const [compact, setCompact] = useState(false)
  const [draftsOpen, setDraftsOpen] = useState(false)
  const [legacyDrafts, setLegacyDrafts] = useState<WorkflowLegacyDrafts | undefined>(() => initial?.legacyDrafts)
  const [integrityWarn, setIntegrityWarn] = useState<string | null>(null)
  const [, setPendingTick] = useState(0)
  const runHandle = useRef<{ cancel: () => void } | null>(null)
  const flow = useReactFlow()
  const nodesInitialized = useNodesInitialized()
  const initialFramed = useRef(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  const focusRequest = useRef<string | null>(null)

  const selectedNode = nodes.find((n) => n.selected && n.type === 'fm')
  const selectedEdge = edges.find((e) => e.selected)
  const selectionId = selectedNode?.id
  useEffect(() => {
    setInspectorTab('params')
    if (selectionId) setPanelOpen(false)
  }, [selectionId])

  useEffect(() => {
    if (window.innerWidth < 1100 && panelOpen) return
    if (!selectionId || focusRequest.current !== selectionId) return
    const frame = requestAnimationFrame(() => {
      const node = flow.getInternalNode(selectionId)
      if (!node) return
      focusRequest.current = null
      const z = Math.min(1, Math.max(.8, flow.getZoom()))
      const rect = wrapRef.current?.getBoundingClientRect()
      if (!rect) return
      const available = rect.width - overlayInset(wrapRef.current)
      const centerX = node.internals.positionAbsolute.x + (node.measured.width ?? 292) / 2
      const centerY = node.internals.positionAbsolute.y + (node.measured.height ?? 220) / 2
      void flow.setViewport({ x: Math.max(160, available / 2) - centerX * z, y: rect.height / 2 - centerY * z, zoom: z }, { duration: 180 })
    })
    return () => cancelAnimationFrame(frame)
  }, [selectionId, panelOpen, flow])

  /* 选中的节点被右侧浮动检查器或四边微岛挡住时，平滑微移至安全区内 */
  useEffect(() => {
    if (!selectionId) return
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        const node = flow.getInternalNode(selectionId)
        const canvas = wrapRef.current?.getBoundingClientRect()
        if (!node || !canvas) return
        const safe = canvasSafeArea(wrapRef.current)
        const right = canvas.right - safe.right
        const bottom = canvas.bottom - safe.bottom
        const top = canvas.top + safe.top
        const left = canvas.left + safe.left
        const a = flow.flowToScreenPosition(node.internals.positionAbsolute)
        const b = flow.flowToScreenPosition({
          x: node.internals.positionAbsolute.x + (node.measured.width ?? 240),
          y: node.internals.positionAbsolute.y + (node.measured.height ?? 160),
        })
        const dx = b.x > right ? right - b.x : a.x < left ? left - a.x : 0
        const dy = b.y > bottom ? bottom - b.y : a.y < top ? top - a.y : 0
        if (!dx && !dy) return
        const { x, y, zoom: z } = flow.getViewport()
        void flow.setViewport({ x: x + dx, y: y + dy, zoom: z }, { duration: 220 })
      })
    })
    return () => cancelAnimationFrame(frame)
  }, [selectionId, flow])

  /* 浮动检查器开合时按露出安全区重新取景 */
  const inspecting = !!(selectedNode || selectedEdge)
  const overlayWidth = useRef(0)
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const wrap = wrapRef.current
      if (!wrap) return
      const inset = overlayInset(wrap)
      const prev = overlayWidth.current
      overlayWidth.current = inset
      if (inset === prev) return
      const { width, height } = wrap.getBoundingClientRect()
      reframeCanvas(flow, wrap, { width: width - prev, height }, { width: width - inset, height })
    })
    return () => cancelAnimationFrame(frame)
  }, [inspecting, flow])

  const { redo, undo, markDirty, snapshot, fxIntents, refIds, refConsumed, undoStack, redoStack } = useEditorHistory({ edges, legacyDrafts, mapNodes, name, nodes, setDirty, setEdges, setHistoryVersion, setName, setNodes, setWorkflow, workflow })
  const latestSnapshotRef = useRef(snapshot)
  latestSnapshotRef.current = snapshot
  const toggleLaneRef = useRef<(laneId: string) => void>(() => {})
  toggleLaneRef.current = (laneId: string) => {
    markDirty()
    setNodes((prev) => toggleLaneInNodes(prev, laneId))
  }
  const laneHandlersRef = useRef(new Map<string, () => void>())
  const laneHandler = useCallback((laneId: string) => {
    let handler = laneHandlersRef.current.get(laneId)
    if (!handler) {
      handler = () => toggleLaneRef.current(laneId)
      laneHandlersRef.current.set(laneId, handler)
    }
    return handler
  }, [])
  useEffect(() => {
    const needsHandler = nodes.some((n) => n.type === 'lane' && n.data.onToggleLane !== laneHandler(n.id))
    if (!needsHandler) return
    setNodes((prev) => prev.map((n) => (n.type === 'lane' ? { ...n, data: { ...n.data, onToggleLane: laneHandler(n.id) } } : n)))
  }, [nodes, laneHandler, setNodes])

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement
      if (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return
      const mod = event.ctrlKey || event.metaKey
      const key = event.key.toLowerCase()
      const arrow = event.key === 'ArrowUp' || event.key === 'ArrowDown' || event.key === 'ArrowLeft' || event.key === 'ArrowRight'
      if (arrow) {
        if (!nodes.some((n) => n.selected)) return
        event.preventDefault()
        event.stopPropagation()
        if (mod || event.altKey) return
        markDirty()
        setNodes((prev) => nudgeSelectedNodes(prev, event.key, event.shiftKey))
      } else if (mod && key === 'z') {
        event.preventDefault()
        if (event.shiftKey) redo(); else undo()
      } else if (mod && key === 'd') {
        const picked = nodes.find((n) => n.selected && n.type === 'fm')
        if (!picked) return
        event.preventDefault()
        markDirty()
        const id = nid()
        setNodes((prev) => [...prev.map((n) => ({ ...n, selected: false })), { ...picked, id, selected: true, className: 'is-new', position: { x: picked.position.x + 36, y: picked.position.y + 36 }, data: { ...picked.data, params: structuredClone(picked.data.params), status: 'idle' } }])
      } else if (!mod && !event.altKey && key === 'f') {
        event.preventDefault()
        void fitCanvas(flow, wrapRef.current, { duration: 200 })
      } else if (!mod && event.key === '/') {
        event.preventDefault()
        setPanelOpenByUser(true)
        setLeftTab('nodes')
        window.setTimeout(() => document.querySelector<HTMLInputElement>('.wfe-library-search input')?.focus(), 30)
      } else if (event.key === 'Escape') {
        setProjectOpen(false)
        setNodes((prev) => prev.some((n) => n.selected) ? prev.map((n) => ({ ...n, selected: false })) : prev)
        setEdges((prev) => prev.some((e) => e.selected) ? prev.map((e) => ({ ...e, selected: false })) : prev)
      }
    }
    window.addEventListener('keydown', handleKey, true)
    return () => window.removeEventListener('keydown', handleKey, true)
  }, [undo, redo, nodes, markDirty, flow, setNodes])
  void historyVersion

  useEditorEffects({ edges, flow, initial, initialFramed, markDirty, nodes, nodesInitialized, setNodes, setPanelOpen, snapshot, wrapRef })

  const { addNode, updateParams, onConnect, onConnectStart, onConnectEnd, isValidConnection, connectMenu, connectCandidates, pickConnectCandidate, setConnectMenu, linking } = useGraphEditing({ edges, flow, focusRequest, markDirty, nodes, setActiveStage, setEdges, setNodes, workflow, wrapRef })

  const { doSave, doRun, doRunNode, clearLegacyDraftKey, runStarting, cancelRun } = useEditorRun({ dirty, legacyDrafts, markDirty, name, runHandle, running, setActiveRunLabel, setDirty, setDrawerOpen, setDrawerTab, setIntegrityWarn, setLastRun, setLegacyDrafts, setLiveEvents, setNodes, setRunNotice, setRunning, setViewing, setWorkflow, snapshot, workflow })

  const { runMatches, resumeSavedRun, awaitingDelivery, deliverSavedRun, goReview, addFxIntent, addRefSegment, latestRenderInfo, downloading, downloadArtifact } = useEditorArtifacts({ addNode, dirty, lastRun, nodes, runHandle, running, setActiveRunLabel, setDrawerOpen, setDrawerTab, setLastRun, setLiveEvents, setNodes, setPendingTick, setRunNotice, setRunning, updateParams, workflow, workflowId })

  const handleQuickRunNode = useCallback((nodeId: string) => {
    void doRunNode(nodeId)
  }, [doRunNode])

  const handleQuickDuplicateNode = useCallback((nodeId: string) => {
    const picked = nodes.find((n) => n.id === nodeId && n.type === 'fm')
    if (!picked) return
    markDirty()
    const id = nid()
    setNodes((prev) => [
      ...prev.map((n) => ({ ...n, selected: false })),
      {
        ...picked,
        id,
        selected: true,
        className: 'is-new',
        position: { x: picked.position.x + 36, y: picked.position.y + 36 },
        data: { ...picked.data, params: structuredClone(picked.data.params), status: 'idle' },
      },
    ])
  }, [nodes, markDirty, setNodes])

  const handleQuickDeleteNode = useCallback((nodeId: string) => {
    markDirty()
    setNodes((prev) => prev.filter((n) => n.id !== nodeId))
    setEdges((prev) => prev.filter((e) => e.source !== nodeId && e.target !== nodeId))
  }, [markDirty, setNodes, setEdges])

  const { displayedNodes, visibleEdges } = useDisplayedGraph({
    activeStage,
    edges,
    lastRun,
    nodes,
    runMatches,
    running,
    workflow,
    onQuickRunNode: handleQuickRunNode,
    onQuickDuplicateNode: handleQuickDuplicateNode,
    onQuickDeleteNode: handleQuickDeleteNode,
  })

  if (!workflow) {
    return (
      <section className="wfe wfe-missing">
        <div className="wfe-pill wfe-pill-left">
          <button type="button" className="wfe-micro-btn" onClick={onBack} aria-label="返回工作流首页">
            <UiIcon icon={SemIcons.back} size="sm" />
          </button>
          <b>工作流不存在或已被删除</b>
        </div>
      </section>
    )
  }

  const isStructured = workflow.path === 'structured'
  const runCap = runCapability({ path: workflow.path, projectId: workflow.projectId })
  const bindingBlocked = !!workflow.projectId && (projectBinding.binding?.available === false || (!!workflow.sourceSkillId && (projectBinding.loading || !!projectBinding.error || projectBinding.binding?.workflowId !== workflow.id || projectBinding.binding.skillId !== workflow.sourceSkillId)))
  const bindingHint = bindingBlocked ? '先将工作流应用到项目，并确认源技能可用。' : runCap.detail
  const linkedProjectName = workflow.projectId ? projects.list.find((p) => p.id === workflow.projectId)?.name ?? '' : ''
  const showProjectPopover = projectOpen || bindingBlocked
  const saveError = !!savingState.error
  const savePending = !!savingState.pending
  const eventsToShow = running || liveEvents.length > 0 ? liveEvents : (lastRun?.events ?? [])
  const artifactsToShow = running ? [] : lastRun?.artifacts ?? []
  const selectedRunCaption = running ? activeRunLabel : lastRun ? `${workflowRunLabel(lastRun)} · 工作流 v${lastRun.revision} · ${RUN_STATUS_TXT[lastRun.status] ?? lastRun.status}` : ''

  const focusStage = (index: number | null) => {
    setActiveStage(index)
    setNodes((prev) => prev.map((n) => ({ ...n, selected: false })))
    window.setTimeout(() => { void fitCanvas(flow, wrapRef.current, { nodes: layoutNodes(flow).map((n) => ({ id: n.id })), duration: 250 }) }, 60)
  }
  const targetForRefs = isStructured
    ? nodes.some((n) => n.data.defType === 'artifact' && String(n.data.params.kind) === 'reference-log')
    : nodes.some((n) => n.data.defType === 'refs')

  const onProjectWorkflowSaved = (saved: WorkflowDef, applied?: WorkflowDef) => {
    const current = latestSnapshotRef.current()
    if (applied && current && current.id === applied.id && workflowEditSignature(current) !== workflowEditSignature(applied)) {
      setWorkflow((prev) => prev ? {
        ...prev,
        projectId: saved.projectId,
        revision: saved.revision,
        updatedAt: saved.updatedAt,
        sourceSkillId: saved.sourceSkillId,
        sourceSkillMeta: saved.sourceSkillMeta,
        sourceIntegrationRevision: saved.sourceIntegrationRevision,
        sourceGraphMode: saved.sourceGraphMode,
        sourceStepPositions: saved.sourceStepPositions,
      } : saved)
      return
    }
    setWorkflow(saved)
    setLegacyDrafts(saved.legacyDrafts)
    setDirty(false)
  }

  return (
    <section
      className="wfe"
      aria-label="工作流编辑器"
      data-structured={workflow.path === 'structured' || undefined}
      data-stage-focused={isStructured && activeStage !== null || undefined}
      data-panel-open={panelOpen || undefined}
      data-inspecting={!!(selectedNode || selectedEdge) || undefined}
    >
      {/* 1. 100% 全幅无遮挡无限画布铺满整块区域 */}
      <EditorCanvas
        activeStage={activeStage}
        addNode={addNode}
        compact={compact}
        linking={linking}
        connectCandidates={connectCandidates}
        connectMenu={connectMenu}
        displayedNodes={displayedNodes}
        edges={edges}
        flow={flow}
        focusStage={focusStage}
        isStructured={isStructured}
        isValidConnection={isValidConnection}
        layoutMode={layoutMode}
        setLayoutMode={setLayoutMode}
        markDirty={markDirty}
        nodes={nodes}
        onConnect={onConnect}
        onConnectEnd={onConnectEnd}
        onConnectStart={onConnectStart}
        panelOpen={panelOpen}
        pickConnectCandidate={pickConnectCandidate}
        redo={redo}
        redoStack={redoStack}
        setCompact={setCompact}
        setConnectMenu={setConnectMenu}
        setEdges={setEdges}
        setLeftTab={setLeftTab}
        setNodes={setNodes}
        setPanelOpen={setPanelOpenByUser}
        setRunNotice={setRunNotice}
        setZoom={setZoom}
        undo={undo}
        undoStack={undoStack}
        visibleEdges={visibleEdges}
        wrapRef={wrapRef}
        zoom={zoom}
      />

      {/* 2. 顶部悬浮微岛层（pointer-events: none，不遮挡中段画布拖拽） */}
      <div className="wfe-hud-top">
        {/* 左上身份微岛：返回 · 行内改名 · 版本/保存点 · 关联项目胶囊 */}
        <div className="wfe-hud-cluster">
          <div className="wfe-pill wfe-pill-left">
            <button
              type="button"
              className="wfe-micro-btn"
              onClick={() => navigation.request(onBack)}
              title="返回工作流首页"
              aria-label="返回工作流首页"
            >
              <UiIcon icon={SemIcons.back} size="sm" />
            </button>
            <input
              className="wfe-name"
              value={name}
              onChange={(e) => { setName(e.target.value); markDirty() }}
              aria-label="工作流名称"
              maxLength={120}
              size={Math.max(4, Math.min(22, name.length + 1))}
            />
            <span
              className="wfe-savestate"
              data-state={dirty ? 'dirty' : saveError ? 'error' : savePending ? 'pending' : 'saved'}
              title={dirty ? '有未保存的更改（Ctrl+S 保存）' : saveError ? '本机保存失败' : savePending ? '正在保存…' : `v${workflow.revision} · 已保存`}
            >
              <span className="wfe-revision">v{workflow.revision}</span>
              <i aria-hidden="true" />
            </span>
            <i className="wfe-pill-sep" aria-hidden="true" />
            <button
              type="button"
              className="wfe-project-chip"
              data-linked={(!!workflow.projectId && !bindingBlocked) || undefined}
              data-warn={bindingBlocked || undefined}
              aria-expanded={showProjectPopover}
              onClick={() => setProjectOpen((v) => !v)}
              title={linkedProjectName ? `已关联项目：${linkedProjectName}（点击配置）` : '关联或应用到项目'}
            >
              <i className="fm-dot" data-s={bindingBlocked ? 'waiting' : workflow.projectId ? 'done' : 'idle'} aria-hidden="true" />
              <span>{linkedProjectName || '关联项目'}</span>
            </button>
          </div>

          {/* 关联项目与源技能配置改为悬浮下拉卡片，绝不推出横栏挤占画布 */}
          {showProjectPopover && (
            <div className="wfe-float-popover" role="region" aria-label="项目与技能关联">
              <div className="wfe-float-popover-head">
                <span>项目关联与默认绑定</span>
                {!bindingBlocked && (
                  <button type="button" className="wfe-micro-btn" aria-label="关闭项目关联" onClick={() => setProjectOpen(false)}>
                    <UiIcon icon={SemIcons.close} size="xs" />
                  </button>
                )}
              </div>
              <WorkflowProjectApplication
                key={workflow.id}
                workflow={workflow}
                snapshot={snapshot}
                disabled={running}
                dirty={dirty}
                onSaved={onProjectWorkflowSaved}
                onOpenProject={onOpenProject}
              />
              <WorkflowSkillConnection workflow={workflow} />
            </div>
          )}
        </div>

        {/* 右上动作微岛：条件恢复 · 保存 · 运行记录 · 更多 · 运行/评估 */}
        <div className="wfe-pill wfe-pill-right">
          {!running && lastRun?.definition && lastRun.projectId && lastRun.status === 'running' && (
            <button type="button" className="wfe-micro-pill-btn" disabled={dirty} title={dirty ? '先保存工作流' : undefined} onClick={() => resumeSavedRun()}>
              接回运行
            </button>
          )}
          {!running && lastRun?.definition && lastRun.projectId && lastRun.status === 'failed' && (
            <button type="button" className="wfe-micro-pill-btn" disabled={dirty} title={dirty ? '先保存工作流' : undefined} onClick={() => resumeSavedRun(true)}>
              重试失败
            </button>
          )}
          {!running && lastRun?.definition && lastRun.projectId && awaitingDelivery && (
            <button type="button" className="wfe-micro-pill-btn" disabled={dirty} title={dirty ? '先保存工作流' : '读取最新审片结论输出成片'} onClick={deliverSavedRun}>
              按审片交付
            </button>
          )}
          <button
            type="button"
            className="wfe-micro-pill-btn wfe-save"
            data-dirty={dirty || undefined}
            title="保存（Ctrl+S）"
            onClick={doSave}
            disabled={!dirty || running || runStarting}
          >
            保存
          </button>
          <button
            type="button"
            className="wfe-micro-btn"
            aria-label="运行记录"
            title={running ? '查看当前运行记录' : '运行记录'}
            data-active={drawerOpen || undefined}
            data-live={running || undefined}
            onClick={() => {
              setDrawerOpen((v) => !v)
              if (!drawerOpen) setDrawerTab(running ? 'events' : 'history')
            }}
          >
            <UiIcon icon={SemIcons.clock} size="sm" />
            {running && <i className="wfe-live-dot" aria-hidden="true" />}
          </button>
          <EditorMoreMenu
            showDrafts={!isStructured}
            draftsNeedMigration={!isStructured && hasLegacyDrafts({ legacyDrafts })}
            onOpenDrafts={() => setDraftsOpen(true)}
            projectLinked={!!workflow.projectId}
            onOpenWorkbench={goReview}
          />
          <i className="wfe-pill-sep" aria-hidden="true" />
          {running ? (
            <button type="button" className="wfe-run-pill is-running" onClick={cancelRun} title="请求停止这次运行">
              <UiIcon icon={SemIcons.loading} size="xs" className="wfe-spin" />
              <span>停止</span>
            </button>
          ) : (
            <button
              type="button"
              className="wfe-run-pill"
              data-real={runCap.real || undefined}
              onClick={doRun}
              disabled={bindingBlocked || runStarting}
              title={`${runCap.label}：${runStarting ? '正在检查关联项目…' : bindingHint}`}
            >
              <UiIcon icon={SemIcons.play} size="xs" />
              <span>{runStarting ? '检查中…' : isStructured ? '评估' : '运行'}</span>
              {runCap.real && <i className="wfe-real-dot" aria-hidden="true" />}
            </button>
          )}
        </div>
      </div>

      {/* 3. 悬浮提醒堆（仅异常或迁移草稿存在时出现，绝不推挤画布） */}
      {(integrityWarn || runNotice || (hasLegacyDrafts({ legacyDrafts }) && !isStructured)) && (
        <div className="wfe-float-alerts">
          {integrityWarn && (
            <NoticeBanner
              className="wfe-run-alert"
              tone="warn"
              title="原始需求（prompt.original.md）检测存疑"
              body={integrityWarn}
              dismiss={{ label: '关闭原文警告', onClick: () => setIntegrityWarn(null) }}
            />
          )}
          {hasLegacyDrafts({ legacyDrafts }) && !isStructured && (
            <div className="wfe-legacy-pill" role="status">
              <span>旧版工作稿已保留到迁移草稿</span>
              <button type="button" className="wfe-micro-pill-btn is-accent" onClick={() => setDraftsOpen(true)}>查看写入</button>
            </div>
          )}
          {runNotice && (
            <NoticeBanner
              className="wfe-run-alert"
              tone="error"
              title={runNotice}
              dismiss={{ label: '关闭运行提示', onClick: () => setRunNotice('') }}
            />
          )}
        </div>
      )}

      {/* 4. 左侧悬浮节点抽屉（默认隐身，点底部「+ 节点」或按 / 浮出，绝不挤压画布） */}
      <EditorBuildPanel
        activeStage={activeStage}
        addFxIntent={addFxIntent}
        addNode={addNode}
        addRefSegment={addRefSegment}
        focusStage={focusStage}
        fxIntents={fxIntents}
        isStructured={isStructured}
        leftTab={leftTab}
        nodeQuery={nodeQuery}
        nodes={nodes}
        panelOpen={panelOpen}
        refConsumed={refConsumed}
        refIds={refIds}
        setLeftTab={setLeftTab}
        setNodeQuery={setNodeQuery}
        setPanelOpen={setPanelOpenByUser}
        targetForRefs={targetForRefs}
        workflowId={workflowId}
      />

      {/* 5. 右侧悬浮检查器（未选中时 100% 隐身，选中节点/连线时轻浮出现） */}
      <EditorInspectorPanel
        activeStage={activeStage}
        doRunNode={doRunNode}
        edges={edges}
        inspectorTab={inspectorTab}
        isStructured={isStructured}
        lastRun={lastRun}
        latestRenderInfo={latestRenderInfo}
        markDirty={markDirty}
        nodes={nodes}
        projectId={workflow.projectId}
        runMatches={runMatches}
        running={running}
        selectedEdge={selectedEdge}
        selectedNode={selectedNode}
        setActiveStage={setActiveStage}
        setEdges={setEdges}
        setInspectorTab={setInspectorTab}
        setNodes={setNodes}
        snapshot={snapshot}
        updateParams={updateParams}
      />

      {/* 6. 悬浮运行日志卡（默认 0px，点击右上时钟按钮或运行时浮出） */}
      <EditorRunDrawer
        artifactsToShow={artifactsToShow}
        dirty={dirty}
        downloadArtifact={downloadArtifact}
        downloading={downloading}
        drawerOpen={drawerOpen}
        drawerTab={drawerTab}
        eventsToShow={eventsToShow}
        isStructured={isStructured}
        lastRun={lastRun}
        nodes={nodes}
        onLocateNode={(id) => { focusRequest.current = id; setNodes((prev) => prev.map((n) => ({ ...n, selected: n.id === id }))) }}
        runMatches={runMatches}
        running={running}
        selectedRunCaption={selectedRunCaption}
        setDrawerOpen={setDrawerOpen}
        setDrawerTab={setDrawerTab}
        setLastRun={setLastRun}
        setLiveEvents={setLiveEvents}
        setViewing={setViewing}
        viewing={viewing}
        workflowId={workflowId}
      />

      <WorkflowDraftsPanel
        open={draftsOpen}
        onClose={() => setDraftsOpen(false)}
        projectId={workflow.projectId}
        legacyDrafts={legacyDrafts}
        onClearLegacyDraft={clearLegacyDraftKey}
      />
    </section>
  )
}
