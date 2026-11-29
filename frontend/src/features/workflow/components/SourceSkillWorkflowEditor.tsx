/**
 * 技能步骤画布（sourceSkillId + 已固定 sourceIntegrationRevision 的工作流走这里）。
 *
 * 为什么不是通用工作流编辑器：技能的每个步骤是一段**原文序**的动作，不是可以被
 * 自由连线、随意首尾的节点。这里：
 * - 卡片从固定接入说明 `spec.steps` 投影（音乐 10 / 解读 11 / 宣传 15 步就是这么多），不合并成四节点；
 * - 拖动只改位置（保存进工作流 `sourceStepPositions`），不触发任何制作；
 * - 连线只表示原顺序，不可增删、不可改顺序；
 * - 右栏说清「这一步做什么 / 原文在哪 / 应交什么 / 已经交出什么 / 现在什么状态」；
 * - 技术 ID（requestId、sha256）只在悬停提示里出现，不摊给新手看。
 *
 * `GET` 只显示与接回；所有真实动作都走用户点按钮，身份（requestId）持久化避免丢回执重发。
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  Background,
  BackgroundVariant,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useNodesInitialized,
  useReactFlow,
  type Edge,
  type Node,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import '@/features/workflow/styles/workflow-nodes.css'
import '@/features/workflow/styles/source-skill-workflow.css'

import { Button } from '@/shared/ui/button'
import { Textarea } from '@/shared/ui/textarea'
import { skillWorkflowArtifactUrl } from '@/api/skillWorkflow'
import { getSkillIntegrationRevision, type SkillIntegration } from '@/api/skillIntegrations'
import { workflowService, type WorkflowDef } from '@/features/workflow/services/workflowService'
import { WorkflowProjectApplication } from '@/features/workflow/components/WorkflowProjectApplication'
import { useSourceSkillWorkflow } from '@/features/workflow/hooks/useSourceSkillWorkflow'
import {
  briefInstruction,
  formatBytes,
  placeholderStepViews,
  sourceSkillSteps,
  sourceStepAction,
  stepViewStatus,
} from '@/features/workflow/model/sourceSkillWorkflow'
import { documentsStatus, flushLocalDocuments, subscribeDocuments } from '@/shared/local-documents/localDocuments'
import { useNavigationGuard } from '@/shared/navigation/navigationGuardContext'
import { useProjectWorkflowBinding } from '@/features/workflow/hooks/useProjectWorkflowBinding'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { SlashCircle01, Minus, Maximize01, File01, Grid01 } from '@untitledui/icons'
import { SourceStepCard } from './SourceStepCard'
import { sourceStepTitle, sourceOutputLabel } from '../model/sourceStepPresentation'
import { EmptyState } from '@/shared/components/fm/EmptyState'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/shared/ui/tabs'
import { Popover, PopoverTrigger, PopoverContent } from '@/shared/ui/popover'
import { SourceEnginePicker } from '@/features/workflow/components/SourceEnginePicker'
import { columnsForWidth, layoutSourceSteps, orderedSourceEdges } from '@/features/workflow/model/sourceSkillGraph'
import { artifactViewKind, downloadArtifactSafely, readArtifactText } from '@/features/workflow/model/sourceSkillArtifacts'

export interface SourceSkillWorkflowEditorProps {
  workflowId: string
  onBack: () => void
  /** 去创作：只在「应用 / 去创作」这类入口使用 */
  onOpenProject?: (projectId: string) => void
  /** 「去工作台出片」只走这个回调（不要再拿 onOpenProject 兼作工作台导航） */
  onOpenWorkbench?: (projectId: string) => void
}

const nodeTypes = { 'skill-step': SourceStepCard }

/**
 * 实际成果：图片 / 视频直接内嵌；纯文本按纯文本显示前 200KB；
 * 其它（HTML、SVG、脚本、未知类型）只给「下载」，且走 Blob 保存——不打开新页执行不可信内容。
 */
function ArtifactPreview({ projectId, stepId, artifact }: { projectId: string | null; stepId: string; artifact: { path: string; sha256: string; sizeBytes: number } }) {
  const kind = artifactViewKind(artifact.path)
  const name = artifact.path.split('/').pop() ?? artifact.path
  /* 受控地址：只读这一步登记过的产物（含 .fengmotion 归档），不拼通用 artifacts/content */
  const url = projectId ? skillWorkflowArtifactUrl(projectId, stepId, artifact.path) : ''
  const [failed, setFailed] = useState(false)
  const [text, setText] = useState<{ text: string; truncated: boolean } | null>(null)
  const [downloadState, setDownloadState] = useState<'idle' | 'busy' | 'error'>('idle')
  useEffect(() => {
    if (kind !== 'text' || !url) return
    let active = true
    readArtifactText(url).then((value) => { if (active) setText(value) }).catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [kind, url])
  if (!projectId) return <li className="ssw-artifact"><span>{name}</span></li>
  const download = async () => {
    setDownloadState('busy')
    try {
      await downloadArtifactSafely(url, name)
      setDownloadState('idle')
    } catch {
      setDownloadState('error')
    }
  }
  return (
    <li className="ssw-artifact" data-kind={kind} title={`${artifact.path} · ${artifact.sha256.slice(0, 10)}… · ${formatBytes(artifact.sizeBytes)}`}>
      {kind === 'image' && !failed
        ? <img src={url} alt={name} loading="lazy" onError={() => setFailed(true)} />
        : kind === 'video'
          ? <video src={url} controls preload="metadata" onError={() => setFailed(true)} />
          : kind === 'audio'
            ? <audio src={url} controls preload="metadata" onError={() => setFailed(true)} />
            : null}
      {kind === 'text' && text && <pre className="ssw-artifact-text">{text.text}{text.truncated ? '\n…（只显示前 200 KB，完整内容请下载）' : ''}</pre>}
      <span className="ssw-artifact-row">
        <b>{name}</b>
        <span>{formatBytes(artifact.sizeBytes)}{kind === 'file' ? ' · 不能预览，可下载' : kind === 'text' && failed ? ' · 读不到文本，可下载' : ''}</span>
      </span>
      <span className="ssw-artifact-actions">
        <Button variant="ghost" size="xs" disabled={downloadState === 'busy'} onClick={() => void download()}>
          {downloadState === 'busy' ? '正在下载…' : downloadState === 'error' ? '下载失败，重试' : '下载'}
        </Button>
      </span>
    </li>
  )
}

export function SourceSkillWorkflowEditor(props: SourceSkillWorkflowEditorProps) {
  return (
    <ReactFlowProvider>
      <SourceSkillWorkflowInner {...props} />
    </ReactFlowProvider>
  )
}

function SourceSkillWorkflowInner({ workflowId, onBack, onOpenProject, onOpenWorkbench }: SourceSkillWorkflowEditorProps) {
  const navigation = useNavigationGuard()
  const savingState = useSyncExternalStore(subscribeDocuments, documentsStatus, documentsStatus)
  const initial = useMemo(() => workflowService.getWorkflow(workflowId), [workflowId])
  const [workflow, setWorkflow] = useState<WorkflowDef | null>(initial)
  const [integration, setIntegration] = useState<SkillIntegration | null>(null)
  const [sourceError, setSourceError] = useState('')
  const [sourceTick, setSourceTick] = useState(0)
  const [selectedStepId, setSelectedStepId] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ kind: 'warn' | 'error'; text: string } | null>(null)
  const positionsRef = useRef<Record<string, { x: number; y: number }>>({})
  const flow = useReactFlow()
  const canvasRef = useRef<HTMLDivElement>(null)
  const framed = useRef(false)
  const [affirmRerun, setAffirmRerun] = useState(false)
  /* 「提出修改」：在等待确认的一步上，用一句意见回到同一步重跑（不改后续步骤的状态） */
  const [revising, setRevising] = useState(false)
  const [panelOpen, setPanelOpen] = useState(false)
  const [projectOpen, setProjectOpen] = useState(false)
  const [inspectorTab, setInspectorTab] = useState('results')
  const [zoom, setZoom] = useState(1)
  const [canvasWidth, setCanvasWidth] = useState(1100)
  const [surfaceWidth, setSurfaceWidth] = useState(typeof window === 'undefined' ? 1440 : window.innerWidth)
  const [directoryOpen, setDirectoryOpen] = useState(false)

  const projectBinding = useProjectWorkflowBinding(workflow?.projectId)
  const skillId = workflow?.sourceSkillId ?? ''
  const revision = workflow?.sourceIntegrationRevision

  /* 1. 固定接入说明：读指定的那一版，不读「最新」 */
  useEffect(() => {
    if (!skillId || typeof revision !== 'number') return
    let active = true
    setSourceError('')
    void getSkillIntegrationRevision(skillId, revision)
      .then((value) => { if (active) setIntegration(value) })
      .catch((error) => { if (active) setSourceError(error instanceof Error ? error.message : '读不到这份接入说明') })
    return () => { active = false }
  }, [skillId, revision, sourceTick])

  const steps = useMemo(() => sourceSkillSteps(integration), [integration])
  const projectId = workflow?.projectId ?? null

  /* 2. 步骤状态：只 GET；运行中自动轮询 */
  const api = useSourceSkillWorkflow({ workflowId, skillId, projectId, integrationRevision: revision ?? 0, steps, ready: !!integration })
  const { view, draft, setDraft, busy, notice: stateNotice } = api

  const columns = columnsForWidth(surfaceWidth)
  useEffect(() => {
    const el = canvasRef.current; if (!el) return
    const observer = new ResizeObserver(() => { setCanvasWidth(el.clientWidth);setSurfaceWidth(el.closest('.ssw')?.clientWidth ?? el.clientWidth) })
    observer.observe(el);setCanvasWidth(el.clientWidth);return () => observer.disconnect()
  }, [])
  /* 卡片选中回调保持稳定引用：节点投影时注入，不把回调写进保存的节点里 */
  const onSelect = useCallback((stepId: string) => { setSelectedStepId(stepId); setPanelOpen(true); setInspectorTab('results'); setAffirmRerun(false); setRevising(false) }, [])
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([])
  const [edges, setEdges] = useEdgesState<Edge>([])
  const nodesInitialized = useNodesInitialized()

  /* 3. 由固定步骤投影画布：位置优先取工作流保存的 sourceStepPositions */
  useEffect(() => {
    positionsRef.current = { ...(workflow?.sourceStepPositions ?? {}) }
    setNodes(layoutSourceSteps(placeholderStepViews(steps), positionsRef.current, columns, { selected: false, runningElsewhere: false, onSelect }))
    setEdges(orderedSourceEdges(placeholderStepViews(steps), columns))
    framed.current = false
    if (steps.length && !selectedStepId) setSelectedStepId(steps[0].id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [steps, columns])

  /* 4. 状态变化注入卡片：只更新 data，不动用户位置 */
  useEffect(() => {
    setNodes((prev) => prev.map((node) => {
      const step = view.steps.find((item) => `skill-step:${item.id}` === node.id)
      if (!step) return node
      return { ...node, data: { ...(node.data as object), view: step, onSelect, projectId, current: step.id === (view.runningStepId ?? view.steps.find(s => s.status !== 'completed')?.id), selected: panelOpen && selectedStepId === step.id } }
    }))
  }, [view.steps, view.runningStepId, selectedStepId, panelOpen, projectId, setNodes, onSelect])

  const fitAll = useCallback(() => {
    void flow.fitView({ padding: { top: '52px', left: '48px', right: '48px', bottom: '80px' }, duration: 180, maxZoom: 1, minZoom: 0.25 })
  }, [flow])
  const focusStep = useCallback((id: string, animate = true) => {
    const node = flow.getNode(`skill-step:${id}`), rect = canvasRef.current?.getBoundingClientRect()
    if (!node || !rect) return
    const z = Math.min(1, Math.max(0.88, flow.getZoom()))
    void flow.setViewport({ x: Math.max(32, (rect.width - 928 * z) / 2),
      y: Math.max(64, (rect.height - 3 * 272 * z) / 2) - Math.floor(node.position.y / 272) * 272 * z,
      zoom: z }, { duration: animate ? 180 : 0 })
    // Ensure a manually positioned node is visible, while preserving room for its neighbours.
    if (node.position.x < 0 || node.position.x * z > rect.width - 300 * z) {
      void flow.setCenter(node.position.x + 132, node.position.y + 110, { zoom: z, duration: animate ? 180 : 0 })
    }
  }, [flow])
  useEffect(() => {
    if (!nodesInitialized || framed.current || !steps.length) return
    framed.current = true
    const rect = canvasRef.current?.getBoundingClientRect();if (!rect) return
    const z = Math.min(1, Math.max(0.85, (rect.width - 96) / (columns * 332 - 68)))
    void flow.setViewport({ x: Math.max(32, (rect.width - (columns * 332 - 68) * z) / 2), y: 64, zoom: z }, { duration: 0 })
  }, [nodesInitialized, steps, columns, flow])
  const focusCurrent = useCallback(() => {
    const current = view.runningStepId ?? view.steps.find(step => step.status !== 'completed')?.id ?? view.steps[0]?.id
    if (current) { onSelect(current); focusStep(current) }
  }, [view.runningStepId, view.steps, onSelect, focusStep])
  useEffect(() => {
    if (!panelOpen || !selectedStepId) return
    const frame = requestAnimationFrame(() => focusStep(selectedStepId))
    return () => cancelAnimationFrame(frame)
  }, [panelOpen, selectedStepId, focusStep, canvasWidth])

  const selected = view.steps.find((step) => step.id === selectedStepId) ?? null
  const brief = briefInstruction(selected?.instruction ?? '')
  const action = selected ? sourceStepAction(selected, view) : null

  /* 6. 拖动结束：只记位置、保存（带原节点与边、先等本机写入落定），不触发制作、不改业务状态 */
  const saveLayout = async (next: Record<string, { x: number; y: number }>) => {
    const latest = workflowService.getWorkflow(workflowId)
    if (!latest) return
    try {
      /* 顶点编辑可能在写 prompt 等文档：先把本机文档写入落定，再保存位置，避免覆盖未落的改动 */
      await flushLocalDocuments()
      const saved = workflowService.saveWorkflow(workflowId, {
        nodes: latest.nodes,
        edges: latest.edges,
        sourceStepPositions: next,
      })
      /* 只换位置字段：不换工作流 id，不重挂读取逻辑、不重置步骤状态 */
      await flushLocalDocuments()
      if (saved) setWorkflow((prev) => (prev ? { ...prev, revision: saved.revision, updatedAt: saved.updatedAt, sourceStepPositions: saved.sourceStepPositions } : saved))
    } catch {
      setNotice({ kind: 'error', text: '位置没有保存下来，刷新后会回到上次保存的位置。' })
    }
  }
  const onNodeDragStop = (_event: unknown, _node: Node, all: Node[]) => {
    const next = { ...positionsRef.current }
    for (const node of all) {
      if (!node.id.startsWith('skill-step:')) continue
      next[node.id.slice('skill-step:'.length)] = { x: Math.round(node.position.x), y: Math.round(node.position.y) }
    }
    positionsRef.current = next
    void saveLayout(next)
  }
  const tidy = () => {
    const arranged = layoutSourceSteps(view.steps, undefined, columns)
    const next = Object.fromEntries(arranged.map(node => [node.id.slice('skill-step:'.length), node.position]))
    positionsRef.current = next
    setNodes(previous => previous.map(node => ({ ...node, position: next[node.id.slice('skill-step:'.length)] ?? node.position })))
    void saveLayout(next)
    requestAnimationFrame(() => fitAll())
  }

  const dirty = !!savingState.pending
  const binding = projectBinding.binding
  const projectMatches = !!projectId && !!workflow?.sourceSkillId && binding?.workflowId === workflow.id && binding.skillId === workflow.sourceSkillId
  /**
   * 开始 / 继续 / 重试的前置：项目绑定可用、同一接入说明版本、接入说明已读到。
   * 任何一项不确定都不放行——加载失败时不能「先开始看看」。
   */
  const buildRefusal = !projectId
    ? '先把这份工作流应用到项目。'
    : !projectMatches
      ? '项目当前用的不是这份工作流，先在上面重新应用。'
      : binding?.available === false
        ? `源技能不可用：${binding.unavailableReason || '已删除或停用'}。请重新导入或启用后再开始。`
        : typeof binding?.integrationRevision === 'number' && revision !== undefined && binding.integrationRevision !== revision
          ? `项目用的是接入说明 v${binding.integrationRevision}，这份工作流固定 v${revision}。先重新应用这一版。`
          : !integration
            ? sourceError ? '接入说明读取失败，先点上面的「重新读取」。' : '正在读取接入说明…'
            : projectBinding.loading
              ? '正在核对项目绑定…'
              : projectBinding.error
                ? `无法确认项目绑定：${projectBinding.error}`
                : api.loading ? '正在读取步骤状态…' : !view.connected ? view.error || '步骤状态尚未就绪，请刷新后继续。' : view.reason === 'error' ? view.error : ''

  if (!workflow) {
    return (
      <section className="ssw wfe" aria-label="技能步骤工作流" data-panel-open={panelOpen || undefined}>
        <div className="ssw-cmd"><Button variant="ghost" size="sm" onClick={() => navigation.request(onBack)}><UiIcon icon={SemIcons.back} size="sm" />工作流</Button><b>工作流不存在或已被删除</b></div>
      </section>
    )
  }

  const runButton = (() => {
    if (!selected || !action) return null
    if (busy) return <Button size="sm" disabled>{busy.kind === 'cancel' ? '正在停止…' : '正在提交…'}</Button>
    switch (action.kind) {
      case 'wait': return <Button size="sm" variant="outline" disabled title={action.reason}>{selected.status === 'running' ? '进行中' : '按顺序来'}</Button>
      case 'start': return <Button size="sm" disabled={!!buildRefusal} title={buildRefusal || undefined} onClick={() => void api.act('start', selected.id, draft)}>开始这一步</Button>
      case 'continue': return <Button size="sm" disabled={!!buildRefusal} title={buildRefusal || undefined} onClick={() => void api.act('continue', selected.id, draft)}>继续这一步</Button>
      case 'retry': return <Button size="sm" disabled={!!buildRefusal} title={buildRefusal || undefined} onClick={() => void api.act('retry', selected.id, draft)}>{selected.status === 'cancelled' ? '重新开始这一步' : '重试这一步'}</Button>
      /* 「确认并继续」= 先确认拿到回执，再由界面发下一步（唯一 requestId）；回执不对就不会继续 */
      case 'confirm': return <Button size="sm" disabled={!!buildRefusal} title={buildRefusal || undefined} onClick={() => void api.act('confirm', selected.id)}>{selected.index === view.steps.length - 1 ? '确认这一步' : '确认并继续'}</Button>
      case 'rerun': return (
        <span className="ssw-rerun">
          {action.invalidatesFollowing > 0 && !affirmRerun
            ? <Button size="sm" variant="outline" onClick={() => setAffirmRerun(true)}>重做这一步</Button>
            /* 重做必须写清这次要怎么改：blank 时不让点 */
            : <Button size="sm" variant="destructive" disabled={!draft.trim()} title={draft.trim() ? undefined : '先写一句这次要怎么改'} onClick={() => { setAffirmRerun(false); void api.act('rerun', selected.id, draft) }}>确认重做</Button>}
        </span>
      )
    }
  })()

  const stepNotice = stateNotice ?? (notice ? { kind: notice.kind, text: notice.text } : null)

  return (
    <section className="ssw wfe" aria-label="技能步骤工作流" data-panel-open={panelOpen || undefined}>
      <div className="ssw-cmd">
        <nav className="ssw-crumb" aria-label="位置">
          {/* 图标返回键复用 .wfe-iconbtn：只放图标时不会被共享 Button 的变体底色盖成浅色块 */}
          <button type="button" className="wfe-iconbtn" onClick={() => navigation.request(onBack)} title="返回工作流首页" aria-label="返回工作流首页"><UiIcon icon={SemIcons.back} size="md" /></button>
          <span className="ssw-crumb-link">工作流</span>
          <span aria-hidden="true" className="ssw-crumb-sep">/</span>
          <b title={workflow.name}>{workflow.name}</b>
        </nav>
        <span className="ssw-cmd-meta"><span>v{workflow.revision}</span><span>{dirty ? '正在保存…' : '已保存'}</span>

          {view.runningStepId && <span className="ssw-running-dot" data-s="running"><i className="fm-dot" data-s="running" aria-hidden="true" />进行中</span>}
        </span>
        <span className="ssw-spacer" />
        {/* 引擎与模型始终可见、可改：用哪个引擎做这一步由用户决定，不藏在默认值里 */}
        <Button variant="ghost" size="sm" aria-expanded={projectOpen} onClick={() => setProjectOpen(v => !v)}><UiIcon icon={SemIcons.folder} size="sm"/>关联项目</Button>
        <SourceEnginePicker disabled={!!busy || view.runningStepId !== null} />
        {!view.runningStepId && !view.canRender && <Button size="sm" className="ssw-primary" onClick={focusCurrent}><UiIcon icon={SemIcons.play} size="sm"/>{view.steps.some(step=>step.status==='awaiting_confirmation') ? '查看待确认' : view.completedCount ? '继续流程' : '开始制作'}</Button>}
        {view.runningStepId && <Button size="sm" variant="outline" disabled={busy?.kind === 'cancel'} onClick={() => void api.cancelRunning()}><UiIcon icon={SlashCircle01} size="sm" />停止</Button>}
        {view.canRender && view.runningStepId === null && projectId && onOpenWorkbench && (
          <Button size="sm" onClick={() => onOpenWorkbench(projectId)}>去工作台出片</Button>
        )}
      </div>

      <div className="ssw-project-config" hidden={!projectOpen && !!projectId && projectMatches && !projectBinding.error && binding?.available !== false}><WorkflowProjectApplication
        key={workflow.id}
        workflow={workflow}
        snapshot={() => workflowService.getWorkflow(workflowId)}
        disabled={view.runningStepId !== null}
        dirty={dirty}
        onSaved={(saved) => setWorkflow(saved)}
        onOpenProject={onOpenProject}
      /></div>

      {sourceError && (
        <div className="ssw-alert" role="alert">
          <span>这份接入说明（v{revision}）暂时读不到：{sourceError}</span>
          <Button variant="ghost" size="sm" onClick={() => setSourceTick((tick) => tick + 1)}>重新读取</Button>
        </div>
      )}
      {stepNotice && (
        <div className="ssw-alert" data-kind={stepNotice.kind} role={stepNotice.kind === 'info' ? 'status' : 'alert'}>
          <span>{stepNotice.text}</span>
          {stepNotice.kind === 'warn' && <Button variant="ghost" size="sm" onClick={() => void api.refresh()}>刷新</Button>}
          <button type="button" className="ssw-alert-close" aria-label="关闭提示" onClick={() => { api.dismissNotice(); setNotice(null) }}><UiIcon icon={SemIcons.close} size="sm" /></button>
        </div>
      )}

      <div className="ssw-body">
        <div className="ssw-canvas" ref={canvasRef}>
          <div className="ssw-canvas-caption"><b>{workflow.sourceSkillMeta?.name ?? workflow.name}</b><span>{steps.length} 个步骤</span><span>{view.completedCount}/{steps.length} 已完成</span></div>
          {steps.length === 0 && !sourceError
            ? <div className="ssw-empty"><EmptyState icon="workflow" title={integration ? '这份技能还没有制作步骤' : '正在读取制作步骤…'} body={integration ? '在接入说明中补充步骤后，重新应用到项目。' : undefined}/></div>
            : (
              <ReactFlow
                nodes={nodes}
                edges={edges}
                nodeTypes={nodeTypes}
                onNodesChange={onNodesChange}
                onNodeDragStop={onNodeDragStop}
                onMove={(_e, viewport) => setZoom(viewport.zoom)}
                onPaneClick={() => setPanelOpen(false)}
                nodesDraggable
                nodesConnectable={false}
                elementsSelectable
                deleteKeyCode={null}
                edgesFocusable={false}
                zoomOnDoubleClick={false}
                minZoom={0.25}
                maxZoom={1.4}
                proOptions={{ hideAttribution: true }}
                aria-label="制作步骤，按原顺序排列；可拖动卡片调整位置"
              >
                <Background variant={BackgroundVariant.Dots} gap={22} size={1} />
              </ReactFlow>
            )}
          {steps.length > 0 && (
            /* 画布工具：只调整看的方式，不改任何步骤状态 */
            <div className="ssw-canvas-tools wfe-dock" role="group" aria-label="画布缩放">
              <Popover open={directoryOpen} onOpenChange={setDirectoryOpen}><PopoverTrigger asChild><Button variant="ghost" size="sm" aria-label="步骤目录"><UiIcon icon={SemIcons.sliders} size="sm"/>步骤</Button></PopoverTrigger><PopoverContent side="top" align="start" className="ssw-step-directory">
                <b>制作步骤 <span>{steps.length}</span></b><nav aria-label="制作步骤目录">{view.steps.map(step=><Button key={step.id} variant="ghost" className="ssw-directory-item" aria-current={selectedStepId===step.id?'step':undefined} onClick={()=>{onSelect(step.id);focusStep(step.id);setDirectoryOpen(false)}}><span>{String(step.index+1).padStart(2,'0')}</span><span>{sourceStepTitle(step.title)}</span><i title={stepViewStatus(step.status).label} className="fm-dot" data-s={stepViewStatus(step.status).s}/></Button>)}</nav>
              </PopoverContent></Popover>
              <i aria-hidden="true"/>
              <Button variant="ghost" size="sm" onClick={focusCurrent} title="定位当前待处理步骤"><UiIcon icon={SemIcons.workflow} size="sm"/>当前步骤</Button>
              <Button variant="ghost" size="icon-sm" onClick={tidy} aria-label="整理布局" title="按原顺序整理位置"><UiIcon icon={Grid01} size="sm"/></Button>
              <i aria-hidden="true"/>
              <Button variant="ghost" size="icon-sm" onClick={() => void flow.zoomOut({duration:120})} aria-label="缩小"><UiIcon icon={Minus} size="sm"/></Button>
              <Button variant="ghost" size="sm" onClick={() => void flow.zoomTo(1,{duration:120})} title="恢复100%缩放" className="ssw-zoom">{Math.round(zoom * 100)}%</Button>
              <Button variant="ghost" size="icon-sm" onClick={() => void flow.zoomIn({duration:120})} aria-label="放大"><UiIcon icon={SemIcons.plus} size="sm"/></Button>
              <i aria-hidden="true"/>
              <Button variant="ghost" size="icon-sm" onClick={fitAll} aria-label="适配" title="查看全部步骤"><UiIcon icon={Maximize01} size="sm"/></Button>
            </div>
          )}
        </div>

        <aside className="ssw-panel" aria-label="所选步骤" hidden={!panelOpen}>
          {!selected && <p className="ssw-panel-empty">选一步看看它要做什么。</p>}
          {selected && (
            <>
              <header className="ssw-panel-head">
                <span className="ssw-panel-num">第 {selected.index + 1} / {view.steps.length} 步</span>
                <div className="ssw-panel-title"><h2 title={selected.title}>{sourceStepTitle(selected.title)}</h2><Button variant="ghost" size="icon-sm" aria-label="关闭步骤详情" onClick={() => setPanelOpen(false)}><UiIcon icon={SemIcons.close} size="sm"/></Button></div>
                <span className="fm-tag" data-s={stepViewStatus(selected.status).s}>
                  {stepViewStatus(selected.status).s !== 'idle' && <i className="fm-dot" data-s={stepViewStatus(selected.status).s} aria-hidden="true" />}
                  {stepViewStatus(selected.status).label}
                </span>
              </header>

              <Tabs value={inspectorTab} onValueChange={setInspectorTab} className="ssw-inspector-tabs">
                <TabsList className="ssw-tablist"><TabsTrigger value="results">成果</TabsTrigger><TabsTrigger value="requirements">步骤要求</TabsTrigger></TabsList>
                <TabsContent value="results" className="ssw-tabcontent">
                  {selected.artifacts.length > 0 ? <ul className="ssw-artifacts">{selected.artifacts.map(artifact => <ArtifactPreview key={artifact.path} projectId={projectId} stepId={selected.id} artifact={artifact}/>)}</ul>
                    : <div className="ssw-result-empty"><span className="wfn-mark"><UiIcon icon={File01} size="md"/></span><b>{selected.status === 'completed' ? '没有可查看的成果' : selected.status === 'running' ? '正在准备这一步的成果' : '这一步还没有成果'}</b><p>{selected.status === 'running' ? '你可以继续查看其它步骤。' : '完成后，文档、样图和视频会保存在这里。'}</p></div>}
                  {selected.message && <div className="ssw-message">{selected.message}</div>}
                  {selected.outputs.length > 0 && <section className="ssw-expected"><h3>这一步将交付</h3><ul>{selected.outputs.map((output,i)=><li key={i} title={output}><UiIcon icon={File01} size="xs"/>{sourceOutputLabel(output)}</li>)}</ul></section>}
                </TabsContent>
                <TabsContent value="requirements" className="ssw-tabcontent">
                  <p className="ssw-instruction">{brief.brief || '按原技能要求完成本步骤。'}</p>
                  <details className="ssw-details"><summary>完整做法与原文出处</summary><p className="ssw-source-text">{selected.instruction}</p><code>{selected.sourceRef}</code></details>
                  {selected.checkpoint && <p className="ssw-checkpoint-note"><UiIcon icon={SemIcons.check} size="sm"/>成果完成后，由你确认再继续。</p>}
                </TabsContent>
              </Tabs>
              <section className="ssw-block ssw-actions" aria-label="这一步的操作">

                {(action?.kind === 'start' || action?.kind === 'continue' || action?.kind === 'retry' || action?.kind === 'rerun') && (
                  <label className="ssw-draft">
                    <span>{action.kind === 'start' && selected.index === 0 ? '你的想法' : action.kind === 'continue' ? '这一步缺什么、要补什么' : '补充要求（选填）'}</span>
                    <Textarea value={draft} onChange={(event) => setDraft(event.target.value)} rows={3} maxLength={2000} placeholder={action.kind === 'start' && selected.index === 0 ? '用一句话说说你想做的内容…' : '留空按这一步的要求继续'} />
                  </label>
                )}
                {action?.kind === 'confirm' && !revising && (
                  <p className="ssw-hint">确认后按原顺序继续{selected.index === view.steps.length - 1 ? '收尾' : '下一步'}。不满意就给一句意见，让这一步改完再确认。</p>
                )}
                {action?.kind === 'confirm' && revising && (
                  <label className="ssw-draft">
                    <span>对这一步的意见（必填）：说清要改成什么</span>
                    <Textarea value={draft} onChange={(event) => setDraft(event.target.value)} rows={3} maxLength={2000} placeholder="例如：第 3 个镜头换成长焦，整体再慢一点" autoFocus />
                  </label>
                )}
                {action?.kind === 'rerun' && action.invalidatesFollowing > 0 && (
                  <p className="ssw-hint" data-warn>重做这一步会让后面已经做过的步骤失效，需要按顺序重来。</p>
                )}
                {action?.kind === 'rerun' && selected.index < view.steps.length - 1 && action.invalidatesFollowing === 0 && (
                  <p className="ssw-hint" data-warn>重做已完成的一步后，后面的步骤会重新等待确认。</p>
                )}
                {action?.kind === 'wait' && <p className="ssw-hint" data-warn>{action.reason}</p>}
                {buildRefusal && action?.kind !== 'wait' && <p className="ssw-hint" data-warn>{buildRefusal}</p>}
                <div className="ssw-action-row">
                  {action?.kind === 'confirm' && revising
                    ? (
                      <>
                        <Button size="sm" variant="destructive" disabled={!!buildRefusal || !draft.trim() || !!busy} title={buildRefusal || (draft.trim() ? undefined : '先写一句要改什么')} onClick={() => { setRevising(false); void api.act('rerun', selected.id, draft) }}>提交修改</Button>
                        <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => setRevising(false)}>取消</Button>
                      </>
                    )
                    : runButton}
                  {action?.kind === 'confirm' && !revising && (
                    <Button size="sm" variant="outline" disabled={!!busy || !!buildRefusal} title={buildRefusal || undefined} onClick={() => setRevising(true)}>提出修改</Button>
                  )}
                  {projectId && selected.artifacts.length > 0 && (
                    <Button size="sm" variant="ghost" onClick={() => onSelect(view.steps[Math.min(selected.index + 1, view.steps.length - 1)].id)} disabled={selected.index === view.steps.length - 1}>
                      查看下一步
                    </Button>
                  )}
                </div>

              </section>
            </>
          )}
        </aside>
      </div>
    </section>
  )
}

export default SourceSkillWorkflowEditor
