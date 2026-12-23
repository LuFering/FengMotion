import { addBriefFormat, formatInDraft } from './model/briefFormat'
import { useThreadMessages } from './hooks/rightpanel/useThreadMessages'
import { appliesToFilm, reviewCues } from './model/reviewCues'
import { useSkillFilms } from '@/features/workbench/hooks/stage/useSkillFilms'
import { liveStageMode } from '@/features/workbench/model/liveFallback'
import '@/features/workbench/styles/workbench-page-chrome.css'
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { studioHttpApi } from '@/api'
import { loadSettings } from '@/features/settings/model/settings-model'
import { ResourcePicker } from '@/features/workbench/components/ResourcePicker'
import { type ProjectSummary } from '@/features/project/model/projects'
import { ACTIVE_DURATION, FILM_FPS } from '@/demo/timeline'
import { useAgentTasks } from '@/features/creation/hooks/useAgentTasks'
import type { ProjectSceneState } from '@/api/taskClient'
import type { ModificationConstraints } from '@/api/studioApi'
import { workflowService } from '@/features/workflow/services/workflowService'
import { type StageVisual } from '@/features/workbench/model/stageVisual'
import { versionBadgeLabel, versionStanding } from '@/features/workbench/model/versionIdentity'
import { formatTenths } from '@/shared/lib/time'
import { type MonitorProblem, type MonitorVisualItem } from '@/features/workbench/components/MonitorZones'
import { VISUAL_KIND_LABEL } from '@/features/workbench/model/monitorVisual'
import type { ChatState } from '@/features/chat/hooks/useChat'
import { type SideTab } from '@/features/workbench/model/workbenchConsole'
import { BottomTray } from '@/features/workbench/components/BottomTray'
import { ArtifactView } from '@/features/workbench/components/ArtifactView'
/* 场景编辑器按需加载：Remotion 播放器与媒体编码器只在进入编辑态时才下载解析（主包减约 0.9MB） */
import { LazySceneEditorWorkspace as SceneEditorWorkspace } from '@/features/scene-editor/LazySceneEditorWorkspace'
import { TopBarTools } from './components/topbar/TopBarTools'
import { TopBarElements } from './components/topbar/TopBarElements'
import { WorkbenchTopBar } from '@/features/workbench/components/WorkbenchTopBar'
import type { ViewId } from '@/shared/navigation/views'
import { WorkflowExecutionLog } from '@/features/workbench/components/WorkbenchReview'
import { WorkbenchPreviewCompare } from '@/features/workbench/components/WorkbenchPreviewCompare'
import { useSceneVersions } from '@/features/workbench/hooks/useSceneVersions'
import { useElementInspector } from '@/features/workbench/hooks/stage/useElementInspector'
import { useLivePreview } from '@/features/workbench/hooks/stage/useLivePreview'
import { useLiveAskAi } from '@/features/workbench/hooks/stage/useLiveAskAi'
import { useFrameCapture } from '@/features/workbench/hooks/stage/useFrameCapture'
import type { FrameCapture } from '@/features/workbench/model/frameCapture'
import { isLocalTargetSnapshot } from '@/features/workbench/services/workbenchTargetEvaluator'
import type { SessionsState } from '@/features/chat/hooks/useSessions'
import { useStageTimeRange } from '@/features/workbench/hooks/stage/useStageTimeRange'
import { type BackendCapabilityInfo } from '@/features/workbench/services/workbenchCapabilityEvaluator'
import '@/features/workbench/styles/workbench-timeline.css'
import '@/features/workbench/styles/workbench-review.css'
import '@/features/workbench/styles/workbench-desk.css'
import '@/features/workbench/styles/workbench-timerange.css'
import '@/features/workbench/styles/open-workbench.css'

import { INITIAL_FRAME, readCorrectionAttempt } from '@/features/workbench/model/workbenchSession'
import { useWorkbenchExport } from '@/features/workbench/hooks/stage/useWorkbenchExport'
import { useWorkbenchSubmit } from '@/features/workbench/hooks/submit/useWorkbenchSubmit'
import { useRealModify } from '@/features/workbench/hooks/submit/useRealModify'
import { useReviewOpinionLocate } from '@/features/workbench/hooks/review/useReviewOpinionLocate'
import { useSubmitQueue } from '@/features/workbench/hooks/submit/useSubmitQueue'
import { useRegionSelect } from '@/features/workbench/hooks/modify-target/useRegionSelect'
import { useTargetReferences } from '@/features/workbench/hooks/modify-target/useTargetReferences'
import { useTimeRangeTarget } from '@/features/workbench/hooks/modify-target/useTimeRangeTarget'
import { useTimelineManifest } from '@/features/workbench/hooks/modify-target/useTimelineManifest'
import { useVisualSelection } from '@/features/workbench/hooks/stage/useVisualSelection'
import { useProjectRender } from '@/features/workbench/hooks/stage/useProjectRender'
import { useUnsavedReplies } from '@/features/workbench/hooks/session/useUnsavedReplies'
import { WorkbenchProjectBar } from '@/features/workbench/components/WorkbenchProjectBar'
import { WorkbenchMonitor } from '@/features/workbench/components/stage/WorkbenchMonitor'
import { ConsoleRail } from './components/ConsoleChrome'
import { lazy } from 'react'
import { useDraftText } from '@/features/workbench/hooks/session/useDraftText'
import { useBoundSession } from '@/features/workbench/hooks/session/useBoundSession'
import { useWorkbenchSplit } from '@/features/workbench/hooks/useWorkbenchSplit'
import { useSceneEditEntry } from '@/features/workbench/hooks/stage/useSceneEditEntry'
import { useProblemTracking } from '@/features/workbench/hooks/review/useProblemTracking'
import { useStageVisuals } from '@/features/workbench/hooks/stage/useStageVisuals'
import { useStageRail } from '@/features/workbench/hooks/stage/useStageRail'
import { useReviewContext } from '@/features/workbench/hooks/review/useReviewContext'
import { useWorkflowDecisions } from '@/features/workbench/hooks/review/useWorkflowDecisions'
import { StepBackDialog } from '@/features/workbench/components/StepBackDialog'
import { stepBackTarget } from '@/features/workbench/model/stepBackVersion'
import { onProjectRendered } from '@/features/project/services/projectRenderEvents'
import { useWorkbenchDirectorFlow } from '@/features/workbench/hooks/stage/useWorkbenchDirectorFlow'
import { DirectorStagePanel } from '@/features/workbench/components/director/DirectorStagePanel'
import { useActiveCreation, useProgressClock } from '@/features/workbench/hooks/stage/useActiveCreation'

const WorkbenchConsole = lazy(() => import('./components/console/WorkbenchConsole').then(m => ({ default: m.WorkbenchConsole })))
import { progressFrameCaption } from '@/features/chat/model/creationTurn'

export interface WorkbenchHomeTransfer {
  projectId: string
  sessionId: string
  draft: string
  files: { file: File; kind: 'file' | 'image' | 'video'; purpose?: 'reference' }[]
  intent: 'create' | 'chat'
}

export interface WorkbenchProps {
  chat: ChatState
  /** 任务记录（含执行过程）—— 由 App 注入：总览页的「任务活动」读的是同一份 */
  tasks: ReturnType<typeof useAgentTasks>
  onNavigate: (view: ViewId) => void
  /** 当前打开的项目 id —— 由一级目录传入 */
  projectId: string
  /** 项目目录（含内存里新建的项目）；不传时退回种子数据 */
  projects?: ProjectSummary[]
  /** 返回项目列表 */
  onBack: () => void
  /** 换一个项目（工作台里直接切，不用先回列表） */
  onSwitchProject: (id: string) => void
  /** 当前项目绑定的会话 id（由外层维护；为 null 表示当前项目尚无会话） */
  sessionId?: string | null
  /** 会话管理状态（与对话区共用，打通历史读取、新建与双向同步） */
  threads?: SessionsState
  /** 切换或新建当前会话时的通知回调 */
  onSelectSession?: (id: string) => void
  /** 首页「开始」带过来的草稿与附件，进入对应项目工作台后自动发送一次 */
  homeTransfer?: WorkbenchHomeTransfer | null
  onHomeTransferConsumed?: () => void
}

/** 宽于 960px 时控制台在右侧与画面并排；不宽于它时改为右侧抽屉，默认收起。 */
const WIDE_PANEL_QUERY = '(min-width: 961px)'

export function Workbench({ chat, tasks, onNavigate, projectId, projects, onBack, onSwitchProject, sessionId: propSessionId, threads, onSelectSession, homeTransfer = null, onHomeTransferConsumed }: WorkbenchProps) {
  const [workflowsSnapshot] = useState(() => workflowService.listWorkflows())
  const [runsTick, setRunsTick] = useState(0)

  /** 当前工作台绑定的会话 ID */
  const [boundSessionId, setBoundSessionId] = useState<string | null>(propSessionId ?? null)

  /** 记录当前正在提交或提交失败但未完成创作的任务上下文，通过 sessionStorage 与服务端任务状态双重核对，保证重试幂等与状态解耦 */
  const [initialSubmission] = useState<{
    promptKey: string
    idempotencyKey: string
    sessionId: string
    userMessageId?: string
    taskId?: string
    path?: 'main' | 'alt'
    createdAt: number
  } | null>(() => {
    try {
      const raw = sessionStorage.getItem(`fm-pending-sub:${projectId}`)
      if (!raw) return null
      const parsed = JSON.parse(raw)
      return Date.now() - parsed.createdAt < 3600 * 1000 ? parsed : null
    } catch {
      return null
    }
  })
  const pendingSubmissionRef = useRef(initialSubmission)
  const [comparison, setComparison] = useState<[StageVisual, StageVisual] | null>(null)
  /* 打开对比时对齐到「用户指的那一帧」：把当时目标引用的时间与区域带过去，
     两侧才能对齐到同一位置、叠同一个框，才叫「在相同位置比较」（文档第 8 节）。 */
  const [comparisonAt, setComparisonAt] = useState<{ timeSeconds?: number; bbox?: { x: number; y: number; w: number; h: number } } | null>(null)
  const [previewLocation, setPreviewLocation] = useState<{ visualId: string; timeSeconds?: number; bbox?: { x: number; y: number; w: number; h: number } } | null>(null)
  const capturedPreview = useRef<{ id: string; image: string; capture?: FrameCapture; sessionId?: string | null; targetEpoch?: number } | null>(null)
  /** 单调递增目标代际：切会话 / 切目标 / 清空目标均递增，作废过期截帧（#06）。 */
  const targetEpochRef = useRef(0)
  const bumpTargetEpoch = () => { targetEpochRef.current += 1; return targetEpochRef.current }
  const prevBoundSessionRef = useRef<string | null>(boundSessionId)
  useLayoutEffect(() => {
    if (prevBoundSessionRef.current === boundSessionId) return
    prevBoundSessionRef.current = boundSessionId
    targetEpochRef.current += 1
  }, [boundSessionId])
  const [previewFailed, setPreviewFailed] = useState(false)
  const [backendCapability, setBackendCapability] = useState<BackendCapabilityInfo>({ status: 'checking' })
  /* 探测版本号：手动重试时递增，触发同一次 effect 重新探测 ——
     否则后端在打开项目后才启动，界面会一直停在「连接失败」。 */
  const [capabilityProbe, setCapabilityProbe] = useState(0)
  const [selectedId, setSelectedId] = useState('s01')
  /* 正在跑的那一刻还没有运行记录（记录是跑完才写的），
     所以空态要单独听任务的实时状态，否则跑的过程中画面区一直写着「还没开始跑」。 */
  const [remoteCreationBusy, setRemoteCreationBusy] = useState(false)
  const [sourceCreationBusy, setSourceCreationBusy] = useState(false)
  const [editorPreviews, setEditorPreviews] = useState<StageVisual[]>([])
  const [editorExportTick, setEditorExportTick] = useState(0)
  /* 本地文档的变更计数：编辑器保存后必须让它 +1，否则下面那份
     「文档与画面是否一致」的缓存不会重算，指纹警告会被绕过。 */
  const [documentsTick, setDocumentsTick] = useState(0)
  /* 后端当前场景。界面据此回答「现在这条片子是什么」，也是提交时的版本依据。 */
  const [currentSceneState, setCurrentSceneState] = useState<ProjectSceneState | null>(null)
  const [editorDocumentId, setEditorDocumentId] = useState<string | null>(null)
  /* 进入编辑器时必须让用户看到的前提说明（版本对应关系无法确认等）。 */
  const [editorNotice, setEditorNotice] = useState('')
  const [editMode, setEditMode] = useState(new URLSearchParams(window.location.search).get('edit') === '1' || new URLSearchParams(window.location.search).get('panel') === 'edit')
  const referencesEdited = useRef(false)
  const [regionMode, setRegionMode] = useState(false)
  /* 框选矩形已由元素点选自己画；旧的取消/重置调用仍会写它，保留 setter 即可 */
  const [, setRegionRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  const regionStart = useRef<{ sx: number; sy: number; mx: number; my: number; pointerId: number } | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const previewMediaRef = useRef<HTMLVideoElement | HTMLImageElement | null>(null)
  const [previewTime, setPreviewTime] = useState(0)
  const [previewDuration, setPreviewDuration] = useState(0)
  const [pendingPlayback, setPendingPlayback] = useState<{ version: number; start: number } | null>(null)
  const [pendingReviewLocate, setPendingReviewLocate] = useState<{
    visualId: string
    timeSeconds?: number
    span?: { start: number; end: number }
    bbox?: { x: number; y: number; w: number; h: number }
    noticeText: string
  } | null>(null)
  const [previewReady, setPreviewReady] = useState(false)
  /* 循环只在「有选区」时有意义：初始状态遵循设置里的「选区默认循环」预设。 */
  const [loopSpan, setLoopSpan] = useState(() => loadSettings().loopSelectionByDefault)
  const resumeFrameRef = useRef(INITIAL_FRAME)
  const [scope, setScope] = useState<'project'|'scene'|'selection'>('project')
  const [constraints, setConstraints] = useState<ModificationConstraints>({
    preserveCamera: false, preserveCaptions: false, limitToSelection: false, reuseExistingComponents: false,
    preserveOutsideSelection: false,
  })
  /* 控制台（对话列）开合：窄屏（≤960px）下是浮在画面上的抽屉，默认收起；宽屏默认打开。
     它只表示「控制台在不在」，不代表全屏 —— 收起时项目栏与左上角导航把手仍在，用户随时能找回。 */
  const { containerRef: layoutRef, ...split } = useWorkbenchSplit()
  const [panelOpen, setPanelVisibility] = useState(() => window.matchMedia(WIDE_PANEL_QUERY).matches)
  const [immersive, setImmersive] = useState(false)
  const panelBeforeImmersive = useRef<boolean | null>(null)
  // 打开控制台时同步退出沉浸模式，避免下一帧才把项目栏和布局调回正常。
  const setPanelOpen = useCallback((open: boolean) => {
    if (open) {
      panelBeforeImmersive.current = null
      setImmersive(false)
    }
    setPanelVisibility(open)
  }, [])
  const [narrow, setNarrow] = useState(() => !window.matchMedia(WIDE_PANEL_QUERY).matches)
  const toggleConsole = (open: boolean) => {
    setPanelOpen(open)
    requestAnimationFrame(() => {
      const target = open ? '.wb-console-tab[aria-selected="true"]' : '.wb-console-toggle'
      layoutRef.current?.querySelector<HTMLElement>(target)?.focus({ preventScroll: true })
    })
  }
  /* 沉浸全屏：只由用户点顶栏「工作台全屏」显式进入，Esc 或再点一次退出。
     只有它会挂 body.wb-fullscreen-active（隐藏壳层把手与项目栏），窄窗自动收起控制台不算。 */
  const enterImmersive = () => {
    panelBeforeImmersive.current = panelOpen
    setPanelOpen(false)
    setImmersive(true)
  }
  const exitImmersive = () => {
    const restore = panelBeforeImmersive.current ?? window.matchMedia(WIDE_PANEL_QUERY).matches
    panelBeforeImmersive.current = null
    setImmersive(false)
    setPanelOpen(restore)
  }
  const toggleImmersive = () => { if (immersive) exitImmersive(); else enterImmersive() }
  /* 窗口跨过 960px：变宽自动打开控制台，变窄自动收起成抽屉。全屏期间只更新退出后的恢复值。 */
  useEffect(() => {
    const mq = window.matchMedia(WIDE_PANEL_QUERY)
    const onChange = () => {
      setNarrow(!mq.matches)
      if (immersive) panelBeforeImmersive.current = mq.matches
      else setPanelOpen(mq.matches)
    }
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [immersive, setPanelOpen])
  /* 窄窗下控制台是盖在画面上的抽屉：开始双版本对比（含审阅台的「对比前后」）时把画面让出来，
     否则抽屉正好挡住左侧基准画面。只在对比「刚开始」时收一次，用户之后再打开抽屉不会被反复收起；
     宽屏控制台与画面并排，不受影响。 */
  const comparingRef = useRef(false)
  useEffect(() => {
    const comparing = comparison !== null
    if (comparing && !comparingRef.current && !window.matchMedia(WIDE_PANEL_QUERY).matches) setPanelOpen(false)
    comparingRef.current = comparing
  }, [comparison, setPanelOpen])
  /* 任务记录的返回视图：从对话进来回对话，从场景进来回场景。 */
  const [taskReturnTab, setTaskReturnTab] = useState<SideTab>('chat')
  /* 对话输入聚焦触发：问题/场景带入对话时加一，右栏切到对话后聚焦输入框。 */
  const [focusChatKey, setFocusChatKey] = useState(0)
  /* 底栏只剩「执行过程」，页签值不再被读取；setter 仍按原签名传给提交链（useRealModify / submitSceneModify / useSubmitQueue 及其测试依赖它）。 */
  const [, setBottomTab] = useState<'activity'|'changes'|'versions'>('activity')
  const [trayOpen, setTrayOpen] = useState(false)
  const [notice, setNotice] = useState('')
  /* 导出进行中：探测产物是否真的可读需要一次真实请求，期间按钮要能显示忙态，
     避免用户连点多次触发多个下载。 */
  const [exporting, setExporting] = useState(false)
  /* 真实修改的忙碌与错误状态。错误单独存而不是塞进 notice：
     notice 是会自动消失的提示，而「刚才为什么没改成功」要一直留着，
     直到用户重发或主动关掉。 */
  const [realModifyBusy, setRealModifyBusy] = useState(false)
  const sourceOperation = useRef(false)
  const correctionAttempt = useRef<{ key: string; id: string } | null>(readCorrectionAttempt(projectId))
  const restoredCreationAt = useRef<string | null>(null)
  const [realModifyError, setRealModifyError] = useState('')
  const [unsavedReplies, setUnsavedReplies] = useState<Array<{ userMessageId: string; reply: string; sessionId: string; requestId?: string }>>([])
  const [executionPhase, setExecutionPhase] = useState<string>('')

  const rangeVisual = useRef<string | null>(null)
  /* 问题收起态：只记展开了哪一条，默认全部收起。 */
  const [expandedProblemId, setExpandedProblemId] = useState<string | null>(null)
  const { updatePendingSubmission, projectRecords, projectTask, catalog, project, ensureBoundSession, currentSession, projectSessions } = useBoundSession({ boundSessionId, onSelectSession, pendingSubmissionRef, projectId, projects, propSessionId, setBoundSessionId, tasks, threads })

  const { progressWorkflow } = useWorkflowDecisions({ projectId, workflowsSnapshot })
  const { setReferences, addScopedReferences, updateScopedReference, review, references, retryBackendCapability } = useReviewContext({ backendCapability, capabilityProbe, progressWorkflow, projectId, sessionId: boundSessionId, referencesEdited, setBackendCapability, setCapabilityProbe })

  const openReview = (tab: SideTab) => {
    if (previewMediaRef.current instanceof HTMLVideoElement) previewMediaRef.current.pause()
    selectSideTab(tab)
    setPanelOpen(true)
    setEditMode(false)
  }
  // 调试直达：?artifact=artifact-content-contract 直接打开产物只读视图。
  const { setSelectedArtifactId, rereadRuns, projectWorkflows, stageLive, selectedArtifactId, liveTask } = useStageRail({ editorExportTick, projectId, projectTask, remoteCreationBusy, setCurrentSceneState, setEditorPreviews, setRunsTick, sourceCreationBusy, tasks, workflowsSnapshot })
  /* 版本历史面板与审阅面板共用右栏位置。它不进 sideTab：
     那不是对话的子页签，而是一次「查看历史」的临时切换。 */
  /* 场景版本历史。回退成功后要把新的当前场景写回 currentSceneState，
     否则下一次提交仍带旧的 baseVersion，会被后端 409 拒绝 ——
     用户会以为回退把项目弄坏了。
     这条 hook 必须在 stage 之前：画面区要合并场景版本自带的视频，
     而那份列表就来自这里。 */
  const resetVisualRef = useRef<(() => void) | null>(null)
  const sceneVersions = useSceneVersions(projectId, (scene) => {
    setCurrentSceneState(scene)
    resetVisualRef.current?.()
    setRealModifyError('')
    rereadRuns()
  })

  /* 场景版本自带的视频：修改/创建任务真正提交过的那条片子。
     它与工作流产物是两条来源，但用户只关心「现在这条片子长什么样」，
     所以并进同一份画面列表；origin 标成 scene，让界面能说清它是哪来的。 */
  const { outline, projectVersion, stage, stageLead, projectVersionLead, deliverableLead, stageDeliverable, projectVersionNumber, projectVersionVisual, sceneVisuals, comparablePair } = useStageVisuals({ currentSceneState, editorPreviews, projectId, projectWorkflows, referencesEdited, runsTick, sceneVersions, setReferences, stageLive, workflowsSnapshot })
  const range = useStageTimeRange(previewDuration)
  const initialPanel = new URLSearchParams(window.location.search).get('panel')
  /* 右栏默认就是对话：场景详情、执行记录、修改设置是次级视图，按需打开。
     ?panel 仍可深链到指定视图。 */
  const [sideTab, setSideTab] = useState<SideTab>(
    new URLSearchParams(window.location.search).get('edit') === '1' ? 'edit' : initialPanel === 'scene' || initialPanel === 'chat' || initialPanel === 'task' || initialPanel === 'edit' || initialPanel === 'settings' || initialPanel === 'versions' || initialPanel === 'review'
      ? initialPanel as SideTab
      : 'chat')
  const { sessionDraft, appendWorkbenchDraftText, submissionEngine, setWorkbenchDraftText } = useDraftText({ boundSessionId, chat, projectId })
  const hasLocalTargetSnapshotRef = useRef(false)
  useLayoutEffect(() => {
    hasLocalTargetSnapshotRef.current = isLocalTargetSnapshot(sessionDraft.draft.targetSnapshot)
  }, [sessionDraft.draft.targetSnapshot])

  // 跨刷新与多轮可靠恢复待补存回复：以服务端任务记录为依据，合并本地未落盘项
  const { handleRetrySaveReply, handleRetrySaveAllReplies } = useUnsavedReplies({ boundSessionId, projectId, setNotice, setUnsavedReplies, threads, unsavedReplies })
  // 工作台全屏时隐藏主导航栏 hm-sidebar 并清除残留标记，退出时平滑恢复
  const { realRenderBusy, filmProject, setAgentReply, setAwaitingActive, setUsedResources, getRoundOutcome, setResourcePickerOpen, overlayGuides, toggleOverlayGuide, awaitingActive, submitProjectRender, usedResources, agentReply, filmRenderError, setFilmRenderError, resourcePickerOpen } = useProjectRender({ boundSessionId, chat, editorExportTick, hasLocalTargetSnapshotRef, notice, immersive, projectId, realModifyBusy, referencesEdited, remoteCreationBusy, rereadRuns, restoredCreationAt, review, runsTick, sceneVersions, setCurrentSceneState, setNotice, setRealModifyError, setReferences, setRemoteCreationBusy, sourceOperation, tasks, threads })

  // 响应落地时读取最新消息和回调。新消息抵达无需重新发起任务核对。
  const applyVerifiedTask = useEffectEvent((
    creation: Awaited<ReturnType<ReturnType<typeof studioHttpApi>['workflowContext']['creation']>>,
    stored: typeof pendingSubmissionRef.current,
  ) => {
    if (creation && (creation.state === 'edited' || creation.state === 'rendered' || creation.state === 'awaiting_info')) {
      if (creation.reply) {
        setAgentReply(creation.reply)
      }
      if (creation.version !== null && creation.version !== undefined) {
        void sceneVersions.refresh(true)
      }
      updatePendingSubmission(null)
    } else if (creation && creation.state === 'failed') {
      const wrongSession = Boolean(!stored && creation.sessionId && creation.sessionId !== boundSessionId)
      const failedAt = Date.parse(creation.updatedAt || '') || 0
      const supersededByNewerReply = Boolean(
        !stored && failedAt > 0
        && currentSession?.messages?.some((m) => m.role === 'ai' && (m.at ?? 0) > failedAt && m.render?.state !== 'failed')
      )
      if (!wrongSession && !supersededByNewerReply) {
        const errorMsg = creation.error || creation.reply || '上次创作任务执行失败'
        setRealModifyError(errorMsg)
        setNotice(`上次创作未成功：${errorMsg}`)
      }
      updatePendingSubmission(null)
    }
  })

  // 页面重新打开、刷新或激活时，向服务端核对未决创作任务的真实执行状态
  useEffect(() => {
    if (!projectId || !boundSessionId) return
    let alive = true
    const verifyPendingTask = async () => {
      try {
        const stored = pendingSubmissionRef.current
        const queryId = stored?.taskId || stored?.userMessageId
        const creation = await studioHttpApi().workflowContext.creation(projectId, queryId)
        if (!alive) return
        // 切会话、重试或刚刚发起新任务后，迟到的旧响应不能清理当前提交。
        if (pendingSubmissionRef.current !== stored) return
        applyVerifiedTask(creation, stored)
      } catch {
        /* 忽略网络核对异常 */
      }
    }
    void verifyPendingTask()
    return () => { alive = false }
  }, [projectId, boundSessionId])

  const { sceneFilmMeta, viewedPreview, viewedStanding, projectName, totalFrames, setSelectedVisual, setSelectedStageVisual, selectedArtifact, selectedVisual, monitorProblems } = useVisualSelection({ capturedPreview, catalog, outline, projectId, projectVersion, references, regionStart, sceneVersions, selectedArtifactId, sessionDraft, setNotice, setPreviewDuration, setPreviewFailed, setPreviewLocation, setPreviewReady, setReferences, setRegionMode, setRegionRect, stage, stageLead, workflowsSnapshot })
  useLayoutEffect(() => {
    resetVisualRef.current = () => {
      setSelectedVisual(null)
      setSelectedArtifactId(null)
      setComparison(null)
    }
    return () => { resetVisualRef.current = null }
  }, [setSelectedVisual, setSelectedArtifactId])
  const [loadedMedia, setLoadedMedia] = useState<{
    visualId: string
    element: HTMLVideoElement | HTMLImageElement
  } | null>(null)
  const onMediaReady = (ready: boolean) => {
    const element = previewMediaRef.current
    setLoadedMedia(ready && viewedPreview && element ? { visualId: viewedPreview.id, element } : null)
    setPreviewReady(ready)
  }
  const availableMedia = previewReady && loadedMedia && loadedMedia.visualId === viewedPreview?.id ? loadedMedia.element : null


  /* 实时画面（Live-First）：只要工程源码就绪（即使尚无 v1 MP4）或看当前最新版本，都直接运行工程源码实时预览；
     历史版本、对比、编辑器模式仍放成片。 */
  const [liveMode, setLiveMode] = useState(true)
  const hasLiveDraft = Boolean(filmProject?.ready) && !comparison && !editMode
  const liveEligible = (hasLiveDraft || (viewedPreview?.media === 'video' && (!stageLead || viewedPreview.id === stageLead.id))) && !comparison && !editMode
  const live = useLivePreview({ projectId, enabled: liveMode && liveEligible })
  /* 实时画面跑起来就算「预览就绪」：引用当前帧、框选这类能力不该因为没挂成片视频而被禁用 */
  const liveFrameReady = liveMode && liveEligible && live.active && !!live.meta &&
    liveStageMode(live, viewedPreview?.media === 'video' && !!viewedPreview.file) === 'live'

  /* 导演分步工作流：绑定或检测到多步外部技能（如 music-mv 10 步）时直接融入工作台，无需跳页 */
  const directorFlow = useWorkbenchDirectorFlow({
    projectId,
    boundSessionId,
    hasLiveOrFilm: Boolean(viewedPreview || filmProject?.ready),
    selection: submissionEngine,
    onWorktreeChanged: () => {
      setRunsTick((n) => n + 1)
      rereadRuns()
    },
  })
  const activeCreation = useActiveCreation(projectId)
  const directorNow = useProgressClock(Boolean(activeCreation?.frame || activeCreation?.frames.length))
  const directorProgressFrame = activeCreation?.frame && activeCreation.frameUrl
    ? { url: activeCreation.frameUrl, caption: progressFrameCaption(activeCreation.frame, directorNow) }
    : null
  const directorProgressFrames = (activeCreation?.frames ?? []).map((item) => ({
    key: item.key,
    url: item.url,
    caption: progressFrameCaption(item.meta, directorNow),
    shortLabel: item.meta.label?.trim() || `第 ${Math.max(1, item.meta.pass)} 轮`,
  }))
  const { setSequenceMovePending, directEditCapability, isHistoricalVersion, aiModifyTargetCapability, adjustPendingConfirm, spanModifyCapability, targetEvaluation, timelineFps, timelineManifest, referenceTimeline, trackClipCapability, manifestStatus, sequenceManifest, timelineOpsCapability, sequenceMovePending } = useTimelineManifest({ backendCapability, capturedPreview, documentsTick, previewDuration, previewFailed, previewReady: previewReady || liveFrameReady, projectId, projectVersion, realModifyBusy, realRenderBusy, references, remoteCreationBusy, sceneFilmMeta, sessionDraft, viewedPreview, viewedStanding })
  /* 新版本可能在播放器已经 ready 后才进入视图；不依赖 onReady 事件的触发顺序。 */
  const { toggleProblem } = useProblemTracking({ capturedPreview, pendingPlayback, pendingReviewLocate, previewMediaRef, previewReady, projectId, range, rangeVisual, references, sessionDraft, setExpandedProblemId, setLoopSpan, setNotice, setPendingPlayback, setPendingReviewLocate, setPreviewDuration, setPreviewLocation, setPreviewReady, setPreviewTime, setReferences, setSequenceMovePending, viewedPreview })
  /* 问题定位：设为修改范围 + 在左栏内容页高亮那一行。监看与时间线不动 —— 它们放的是渲染切片，拿它对应真实内容会串。 */
  const locateProblem = (p: MonitorProblem) => {
    if (!p.sceneRef) return
    setTargetReference(p.sceneRef)
    locateReference(p.sceneRef)
    setNotice(`已定位到 ${p.location}。`)
  }
  /* 让 AI 修改：问题 + 目标写进对话草稿，打开对话、聚焦输入框，等用户发送 —— 不只切面板。 */
  const askFix = (p: MonitorProblem) => {
    if (p.sceneRef) setTargetReference(p.sceneRef)
    else setTargetReference(currentProjectRef)
    const problemText = `请修改：${p.title}。${p.meta}。目标：${p.sceneRef ? p.sceneRef.label : `整片 · ${projectName}`}。`
    appendWorkbenchDraftText(problemText)
    selectSideTab('chat')
    setFocusChatKey((k) => k + 1)
  }
  /* 画廊点开的视觉项：向 AI 说这个 —— 名字 + 类型带进草稿，打开对话并聚焦。 */
  const askVisual = (item: MonitorVisualItem) => {
    const produced = stage.visuals.find((v) => `stage:${v.id}` === item.id)
    if (produced) setTargetReference({ id: `preview:${produced.id}`, role: 'target', kind: 'preview', label: produced.name, source: previewSource(produced) })
    else if (item.mediaType === 'image' || item.mediaType === 'video') addContextReference({ id: `reference:${item.id}`, role: 'context', kind: 'preview', label: `参考 · ${item.name}`, source: { projectId, visualId: item.id, file: item.filePath ?? item.thumb ?? item.id, media: item.mediaType } })
    const contextLine = `关于${VISUAL_KIND_LABEL[item.kind]}「${item.name}」：`
    appendWorkbenchDraftText(contextLine)
    selectSideTab('chat')
    setFocusChatKey((k) => k + 1)
  }
  void askVisual

  const { openEdit, closeEdit, selectScene } = useSceneEditEntry({ directEditCapability, isHistoricalVersion, previewMediaRef, projectId, resumeFrameRef, sceneFilmMeta, setComparison, setDocumentsTick, setEditMode, setEditorDocumentId, setEditorNotice, setNotice, setPanelOpen: setPanelVisibility, setReferences, setRegionMode, setRegionRect, setSelectedArtifactId, setSelectedId, setSideTab, totalFrames, viewedPreview })
  const { previewSource, setTargetReference, currentProjectRef, defaultTarget, scopeFromReferences, clearTimeRange, effectiveTarget, openTaskRecords, scopeShort, selectTimeRange } = useTimeRangeTarget({ setNotice, previewMediaRef, previewTime, previewDuration, project, projectId, projectVersion, range, references, referencesEdited, onTargetEpochBump: bumpTargetEpoch, timelineManifest, manifestStatus, sourceHash: sceneFilmMeta?.sourceHash ?? timelineManifest?.sourceHash ?? null, sessionDraft, setConstraints, setEditMode, setLoopSpan, setPreviewTime, setReferences, setRegionMode, setScope, setSideTab, setTaskReturnTab, sideTab, stageLead, viewedPreview })
  /** 切换右栏页签时退出 Remotion 编辑态，避免「参数 → 场景」后监看器仍停在编辑预览。 */
  const { referenceRegion, referenceElement, focusFeedback, selectSideTab, removeReference, locateReference, toggleReferenceRole, clearReferences, saveCurrentFrame, referenceArtifact, addContextReference } = useTargetReferences({ aiModifyTargetCapability, backendCapability, capturedPreview, editMode, liveFrame: liveFrameReady ? { seconds: live.time, frame: live.frame, pause: live.pause } : null, previewMediaRef, previewSource, previewTime, project, projectVersion, range, references, referencesEdited, regionStart, resumeFrameRef, sessionDraft, setComparison, setEditMode, setFocusChatKey, setLoopSpan, setNotice, setPanelOpen, setPreviewLocation, setReferences, setRegionMode, setRegionRect, setSelectedArtifactId, setSelectedId, setSelectedVisual, setSideTab, setTargetReference, stage, stageLead, viewedPreview })
  const removeReferenceWithEpoch = (id: string) => {
    if (references.some((ref) => ref.id === id && ref.role === 'target')) bumpTargetEpoch()
    removeReference(id)
  }
  /* 引用当前帧 / 框选（R5-F2 + #06）：实时与成片都截当前播放头那一帧，带 sessionId 与单调 targetEpoch 守卫 */
  const frameCapture = useFrameCapture({
    viewedPreview, previewMediaRef,
    live: liveFrameReady ? { fps: live.fps, frame: live.frame, pause: live.pause, capture: live.capture } : null,
    sessionId: boundSessionId,
    targetEpochRef,
    aiModifyTargetCapability, capturedPreview, setTargetReference, sessionDraft, references, previewSource, projectVersion, stageLead,
    setPreviewLocation, setNotice, focusFeedback,
  })
  /* 实时画面里拖出的框选（预览窗口报 region）：松手就挂成目标，和成片模式一致 */
  const liveRegionKey = live.selection?.kind === 'region' && !live.selection.stale
    ? `${live.selection.frame}:${live.selection.rect.x}:${live.selection.rect.y}:${live.selection.rect.w}:${live.selection.rect.h}` : null
  const liveRegionHandled = useRef<string | null>(null)
  useEffect(() => {
    if (!liveRegionKey) { liveRegionHandled.current = null; return }
    if (liveRegionHandled.current === liveRegionKey || live.selection?.kind !== 'region') return
    liveRegionHandled.current = liveRegionKey
    void frameCapture.referenceRegion(live.selection.rect)
  }, [liveRegionKey, live.selection, frameCapture])
  /* 画面框选已并进元素点选（拖拽即框选）；这里只保留它统一的 Esc 退出（对比、全屏） */
  useRegionSelect({ comparison, immersive, onExitImmersive: exitImmersive, previewMediaRef, referenceRegion, regionMode, regionStart, setComparison, setComparisonAt, setNotice, setRegionMode, setRegionRect, stageRef })
  /* 制作中插话的排队规则（演示适配器没有实时干预接口）：
     任务在跑时新发的不并行启动、不假装已干预 —— 先排队，当前任务结束（完成/失败）
     后按序启动；用户点了停止后，排队的先不动，等用户点「现在开始」或新发指令时
     再按序启动。请求在发送那一刻快照（引用与约束），排队期间改引用不影响已排的。 */
  const { showPreview, buildRequest, holdQueue, isLiveTask, pendingSubmits, setHoldQueue, setPendingSubmits, startNow, startQueued, cancelQueued } = useSubmitQueue({ chat, currentProjectRef, defaultTarget, progressWorkflow, projectId, references, scope, scopeFromReferences, selectedId, setBottomTab, setComparison, setEditMode, setPreviewLocation, setSelectedArtifactId, setSelectedStageVisual, stageLead, tasks })
  /* 出了新版本（顶栏「出片」或对话里的出片）：画面区回到「跟随最新」，退出对比，
     监视器据同一条广播从 0 自动播放新版本（R6-G1）。用户此前手选的旧版本不再挡住新片。 */
  const followLatest = useEffectEvent(() => { setComparison(null); setSelectedStageVisual(null) })
  useEffect(() => onProjectRendered((event) => {
    if (event.projectId === projectId && typeof event.version === 'number') followLatest()
  }), [projectId])
  const skillFilms = useSkillFilms(projectId, runsTick)
  const { refreshCurrentScene } = useReviewOpinionLocate({ appendWorkbenchDraftText, capturedPreview, clearTimeRange, focusFeedback, previewMediaRef, previewReady, projectId, range, sceneVersions, sessionDraft, setComparison, setCurrentSceneState, setEditMode, setNotice, setPendingReviewLocate, setPreviewLocation, setPreviewTime, setReferences, setRegionMode, setRegionRect, setSelectedArtifactId, showPreview, stage, tasks, viewedPreview })

  /**
   * 提交一次真实修改。
   *
   * <p>与演示路径的分工（两条入口刻意分开，不互相顶替）：
   * 这里是**真实后端**，请求体只带后端第一版真正解释的字段
   * （kind/prompt/scope/sceneIds/baseVersion）。参考定位与保留约束没有实现，
   * 带上会被「收下但不执行」，所以根本不发。</p>
   *
   * <p>失败一律如实显示并保留用户输入，**不回退到演示**：
   * 后端不可用时让用户以为改成功了，比明说「连不上」糟得多。
   * 只有用户自己点演示入口才会走 Mock。</p>
   *
   * @param prompt 用户原话
   * @param span   只看这几秒（「按时间段修改」入口传进来）；不传就是整条片子的意见
   * @returns 是否已成功提交
   */
  /* Live-First：实时模式下修改/首次创作一律优先产出可实时预览的工作稿，满意后再手动点「导出 MP4」，不再默认盲渲 30 分钟 */
  const { submitRealModify, submitTimeSpan } = useRealModify({ draftOnly: liveMode && !comparison && !editMode, buildRequest, capturedPreview, chat, constraints, correctionAttempt, currentSceneState, ensureBoundSession, filmProject, focusFeedback, pendingSubmissionRef, previewDuration, previewMediaRef, projectId, projectVersionLead, realModifyBusy, realRenderBusy, refreshCurrentScene, remoteCreationBusy, rereadRuns, review, sceneVersions, setAgentReply, setAwaitingActive, setBottomTab, setComparison, setCurrentSceneState, setExecutionPhase, setNotice, setPendingPlayback, setRealModifyBusy, setRealModifyError, setSelectedArtifactId, setSelectedVisual, setSourceCreationBusy, setUnsavedReplies, setUsedResources, sourceOperation, submissionEngine, tasks, threads, updatePendingSubmission, viewedPreview })

  /**
   * 提交修改：优先真实后端，只有用户显式选择演示才走 Mock。
   *
   * <p>此前所有提交都进演示路径，界面看起来「能用」，实际什么都没改。
   * 现在默认打真实接口；演示入口保留为独立按钮，标注清楚。</p>
   */
  const { cancelTaskAndHold, handleConfirmWholeProject, submit } = useWorkbenchSubmit({ adjustPendingConfirm, aiModifyTargetCapability, boundSessionId, capturedPreview, chat, currentProjectRef, currentSession, holdQueue, isLiveTask, onTargetEpochBump: bumpTargetEpoch, pendingSubmits, projectId, range, references, sessionDraft, setConstraints, setHoldQueue, setLoopSpan, setNotice, setPendingSubmits, setPreviewLocation, setRealModifyError, setReferences, setScope, spanModifyCapability, startNow, submissionEngine, submitRealModify, submitTimeSpan, targetEpochRef, targetEvaluation, tasks, threads })
  const { previewActions, runQuickAction, exportDeliverable, exportTarget } = useWorkbenchExport({ projectName: project.name, constraints, deliverableLead, exporting, focusFeedback, openReview, setConstraints, setExporting, setNotice, setWorkbenchDraftText, stageDeliverable, viewedPreview })

  /* 首页「开始」交接给当前项目工作台时，确保右栏展开且停在对话页签 */
  const transferId = homeTransfer?.projectId === projectId ? homeTransfer.sessionId : null
  const [shownTransfer, setShownTransfer] = useState<string | null>(null)
  if (shownTransfer !== transferId) {
    setShownTransfer(transferId)
    if (transferId) {
      setImmersive(false)
      setPanelVisibility(true)
      setEditMode(false)
      setSideTab('chat')
    }
  }

  /* 画面元素编辑：暂停时点选 / 框选画面，鼠标右侧弹出属性小窗 ——
     声明过的文字可以自己改（版本化写回），任何位置都可以交给 AI。 */
  const inspector = useElementInspector({
    projectId, viewedPreview, sceneVersions, previewMediaRef, stageRef,
    fps: timelineFps || FILM_FPS,
    busy: Boolean(liveTask) || realRenderBusy || realModifyBusy || remoteCreationBusy,
    setNotice,
    showLatest: () => { setSelectedVisual(null); setSelectedArtifactId(null); setComparison(null) },
    referenceElement, submit, draft: sessionDraft.draft,
    onRegion: (rect) => void frameCapture.referenceRegion(rect),
  })

  const askAiLive = useLiveAskAi({ draft: sessionDraft.draft, updateDraft: sessionDraft.updateDraft, submit, onSent: focusFeedback })
  /* 点击 AI 回复中的时间码胶囊或用户引用筹码时直接跳到对应时刻：
     经 ref 读取最新播放模式与时长，保持回调引用稳定，避免播放逐帧刷新触发聊天区重渲染。 */
  const seekTargetRef = useRef({ liveFrameReady, live, previewDuration })
  useLayoutEffect(() => {
    seekTargetRef.current = { liveFrameReady, live, previewDuration }
  }, [liveFrameReady, live, previewDuration])
  const handleSeekTime = useCallback((seconds: number) => {
    if (!Number.isFinite(seconds)) return
    const { liveFrameReady: isLive, live: liveApi, previewDuration: filmDuration } = seekTargetRef.current
    const mediaEl = previewMediaRef.current
    const knownDuration = isLive
      ? (liveApi.duration > 0 ? liveApi.duration : 0)
      : (filmDuration > 0
          ? filmDuration
          : (mediaEl instanceof HTMLVideoElement && Number.isFinite(mediaEl.duration) && mediaEl.duration > 0
              ? mediaEl.duration
              : 0))
    const clamped = knownDuration > 0
      ? Math.max(0, Math.min(seconds, knownDuration))
      : Math.max(0, seconds)
    if (isLive) {
      liveApi.seekSeconds(clamped)
    } else {
      if (mediaEl instanceof HTMLVideoElement) {
        mediaEl.currentTime = clamped
      }
      setPreviewTime(clamped)
    }
  }, [])
  const workbenchBusy = Boolean(liveTask) || realRenderBusy || realModifyBusy || remoteCreationBusy
  /* 回到上一版：与版本面板同一个 restore（scene/versions/{v}/restore）。打开确认时把目标定住，
     确认期间版本列表刷新也不会悄悄换成另一版。 */
  const stepBack = stepBackTarget(sceneVersions.versions, currentSceneState?.initialized ? currentSceneState.version : null,
    { loading: sceneVersions.loading, loadError: sceneVersions.loadError, restoring: sceneVersions.restoring, busy: workbenchBusy })
  const [stepBackPending, setStepBackPending] = useState<{ target: number; current: number } | null>(null)

  // 回复中的区间只关联已确认的当前成片，切换历史版本时保留行内时间码。
  const filmReady = !liveFrameReady && previewReady && !previewFailed && viewedPreview?.media === 'video'
  const currentFilm = !comparison && !editMode && filmReady && viewedPreview.file && previewDuration > 0
    && viewedStanding === 'current' && projectVersion.authoritative
    ? {
        src: viewedPreview.file, duration: previewDuration, fps: timelineFps, label: versionBadgeLabel(viewedPreview),
        onReference: !workbenchBusy && timelineOpsCapability.allowed && aiModifyTargetCapability.allowed
          ? (span: { start: number; end: number }) => {
              setLoopSpan(false)
              range.setSpan(span)
              selectTimeRange(span)
              focusFeedback()
            } : undefined,
      }
    : undefined
  const canReferenceFrame = !comparison && !editMode && !workbenchBusy && (liveFrameReady || filmReady) && aiModifyTargetCapability.allowed

  const { messages } = useThreadMessages({ chat, currentSession, projectId })
  const cueRevision = currentFilm ? viewedPreview?.revision : undefined
  const cues = useMemo(() => cueRevision == null ? [] : reviewCues(messages, projectId, cueRevision, previewDuration),
    [messages, projectId, cueRevision, previewDuration])
  const showReplyFilm = cueRevision != null && appliesToFilm(messages.findLast(m => m.role === 'user'), projectId, cueRevision)
  const revealRound = (messageId: string) => {
    setPanelOpen(true)
    selectSideTab('chat')
    // 等抽屉挂载和下拉菜单归焦之后，再定位到这轮的用户原话。
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const target = layoutRef.current?.querySelector<HTMLElement>(`[data-round-id="${CSS.escape(messageId)}"]`)
      if (!target) return
      target.scrollIntoView({ block: 'center', behavior: 'instant' })
      target.focus({ preventScroll: true })
      if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        target.querySelector('.cm-user')?.animate([{ outline: '2px solid var(--acc)' }, { outline: '2px solid transparent' }], 1350)
      }
    }))
  }

  const projectBar = (
    <WorkbenchProjectBar
      catalog={catalog}
      editMode={editMode}
      onBack={onBack}
      onSwitchProject={onSwitchProject}
      previewActions={previewActions}
      project={project}
      onOpenBrief={() => openReview('brief')}
    />
  )

  return (
    <div className="wb-a2 wb-studio flex h-full min-h-0 flex-col" data-editor={editMode} data-mode="dark">

      {/* ═══ 基岛：顶栏。只有用户显式进入沉浸全屏才隐藏；控制台收起（含窄窗自动收起）时仍在，
           窄窗下它右侧的「控制台」按钮就是找回对话抽屉的入口。 ═════════ */}
      {!immersive && editMode && projectBar}

      {/* ═══ 三栏（paba .fw 网格）══════════════════════════════ */}
      <div ref={layoutRef} className="fw relative open-workbench-layout" data-panel={panelOpen ? 'open' : 'closed'} data-editor={editMode} data-resizing={split.dragging || undefined}
           style={{ '--open-chat-width': `${split.width}px` } as React.CSSProperties}>
        {!panelOpen && !immersive && !narrow && !editMode && (
          <ConsoleRail sideTab={sideTab} onOpen={(tab) => {
            if (tab) selectSideTab(tab)
            toggleConsole(true)
          }} />
        )}
        {panelOpen && <WorkbenchConsole
            narrow={narrow}
            onCollapse={() => toggleConsole(false)}
            messages={messages}
            onRevealRound={revealRound}
            currentFilm={showReplyFilm ? currentFilm : undefined}
            frameAction={canReferenceFrame
              ? { media: liveFrameReady ? null : availableMedia, version: filmReady && viewedPreview ? versionBadgeLabel(viewedPreview) : undefined, busy: frameCapture.busy, capture: () => void frameCapture.referenceFrame() } : undefined}
            draftRender={liveFrameReady ? { dirty: live.worktree?.dirty ?? live.edits > 0, busy: realRenderBusy || realModifyBusy || live.commit.pending, onRender: () => void submitProjectRender() } : null}
            adjustPendingConfirm={adjustPendingConfirm}
            boundSessionId={boundSessionId}
            cancelQueued={cancelQueued}
            cancelTaskAndHold={cancelTaskAndHold}
            chat={chat}
            clearReferences={clearReferences}
            constraints={constraints}
            currentProjectRef={currentProjectRef}
            currentSceneState={currentSceneState}
            currentSession={currentSession}
            defaultTarget={defaultTarget}
            editMode={editMode}
            effectiveTarget={effectiveTarget}
            executionPhase={executionPhase}
            filmProject={filmProject}
            focusChatKey={focusChatKey}
            focusFeedback={focusFeedback}
            getRoundOutcome={getRoundOutcome}
            homeTransfer={homeTransfer}
            onHomeTransferConsumed={onHomeTransferConsumed}
            handleConfirmWholeProject={handleConfirmWholeProject}
            handleRetrySaveAllReplies={handleRetrySaveAllReplies}
            handleRetrySaveReply={handleRetrySaveReply}
            locateReference={locateReference}
            onAddScopedReferences={addScopedReferences}
            onUpdateScopedReference={updateScopedReference}
            onNavigate={onNavigate}
            onSeekTime={handleSeekTime}
            onSelectSession={onSelectSession}
            openReview={openReview}
            openTaskRecords={openTaskRecords}
            pendingSubmits={pendingSubmits}
            projectId={projectId}
            projectName={projectName}
            projectRecords={projectRecords}
            projectSessions={projectSessions}
            projectTask={projectTask}
            projectVersion={projectVersion}
            projectVersionNumber={projectVersionNumber}
            projectWorkflows={projectWorkflows}
            range={range}
            realModifyBusy={realModifyBusy}
            realModifyError={realModifyError}
            realRenderBusy={realRenderBusy}
            references={references}
            remoteCreationBusy={remoteCreationBusy}
            removeReference={removeReferenceWithEpoch}
            review={review}
            runQuickAction={runQuickAction}
            sceneVersions={sceneVersions}
            scope={scope}
            scopeShort={scopeShort}
            selectSideTab={selectSideTab}
            sessionDraft={sessionDraft}
            setBoundSessionId={setBoundSessionId}
            setComparison={setComparison}
            setComparisonAt={setComparisonAt}
            setConstraints={setConstraints}
            setEditMode={setEditMode}
            setLoopSpan={setLoopSpan}
            setNotice={setNotice}
            setRealModifyError={setRealModifyError}
            setReferences={setReferences}
            setResourcePickerOpen={setResourcePickerOpen}
            setScope={setScope}
            setSelectedArtifactId={setSelectedArtifactId}
            setSelectedVisual={setSelectedVisual}
            setSideTab={setSideTab}
            setTargetReference={setTargetReference}
            setTrayOpen={setTrayOpen}
            setWorkbenchDraftText={setWorkbenchDraftText}
            showPreview={showPreview}
            sideTab={sideTab}
            sourceCreationBusy={sourceCreationBusy}
            stage={stage}
            stageLead={stageLead}
            startQueued={startQueued}
            submit={submit}
            targetEvaluation={targetEvaluation}
            taskReturnTab={taskReturnTab}
            threads={threads}
            toggleReferenceRole={toggleReferenceRole}
            unsavedReplies={unsavedReplies}
            viewedPreview={viewedPreview}
          />}
        {panelOpen && <div className="open-workbench-resize" role="separator" tabIndex={0}
          aria-label="调整对话区宽度" aria-orientation="vertical"
          aria-valuemin={split.bounds.min} aria-valuemax={split.bounds.max} aria-valuenow={split.width}
          onPointerDown={split.onPointerDown} onPointerMove={split.onPointerMove}
          onPointerUp={split.onPointerUp} onPointerCancel={split.onPointerCancel} onKeyDown={split.onKeyDown}
          onDoubleClick={split.onDoubleClick}>
          <svg className="open-workbench-resize-handle" viewBox="0 0 80 160" aria-hidden="true">
            <path d={`M${40 + split.feedback.offset + split.feedback.stretch} 50 Q${40 + split.feedback.offset + split.feedback.stretch + split.feedback.bend * 2} 80 ${40 + split.feedback.offset + split.feedback.stretch} 110`} />
          </svg>
        </div>}

        {editMode ? <SceneEditorWorkspace projectId={projectId} initialSceneId={selectedId} initialDocumentId={editorDocumentId} initialNotice={editorNotice} onClose={closeEdit} onRendered={() => { setSelectedVisual(null); setSelectedArtifactId(null); setComparison(null); setEditorExportTick((n) => n + 1); /* 新试片产生了新的快照指纹，判定要重算 */ setDocumentsTick((n) => n + 1) }}/> : <>
        {/* 中栏：全局固定顶栏 + 下方内容区（监看器 / 创作要求 / 任务详情） */}
        <main className="fw-canvas flex flex-col min-h-0 overflow-hidden" inert={narrow && panelOpen}>
          <WorkbenchTopBar
            stageTools={!comparison && !selectedArtifact && !(directorFlow.state && directorFlow.stageMode === 'director') && (viewedPreview || liveFrameReady) && (!immersive || viewedPreview?.media === 'image') ? (
              <TopBarTools
                aiModifyTargetCapability={aiModifyTargetCapability}
                onReferenceFrame={() => void frameCapture.referenceFrame()}
                capturing={frameCapture.busy}
                onSaveFrame={saveCurrentFrame}
                overlayGuides={overlayGuides}
                onToggleOverlayGuide={toggleOverlayGuide}
                immersive={immersive}
                onToggleImmersive={toggleImmersive}
                hasTransport={viewedPreview?.media === 'video' || liveFrameReady}
                liveFrame={liveFrameReady}
                previewReady={previewReady || liveFrameReady}
                onRegionHint={() => {
                  if (liveFrameReady) live.pause()
                  else if (previewMediaRef.current instanceof HTMLVideoElement) previewMediaRef.current.pause()
                  setNotice('在画面上按住鼠标拖出一块区域，松手即作为本轮修改目标。')
                }}
              >
                {!(liveMode && liveEligible) && viewedPreview && <TopBarElements inspector={inspector} fps={timelineFps || FILM_FPS} />}
              </TopBarTools>
            ) : null}
            projectSlot={immersive ? undefined : projectBar}
            onShowConsole={immersive || panelOpen || !narrow ? undefined : () => toggleConsole(true)}
            viewedPreview={viewedPreview}
            projectVersionNumber={projectVersionNumber}
            projectVersionAuthoritative={projectVersion.authoritative}
            projectVersionVisual={projectVersionVisual}
            /* 「最新 vN」与导出目标都只认可交付整片：
               编辑器试片也带 revision（第几次导出），混进来会报出错误的版本号。 */
            deliverableLead={deliverableLead}
            availableVisuals={sceneVisuals.length > 0 ? sceneVisuals : stage.visuals}
            liveFrame={liveFrameReady}
            comparison={comparison}
            comparablePair={comparablePair}
            live={{ on: liveMode && liveEligible, available: liveEligible, status: live.status, message: live.message, onChange: (enabled) => {
              if (enabled && liveMode && live.status === 'unavailable') live.reconnect()
              setLiveMode(enabled)
            } }}
            immersive={immersive}
            onStartCompare={() => {
              if (!comparablePair) return
              if (previewMediaRef.current instanceof HTMLVideoElement) previewMediaRef.current.pause()
              setEditMode(false)
              setSelectedArtifactId(null)
              setComparison([comparablePair[0], comparablePair[1]])
              /* 两路停在当前播放头（R5-F2）：原来传 null，对比总从 0 秒开始 */
              setComparisonAt({ timeSeconds: liveFrameReady ? live.time : previewTime })
              setTrayOpen(false)
            }}
            onCloseCompare={() => {
              setComparison(null)
              setComparisonAt(null)
            }}
            onSelectVisual={(visual) => showPreview(visual)}
            onOpenVersionHistory={() => openReview('versions')}
            canExport={Boolean(stageDeliverable)}
            exporting={exporting}
            onExport={() => void exportDeliverable()}
            exportTarget={exportTarget}
            projectName={project.name}
            projectDuration={previewDuration || ACTIVE_DURATION}
            timelineFps={timelineFps || FILM_FPS}
            mediaElement={availableMedia}
            currentTime={previewTime}
            /* 运行中状态改到画面外顶边一行（WorkbenchMonitor 的状态行），顶栏不再放任务菜单 */
            /* 与原来画面角上的判定同源：工作稿状态优先，读不到时看本次预览写回过几处 */
            skillFilms={skillFilms.candidates.length > 0 ? {
              items: skillFilms.candidates,
              busy: skillFilms.busy,
              onRegister: (path) => {
                void skillFilms.register(path, currentSceneState?.version ?? 0)
                  .then((result) => { setNotice(`已把 ${path} 登记为 v${result.version}`); void sceneVersions.refresh(true); void refreshCurrentScene(`已把 ${path} 登记为 v${result.version}`) })
                  .catch((error: unknown) => setNotice(`没能登记成片：${error instanceof Error ? error.message : String(error)}`))
              },
            } : null}
            draft={liveFrameReady || filmProject?.ready
              ? { dirty: !viewedPreview || (live.worktree?.dirty ?? live.edits > 0), busy: realRenderBusy || realModifyBusy || live.commit.pending, onRender: () => void submitProjectRender() }
              : null}
            onResetLayout={() => { split.reset(); setPanelOpen(true) }}
            onOpenBrief={() => openReview('brief')}
            sceneEdit={{ allowed: directEditCapability.allowed, reason: directEditCapability.reason, onOpen: openEdit }}
            stepBack={{
              allowed: stepBack.ok,
              reason: stepBack.ok ? undefined : stepBack.reason,
              label: stepBack.ok ? `回到上一版（v${stepBack.target}）` : '回到上一版',
              onOpen: () => { if (!stepBack.ok) return; sceneVersions.clearFailure(); setStepBackPending({ target: stepBack.target, current: stepBack.current }) },
            }}
            workflowMenu={{
              hasSteps: Boolean(directorFlow.state),
              inStepReview: Boolean(directorFlow.state && directorFlow.stageMode === 'director'),
              onToggleStepReview: directorFlow.state
                ? () => directorFlow.setStageMode(directorFlow.stageMode === 'director' ? 'live' : 'director')
                : undefined,
              onOpenWorkflowPage: () => onNavigate('methods'),
            }}
          />

          <div className="flex-1 min-h-0 flex flex-col overflow-hidden relative">
            {/* 画面区只有监视器：创作要求是左栏抽屉（BriefDrawer），「记录」页签不再替换画面（R6-G1 删 TaskDetailWorkspace） */}
              <>

          {comparison ? <WorkbenchPreviewCompare key={`${comparison[0].id}:${comparison[1].id}:${comparisonAt?.timeSeconds ?? 'x'}:${comparisonAt?.bbox ? 'r' : 'n'}`} left={comparison[0]} right={comparison[1]} initialTime={comparisonAt?.timeSeconds} bbox={comparisonAt?.bbox ?? null} focused={immersive} onFocus={toggleImmersive} onClose={() => { setComparison(null); setComparisonAt(null) }} onDiscuss={(visual, seconds, image, bbox) => {
            setComparison(null)
            showPreview(visual)
            const id = `preview:${visual.id}:${seconds ?? 'image'}:${bbox ? JSON.stringify(bbox) : ''}`
            capturedPreview.current = { id, image }
            setPreviewLocation({ visualId: visual.id, timeSeconds: seconds, bbox: bbox ?? undefined })
            setTargetReference({ id, role: 'target', kind: 'preview', source: previewSource(visual), timeSeconds: seconds, bbox: bbox ?? undefined, label: `${visual.name}${seconds !== undefined ? ` · ${formatTenths(seconds)}` : ''}${bbox ? ' · 框选区域' : ''}` })
            /* 引用画面时判断「是否历史」必须与其它位置同源：
               不能拿 stageLead（可能是试片）比 id，也不能在工程版本未确认时断言历史。 */
            {
              const refStanding = projectVersion
                ? versionStanding(visual, projectVersion)
                : 'not_applicable'
              if (refStanding === 'historical') {
                setNotice('已引用历史画面；如需修改，请先切回或恢复到当前版本。')
              } else if (refStanding === 'older_than_known') {
                /* 工程版本未确认：不能说「历史」，只说已知有更新的画面 */
                setNotice('已引用画面；已知有更新的画面，但工程版本未能确认，修改前请先核对当前版本。')
              } else if (refStanding === 'unknown_baseline') {
                /* 场景画面但工程版本完全读不到：无从比较，如实说明 */
                setNotice('已引用画面；但当前工程版本未能读取，无法确认它是否最新，修改前请先核对。')
              }
            }
            focusFeedback()
          }}/> : selectedArtifact ? (
            <ArtifactView artifact={selectedArtifact}
                          onLocate={(id) => selectScene(id)}
                          onReference={() => referenceArtifact(selectedArtifact)}
                          onClose={() => setSelectedArtifactId(null)} />
          ) : directorFlow.state && directorFlow.stageMode === 'director' ? (
            <DirectorStagePanel key={directorFlow.selectedStepId}
              projectId={projectId}
              flow={directorFlow}
              progressFrame={directorProgressFrame}
              progressFrames={directorProgressFrames}
              hasLiveOrFilm={Boolean(viewedPreview || filmProject?.ready)}
              onOpenLive={() => directorFlow.setStageMode('live')}
              onExportMp4={() => void submitProjectRender()}
              renderBusy={realRenderBusy || realModifyBusy}
            />
          ) : (
            <WorkbenchMonitor
              framing={!workbenchBusy && !sourceCreationBusy && !stage.hasRun && !currentSession?.messagesError
                && !(currentSession && threads?.isSessionLoadingMessages(currentSession.id)) && !messages.length && !viewedPreview && !filmProject?.ready ? {
                key: `${projectId}:${boundSessionId ?? ''}`,
                selected: formatInDraft(sessionDraft.draft.text),
                onApply: format => {
                  setWorkbenchDraftText(addBriefFormat(sessionDraft.draft.text, format))
                  focusFeedback()
                },
              } : undefined}
              reviewCues={{ cues, onReveal: revealRound }}
              projectName={project.name}
              immersive={immersive}
              onToggleImmersive={toggleImmersive}
              onStopTask={cancelTaskAndHold}
              projectId={projectId}
              inspector={inspector}
              live={live.active ? live : null}
              askAiLive={askAiLive}
              workbenchBusy={workbenchBusy}
              agentReply={agentReply}
              askFix={askFix}
              awaitingActive={awaitingActive}
              backendCapability={backendCapability}
              chat={chat}
              clearTimeRange={clearTimeRange}
              expandedProblemId={expandedProblemId}
              filmProject={filmProject}
              filmRenderError={filmRenderError}
              focusFeedback={focusFeedback}
              liveTask={liveTask}
              locateProblem={locateProblem}
              loopSpan={loopSpan}
              manifestStatus={manifestStatus}
              monitorProblems={monitorProblems}
              notice={notice}
              openEdit={openEdit}
              openReview={openReview}
              overlayGuides={overlayGuides}
              previewDuration={previewDuration}
              previewLocation={previewLocation}
              previewMediaRef={previewMediaRef}
              previewReady={previewReady}
              previewSource={previewSource}
              previewTime={previewTime}
              projectTask={projectTask}
              range={range}
              realModifyBusy={realModifyBusy}
              realRenderBusy={realRenderBusy}
              referenceTimeline={referenceTimeline}
              remoteCreationBusy={remoteCreationBusy}
              retryBackendCapability={retryBackendCapability}
              review={review}
              sceneFilmMeta={sceneFilmMeta}
              selectTimeRange={selectTimeRange}
              selectedVisual={selectedVisual}
              sequenceManifest={sequenceManifest}
              sequenceMovePending={sequenceMovePending}
              setAgentReply={setAgentReply}
              setBottomTab={setBottomTab}
              setFilmRenderError={setFilmRenderError}
              setLoopSpan={setLoopSpan}
              setNotice={setNotice}
              setPreviewDuration={setPreviewDuration}
              setPreviewFailed={setPreviewFailed}
              setPreviewReady={onMediaReady}
              setPreviewTime={setPreviewTime}
              setSequenceMovePending={setSequenceMovePending}
              setTargetReference={setTargetReference}
              setTrayOpen={setTrayOpen}
              setUsedResources={setUsedResources}
              sourceCreationBusy={sourceCreationBusy}
              stage={stage}
              stageLead={stageLead}
              stageLive={stageLive}
              stageRef={stageRef}
              submit={submit}
              submitProjectRender={submitProjectRender}
              submitRealModify={submitRealModify}
              timelineFps={timelineFps}
              timelineManifest={timelineManifest}
              timelineOpsCapability={timelineOpsCapability}
              toggleProblem={toggleProblem}
              trackClipCapability={trackClipCapability}
              usedResources={usedResources}
              viewedPreview={viewedPreview}
            />
          )}
          {trayOpen && (
                <BottomTray workflowLog={<WorkflowExecutionLog runs={workflowService.listRuns().filter((r) => projectWorkflows.some((w) => w.id === r.workflowId))}/>}
                            records={projectRecords} activeId={tasks.active?.task.id ?? null} onCancel={cancelTaskAndHold} />
              )}
            </>
          </div>
        </main>

        </>}
      </div>

      <StepBackDialog
        pending={stepBackPending}
        restoring={sceneVersions.restoring}
        failure={sceneVersions.failure}
        onCancel={() => setStepBackPending(null)}
        onConfirm={async () => {
          if (!stepBackPending) return
          const ok = await sceneVersions.restore(stepBackPending.target, stepBackPending.current)
          if (ok) { setNotice(`已回到 v${stepBackPending.target} 的内容，并存为新版本。`); setStepBackPending(null) }
        }}
      />

      {/* 从资源库引用：素材/参考片/特效在这里挂到本轮意见上。
          放在工作台根节点，右栏收起时也能打开。 */}
      <ResourcePicker
        open={resourcePickerOpen}
        onOpenChange={setResourcePickerOpen}
        onAdd={(ref) => {
          referencesEdited.current = true
          setReferences((old) => [ref, ...old.filter((r) => r.id !== ref.id)])
          setNotice(`已引用「${ref.label}」，写一句要求后提交。`)
        }}
      />

      {/* 底部状态栏已移除：画面区底部已有「最终文件 / 输出规格 / 审片 / 检查」一行，
          再挂一条演示模式、任务面板、版本号的胶囊，等于把同批信息说第三遍，
          还把画面往上挤。任务面板入口移到顶栏。 */}
    </div>
  )
}
