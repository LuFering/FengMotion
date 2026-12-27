import type { WorkflowLaunch } from './Workflow'
import { SourceEnginePicker } from './components/SourceEnginePicker'
import { Button } from '@/shared/ui/button'
/**
 * 工作流编辑器（无界片场画布版）
 *
 * 拆除全部四边固定横竖栏：整块内容浮岛 100% 归还给无限画布，
 * 身份、操作、节点库、检查器与运行日志全部以微型悬浮浮岛按需呈现，不遮挡、不挤压画布。
 */
import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { ReactFlowProvider, useReactFlow, useNodesInitialized, type Edge } from '@xyflow/react'
import { nudgeSelectedNodes, toggleLaneInNodes, type FmNode, workflowRunStatus } from '@/features/workflow/model/editorNodes'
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
import { canvasDuration, canvasSafeArea, fitCanvas, layoutNodes, overlayInset } from '@/features/workflow/hooks/editor/canvasFrame'
import { useProjectWorkflowBinding } from '@/features/workflow/hooks/useProjectWorkflowBinding'
import { useProjects } from '@/features/project/hooks/useProjects'

/** 节点库开关（只记用户手动的开 / 关，本机，不上传） */
const PANEL_OPEN_KEY = 'fm-wf-library-open'

export function WorkflowEditor(props: EditorInnerProps & { initialStep?: WorkflowLaunch['step']; onOpenCanvas?: (id: string) => void }) {
  const definition = workflowService.getWorkflow(props.workflowId)
  if (definition?.sourceSkillId && definition.sourceIntegrationRevision && !definition.skillPresetId) {
    return <SourceSkillWorkflowEditor key={props.workflowId} {...props} />
  }
  if (definition?.definitionKind === 'skill-reference') {
    return <SkillReference key={definition.id} definition={definition} {...props} />
  }
  return (
    <ReactFlowProvider key={props.workflowId}>
      <EditorInner {...props} />
    </ReactFlowProvider>
  )
}

function SkillReference({ definition, onBack, onOpenWorkbench, onOpenProject, onOpenCanvas }: EditorInnerProps & { definition: WorkflowDef; onOpenCanvas?: (id: string) => void }) {
  const { binding, loading, error, refresh } = useProjectWorkflowBinding(definition.projectId)
  const { list } = useProjects()
  const project = list.find(item => item.id === definition.projectId)
  const builtin = definition.sourceSkillMeta?.builtin || definition.sourceSkillMeta?.commitSha === 'builtin'
  const linked = binding?.workflowId === definition.id && binding.skillId === definition.sourceSkillId
  const open = onOpenWorkbench ?? onOpenProject
  const [failure, setFailure] = useState('')
  const createCanvas = () => {
    if (!project || !onOpenCanvas) return
    try {
      const canvas = workflowService.createFromPath('prompt-first', 'general', project.name + ' · 自由创作', { projectId: project.id })
      onOpenCanvas(canvas.id)
    } catch (cause) { setFailure(cause instanceof Error ? cause.message : '画布未能创建，请重试。') }
  }
  return <section className="wf-new" aria-label="技能概览">
    <header className="wf-new-header">
      <Button variant="ghost" size="sm" onClick={onBack}><UiIcon icon={SemIcons.back} size="sm" />工作流</Button>
    </header>
    <div className="wfe-skill-summary">
      <span>{builtin ? '内置技能' : '来源技能'} · {project?.name || '未找到关联项目'}</span>
      <h1>{definition.name}</h1>
      <p>{builtin ? '在工作台填写创作要求，使用此技能制作。' : '该技能尚未固定可执行的步骤，可在项目工作台中查看和使用。'}</p>
      {error ? <NoticeBanner tone="error" title="无法核对项目默认技能" body={error} action={{ label: '重新读取', onClick: () => void refresh() }} />
        : loading ? <p role="status">正在核对项目…</p>
        : !linked || binding?.available === false ? <NoticeBanner tone="warn" title={linked ? '技能暂不可用' : '此技能不是当前项目默认'}
            body={linked ? binding?.unavailableReason || '请检查技能是否启用。' : '可去工作台重新选择技能。'} /> : null}
      {failure && <p role="alert">{failure}</p>}
      <div className="wfe-skill-actions">
      {definition.projectId && open && <Button className="wf-primary" onClick={() => open(definition.projectId!)} disabled={loading}>
        {linked && !error && binding?.available !== false ? '去工作台创作' : '打开项目工作台'}<UiIcon icon={SemIcons.forward} size="sm" />
      </Button>}
      {linked && project && onOpenCanvas && !error && !loading && binding?.available !== false &&
        <Button className="wf-secondary" variant="ghost" onClick={createCanvas}>新建自由画布</Button>}
      </div>
    </div>
  </section>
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

export interface EditorInnerProps { workflowId: string; onBack: () => void; onOpenProject?: (projectId: string) => void; onOpenWorkbench?: (projectId: string) => void }

function EditorInner({ workflowId, onBack, onOpenProject, onOpenWorkbench }: EditorInnerProps) {
  const savingState = useSyncExternalStore(subscribeDocuments, documentsStatus, documentsStatus)
  const navigation = useNavigationGuard()
  const initial = useMemo(() => workflowService.getWorkflow(workflowId), [workflowId])
  const [workflow, setWorkflow] = useState<WorkflowDef | null>(initial)
  const projects = useProjects()
  const projectBinding = useProjectWorkflowBinding(workflow?.projectId)
  const [skipSkillFor, setSkipSkillFor] = useState<string | null>(null)
  const defaultSkill = projectBinding.binding
  const canOverride = !!workflow?.projectId && !workflow.sourceSkillId && !workflow.skillPresetId && !!defaultSkill
  const skipDefault = canOverride && skipSkillFor === defaultSkill.workflowId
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
  const setPanelOpenByUser = useCallback((next: boolean | ((prev: boolean) => boolean)) => {
    const open = typeof next === 'function' ? next(panelOpen) : next
    setPanelOpen(open)
    try { localStorage.setItem(PANEL_OPEN_KEY, open ? '1' : '0') } catch { /* ignore */ }
    if (open) {
      setNodes((list) => list.some((n) => n.selected) ? list.map((n) => ({ ...n, selected: false })) : list)
      setEdges((list) => list.some((e) => e.selected) ? list.map((e) => ({ ...e, selected: false })) : list)
    }
  }, [panelOpen])
  const [activeStage, setActiveStage] = useState<number | null>(initial?.path === 'structured' ? 0 : null)
  const [zoom, setZoom] = useState(1)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [drawerTab, setDrawerTab] = useState<'events' | 'outputs' | 'artifacts' | 'history'>('events')
  const [nodeQuery, setNodeQuery] = useState('')
  const [historyVersion, setHistoryVersion] = useState(0)
  const [running, setRunning] = useState(false)
  const [liveEvents, setLiveEvents] = useState<TaskEvent[]>([])
  const [lastRun, setLastRun] = useState<WorkflowRun | null>(() => workflowService.listRuns(workflowId)[0] ?? null)
  const [activeRunLabel, setActiveRunLabel] = useState('')
  const [viewing, setViewing] = useState<WfArtifact | null>(null)
  const [compact, setCompact] = useState(false)
  const [draftsOpen, setDraftsOpen] = useState(false)
  const [legacyDrafts, setLegacyDrafts] = useState<WorkflowLegacyDrafts | undefined>(() => initial?.legacyDrafts)
  const [, setPendingTick] = useState(0)
  const flow = useReactFlow()
  const nodesInitialized = useNodesInitialized()
  const wrapRef = useRef<HTMLDivElement>(null)
  const focusRequest = useRef<string | null>(null)

  const selectedNode = nodes.find((n) => n.selected && n.type === 'fm')
  const selectedEdge = edges.find((e) => e.selected)
  const selectionId = selectedNode?.id
  // 节点与浮盘互斥，本次渲染即收起浮盘，避免检查器先挤占一帧再重新取景。
  if (selectionId && panelOpen) setPanelOpen(false)
  const requestFocus = useCallback((id: string) => { focusRequest.current = id }, [])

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
      void flow.setViewport({ x: Math.max(160, available / 2) - centerX * z, y: rect.height / 2 - centerY * z, zoom: z }, { duration: canvasDuration() })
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
        void flow.setViewport({ x: x + dx, y: y + dy, zoom: z }, { duration: canvasDuration() })
      })
    })
    return () => cancelAnimationFrame(frame)
  }, [selectionId, flow])

  const { redo, undo, markDirty, snapshot, fxIntents, refIds, refConsumed, undoStack, redoStack } = useEditorHistory({ edges, legacyDrafts, mapNodes, name, nodes, setDirty, setEdges, setHistoryVersion, setName, setNodes, setWorkflow, workflow })
  const latestSnapshotRef = useRef(snapshot)
  useLayoutEffect(() => { latestSnapshotRef.current = snapshot }, [snapshot])
  const toggleLane = useCallback((laneId: string) => {
    markDirty()
    setNodes((prev) => toggleLaneInNodes(prev, laneId))
  }, [markDirty])

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return
      if (target.closest?.('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [role="tablist"]')) return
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
        void fitCanvas(flow, wrapRef.current, { duration: canvasDuration() })
      } else if (!mod && event.key === '/') {
        event.preventDefault()
        setPanelOpenByUser(true)
        setLeftTab('nodes')
        window.setTimeout(() => document.querySelector<HTMLInputElement>('.wfe-library-search input')?.focus(), 30)
      } else if (event.key === 'Escape') {
        setProjectOpen(false)
        setDrawerOpen(false)
        setNodes((prev) => prev.some((n) => n.selected) ? prev.map((n) => ({ ...n, selected: false })) : prev)
        setEdges((prev) => prev.some((e) => e.selected) ? prev.map((e) => ({ ...e, selected: false })) : prev)
      }
    }
    window.addEventListener('keydown', handleKey, true)
    return () => window.removeEventListener('keydown', handleKey, true)
  }, [undo, redo, nodes, markDirty, flow, setNodes, setPanelOpenByUser])
  void historyVersion

  useEditorEffects({ flow, initial, nodesInitialized, setNodes, setPanelOpen, snapshot, wrapRef })

  const { addNode, updateParams, onConnect, onConnectStart, onConnectEnd, isValidConnection, connectMenu, connectCandidates, pickConnectCandidate, setConnectMenu, linking } = useGraphEditing({ edges, flow, requestFocus, markDirty, nodes, setActiveStage, setEdges, setNodes, workflow, wrapRef })

  const { doSave, doRun, doRunNode, needsEngineCheck, clearLegacyDraftKey, runStarting, cancelRun, observeRun, canResume, integrityWarn, dismissIntegrity } = useEditorRun({ expectedBinding: defaultSkill, skipDefault, clearOverride: () => setSkipSkillFor(null), dirty, legacyDrafts, markDirty, name, running, setActiveRunLabel, setDirty, setDrawerOpen, setDrawerTab, setLastRun, setLegacyDrafts, setLiveEvents, setNodes, setRunNotice, setRunning, setViewing, setWorkflow, snapshot, workflow })

  const { runMatches, resumeSavedRun, awaitingDelivery, deliverSavedRun, goReview, addFxIntent, addRefSegment, latestRenderInfo, downloading, downloadArtifact } = useEditorArtifacts({ addNode, dirty, lastRun, nodes, snapshot, canResume, observeRun, running, setActiveRunLabel, setDrawerOpen, setLiveEvents, setNodes, setPendingTick, setRunNotice, setRunning, updateParams, workflow, workflowId })

  const handleQuickRunNode = useCallback((nodeId: string) => {
    void doRunNode(nodeId)
  }, [doRunNode])

  const { displayedNodes, visibleEdges } = useDisplayedGraph({
    activeStage,
    edges,
    lastRun,
    nodes,
    runMatches,
    running,
    workflow,
    onToggleLane: toggleLane,
    onQuickRunNode: handleQuickRunNode,
    skillLabel: skipDefault ? '本次不用默认技能' : projectBinding.error || defaultSkill?.available === false ? '技能待核对' : defaultSkill?.name || defaultSkill?.workflowName,
  })

  if (!workflow) {
    return (
      <section className="wfe wfe-missing">
        <div className="wfe-pill wfe-pill-left">
          <Button variant="ghost" size="icon-sm" type="button" className="wfe-micro-btn" onClick={onBack} aria-label="返回工作流首页">
            <UiIcon icon={SemIcons.back} size="sm" />
          </Button>
          <b>工作流不存在或已被删除</b>
        </div>
      </section>
    )
  }

  const isStructured = workflow.path === 'structured'
  const runCap = runCapability({ path: workflow.path, projectId: workflow.projectId })
  const createCount = nodes.filter(n => n.data.defType === 'create').length
  const realRun = runCap.real && createCount > 0
  const checking = realRun && projectBinding.loading
  const wrongDefault = !!workflow.sourceSkillId && (defaultSkill?.workflowId !== workflow.id || defaultSkill.skillId !== workflow.sourceSkillId)
  const bindingBlocked = realRun && (checking || !!projectBinding.error || wrongDefault ||
    (!skipDefault && (defaultSkill?.available === false || (canOverride && !!defaultSkill.integrationRevision))))
  const needsProject = !isStructured && !workflow.projectId
  const pendingRun = !running && lastRun?.status === 'running' && lastRun.executionMode === 'project'
  const bindingHint = pendingRun ? '上一轮制作结果待确认，请先接回运行'
    : needsProject ? '选择制作项目。仅演示可从更多操作进入。'
    : bindingBlocked ? '请先核对制作项目与默认技能' : runCap.detail
  const linkedProjectName = workflow.projectId ? projects.list.find(p => p.id === workflow.projectId)?.name || '核对项目' : ''
  const showProjectPopover = projectOpen
  const sameProject = runMatches && !!workflow.projectId && workflow.projectId === lastRun?.projectId
  const primaryLabel = isStructured ? '评估阶段' : needsProject ? '关联制作项目'
    : !createCount ? '检查输入' : bindingBlocked ? '核对项目' : needsEngineCheck ? '检查引擎' : createCount > 1 ? `制作并渲染 × ${createCount}` : '制作并渲染'
  const reviewChecks = displayedNodes.find(n => n.id === awaitingDelivery?.reviewId)?.data.params.checks as Record<string, unknown> | undefined
  const reviewAction = reviewChecks?.rework ? null : awaitingDelivery
  // 同步队列属于全部本机文档。其他文档有待写入项时，不能断言当前版本已落盘。
  const saveStatus = savingState.error || savingState.initError ? 'error' : dirty ? 'dirty'
    : savingState.pending || !savingState.ready ? 'pending' : 'saved'
  const saveLabel = { dirty: '未保存', error: dirty ? '未保存 · 同步异常' : '同步异常', pending: '同步中…', saved: '已保存' }[saveStatus]
  const eventsToShow = running || liveEvents.length > 0 ? liveEvents : (lastRun?.events ?? [])
  const artifactsToShow = running ? [] : lastRun?.artifacts ?? []
  const locateNode = (id: string) => {
    setDrawerOpen(false)
    requestFocus(id)
    setNodes(prev => prev.map(n => ({ ...n, selected: n.id === id })))
  }
  const selectedRunCaption = running ? activeRunLabel : lastRun ? `${workflowRunLabel(lastRun)} · 工作流 v${lastRun.revision} · ${workflowRunStatus(lastRun)}` : ''

  const focusStage = (index: number | null) => {
    setActiveStage(index)
    setNodes((prev) => prev.map((n) => ({ ...n, selected: false })))
    window.setTimeout(() => { void fitCanvas(flow, wrapRef.current, { nodes: layoutNodes(flow).map((n) => ({ id: n.id })), duration: canvasDuration() }) }, 60)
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
      data-inspecting={!drawerOpen && !!(selectedNode || selectedEdge) || undefined}
      data-log={drawerOpen || undefined}
      onClickCapture={event => {
        const target = event.target as HTMLElement
        if (target.closest('.react-flow__node, .react-flow__edge, .wfe-dock-add')) setDrawerOpen(false)
        if (target.closest('.wfe-canvas')) setProjectOpen(false)
      }}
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
            <Button variant="ghost" size="icon-sm"
              type="button"
              className="wfe-micro-btn"
              onClick={() => navigation.request(onBack)}
              title="返回工作流首页"
              aria-label="返回工作流首页"
            >
              <UiIcon icon={SemIcons.back} size="sm" />
            </Button>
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
              role="status"
              data-state={saveStatus}
              title={savingState.error || savingState.initError || (dirty ? '有未保存的更改（Ctrl+S 保存）' : `v${workflow.revision} · ${saveLabel}`)}
            >
              <span className="wfe-revision">v{workflow.revision}</span>
              <i aria-hidden="true" />
              {saveLabel}
            </span>
            <i className="wfe-pill-sep" aria-hidden="true" />
            {!needsProject && <button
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
            </button>}
          </div>

          {/* 关联项目与源技能配置改为悬浮下拉卡片，绝不推出横栏挤占画布 */}
          {showProjectPopover && (
            <div className="wfe-float-popover" role="region" aria-label="项目与技能关联">
              <div className="wfe-float-popover-head">
                <span>{workflow.sourceSkillId || workflow.skillPresetId ? '项目默认技能' : '关联制作项目'}</span>
                <Button variant="ghost" size="icon-sm" type="button" className="wfe-micro-btn" aria-label="关闭项目关联" onClick={() => setProjectOpen(false)}>
                    <UiIcon icon={SemIcons.close} size="xs" />
                </Button>
              </div>
              <WorkflowProjectApplication
                key={workflow.id}
                workflow={workflow}
                snapshot={snapshot}
                disabled={running || runStarting}
                dirty={dirty}
                onSaved={onProjectWorkflowSaved}
                onOpenProject={onOpenProject}
              />
              {canOverride && !isStructured && <div className="wfe-skill-choice">
                <label><input type="checkbox" disabled={running || runStarting} checked={skipDefault}
                  onChange={event => setSkipSkillFor(event.target.checked ? defaultSkill.workflowId : null)} />
                  仅本次不用默认技能</label>
                {defaultSkill.integrationRevision && !skipDefault && <p>该技能需要分步执行。请从工作流库打开技能步骤，或仅本次不用技能。</p>}
              </div>}
              <WorkflowSkillConnection workflow={workflow} />
            </div>
          )}
        </div>

        {/* 右上动作微岛：条件恢复 · 保存 · 运行记录 · 更多 · 运行/评估 */}
        <div className="wfe-pill wfe-pill-right">
          {realRun && <SourceEnginePicker disabled={running || runStarting} />}
          {!running && sameProject && lastRun?.definition && lastRun.status === 'running' && (
            <button type="button" className="wfe-run-pill" disabled={dirty} title={dirty ? '先保存工作流' : undefined} onClick={() => resumeSavedRun()}>
              接回运行
            </button>
          )}
          {!running && sameProject && lastRun?.definition && lastRun.status === 'failed' && (
            <button type="button" className="wfe-micro-pill-btn" disabled={dirty} title={dirty ? '先保存工作流' : undefined} onClick={() => resumeSavedRun(true)}>
              重试失败
            </button>
          )}
          <Button variant="ghost" size="sm"
            type="button"
            className="wfe-micro-pill-btn wfe-save"
            data-dirty={dirty || undefined}
            title="保存（Ctrl+S）"
            onClick={doSave}
            disabled={!dirty || running || runStarting}
          >
            <UiIcon icon={SemIcons.save} size="xs" />保存
          </Button>
          <Button variant="ghost" size="icon-sm"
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
          </Button>
          <EditorMoreMenu
            onDemo={needsProject && !running && !runStarting ? doRun : undefined}
            showDrafts={!isStructured}
            draftsNeedMigration={!isStructured && hasLegacyDrafts({ legacyDrafts })}
            onOpenDrafts={() => setDraftsOpen(true)}
            projectLinked={!!workflow.projectId}
            onOpenWorkbench={() => {
              if (workflow.projectId && onOpenWorkbench) onOpenWorkbench(workflow.projectId)
              else goReview()
            }}
          />
          <i className="wfe-pill-sep" aria-hidden="true" />
          {running ? (
            <button type="button" className="wfe-run-pill is-running" onClick={cancelRun} title="请求停止这次运行">
              <UiIcon icon={SemIcons.loading} size="xs" className="wfe-spin" />
              <span>停止</span>
            </button>
          ) : pendingRun && sameProject && lastRun?.definition ? null : reviewAction ? (
            reviewAction.approved ? (
              <button type="button" className="wfe-run-pill" disabled={dirty} title={dirty ? '先保存审片结论' : '使用已审片的版本，无需重新制作'} onClick={deliverSavedRun}>
                按审片交付
              </button>
            ) : (
              <button type="button" className="wfe-run-pill" onClick={() => locateNode(reviewAction.reviewId)}>去审片</button>
            )
          ) : (
            <button
              type="button"
              className="wfe-run-pill"
              data-real={realRun || undefined}
              onClick={bindingBlocked || needsProject ? () => setProjectOpen(true) : doRun}
              disabled={checking || runStarting || (pendingRun && realRun)}
              title={runStarting ? '正在检查关联项目…' : needsEngineCheck && !bindingBlocked ? '重新检查制作能力，不提交制作' : bindingHint}
            >
              <UiIcon icon={needsProject || bindingBlocked ? SemIcons.folder : SemIcons.play} size="xs" />
              <span>{runStarting || checking ? '检查中…' : primaryLabel}</span>
              {realRun && <i className="wfe-real-dot" aria-hidden="true" />}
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
              dismiss={{ label: '关闭原文警告', onClick: dismissIntegrity }}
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
              tone={runNotice.startsWith('本轮') ? 'info' : 'error'}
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
      {!drawerOpen && <EditorInspectorPanel
        activeStage={activeStage}
        doRunNode={doRunNode}
        edges={edges}
        key={selectionId}
        isStructured={isStructured}
        lastRun={lastRun}
        latestRenderInfo={latestRenderInfo}
        markDirty={markDirty}
        nodes={nodes}
        projectId={workflow.projectId}
        runMatches={runMatches}
        running={running}
        selectedEdge={selectedEdge}
        selectedNode={displayedNodes.find(n => n.id === selectionId) ?? selectedNode}
        setActiveStage={setActiveStage}
        setEdges={setEdges}
        setNodes={setNodes}
        snapshot={snapshot}
        updateParams={updateParams}
      />}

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
        onLocateNode={locateNode}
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
