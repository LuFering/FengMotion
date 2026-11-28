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
  Handle,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useNodesInitialized,
  useReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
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
  type SourceStepView,
} from '@/features/workflow/model/sourceSkillWorkflow'
import { documentsStatus, flushLocalDocuments, subscribeDocuments } from '@/shared/local-documents/localDocuments'
import { useNavigationGuard } from '@/shared/navigation/navigationGuardContext'
import { useProjectWorkflowBinding } from '@/features/workflow/hooks/useProjectWorkflowBinding'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { SlashCircle01 } from '@untitledui/icons'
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

interface StepNodeData extends Record<string, unknown> {
  view: SourceStepView
  runningElsewhere: boolean
  selected: boolean
  onSelect: (stepId: string) => void
}

function StepCard({ data }: NodeProps) {
  const { view, runningElsewhere, selected, onSelect } = data as unknown as StepNodeData
  const status = stepViewStatus(view.status)
  return (
    <div
      className="ssw-card"
      data-s={status.s}
      data-status={view.status}
      data-selected={selected || undefined}
      data-locked={runningElsewhere || undefined}
      role="button"
      tabIndex={0}
      aria-label={`第 ${view.index + 1} 步 ${view.title}，${status.label}`}
      aria-pressed={selected}
      onClick={() => onSelect(view.id)}
      onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelect(view.id) } }}
    >
      <Handle type="target" position={Position.Left} isConnectable={false} className="ssw-handle" />
      <span className="ssw-card-num">{String(view.index + 1).padStart(2, '0')}</span>
      <span className="ssw-card-body">
        <b className="ssw-card-title" title={view.title}>{view.title}</b>
        <span className="ssw-card-meta">
          <span className="fm-tag" data-s={status.s}>
            {status.s !== 'idle' && <i className="fm-dot" data-s={status.s} aria-hidden="true" />}
            {status.label}
          </span>
          {view.checkpoint && view.status !== 'completed' && <span className="ssw-card-flag">需你确认</span>}
        </span>
      </span>
      <Handle type="source" position={Position.Right} isConnectable={false} className="ssw-handle" />
    </div>
  )
}

const nodeTypes = { 'skill-step': StepCard }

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

  const columns = useMemo(() => columnsForWidth(typeof window === 'undefined' ? 1200 : window.innerWidth), [])
  /* 卡片选中回调保持稳定引用：节点投影时注入，不把回调写进保存的节点里 */
  const onSelect = useCallback((stepId: string) => { setSelectedStepId(stepId); setAffirmRerun(false); setRevising(false) }, [])
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([])
  const [edges, setEdges] = useEdgesState<Edge>([])
  const nodesInitialized = useNodesInitialized()

  /* 3. 由固定步骤投影画布：位置优先取工作流保存的 sourceStepPositions */
  useEffect(() => {
    positionsRef.current = { ...(workflow?.sourceStepPositions ?? {}) }
    setNodes(layoutSourceSteps(placeholderStepViews(steps), positionsRef.current, columns, { selected: false, runningElsewhere: false, onSelect }))
    setEdges(orderedSourceEdges(placeholderStepViews(steps)))
    framed.current = false
    if (steps.length && !selectedStepId) setSelectedStepId(steps[0].id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [steps, columns])

  /* 4. 状态变化注入卡片：只更新 data，不动用户位置 */
  useEffect(() => {
    setNodes((prev) => prev.map((node) => {
      const step = view.steps.find((item) => `skill-step:${item.id}` === node.id)
      if (!step) return node
      return { ...node, data: { ...(node.data as object), view: step, onSelect, runningElsewhere: !!view.runningStepId && view.runningStepId !== step.id, selected: selectedStepId === step.id } }
    }))
  }, [view.steps, view.runningStepId, selectedStepId, setNodes, onSelect])

  /* 首次取景：整行顶部对齐，不把第一张卡放到画布正中。
     只横向对齐并铺满 3 列宽度（最多缩到 0.85，宁可有滚动也不让 13px 正文变小），纵向从第一行顶部开始。 */
  useEffect(() => {
    if (!nodesInitialized || framed.current || !steps.length) return
    framed.current = true
    const rect = canvasRef.current?.getBoundingClientRect()
    if (!rect) return
    const firstRow = steps.slice(0, columns).map((step) => flow.getNode(`skill-step:${step.id}`)).filter((node): node is NonNullable<typeof node> => !!node)
    if (!firstRow.length) return
    const left = Math.min(...firstRow.map((node) => node.position.x))
    const top = Math.min(...firstRow.map((node) => node.position.y))
    const right = Math.max(...firstRow.map((node) => node.position.x + (node.measured?.width ?? 264)))
    const usable = Math.max(240, rect.width - 32)
    const zoom = Math.max(0.85, Math.min(1, usable / Math.max(1, right - left)))
    void flow.setViewport({ x: 16 - left * zoom, y: 16 - top * zoom, zoom }, { duration: 0 })
  }, [nodesInitialized, steps, columns, flow])

  /** 「适配」：用户明确要看全图时才整体缩放（最低 0.5，仍能看到文字轮廓） */
  const fitAll = useCallback(() => {
    void flow.fitView({ padding: { top: 0.1, left: 0.06, right: 0.06, bottom: 0.1 }, duration: 220, maxZoom: 1, minZoom: 0.5 })
  }, [flow])

  /** 「回到当前步骤」：把正在做 / 下一步要做的卡片居中，缩放保持可读（≥0.85） */
  const focusCurrent = useCallback(() => {
    const current = view.runningStepId ?? view.steps.find((step) => step.status !== 'completed')?.id ?? view.steps[0]?.id
    if (!current) return
    setSelectedStepId(current)
  }, [view.runningStepId, view.steps])

  /* 5. 选中步骤：只在它跑出视口时才平移进视野，不改缩放、也不主动居中（居中会让上半屏空掉） */
  const framedSelection = useRef<string | null>(null)
  useEffect(() => {
    setNodes((prev) => prev.map((node) => ({ ...node, data: { ...(node.data as object), selected: node.id === `skill-step:${selectedStepId}` } })))
    if (!selectedStepId || framedSelection.current === selectedStepId) return
    framedSelection.current = selectedStepId
    const node = flow.getNode(`skill-step:${selectedStepId}`)
    const rect = canvasRef.current?.getBoundingClientRect()
    if (!node || !rect) return
    const zoom = Math.min(1, Math.max(0.85, flow.getZoom()))
    const width = node.measured?.width ?? 264
    const height = node.measured?.height ?? 96
    const left = node.position.x * zoom
    const top = node.position.y * zoom
    const visibleX = -flow.getViewport().x
    const visibleY = -flow.getViewport().y
    const inside = left >= visibleX + 8 && left + width * zoom <= visibleX + rect.width - 8
      && top >= visibleY + 8 && top + height * zoom <= visibleY + rect.height - 8
    if (inside) return
    const { x, y } = flow.getViewport()
    void flow.setViewport({
      x: x + (left < visibleX + 8 ? visibleX + 8 - left : visibleX + rect.width - 8 - (left + width * zoom)),
      y: y + (top < visibleY + 8 ? visibleY + 8 - top : visibleY + rect.height - 8 - (top + height * zoom)),
      zoom,
    }, { duration: 180 })
  }, [selectedStepId, flow, setNodes])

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
      /* 只换位置字段：���换工作流 id，不重挂读取逻辑、不重置步骤状态 */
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
      <section className="ssw" aria-label="技能步骤工作流">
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
    <section className="ssw" aria-label="技能步骤工作流">
      <div className="ssw-cmd">
        <nav className="ssw-crumb" aria-label="位置">
          {/* 图标返回键复用 .wfe-iconbtn：只放图标时不会被共享 Button 的变体底色盖成浅色块 */}
          <button type="button" className="wfe-iconbtn" onClick={() => navigation.request(onBack)} title="返回工作流首页" aria-label="返回工作流首页"><UiIcon icon={SemIcons.back} size="md" /></button>
          <span className="ssw-crumb-link">工作流</span>
          <span aria-hidden="true" className="ssw-crumb-sep">/</span>
          <b title={workflow.name}>{workflow.name}</b>
        </nav>
        <span className="ssw-cmd-meta">
          {steps.length > 0 && <span>{steps.length} 步 · 已完成 {view.completedCount}</span>}
          {view.runningStepId && <span className="ssw-running-dot" data-s="running"><i className="fm-dot" data-s="running" aria-hidden="true" />进行中</span>}
        </span>
        <span className="ssw-spacer" />
        {/* 引擎与模型始终可见、可改：用哪个引擎做这一步由用户决定，不藏在默认值里 */}
        <SourceEnginePicker disabled={!!busy || view.runningStepId !== null} />
        {view.runningStepId && <Button size="sm" variant="outline" disabled={busy?.kind === 'cancel'} onClick={() => void api.cancelRunning()}><UiIcon icon={SlashCircle01} size="sm" />停止</Button>}
        {view.canRender && view.runningStepId === null && projectId && onOpenWorkbench && (
          <Button size="sm" onClick={() => onOpenWorkbench(projectId)}>去工作台出片</Button>
        )}
      </div>

      <WorkflowProjectApplication
        key={workflow.id}
        workflow={workflow}
        snapshot={() => workflowService.getWorkflow(workflowId)}
        disabled={view.runningStepId !== null}
        dirty={dirty}
        onSaved={(saved) => setWorkflow(saved)}
        onOpenProject={onOpenProject}
      />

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
          {steps.length === 0 && !sourceError
            ? <p className="ssw-empty" role="status">{integration ? '这份接入说明没有写制作步骤。' : '正在读取制作步骤…'}</p>
            : (
              <ReactFlow
                nodes={nodes}
                edges={edges}
                nodeTypes={nodeTypes}
                onNodesChange={onNodesChange}
                onNodeDragStop={onNodeDragStop}
                nodesDraggable
                nodesConnectable={false}
                elementsSelectable
                deleteKeyCode={null}
                edgesFocusable={false}
                zoomOnDoubleClick={false}
                minZoom={0.35}
                maxZoom={1.4}
                proOptions={{ hideAttribution: true }}
                aria-label="制作步骤，按原顺序排列；可拖动卡片调整位置"
              >
                <Background variant={BackgroundVariant.Dots} gap={22} size={1} />
              </ReactFlow>
            )}
          {steps.length > 0 && (
            /* 画布工具：只调整看的方式，不改任何步骤状态 */
            <div className="ssw-canvas-tools" role="group" aria-label="画布缩放">
              <Button variant="ghost" size="xs" onClick={focusCurrent} title="把正在做的一步移到画布中间">当前步骤</Button>
              <Button variant="ghost" size="xs" onClick={fitAll} title="缩小到能看见全部步骤">适配</Button>
            </div>
          )}
        </div>

        <aside className="ssw-panel" aria-label="所选步骤">
          {!selected && <p className="ssw-panel-empty">选一步看看它要做什么。</p>}
          {selected && (
            <>
              <header className="ssw-panel-head">
                <span className="ssw-panel-num">第 {selected.index + 1} / {view.steps.length} 步</span>
                <h2>{selected.title}</h2>
                <span className="fm-tag" data-s={stepViewStatus(selected.status).s}>
                  {stepViewStatus(selected.status).s !== 'idle' && <i className="fm-dot" data-s={stepViewStatus(selected.status).s} aria-hidden="true" />}
                  {stepViewStatus(selected.status).label}
                </span>
              </header>

              {/* 第一眼：这一步干什么（一句摘要）、已有成果。原文压在折叠里，不挡操作 */}
              <section className="ssw-block">
                <p className="ssw-instruction" data-brief>{brief.brief || '接入说明没有写具体做法。'}</p>
                {brief.clipped && (
                  <details className="ssw-details">
                    <summary>查看原文</summary>
                    <p className="ssw-source-text">{brief.full}</p>
                  </details>
                )}
                {selected.outputs.length > 0 && (
                  <p className="ssw-outputs"><span>应交</span>{selected.outputs.join('、')}</p>
                )}
                {selected.sourceRef && (
                  <details className="ssw-details">
                    <summary>原技能出处</summary>
                    <p className="ssw-source-text"><code>{selected.sourceRef}</code></p>
                  </details>
                )}
              </section>

              <section className="ssw-block">
                <h3>实际成果</h3>
                {selected.artifacts.length
                  ? <ul className="ssw-artifacts">{selected.artifacts.map((artifact) => <ArtifactPreview key={artifact.path} projectId={projectId} stepId={selected.id} artifact={artifact} />)}</ul>
                  : <p className="ssw-muted">{selected.status === 'completed' ? '这一步标记完成，但没有可下载的成果文件。' : '还没有产出。'}</p>}
                {selected.message && <p className="ssw-message">{selected.message}</p>}
              </section>

              <section className="ssw-block ssw-actions" aria-label="这一步的操作">
                {selected.checkpoint && <p className="ssw-hint">这一步做完会停下来等你确认。</p>}
                {(action?.kind === 'start' || action?.kind === 'continue' || action?.kind === 'retry' || action?.kind === 'rerun') && (
                  <label className="ssw-draft">
                    <span>{action.kind === 'start' && selected.index === 0 ? '要做成什么样？一句话就行（必填）' : action.kind === 'continue' ? '这一步缺什么、要补什么' : '补充或调整（可留空，按这一步的要求继续）'}</span>
                    <Textarea value={draft} onChange={(event) => setDraft(event.target.value)} rows={3} maxLength={2000} placeholder={action.kind === 'start' && selected.index === 0 ? '例如：做一支 30 秒竖屏产品短片，节奏轻快' : '不写也行；写了就作为这一轮的原话'} />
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
                    <Button size="sm" variant="ghost" onClick={() => setSelectedStepId(view.steps[Math.min(selected.index + 1, view.steps.length - 1)].id)} disabled={selected.index === view.steps.length - 1}>
                      下一步
                    </Button>
                  )}
                </div>
                {selected.requestId && <p className="ssw-tech" title={selected.requestId}>技术编号已记录 · {selected.requestId.slice(0, 8)}</p>}
              </section>
            </>
          )}
        </aside>
      </div>
    </section>
  )
}

export default SourceSkillWorkflowEditor
