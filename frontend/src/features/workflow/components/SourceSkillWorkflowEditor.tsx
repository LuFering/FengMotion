import { WorkflowSpecialist } from './WorkflowSpecialist'
import { useSlidingIndicator } from '@/shared/hooks/useSlidingIndicator'
import { errorMessage } from '@/shared/lib/errorMessage'
/**
 * 技能步骤画布（sourceSkillId + 已固定 sourceIntegrationRevision 的工作流走这里）。
 *
 * 视觉与交互语言与通用工作流编辑器保持统一（顶栏面包屑、项目状态胶囊、点阵画布、
 * 底部工具栏、右侧按需抽屉），同时严守来源技能步骤的顺序与执行语义：
 * - 卡片从固定接入说明 `spec.steps` 投影，不合并成四节点；
 * - 拖动只改位置（保存进 `sourceStepPositions`），不触发任何制作；
 * - 连线只表示原顺序，不可增删、不可改顺序；
 * - `GET` 只显示与接回；所有真实动作由用户点按钮，身份（requestId）持久化。
 */
import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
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
import { studioHttpApi } from '@/api'
import { ArtifactPreview } from './ArtifactPreview'
import type { WorkflowLaunch } from '@/features/workflow/Workflow'
import { getSkillIntegrationRevision, INPUT_KIND_LABEL, type SkillIntegration } from '@/api/skillIntegrations'
import { workflowService, type WorkflowDef } from '@/features/workflow/services/workflowService'
import { WorkflowProjectApplication } from '@/features/workflow/components/WorkflowProjectApplication'
import { useSourceSkillWorkflow } from '@/features/workflow/hooks/useSourceSkillWorkflow'
import { useProjects } from '@/features/project/hooks/useProjects'
import { FILM_UPLOAD_MIME, isSupportedUploadAttachment } from '@/features/chat/model/sendRequest'
import { defaultUploadPurpose, UPLOAD_PURPOSE_LABEL } from '@/features/chat/model/uploadPurpose'
import {
  briefInstruction,
  isOptionalSourceStep,
  placeholderStepViews,
  rerunImpactSteps,
  sourceSkillSteps,
  isFirstSourceRun,
  sourceStepAction,
  stepViewStatus,
} from '@/features/workflow/model/sourceSkillWorkflow'
import { documentsStatus, flushLocalDocuments, subscribeDocuments } from '@/shared/local-documents/localDocuments'
import { useNavigationGuard } from '@/shared/navigation/navigationGuardContext'
import { useProjectWorkflowBinding } from '@/features/workflow/hooks/useProjectWorkflowBinding'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { canvasDuration } from '../hooks/editor/canvasFrame'
import { ProductionCanvas } from './editor/ProductionCanvas'
import { useProduction } from '../hooks/useProduction'
import { sourceStepTitle, sourceOutputLabel, stepFileExtension, purposeTagText, stepSaveStatus } from '../model/sourceStepPresentation'
import { EmptyState } from '@/shared/components/fm/EmptyState'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/shared/ui/tabs'
import { Popover, PopoverTrigger, PopoverContent } from '@/shared/ui/popover'
import { SourceEnginePicker } from '@/features/workflow/components/SourceEnginePicker'
import {
  columnsForWidth,
  layoutSourceSteps,
  orderedSourceEdges,
  SOURCE_STEP_COL_GAP,
  stepRowGap,
} from '@/features/workflow/model/sourceSkillGraph'

export interface SourceSkillWorkflowEditorProps {
  workflowId: string
  initialNodeId?: string
  initialStep?: WorkflowLaunch['step']
  onBack: () => void
  /** 去创作：只在「应用 / 去创作」这类入口使用 */
  onOpenProject?: (projectId: string) => void
  /** 「去工作台出片」只走这个回调 */
  onOpenWorkbench?: (projectId: string) => void
}


const MAX_STEP_UPLOADS = 6
const DOC_EXTENSIONS = new Set(['srt', 'lrc', 'md', 'txt'])

function isSupportedStepFile(file: File): boolean {
  return isSupportedUploadAttachment({ mimeType: file.type, name: file.name })
}

export function SourceSkillWorkflowEditor(props: SourceSkillWorkflowEditorProps) {
  return (
    <ReactFlowProvider key={props.workflowId}>
      <SourceSkillWorkflowInner {...props} />
    </ReactFlowProvider>
  )
}

function SourceSkillWorkflowInner({ workflowId, initialNodeId, initialStep, onBack, onOpenProject, onOpenWorkbench }: SourceSkillWorkflowEditorProps) {
  const navigation = useNavigationGuard()
  const savingState = useSyncExternalStore(subscribeDocuments, documentsStatus, documentsStatus)
  const projects = useProjects()
  const initial = useMemo(() => workflowService.getWorkflow(workflowId), [workflowId])
  const [workflow, setWorkflow] = useState<WorkflowDef | null>(initial)
  const [editedName, setNameDraft] = useState<string | null>(null)
  const nameDraft = editedName ?? workflow?.name ?? ''
  const [source, setSource] = useState<{ key: string; integration?: SkillIntegration; error?: string }>()
  const [sourceTick, setSourceTick] = useState(0)
  const stepFromSheet = initialStep && initialStep.skillId === initial?.sourceSkillId
    && initialStep.integrationRevision === initial?.sourceIntegrationRevision ? initialStep.id : null
  const [stepChoice, setSelectedStepId] = useState<string | null>(stepFromSheet)
  const [notice, setNotice] = useState<{ kind: 'warn' | 'error'; text: string } | null>(null)
  const [saveBusy, setSaveBusy] = useState(false)
  const [saveFailure, setSaveFailure] = useState('')
  const retrySaveRef = useRef<(() => Promise<void>) | null>(null)
  const positionsRef = useRef<Record<string, { x: number; y: number }>>(initial?.sourceStepPositions ?? {})
  const flow = useReactFlow()
  const canvasRef = useRef<HTMLDivElement>(null)
  const framed = useRef(false)
  const [affirmRerun, setAffirmRerun] = useState(false)
  const [skipOpen, setSkipOpen] = useState(false)
  const [skipReason, setSkipReason] = useState('')
  const [userPanelOpen, setPanelOpen] = useState<boolean | null>(null)
  const [projectOpen, setProjectOpen] = useState(false)
  const [inspectorTab, setInspectorTab] = useState('')
  const [zoom, setZoom] = useState(1)
  const [canvasWidth, setCanvasWidth] = useState(1100)
  const [directoryOpen, setDirectoryOpen] = useState(false)

  const projectBinding = useProjectWorkflowBinding(workflow?.projectId)
  const skillId = workflow?.sourceSkillId ?? ''
  const revision = workflow?.sourceIntegrationRevision
  const sourceKey = JSON.stringify([skillId, revision, sourceTick])
  const integration = source?.key === sourceKey ? source.integration ?? null : null
  const sourceError = source?.key === sourceKey ? source.error : undefined

  /* 1. 固定接入说明：读指定的那一版，不读「最新」 */
  useEffect(() => {
    if (!skillId || typeof revision !== 'number') return
    let active = true
    void getSkillIntegrationRevision(skillId, revision)
      .then((value) => { if (active) setSource({ key: sourceKey, integration: value }) })
      .catch((error) => { if (active) setSource({ key: sourceKey, error: errorMessage(error, '读不到这份接入说明') }) })
    return () => { active = false }
  }, [skillId, revision, sourceKey])

  const steps = useMemo(() => sourceSkillSteps(integration), [integration])
  const selectedStepId = steps.find(step => step.id === stepChoice)?.id ?? steps[0]?.id ?? null
  const projectId = workflow?.projectId ?? null
  const linkedProjectName = useMemo(
    () => (projectId ? projects.list.find((p) => p.id === projectId)?.name ?? '' : ''),
    [projectId, projects.list],
  )

  // 项目关联先于默认技能绑定落盘。等绑定与当前定义一致再读台账，避免提前读到 409 或其他流程。
  const binding = projectBinding.binding
  const projectMatches = !!projectId && !!workflow?.sourceSkillId && binding?.workflowId === workflow.id && binding.skillId === workflow.sourceSkillId
  const revisionMatches = typeof binding?.integrationRevision !== 'number' || binding.integrationRevision === revision
  const bindingHealthy = projectMatches && revisionMatches && !projectBinding.error && binding?.available !== false

  const api = useSourceSkillWorkflow({ workflowId, skillId, projectId, integrationRevision: revision ?? 0, steps, ready: !!integration && bindingHealthy, activeStepId: selectedStepId, members: workflow?.production?.members })
  const { view, draft, setDraft, busy, notice: stateNotice, references, addReferences, updateReferencePurpose, removeReference } = api
  const [uploadPendingByStep, setUploadPendingByStep] = useState<Record<string, number>>({})
  const uploadScopeKey = JSON.stringify([projectId, workflowId, skillId, revision])
  const [uploadScopeView, setUploadScopeView] = useState(uploadScopeKey)
  const uploadScope = useRef(0)
  const nameCancel = useRef(false)
  if (uploadScopeView !== uploadScopeKey) {
    setUploadScopeView(uploadScopeKey)
    setUploadPendingByStep({})
  }
  useLayoutEffect(() => {
    const token = uploadScope.current
    return () => { uploadScope.current = token + 1 }
  }, [uploadScopeKey])
  const uploadInputRef = useRef<HTMLInputElement | null>(null)
  const uploadPending = selectedStepId ? (uploadPendingByStep[selectedStepId] ?? 0) : 0
  const uploadBusy = uploadPending > 0
  const uploadAccept = useMemo(() => [...FILM_UPLOAD_MIME, '.srt', '.lrc', '.md', '.txt'].join(','), [])

  const addStepFiles = useCallback((files: File[]) => {
    if (!files.length) return
    const originStepId = selectedStepId
    if (!originStepId) return
    const existing = references.filter((ref) => ref.kind === 'upload').length
    const pendingHere = uploadPendingByStep[originStepId] ?? 0
    const room = Math.max(0, MAX_STEP_UPLOADS - existing - pendingHere)
    const unsupported = files.filter((f) => !isSupportedStepFile(f))
    const accepted = files.filter(isSupportedStepFile).slice(0, room)
    if (unsupported.length) {
      setNotice({
        kind: 'warn',
        text: `「${unsupported.map((f) => f.name).join('」「')}」暂不支持：可上传 PNG/JPG/WebP/GIF 图片、MP4/MOV/WebM 视频、MP3/WAV/M4A/FLAC/OGG/AAC 音频、SRT/LRC 字幕歌词或 MD/TXT 文档。`,
      })
    }
    if (files.length - unsupported.length > accepted.length) {
      setNotice({ kind: 'warn', text: `单步最多同时附带 ${MAX_STEP_UPLOADS} 个文件，多出的未添加。` })
    }
    const token = uploadScope.current
    for (const file of accepted) {
      setUploadPendingByStep((prev) => ({ ...prev, [originStepId]: (prev[originStepId] ?? 0) + 1 }))
      void studioHttpApi().chat.uploadAttachment(file)
        .then((uploaded: { fileId: string; mimeType: string }) => {
          if (token !== uploadScope.current) return
          const ext = stepFileExtension(file.name)
          const isDoc = DOC_EXTENSIONS.has(ext)
          const purpose = isDoc ? 'information' : defaultUploadPurpose(uploaded.mimeType)
          const tag = purposeTagText(purpose, file.name)
          addReferences([{
            id: `upload:${uploaded.fileId}`,
            role: 'context',
            kind: 'upload',
            fileId: uploaded.fileId,
            name: file.name,
            purpose,
            mimeType: uploaded.mimeType,
            label: `${file.name} · ${tag}`,
          }], originStepId)
        })
        .catch((cause: unknown) => {
          if (token !== uploadScope.current) return
          const reason = errorMessage(cause, '检查本机服务后重试。')
          setNotice({ kind: 'warn', text: `「${file.name}」上传失败：${reason}` })
        })
        .finally(() => {
          if (token !== uploadScope.current) return
          setUploadPendingByStep((prev) => {
            const nextCount = Math.max(0, (prev[originStepId] ?? 0) - 1)
            if (nextCount > 0) return { ...prev, [originStepId]: nextCount }
            const next = { ...prev }
            delete next[originStepId]
            return next
          })
        })
    }
  }, [addReferences, references, selectedStepId, uploadPendingByStep])

  const toggleReferencePurpose = useCallback((ref: typeof references[number]) => {
    if (ref.kind !== 'upload') return
    const name = ref.name ?? ref.label
    if (DOC_EXTENSIONS.has(stepFileExtension(name)) || ref.purpose === 'information') return
    const main = defaultUploadPurpose(ref.mimeType)
    const next = ref.purpose === 'reference' ? main : 'reference'
    updateReferencePurpose(ref.id, next, `${name} · ${UPLOAD_PURPOSE_LABEL[next]}`)
  }, [updateReferencePurpose])

  const columns = columnsForWidth(canvasWidth)
  useEffect(() => {
    const el = canvasRef.current
    if (!el) return
    const observer = new ResizeObserver(() => {
      setCanvasWidth(el.clientWidth)
    })
    observer.observe(el)
    setCanvasWidth(el.clientWidth)
    return () => observer.disconnect()
  }, [])

  const onSelect = useCallback((stepId: string) => {
    setSelectedStepId(stepId)
    setPanelOpen(true)
    setInspectorTab('')
    setAffirmRerun(false)
    setSkipOpen(false)
    setSkipReason('')
  }, [])

  // 创作单只定位到同一份接入说明里的步骤。绑定变化或目标缺失时不弹出其他步骤。
  const panelOpen = userPanelOpen ?? Boolean(stepFromSheet && selectedStepId === stepFromSheet && view.connected && bindingHealthy)

  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([])
  const [edges, setEdges] = useEdgesState<Edge>([])
  const nodesInitialized = useNodesInitialized()

  /* 3. 由固定步骤投影画布：位置优先取工作流保存的 sourceStepPositions */
  useEffect(() => {
    setNodes(layoutSourceSteps(placeholderStepViews(steps), positionsRef.current, columns, { selected: false, runningElsewhere: false, onSelect }))
    setEdges(orderedSourceEdges(placeholderStepViews(steps), columns))
    framed.current = false
  }, [steps, columns, onSelect, setNodes, setEdges])

  /* 4. 状态变化注入卡片与连线：只更新 data 与边样式，不动用户位置 */
  useEffect(() => {
    const currentId = view.runningStepId ?? view.steps.find((s) => s.status !== 'completed')?.id
    setNodes((prev) => prev.map((node) => {
      const step = view.steps.find((item) => `skill-step:${item.id}` === node.id)
      if (!step) return node
      return {
        ...node,
        data: {
          ...(node.data as object),
          view: step,
          onSelect,
          projectId,
          current: step.id === currentId,
          selected: panelOpen && selectedStepId === step.id,
        },
      }
    }))
    if (view.steps.length) {
      setEdges(orderedSourceEdges(view.steps, columns))
    }
  }, [view.steps, view.runningStepId, selectedStepId, panelOpen, projectId, columns, setNodes, setEdges, onSelect])

  const fitAll = useCallback(() => {
    void flow.fitView({ padding: { top: '56px', left: '44px', right: '44px', bottom: '84px' }, duration: canvasDuration(), maxZoom: 1, minZoom: 0.25 })
  }, [flow])

  const hasStepArtifacts = view.steps.some(step => step.artifacts.length > 0)
  const focusStep = useCallback((id: string, animate = true) => {
    const node = flow.getNode(`skill-step:${id}`)
    const rect = canvasRef.current?.getBoundingClientRect()
    if (!node || !rect) return
    const panel = canvasRef.current?.parentElement?.querySelector<HTMLElement>('.ssw-panel:not([hidden])')
    const visibleWidth = panel ? Math.min(rect.width, panel.getBoundingClientRect().left - rect.left) : rect.width
    const rowGap = stepRowGap(columns)
    const rows = Math.ceil(steps.length / columns)
    const contentHeight = (rows - 1) * rowGap + (hasStepArtifacts ? 190 : 126)
    const fitHeight = (rect.height - 146) / contentHeight
    const z = Math.min(1, Math.max(0.88, Math.min(flow.getZoom(), fitHeight)))
    if (visibleWidth < rect.width || columns === 1) {
      // 详情浮在画布上时，只使用左侧仍可见的区域定位当前步骤。
      void flow.setViewport({
        x: visibleWidth / 2 - (node.position.x + 136) * z,
        y: 68 - (fitHeight >= z ? 0 : node.position.y * z),
        zoom: z,
      }, { duration: animate ? canvasDuration() : 0 })
      return
    }
    const gridW = (Math.min(columns, steps.length) - 1) * SOURCE_STEP_COL_GAP + 272
    void flow.setViewport({
      x: Math.max(32, (rect.width - gridW * z) / 2),
      y: Math.max(68, (rect.height - contentHeight * z) / 2 - 12) - (fitHeight >= z ? 0 : node.position.y * z),
      zoom: z,
    }, { duration: animate ? canvasDuration() : 0 })
    if (node.position.x < 0 || node.position.x * z > rect.width - 300 * z) {
      void flow.setCenter(node.position.x + 136, node.position.y + 96, { zoom: z, duration: animate ? canvasDuration() : 0 })
    }
  }, [flow, columns, steps.length, hasStepArtifacts])

  useEffect(() => {
    if (!nodesInitialized || framed.current || !steps.length) return
    framed.current = true
    if (initial?.production?.stations.length) { fitAll(); return }
    const rect = canvasRef.current?.getBoundingClientRect()
    if (!rect) return
    const gridW = (Math.min(columns, steps.length) - 1) * SOURCE_STEP_COL_GAP + 272
    const gridH = (Math.ceil(steps.length / columns) - 1) * stepRowGap(columns) + 190
    const z = Math.min(1, Math.max(0.84, (rect.width - 96) / gridW))
    void flow.setViewport({
      x: Math.max(32, (rect.width - gridW * z) / 2),
      y: Math.max(68, (rect.height - gridH * z) / 2 - 12),
      zoom: z,
    }, { duration: 0 })
  }, [nodesInitialized, steps, columns, flow, initial, fitAll])

  const currentStepId = view.runningStepId ?? view.steps.find((step) => step.status !== 'completed')?.id ?? view.steps[0]?.id
  const currentStepIdx = view.steps.findIndex((step) => step.id === currentStepId)

  const focusCurrent = useCallback(() => {
    if (currentStepId) { onSelect(currentStepId); focusStep(currentStepId) }
  }, [currentStepId, onSelect, focusStep])

  useEffect(() => {
    if (!panelOpen || !selectedStepId) return
    const frame = requestAnimationFrame(() => focusStep(selectedStepId))
    return () => cancelAnimationFrame(frame)
  }, [panelOpen, selectedStepId, focusStep, canvasWidth])

  const selected = view.steps.find((step) => step.id === selectedStepId) ?? null
  const currentTab = inspectorTab || (selected && (selected.artifacts.length || selected.message || selected.skippedReason || selected.status === 'running') ? 'results' : 'requirements')
  const tabsRef = useSlidingIndicator({ activeKey: currentTab })
  const brief = briefInstruction(selected?.instruction ?? '')
  const action = selected ? sourceStepAction(selected, view) : null
  const firstRun = !!selected && isFirstSourceRun(view.steps, selected.index)
  const skillInputs = useMemo(() => integration?.spec?.inputs ?? [], [integration])
  const hasFileInput = useMemo(() => skillInputs.some((item) => item.kind === 'file'), [skillInputs])
  const optionalStep = !!selected && selected.index > 0 && selected.index < view.steps.length - 1 && isOptionalSourceStep(selected)
  const canSkipStep = !!selected && !!action
    && (action.kind === 'start' || action.kind === 'continue' || action.kind === 'retry')
    && optionalStep
  const canUploadInAction = !!action && (
    action.kind === 'start'
    || action.kind === 'continue'
    || action.kind === 'retry'
    || action.kind === 'rerun'
    || !!draft || references.length > 0 || uploadPending > 0
  )
  const allCompleted = steps.length > 0 && view.completedCount === steps.length
  const renderBlockedReason = allCompleted && !view.canRender && view.runningStepId === null ? view.renderReadyReason : null
  const rerunAffected = selected && action?.kind === 'rerun' ? rerunImpactSteps(view, selected.index) : []

  /* 保存动作统一走这里：保存中 / 已保存 / 保存失败（含原因与重试），不静默吞掉错误 */
  const runSave = async (action: () => Promise<void>, retry?: () => Promise<void>): Promise<boolean> => {
    setSaveBusy(true)
    setSaveFailure('')
    try {
      await action()
      retrySaveRef.current = null
      return true
    } catch (cause) {
      const detail = cause instanceof Error && cause.message.trim() ? cause.message.trim() : '本机保存失败，请稍后重试。'
      setSaveFailure(detail)
      retrySaveRef.current = retry ?? null
      return false
    } finally {
      setSaveBusy(false)
    }
  }

  const saveRename = async (nextName: string) => {
    const latest = workflowService.getWorkflow(workflowId)
    if (!latest) throw new Error('工作流不存在或已被删除')
    await flushLocalDocuments()
    const saved = workflowService.saveWorkflow(workflowId, {
      name: nextName,
      nodes: latest.nodes,
      edges: latest.edges,
      sourceStepPositions: positionsRef.current,
    })
    await flushLocalDocuments()
    if (!saved) throw new Error('工作流不存在或已被删除')
    setWorkflow((prev) => (prev ? { ...prev, name: saved.name, revision: saved.revision, updatedAt: saved.updatedAt } : saved))
  }

  /* 行内重命名工作流：只更新名称，不改步骤与状态 */
  const attemptRename = async (nextName: string): Promise<void> => {
    const ok = await runSave(() => saveRename(nextName), () => attemptRename(nextName))
    if (!ok) setNotice({ kind: 'error', text: '名称保存失败，请稍后重试。' })
    setNameDraft(current => current?.trim() === nextName ? null : current)
  }

  const commitRename = async () => {
    const trimmed = nameDraft.trim()
    if (!workflow) return
    if (!trimmed || trimmed === workflow.name) { setNameDraft(null); return }
    await attemptRename(trimmed)
  }

  /* 6. 拖动结束：只记位置、保存（带原节点与边、先等本机写入落定），不触发制作、不改业务状态 */
  const saveLayout = async (next: Record<string, { x: number; y: number }>) => {
    const latest = workflowService.getWorkflow(workflowId)
    if (!latest) throw new Error('工作流不存在或已被删除')
    await flushLocalDocuments()
    const saved = workflowService.saveWorkflow(workflowId, {
      nodes: latest.nodes,
      edges: latest.edges,
      sourceStepPositions: next,
    })
    await flushLocalDocuments()
    if (!saved) throw new Error('工作流不存在或已被删除')
    setWorkflow((prev) => (prev ? { ...prev, revision: saved.revision, updatedAt: saved.updatedAt, sourceStepPositions: saved.sourceStepPositions } : saved))
  }
  const attemptLayout = async (next: Record<string, { x: number; y: number }>): Promise<void> => {
    const ok = await runSave(() => saveLayout(next), () => attemptLayout(next))
    if (!ok) setNotice({ kind: 'error', text: '位置没有保存下来，刷新后会回到上次保存的位置。' })
  }
  const onNodeDragStop = (_event: unknown, _node: Node, all: Node[]) => {
    const next = { ...positionsRef.current }
    for (const node of all) {
      if (!node.id.startsWith('skill-step:')) continue
      next[node.id.slice('skill-step:'.length)] = { x: Math.round(node.position.x), y: Math.round(node.position.y) }
    }
    positionsRef.current = next
    void attemptLayout(next)
  }
  const tidy = () => {
    const arranged = layoutSourceSteps(view.steps, undefined, columns)
    const next = Object.fromEntries(arranged.map((node) => [node.id.slice('skill-step:'.length), node.position]))
    positionsRef.current = next
    setNodes((previous) => previous.map((node) => ({ ...node, position: next[node.id.slice('skill-step:'.length)] ?? node.position })))
    void attemptLayout(next)
    requestAnimationFrame(() => fitAll())
  }

  const retrySave = () => {
    const retry = retrySaveRef.current
    if (retry) { void retry(); return }
    setSaveBusy(true)
    void flushLocalDocuments()
      .then(() => { setSaveFailure(''); retrySaveRef.current = null })
      .catch((cause) => {
        const detail = cause instanceof Error && cause.message.trim() ? cause.message.trim() : '本机记录尚未同步'
        setSaveFailure(detail)
      })
      .finally(() => setSaveBusy(false))
  }

  const production = useProduction(workflow, plan => {
    const latest = workflowService.getWorkflow(workflowId)
    if (!latest) { setSaveFailure('工作流不存在或已被删除'); return }
    try {
      const saved = workflowService.saveWorkflow(workflowId, { nodes: latest.nodes, edges: latest.edges, production: plan })
      if (saved) setWorkflow(saved)
      void flushLocalDocuments().catch(e => setSaveFailure(errorMessage(e, '制片节点未保存')))
    } catch (e) { setSaveFailure(errorMessage(e, '制片节点未保存')) }
  }, !!busy || !!view.runningStepId, initialNodeId?.startsWith('station-') ? initialNodeId : undefined)
  const appliedTask = production.crew.items.find(t => t.state === 'applied')?.taskId
  const reloadLedger = api.refresh
  useEffect(() => { if (appliedTask && bindingHealthy) void reloadLedger() }, [appliedTask, bindingHealthy, reloadLedger])
  const saving = saveBusy || savingState.pending > 0
  const saveError = saveFailure || savingState.error
  const saveFeedback = stepSaveStatus(saving, saveError)
  const dirty = saving || !!saveError
  const buildRefusal = !projectId
    ? '先把这份工作流应用到项目。'
    : !projectMatches
      ? '项目当前用的不是这份工作流，先在上面重新应用。'
      : binding?.available === false
        ? `源技能不可用：${binding.unavailableReason || '已删除或停用'}。请重新导入或启用后再开始。`
        : !revisionMatches
          ? `项目用的是接入说明 v${binding.integrationRevision}，这份工作流固定 v${revision}。先重新应用这一版。`
          : !integration
            ? sourceError ? '接入说明读取失败，先点上面的「重新读取」。' : '正在读取接入说明…'
            : projectBinding.loading
              ? '正在核对项目绑定…'
              : projectBinding.error
                ? `无法确认项目绑定：${projectBinding.error}`
                : production.beforeBlocked && selected?.index === 0 ? '请先完成前置制片节点。' : api.loading ? '正在读取步骤状态…' : view.error || (!view.connected ? '步骤状态尚未就绪，请刷新后继续。' : '')

  if (!workflow) {
    return (
      <section className="ssw wfe" aria-label="技能步骤工作流" data-panel-open={panelOpen || undefined}>
        <div className="ssw-cmd">
          <button type="button" className="wfe-crumb-back" onClick={() => navigation.request(onBack)}><UiIcon icon={SemIcons.back} size="sm" />工作流</button>
          <b>工作流不存在或已被删除</b>
        </div>
      </section>
    )
  }

  const stepPrev = selected && selected.index > 0 ? view.steps[selected.index - 1] : null
  const stepNext = selected && selected.index < view.steps.length - 1 ? view.steps[selected.index + 1] : null
  const blockedByOrder = action?.kind === 'wait' && selected?.status !== 'running' && !!currentStepId && currentStepId !== selected?.id

  const runButton = (() => {
    if (!selected || !action) return null
    if (busy) return <Button size="sm" disabled>{busy.kind === 'cancel' ? '正在停止…' : busy.kind === 'skip' ? '正在跳过…' : '正在提交…'}</Button>
    const submitDisabled = !!buildRefusal || uploadBusy
    const submitTitle = uploadBusy ? '素材正在上传中，请稍候…' : buildRefusal || undefined
    switch (action.kind) {
      case 'wait':
        if (blockedByOrder) {
          return (
            <Button size="sm" variant="outline" onClick={focusCurrent}>
              前往第 {currentStepIdx + 1} 步
            </Button>
          )
        }
        return <Button size="sm" variant="outline" disabled title={action.reason}>{selected.status === 'running' ? '正在执行…' : '等待前序步骤'}</Button>
      case 'start': return <Button size="sm" disabled={submitDisabled} title={submitTitle} onClick={() => void api.act('start', selected.id, draft, references)}>开始这一步</Button>
      case 'continue': return <Button size="sm" disabled={submitDisabled} title={submitTitle} onClick={() => void api.act('continue', selected.id, draft, references)}>继续这一步</Button>
      case 'retry': return <Button size="sm" disabled={submitDisabled} title={submitTitle} onClick={() => void api.act('retry', selected.id, draft, references)}>{selected.status === 'cancelled' ? '重新开始这一步' : '重试这一步'}</Button>
      case 'rerun': return (
        <span className="ssw-rerun">
          {action.invalidatesFollowing > 0 && !affirmRerun
            ? <Button size="sm" variant="outline" onClick={() => setAffirmRerun(true)}>重做这一步</Button>
            : <Button size="sm" variant="destructive" disabled={!!buildRefusal || uploadBusy || (!draft.trim() && references.length === 0)} title={uploadBusy ? '素材上传中…' : draft.trim() || references.length > 0 ? undefined : '先写一句这次要怎么改，或附带新素材'} onClick={() => { setAffirmRerun(false); void api.act('rerun', selected.id, draft, references) }}>确认重做</Button>}
        </span>
      )
    }
  })()

  const stepNotice = stateNotice ?? (notice ? { kind: notice.kind, text: notice.text } : null)
  const progressPct = steps.length > 0 ? Math.round((view.completedCount / steps.length) * 100) : 0

  return (
    <section className="ssw wfe" aria-label="技能步骤工作流" data-panel-open={panelOpen || undefined}>
      <div className="ssw-cmd wfe-cmd">
        <nav className="wfe-crumb" aria-label="位置">
          <button type="button" className="wfe-crumb-back" onClick={() => navigation.request(onBack)} title="返回工作流首页">
            <UiIcon icon={SemIcons.back} size="sm" />工作流
          </button>
          <span className="wfe-crumb-sep" aria-hidden="true">/</span>
          <span className="wfe-titleblock">
            <input
              className="wfe-name"
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              onBlur={() => {
                if (nameCancel.current) nameCancel.current = false
                else void commitRename()
              }}
              onKeyDown={event => {
                if (event.nativeEvent.isComposing || event.keyCode === 229) return
                if (event.key === 'Escape') {
                  event.stopPropagation()
                  nameCancel.current = true
                  setNameDraft(null)
                  event.currentTarget.blur()
                } else if (event.key === 'Enter') {
                  event.preventDefault()
                  event.currentTarget.blur()
                }
              }}
              aria-label="工作流名称"
              maxLength={120}
              size={Math.max(4, Math.min(28, nameDraft.length + 1))}
            />
          </span>
          <span className="wfe-savestate" data-state={saveFeedback.state} title={saveFeedback.state === 'error' ? saveFeedback.text : undefined}>
            {Number.isSafeInteger(workflow.revision) && <span className="wfe-revision">v{workflow.revision}</span>}
            <i aria-hidden="true" />
            {saveFeedback.text}
            {saveFeedback.state === 'error' && (
              <Button size="xs" variant="ghost" type="button" onClick={retrySave} disabled={saveBusy}>重试</Button>
            )}
          </span>
          {view.runningStepId && (
            <span className="ssw-running-pill" data-s="running">
              <i className="fm-dot" data-s="running" aria-hidden="true" />进行中
            </span>
          )}
        </nav>

        <span className="ssw-spacer" />
        <WorkflowSpecialist name={workflow.name} scope={workflow} read={() => workflow} skillRevision={revision}
          onLocate={nodeId => {
            const step = steps.find(s => 'skill-step:' + s.id === nodeId)
            if (!step) throw new Error('步骤已变化，请重新检查。')
            production.select(undefined)
            onSelect(step.id)
            focusStep(step.id)
          }} />

        <button
          type="button"
          className="ssw-project-pill"
          data-linked={bindingHealthy || undefined}
          data-warn={(!bindingHealthy && !!projectId) || undefined}
          aria-expanded={projectOpen || !bindingHealthy}
          onClick={() => setProjectOpen((v) => !v)}
          title={linkedProjectName ? `已关联项目：${linkedProjectName}（点击切换或查看绑定）` : '关联或应用到项目'}
        >
          <i className="fm-dot" data-s={bindingHealthy ? 'done' : projectId ? 'waiting' : 'idle'} aria-hidden="true" />
          <UiIcon icon={SemIcons.folder} size="xs" />
          <span>{linkedProjectName || '关联项目'}</span>
        </button>

        <SourceEnginePicker disabled={!!busy || view.runningStepId !== null} />

        {!view.runningStepId && !view.canRender && (
          <Button size="sm" variant="outline" disabled={!steps.length} onClick={focusCurrent} title="只定位到当前步骤，提交请在右侧操作">
            <UiIcon icon={SemIcons.workflow} size="sm" />
            定位当前步骤
          </Button>
        )}
        {view.runningStepId && (
          <Button size="sm" variant="outline" disabled={busy?.kind === 'cancel'} onClick={() => void api.cancelRunning()}>
            <UiIcon icon={SemIcons.cancel} size="sm" />停止
          </Button>
        )}
        {view.canRender && view.runningStepId === null && projectId && onOpenWorkbench && (
          <Button size="sm" className="ssw-primary" disabled={production.afterBlocked || !!production.pins.length} title={production.afterBlocked || production.pins.length ? '请先核对后置节点和返工清单' : undefined} onClick={() => onOpenWorkbench(projectId)}>去工作台出片</Button>
        )}
      </div>

      <div className="ssw-project-config" hidden={!projectOpen && bindingHealthy}>
        <WorkflowProjectApplication
          key={workflow.id}
          workflow={workflow}
          snapshot={() => workflowService.getWorkflow(workflowId)}
          disabled={view.runningStepId !== null}
          dirty={dirty}
          onSaved={(saved) => {
            if (saved.projectId !== projectId || saved.sourceIntegrationRevision !== revision) {
              setUploadPendingByStep({})
              setNotice(null)
            }
            setWorkflow(saved)
          }}
          onOpenProject={onOpenProject}
        />
      </div>

      {sourceError && (
        <NoticeBanner className="ssw-alert" tone="error" title={`这份接入说明（v${revision}）暂时读不到`} body={sourceError}
          action={{ label: '重新读取', onClick: () => setSourceTick((tick) => tick + 1) }} />
      )}
      {!sourceError && view.error && view.reason !== 'error' && (
        <NoticeBanner className="ssw-alert" tone="warn" title="步骤状态暂时读不到" body={view.error}
          action={{ label: '重新读取', disabled: api.loading, onClick: () => void api.refresh() }} />
      )}
      {stepNotice && (
        <NoticeBanner className="ssw-alert" tone={stepNotice.kind} title={stepNotice.text}
          action={stepNotice.kind === 'warn' ? { label: '刷新', onClick: () => void api.refresh() } : undefined}
          dismiss={{ label: '关闭提示', onClick: () => { api.dismissNotice(); setNotice(null) } }} />
      )}
      {renderBlockedReason && (
        <NoticeBanner className="ssw-alert" tone="warn" role="status" title={renderBlockedReason}
          action={view.steps.length > 0 ? { label: '查看末步', onClick: () => {
            const last = view.steps[view.steps.length - 1]
            onSelect(last.id)
            focusStep(last.id)
          } } : undefined} />
      )}

      <div className="ssw-body">
        <div className="ssw-canvas" ref={canvasRef}>
          <div className="ssw-canvas-caption">
            <b>{workflow.sourceSkillMeta?.name ?? workflow.name}</b>
            <span className="ssw-cap-sep" aria-hidden="true">·</span>
            <span className="ssw-cap-num">{!integration || !view.connected
              ? sourceError || view.error ? '进度未更新' : api.loading || !integration ? '正在读取…' : '未开始'
              : <>{view.completedCount}/{steps.length} 已完成</>}</span>
            {steps.length > 0 && (
              <span className="ssw-cap-bar" aria-hidden="true">
                <i style={{ width: `${progressPct}%` }} data-done={progressPct === 100 || undefined} />
              </span>
            )}
          </div>
          {steps.length === 0 && !sourceError
            ? <div className="ssw-empty"><EmptyState icon="workflow" title={integration ? '这份技能还没有制作步骤' : '正在读取制作步骤…'} body={integration ? '在接入说明中补充步骤后，重新应用到项目。' : undefined} /></div>
            : (
              <ProductionCanvas production={production} readyForAfter={view.connected && view.completedCount === steps.length}
                onRework={text => {
                  const step = view.steps.at(-1)
                  if (step) { api.appendDraft(step.id, text); onSelect(step.id) }
                }}
                onCopy={text => {
                  if (selectedStepId) { api.appendDraft(selectedStepId, text); onSelect(selectedStepId); production.select(undefined) }
                }}
                nodes={nodes}
                edges={edges}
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
              />
            )}
          {steps.length > 0 && (
            <div className="ssw-canvas-tools wfe-dock" role="group" aria-label="画布缩放">
              <Popover open={directoryOpen} onOpenChange={setDirectoryOpen}>
                <PopoverTrigger asChild>
                  <Button variant="ghost" size="sm" aria-label="步骤目录"><UiIcon icon={SemIcons.sliders} size="sm" />步骤</Button>
                </PopoverTrigger>
                <PopoverContent side="top" align="start" className="ssw-step-directory">
                  <b>制作步骤 <span>{view.completedCount}/{steps.length}</span></b>
                  <nav aria-label="制作步骤目录">
                    {view.steps.map((step) => (
                      <Button
                        key={step.id}
                        variant="ghost"
                        className="ssw-directory-item"
                        aria-current={selectedStepId === step.id ? 'step' : undefined}
                        onClick={() => { onSelect(step.id); focusStep(step.id); setDirectoryOpen(false) }}
                      >
                        <span>{String(step.index + 1).padStart(2, '0')}</span>
                        <span>{sourceStepTitle(step.title)}</span>
                        <i title={stepViewStatus(step.status).label} className="fm-dot" data-s={stepViewStatus(step.status).s} />
                      </Button>
                    ))}
                  </nav>
                </PopoverContent>
              </Popover>
              <i aria-hidden="true" />
              <Button variant="ghost" size="icon-sm" onClick={tidy} aria-label="整理布局" title="按原顺序整理位置"><UiIcon icon={SemIcons.grid} size="sm" /></Button>
              <i aria-hidden="true" />
              <Button variant="ghost" size="icon-sm" onClick={() => void flow.zoomOut({ duration: canvasDuration('micro') })} aria-label="缩小"><UiIcon icon={SemIcons.minus} size="sm" /></Button>
              <Button variant="ghost" size="sm" onClick={() => void flow.zoomTo(1, { duration: canvasDuration('micro') })} title="恢复100%缩放" className="ssw-zoom">{Math.round(zoom * 100)}%</Button>
              <Button variant="ghost" size="icon-sm" onClick={() => void flow.zoomIn({ duration: canvasDuration('micro') })} aria-label="放大"><UiIcon icon={SemIcons.plus} size="sm" /></Button>
              <i aria-hidden="true" />
              <Button variant="ghost" size="icon-sm" onClick={fitAll} aria-label="适配" title="查看全部步骤"><UiIcon icon={SemIcons.maximize} size="sm" /></Button>
            </div>
          )}
        </div>

        <aside className="ssw-panel" aria-label="所选步骤" hidden={!panelOpen}>
          {!selected && <p className="ssw-panel-empty">选一步看看它要做什么。</p>}
          {selected && (
            <>
              <header className="ssw-panel-head">
                <div className="ssw-panel-bar">
                  <span className="ssw-panel-num">第 {selected.index + 1} / {view.steps.length} 步</span>
                  <div className="ssw-panel-nav">
                    <Button variant="ghost" size="icon-sm" disabled={!stepPrev} aria-label="上一步" title={stepPrev ? `上一步：${sourceStepTitle(stepPrev.title)}` : '已是第一步'} onClick={() => stepPrev && onSelect(stepPrev.id)}>
                      <UiIcon icon={SemIcons.chevronLeft} size="sm" />
                    </Button>
                    <Button variant="ghost" size="icon-sm" disabled={!stepNext} aria-label="下一步" title={stepNext ? `下一步：${sourceStepTitle(stepNext.title)}` : '已是最后一步'} onClick={() => stepNext && onSelect(stepNext.id)}>
                      <UiIcon icon={SemIcons.chevronRight} size="sm" />
                    </Button>
                    <i aria-hidden="true" />
                    <Button variant="ghost" size="icon-sm" aria-label="关闭步骤详情" onClick={() => setPanelOpen(false)}>
                      <UiIcon icon={SemIcons.close} size="sm" />
                    </Button>
                  </div>
                </div>
                <h2 className="ssw-panel-heading" title={selected.title}>{sourceStepTitle(selected.title)}</h2>
                <div className="ssw-panel-badges">
                  <span className="fm-tag" data-s={stepViewStatus(selected.status).s}>
                    {stepViewStatus(selected.status).s !== 'idle' && <i className="fm-dot" data-s={stepViewStatus(selected.status).s} aria-hidden="true" />}
                    {selected.skippedReason && selected.status === 'completed' ? '已跳过' : stepViewStatus(selected.status).label}
                  </span>
                  {optionalStep && !selected.skippedReason && <span className="ssw-panel-opt">条件可选步骤</span>}
                </div>
              </header>

              <Tabs value={currentTab} onValueChange={setInspectorTab} className="ssw-inspector-tabs">
                <TabsList ref={tabsRef} className="ssw-tablist fm-slide fm-slide-track">
                  <span className="fm-slide-thumb" aria-hidden="true" />
                  <TabsTrigger value="results">成果{selected.artifacts.length > 0 ? ` (${selected.artifacts.length})` : ''}</TabsTrigger>
                  <TabsTrigger value="requirements">步骤要求</TabsTrigger>
                </TabsList>
                <TabsContent value="results" className="ssw-tabcontent">
                  {selected.skippedReason && (
                    <div className="ssw-message" data-tone="skipped">
                      <div className="ssw-message-head">
                        <UiIcon icon={SemIcons.info} size="xs" />
                        <b>已跳过这一步</b>
                      </div>
                      <div className="ssw-message-body">{selected.skippedReason}</div>
                    </div>
                  )}
                  {selected.message && selected.message !== selected.skippedReason && (
                    <div
                      className="ssw-message"
                      data-tone={selected.status === 'needs_input' ? 'question' : selected.status === 'failed' ? 'error' : 'info'}
                    >
                      <div className="ssw-message-head">
                        <UiIcon
                          icon={selected.status === 'needs_input' ? SemIcons.creation : selected.status === 'failed' ? SemIcons.error : SemIcons.info}
                          size="xs"
                        />
                        <b>
                          {selected.status === 'needs_input'
                            ? 'AI 回复与待补充问题'
                            : selected.status === 'failed'
                              ? '这一步没做成的原因'
                              : 'AI 执行说明'}
                        </b>
                      </div>
                      <div className="ssw-message-body">{selected.message}</div>
                    </div>
                  )}
                  {selected.artifacts.length > 0 ? (
                    <ul className="ssw-artifacts">
                      {selected.artifacts.map((artifact) => (
                        <ArtifactPreview key={JSON.stringify([projectId, selected.id, artifact.path, artifact.sha256])} projectId={projectId} stepId={selected.id} artifact={artifact} />
                      ))}
                    </ul>
                  ) : !selected.skippedReason ? (
                    <div className="ssw-result-empty">
                      <UiIcon icon={SemIcons.file} size="sm" />
                      <div>
                        <b>{selected.status === 'completed' ? '这一步没有登记文件成果' : selected.status === 'running' ? '正在准备这一步的成果…' : '还没有产出文件'}</b>
                        <p>{selected.status === 'running' ? '运行期间可以继续浏览其它步骤。' : '本步完成后，样图、视频或文档会归档并展示在这里。'}</p>
                      </div>
                    </div>
                  ) : null}
                  {firstRun && skillInputs.length > 0 && selected.artifacts.length === 0 && (
                    <section className="ssw-inputs">
                      <h3>本流程所需输入</h3>
                      <ul>
                        {skillInputs.map((item) => (
                          <li key={item.id}>
                            <span className="ssw-input-kind">{INPUT_KIND_LABEL[item.kind]}</span>
                            <span className="ssw-input-label">{item.label}</span>
                            <em data-required={item.required || undefined}>{item.required ? '必需' : '选填'}</em>
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}
                  {selected.outputs.length > 0 && (
                    <section className="ssw-expected">
                      <h3>本步预计交付</h3>
                      <ul>
                        {selected.outputs.map((output, i) => (
                          <li key={i} title={output}>
                            <i className="ssw-expected-dot" aria-hidden="true" />
                            <span>{sourceOutputLabel(output)}</span>
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}
                </TabsContent>
                <TabsContent value="requirements" className="ssw-tabcontent">
                  <p className="ssw-instruction">{brief.brief || '按原技能要求完成本步骤。'}</p>
                  {skillInputs.length > 0 && (
                    <section className="ssw-inputs">
                      <h3>全流程输入清单</h3>
                      <ul>
                        {skillInputs.map((item) => (
                          <li key={item.id}>
                            <span className="ssw-input-kind">{INPUT_KIND_LABEL[item.kind]}</span>
                            <span className="ssw-input-label">{item.label}</span>
                            <em data-required={item.required || undefined}>{item.required ? '必需' : '选填'}</em>
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}
                  <details className="ssw-details">
                    <summary>查看技能原文与出处</summary>
                    <p className="ssw-source-text">{selected.instruction}</p>
                    <code>{selected.sourceRef}</code>
                  </details>
                </TabsContent>
              </Tabs>

              <section className="ssw-block ssw-actions" aria-label="这一步的操作">
                <input
                  ref={uploadInputRef}
                  type="file"
                  multiple
                  accept={uploadAccept}
                  hidden
                  onChange={(event) => {
                    const picked = Array.from(event.target.files ?? [])
                    event.target.value = ''
                    if (picked.length) addStepFiles(picked)
                  }}
                />
                {action && canUploadInAction && (
                  <label className="ssw-draft">
                    <span>{firstRun && action.kind !== 'continue' ? '你的想法 / 需求说明' : action.kind === 'continue' ? '补充回答或修改说明' : '补充要求（选填）'}</span>
                    <Textarea value={draft} onChange={(event) => setDraft(event.target.value)} rows={3} maxLength={2000} placeholder={workflow.production?.brief || (firstRun && action.kind !== 'continue' ? '用一句话说明主题、风格，或粘贴产品仓库/参考资料说明…' : action.kind === 'continue' ? '逐项回复上方 AI 的问题，或说明你要补充的方向…' : '留空按这一步的要求继续')} />
                  </label>
                )}
                {canUploadInAction && (
                  <div className="ssw-upload-area">
                    <div className="ssw-upload-bar">
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        className="ssw-upload-btn"
                        disabled={!!busy || uploadBusy}
                        onClick={() => uploadInputRef.current?.click()}
                      >
                        <UiIcon icon={SemIcons.upload} size="xs" />
                        {uploadBusy ? `上传中（${uploadPending}）…` : '上传素材'}
                      </Button>
                      <span className="ssw-upload-note">音/视/图、.srt/.lrc 字幕歌词或 .md/.txt 文档；点用途可切换「仅参考」</span>
                    </div>
                    {references.length > 0 && (
                      <ul className="ssw-upload-chips" aria-label="已附素材">
                        {references.map((ref) => {
                          const isUpload = ref.kind === 'upload'
                          const fileName = isUpload ? (ref.name ?? ref.label) : ref.label
                          const purpose = isUpload ? ref.purpose : undefined
                          const tag = purposeTagText(purpose, fileName)
                          const canToggle = isUpload && !DOC_EXTENSIONS.has(stepFileExtension(fileName)) && purpose !== 'information'
                          return (
                            <li key={ref.id} className="ssw-upload-chip" title={ref.label}>
                              <span className="ssw-upload-name">{fileName}</span>
                              {canToggle ? (
                                <button
                                  type="button"
                                  className="ssw-upload-purpose"
                                  data-ref={purpose === 'reference' || undefined}
                                  title="点击切换「用作素材 / 仅作参考」"
                                  onClick={() => toggleReferencePurpose(ref)}
                                >
                                  {tag}
                                </button>
                              ) : (
                                <span className="ssw-upload-purpose" data-static>{tag}</span>
                              )}
                              <button
                                type="button"
                                className="ssw-upload-remove"
                                aria-label={`移除 ${ref.label}`}
                                onClick={() => removeReference(ref.id)}
                              >
                                <UiIcon icon={SemIcons.close} size="xs" />
                              </button>
                            </li>
                          )
                        })}
                      </ul>
                    )}
                    {hasFileInput && firstRun && (
                      <p className="ssw-upload-tip">如需提供本地代码仓库、文档目录或字幕/脚本文件，直接将本机路径贴进上方文本框即可。</p>
                    )}
                  </div>
                )}
                {action?.kind === 'rerun' && rerunAffected.length > 0 && (
                  <div className="ssw-rerun-impact" role="status">
                    <p className="ssw-hint" data-warn>
                      重做这一步会让后面 {rerunAffected.length} 个已有步骤失效，失效成果不能用于出片；完成后需按顺序重新运行：
                    </p>
                    <ul className="ssw-rerun-list">
                      {rerunAffected.map((step) => (
                        <li key={step.id}>
                          <b>第 {step.index + 1} 步 {sourceStepTitle(step.title)}</b>
                          {step.artifacts.length > 0 ? (
                            <span>
                              将失效成果：
                              {step.artifacts.map((path) => path.split('/').pop() ?? path).join('、')}
                            </span>
                          ) : (
                            <span>{stepViewStatus(step.status).label} · 尚无已登记成果</span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {action?.kind === 'rerun' && selected.index < view.steps.length - 1 && rerunAffected.length === 0 && (
                  <p className="ssw-hint" data-warn>后面的步骤尚未开始，重做这一步不会清掉已有成果；完成后按顺序继续。</p>
                )}
                {action?.kind === 'wait' && <p className="ssw-hint" data-warn>{action.reason}</p>}
                {buildRefusal && action?.kind !== 'wait' && <p className="ssw-hint" data-warn>{buildRefusal}</p>}
                {canSkipStep && skipOpen && (
                  <div className="ssw-skip-box">
                    <input
                      type="text"
                      className="ssw-skip-input"
                      value={skipReason}
                      maxLength={240}
                      placeholder="跳过原因（选填，例如：本片没有提供参考视频）"
                      onChange={(event) => setSkipReason(event.target.value)}
                    />
                    <div className="ssw-action-row">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={!!busy || !!buildRefusal}
                        onClick={() => { setSkipOpen(false); void api.act('skip', selected.id, skipReason || '本片不适用，用户选择跳过') }}
                      >
                        确认跳过
                      </Button>
                      <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => setSkipOpen(false)}>取消</Button>
                    </div>
                  </div>
                )}
                <div className="ssw-action-row">
                  {runButton}
                  {canSkipStep && !skipOpen && !busy && (
                    <Button size="sm" variant="ghost" disabled={!!buildRefusal} title="这是条件可选步骤，不适用时可跳过直接进入下一步" onClick={() => setSkipOpen(true)}>
                      跳过此步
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
