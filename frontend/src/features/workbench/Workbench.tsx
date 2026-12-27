import { prefersReducedMotion, scrollBehavior } from '@/shared/hooks/useReducedMotion'
import { latestTask } from '@/features/bots/model/projectTasks'
import { readWorktreeState } from './services/worktreeClient'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/shared/ui/dialog'
import { CrewCard } from '@/features/bots/components/CrewCards'
import { CrewContext, type Crew } from '@/features/bots/components/crewContext'
import { useProjectTasks } from '@/features/bots/components/useProjectTasks'
import type { AgentReference } from '@/api/studioApi'
import type { BotLaunch } from '@/features/bots/model/types'
import { ProjectBotMenu } from '@/features/bots/components/ProjectBotMenu'
import { getBotStoreSnapshot } from '@/features/bots/model/botStore'
import { adoptedReference } from '@/features/bots/model/workbench'
import { AnnotationItemsContext, useAnnotationItems } from './hooks/modify-target/useAnnotationItems'
import { prepareSourceNotes } from './model/sourceNotes'
import { projectSpec, type PictureSpec } from './model/briefFormat'
import { stageAvailabilityOf } from './model/stageRecovery'
import type { ProjectPictureSpecPatch, ProjectPictureSpecSaveResult } from '@/features/project/hooks/useProjects'
import { useThreadMessages } from './hooks/rightpanel/useThreadMessages'
import { appliesToFilm, reviewCues } from './model/reviewCues'
import { crewReviewCues } from './model/crewReview'
import { useSkillFilms } from '@/features/workbench/hooks/stage/useSkillFilms'
import { liveStageMode } from '@/features/workbench/model/liveFallback'
import '@/features/workbench/styles/workbench-page-chrome.css'
import { getSessionDraft } from '@/features/chat/hooks/useDraftStore'
import { resumeLiveSeconds } from './model/playbackClock'
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { sourceRenderProgress, subscribeRenderProgress } from '@/api/sourceRender'
import { documentsStatus, subscribeDocuments } from '@/shared/local-documents/localDocuments'
import { studioHttpApi } from '@/api'
import { toast } from '@/shared/lib/toast'
import { ResourcePicker } from '@/features/workbench/components/ResourcePicker'
import { type ProjectSummary } from '@/features/project/model/projects'
import { DEFAULT_TIMELINE_FPS } from '@/features/workbench/model/timelineGroups'
import { useAgentTasks } from '@/features/creation/hooks/useAgentTasks'
import type { ProjectSceneState } from '@/api/taskClient'
import type { ModificationConstraints } from '@/api/studioApi'
import { workflowService } from '@/features/workflow/services/workflowService'
import { useProjectWorkflowBinding } from '@/features/workflow/hooks/useProjectWorkflowBinding'
import { matchesLedger } from './model/creatorSheet'
import { afterProductionBlock, resolveProduction } from '@/features/workflow/model/production'
import { ProductionStrip } from '@/features/workflow/components/ProductionStrip'
import type { WorkflowLaunch } from '@/features/workflow/Workflow'
import { getSkillWorkflow, type SkillWorkflowState } from '@/api/skillWorkflow'
import { skillRenderBlockReason } from '@/features/workbench/services/directorWorkflowDispatch'
import { type StageVisual } from '@/features/workbench/model/stageVisual'
import { versionBadgeLabel, versionSeriesOf, versionStanding } from '@/features/workbench/model/versionIdentity'
import { formatTenths } from '@/shared/lib/time'
import { type MonitorProblem } from '@/features/workbench/components/MonitorZones'
import type { ChatState } from '@/features/chat/hooks/useChat'
import { type SideTab } from '@/features/workbench/model/workbenchConsole'
import { BottomTray } from '@/features/workbench/components/BottomTray'
/* 场景编辑器按需加载：Remotion 播放器与媒体编码器只在进入编辑态时才下载解析（主包减约 0.9MB） */
import { LazySceneEditorWorkspace as SceneEditorWorkspace } from '@/features/scene-editor/LazySceneEditorWorkspace'
import { TopBarTools } from './components/topbar/TopBarTools'
import { TopBarElements } from './components/topbar/TopBarElements'
import { WorkbenchTopBar } from '@/features/workbench/components/WorkbenchTopBar'
import type { ViewId } from '@/shared/navigation/views'
import { WorkbenchPreviewCompare } from '@/features/workbench/components/WorkbenchPreviewCompare'
import { useSceneVersions } from '@/features/workbench/hooks/useSceneVersions'
import { useElementInspector } from '@/features/workbench/hooks/stage/useElementInspector'
import { useLivePreview } from '@/features/workbench/hooks/stage/useLivePreview'
import { usePreviewRender } from '@/features/workbench/hooks/stage/usePreviewRender'
import { useLiveAskAi } from '@/features/workbench/hooks/stage/useLiveAskAi'
import { useFrameCapture } from '@/features/workbench/hooks/stage/useFrameCapture'
import type { CompareDiscussMeta } from './components/WorkbenchPreviewCompare'
import type { SceneEditorHandle } from '@/features/scene-editor/SceneEditorWorkspace'
import type { DraftAttachment } from '@/features/chat/model/draft/draftTypes'
import { draftAttachmentToReference } from './model/draftReferences'
import { buildFrameCapture, rememberFrameCapture, toNormRegion, type FrameCapture } from '@/features/workbench/model/frameCapture'
import { isLocalTargetSnapshot } from '@/features/workbench/services/workbenchTargetEvaluator'
import { selectedComposeMode } from '@/features/chat/model/sendPlan'
import type { SessionsState } from '@/features/chat/hooks/useSessions'
import { useStageTimeRange } from '@/features/workbench/hooks/stage/useStageTimeRange'
import { type BackendCapabilityInfo } from '@/features/workbench/services/workbenchCapabilityEvaluator'
import '@/features/workbench/styles/workbench-timeline.css'
import '@/features/workbench/styles/workbench-review.css'
import '@/features/workbench/styles/workbench-desk.css'
import '@/features/workbench/styles/open-workbench.css'

import { INITIAL_FRAME, readCorrectionAttempt } from '@/features/workbench/model/workbenchSession'
import { useWorkbenchExport } from '@/features/workbench/hooks/stage/useWorkbenchExport'
import { useWorkbenchSubmit } from '@/features/workbench/hooks/submit/useWorkbenchSubmit'
import { useRealModify } from '@/features/workbench/hooks/submit/useRealModify'
import { useSceneRefresh } from '@/features/workbench/hooks/review/useSceneRefresh'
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
import { lazyView } from '@/shared/components/lazyView'
import { LoadingState } from '@/shared/components/fm/LoadingState'
import { Button } from '@/shared/ui/button'
import { useDraftText } from '@/features/workbench/hooks/session/useDraftText'
import { useBoundSession } from '@/features/workbench/hooks/session/useBoundSession'
import { PanelDivider } from '@/shared/components/PanelDivider'
import { useWorkbenchSplit } from '@/features/workbench/hooks/useWorkbenchSplit'
import { useSceneEditEntry } from '@/features/workbench/hooks/stage/useSceneEditEntry'
import { useProblemTracking } from '@/features/workbench/hooks/review/useProblemTracking'
import { selectComparablePair, useStageVisuals } from '@/features/workbench/hooks/stage/useStageVisuals'
import { useStageRail } from '@/features/workbench/hooks/stage/useStageRail'
import { useReviewContext } from '@/features/workbench/hooks/review/useReviewContext'
import { useWorkflowDecisions } from '@/features/workbench/hooks/review/useWorkflowDecisions'
import { StepBackDialog } from '@/features/workbench/components/StepBackDialog'
import { SourceRecoveryDialog } from '@/features/workbench/components/SourceRecoveryDialog'
import { isSourceRecoveryRequired } from '@/features/workbench/hooks/stage/useProjectRender'
import { stepBackTarget } from '@/features/workbench/model/stepBackVersion'
import { onProjectRendered } from '@/features/project/services/projectRenderEvents'

const WorkbenchConsole = lazyView('控制台', async () => (await import('./components/console/WorkbenchConsole')).WorkbenchConsole,
  <LoadingState variant="list" rows={3} label="正在打开控制台" />,
  ({ narrow, collapsed, onCollapse, editMode }, content) => (
    <div id="wb-console" className="open-workbench-conversation" data-collapsed={collapsed || undefined} inert={collapsed}
      role={narrow && !editMode ? 'dialog' : 'region'} aria-label="工作台控制台"
      onKeyDown={event => { if (narrow && !editMode && event.key === 'Escape') onCollapse() }}>
      {narrow && !editMode && <Button className="self-end" variant="ghost" size="sm" onClick={onCollapse}>收起控制台</Button>}
      {content}
    </div>
  ))

import type { HarnessSelection } from '@/features/harness/hooks/useHarnessSelection'

export interface WorkbenchHomeTransfer {
  projectId: string
  sessionId: string
  draft: string
  files: { file: File; kind: 'file' | 'image' | 'video'; purpose?: 'reference' }[]
  intent: 'create' | 'chat'
  engine?: HarnessSelection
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
  /** 更新当前项目画面规格（持久化到项目设置，不写入对话正文） */
  onUpdatePictureSpec?: (projectId: string, spec: ProjectPictureSpecPatch) => Promise<ProjectPictureSpecSaveResult>
  /** 打开全局设置（如引擎未就绪时引导配置） */
  onOpenSettings?: () => void
  onOpenBots?: (target: BotLaunch) => void
  /** 打开当前项目的工作流页面；给了就直达该项目的工作流（带 workflowId 时定位到那一份），不给则回到制作方式页 */
  onOpenWorkflow?: (target: WorkflowLaunch) => void
  /** 返回项目列表 */
  onBack: () => void
  /** 换一个项目（工作台里直接切，不用先回列表） */
  onSwitchProject: (id: string) => void
  /** 当前项目绑定的会话 id（由外层维护；为 null 表示当前项目尚无会话） */
  sessionId?: string | null
  /** 返回资源页时，允许明确保留当时的空会话位置。 */
  sessionPinned?: boolean
  /** 会话管理状态（与对话区共用，打通历史读取、新建与双向同步） */
  threads?: SessionsState
  /** 切换或新建当前会话时的通知回调 */
  onSelectSession?: (id: string) => void
  /** 待发送清单确认或查看草稿，普通进入工作台时沿用默认面板布局。 */
  pendingFocus?: { project: string; session: string | null } | null
  onPendingFocusConsumed?: () => void
  /** 从顶栏动态回到该项目下的原对话轮次。 */
  activityRound?: { projectId: string; sessionId: string; messageId: string } | null
  onActivityConsumed?: () => void
  /** 首页「开始」带过来的草稿与附件，进入对应项目工作台后自动发送一次 */
  homeTransfer?: WorkbenchHomeTransfer | null
  onHomeTransferConsumed?: () => void
}

/** 宽于 960px 时控制台在右侧与画面并排；不宽于它时改为右侧抽屉，默认收起。 */
const WIDE_PANEL_QUERY = '(min-width: 961px)'

// 仅传正文的菜单需要回查当前项目的采用记录。遇到同文异稿时不猜测用户选了哪份。
function adoptionForMenuText(projectId: string, text: string) {
  const { bots, runs, adoptions } = getBotStoreSnapshot()
  const matches = []
  for (const entry of adoptions) {
    const item = adoptedReference(projectId, entry, bots, runs, adoptions)
    if (!item) continue
    const heading = '【已采用 · ' + item.title
    if (text === heading + '】\n' + item.text) matches.push({ adoptionId: entry.id, mode: 'full' as const })
    if (item.voice && text === heading + ' · 仅口播】\n' + item.voice) matches.push({ adoptionId: entry.id, mode: 'voice' as const })
  }
  return matches.length === 1 ? matches[0] : undefined
}

/** 挂载初始化消费完就作废的深链参数（右栏页签 / 编辑态），避免切项目后把上一个项目的界面状态带过去 */
const ONE_SHOT_QUERY_KEYS = ['panel', 'edit']

/**
 * 去掉地址里的一次性 query 参数，其余 query 与 hash 原样保留；返回可直接交给 history.replaceState 的相对地址。
 * 一个都没去掉时返回 null（调用方不必动地址栏）。
 */
function stripOneShotQuery(href: string, keys: string[] = ONE_SHOT_QUERY_KEYS): string | null {
  try {
    const url = new URL(href)
    let changed = false
    for (const key of keys) {
      if (url.searchParams.has(key)) { url.searchParams.delete(key); changed = true }
    }
    return changed ? `${url.pathname}${url.search}${url.hash}` : null
  } catch {
    return null
  }
}

export function Workbench({ chat, tasks, onNavigate, projectId, projects, onUpdatePictureSpec, onOpenSettings, onOpenBots, onOpenWorkflow, onBack, onSwitchProject, sessionId: propSessionId, sessionPinned = false, threads, onSelectSession, pendingFocus, onPendingFocusConsumed, activityRound, onActivityConsumed, homeTransfer = null, onHomeTransferConsumed }: WorkbenchProps) {
  // 本机文档在首屏之后才可能就绪。同步完成时一起刷新关联画布和真实运行。
  const { epoch } = useSyncExternalStore(subscribeDocuments, documentsStatus, documentsStatus)
  const workflowsSnapshot = useMemo(() => {
    void epoch
    return workflowService.listWorkflows()
  }, [epoch])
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
  const [comparison, setComparisonState] = useState<[StageVisual, StageVisual] | null>(null)
  /* 打开对比时对齐到「用户指的那一帧」：把当时目标引用的时间与区域带过去，
     两侧才能对齐到同一位置、叠同一个框，才叫「在相同位置比较」（文档第 8 节）。 */
  const [comparisonAt, setComparisonAt] = useState<{ timeSeconds?: number; bbox?: { x: number; y: number; w: number; h: number } } | null>(null)
  const closeComparison = useCallback(() => {
    setComparisonState(null)
    setComparisonAt(null)
  }, [])
  const setComparison = useCallback<typeof setComparisonState>((next) => {
    if (next === null) closeComparison()
    else setComparisonState(next)
  }, [closeComparison])
  const [previewLocation, setPreviewLocation] = useState<{ visualId: string; timeSeconds?: number; bbox?: { x: number; y: number; w: number; h: number } } | null>(null)
  const capturedPreview = useRef<{ id: string; image: string; capture?: FrameCapture; sessionId?: string | null; targetEpoch?: number } | null>(null)
  /** 单调递增目标代际：切会话 / 切目标 / 清空目标均递增，作废过期截帧（#06）。 */
  const targetEpochRef = useRef(0)
  const bumpTargetEpoch = () => { targetEpochRef.current += 1; return targetEpochRef.current }
  const editorRef = useRef<SceneEditorHandle>(null)
  const adoptedRefs = useRef(new Map<string, Set<string>>())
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
  const [, setRegionMode] = useState(false)
  /* 框选矩形已由元素点选自己画；旧的取消/重置调用仍会写它，保留 setter 即可 */
  const [, setRegionRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  const regionStart = useRef<{ sx: number; sy: number; mx: number; my: number; pointerId: number } | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const previewMediaRef = useRef<HTMLVideoElement | HTMLImageElement | null>(null)
  const [previewTime, setPreviewTime] = useState(0)
  const [previewDuration, setPreviewDuration] = useState(0)
  const [pendingPlayback, setPendingPlayback] = useState<{ version: number; start: number } | null>(null)
  const [previewReady, setPreviewReady] = useState(false)
  /* 循环只在「有选区」时有意义：初始状态遵循设置里的「选区默认循环」预设。 */
  const [loopSpan, setLoopSpan] = useState(false)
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
  const [panelAnimating, setPanelAnimating] = useState(false)
  const panelAnimTimer = useRef<number | null>(null)
  useEffect(() => () => { if (panelAnimTimer.current !== null) window.clearTimeout(panelAnimTimer.current) }, [])
  const toggleConsole = (open: boolean) => {
    setPanelAnimating(true)
    if (panelAnimTimer.current !== null) window.clearTimeout(panelAnimTimer.current)
    panelAnimTimer.current = window.setTimeout(() => {
      panelAnimTimer.current = null
      setPanelAnimating(false)
    }, 210)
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
  /* 工作台所有轻量反馈统一走全站 toast 总线（纯响应居中上，带操作居右下，遵循 AGENTS.md §7） */
  const notice = ''
  const setNotice: React.Dispatch<React.SetStateAction<string>> = useCallback((value) => {
    const next = typeof value === 'function' ? value('') : value
    const text = next.trim()
    if (text) toast(text)
  }, [])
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
  const [realModifyErrorState, setRealModifyErrorState] = useState<{ sessionId: string | null; text: string }>({
    sessionId: propSessionId ?? null,
    text: '',
  })
  const realModifyError = realModifyErrorState.sessionId === boundSessionId ? realModifyErrorState.text : ''
  const setRealModifyError = useCallback((next: string | ((prev: string) => string)) => {
    setRealModifyErrorState((prev) => {
      const currentText = prev.sessionId === boundSessionId ? prev.text : ''
      const text = typeof next === 'function' ? next(currentText) : next
      return { sessionId: boundSessionId, text }
    })
  }, [boundSessionId])
  const [unsavedReplies, setUnsavedReplies] = useState<Array<{ userMessageId: string; reply: string; sessionId: string; requestId?: string }>>([])
  const [executionPhase, setExecutionPhase] = useState<string>('')

  const rangeVisual = useRef<string | null>(null)
  /* 问题收起态：只记展开了哪一条，默认全部收起。 */
  const [expandedProblemId, setExpandedProblemId] = useState<string | null>(null)
  const { updatePendingSubmission, projectRecords, projectTask, catalog, project, ensureBoundSession, currentSession, projectSessions } = useBoundSession({ boundSessionId, onSelectSession, pendingSubmissionRef, projectId, projects, propSessionId, sessionPinned, setBoundSessionId, tasks, threads })

  const { progressWorkflow } = useWorkflowDecisions({ projectId, workflowsSnapshot })
  const { setReferences, addScopedReferences, updateScopedReference, review, references, retryBackendCapability } = useReviewContext({ backendCapability, capabilityProbe, progressWorkflow, projectId, sessionId: boundSessionId, referencesEdited, setBackendCapability, setCapabilityProbe })

  const openReview = (tab: SideTab) => {
    if (previewMediaRef.current instanceof HTMLVideoElement) previewMediaRef.current.pause()
    selectSideTab(tab)
    setPanelOpen(true)
    setEditMode(false)
  }
  const { rereadRuns, projectWorkflows, stageLive, liveTask } = useStageRail({ editorExportTick, projectId, projectTask, remoteCreationBusy, setCurrentSceneState, setEditorPreviews, setRunsTick, sourceCreationBusy, tasks, workflowsSnapshot })
  /* 版本历史面板与审阅面板共用右栏位置。它不进 sideTab：
     那不是对话的子页签，而是一次「查看历史」的临时切换。 */
  /* 场景版本历史。回退成功后要把新的当前场景写回 currentSceneState，
     否则下一次提交仍带旧的 baseVersion，会被后端 409 拒绝 ——
     用户会以为回退把项目弄坏了。
     这条 hook 必须在 stage 之前：画面区要合并场景版本自带的视频，
     而那份列表就来自这里。 */
  const resetVisualRef = useRef<(() => void) | null>(null)
  const refreshWorktreeAfterRestoreRef = useRef<(() => void) | null>(null)
  const sceneVersions = useSceneVersions(projectId, (scene) => {
    setCurrentSceneState(scene)
    resetVisualRef.current?.()
    refreshWorktreeAfterRestoreRef.current?.()
    setRealModifyError('')
    rereadRuns()
  })

  /* 场景版本自带的视频：修改/创建任务真正提交过的那条片子。
     它与工作流产物是两条来源，但用户只关心「现在这条片子长什么样」，
     所以并进同一份画面列表；origin 标成 scene，让界面能说清它是哪来的。 */
  const { outline, runs, projectVersion, stage, stageLead, projectVersionLead, deliverableLead, stageDeliverable, projectVersionNumber, projectVersionVisual, sceneVisuals } = useStageVisuals({ currentSceneState, editorPreviews, projectId, projectWorkflows, referencesEdited, runsTick, sceneVersions, setReferences, stageLive, workflowsSnapshot })
  const comparisonExpired = !!comparison && !sceneVersions.loading && !sceneVersions.loadError
    && comparison.some(side => !stage.visuals.some(item => item.id === side.id))
  const activeComparison = comparisonExpired ? null : comparison
  const exitExpiredComparison = useEffectEvent(() => {
    closeComparison()
    setNotice('对比版本已失效，已退出对比。')
  })
  useEffect(() => {
    if (!comparisonExpired) return
    let active = true
    queueMicrotask(() => { if (active) exitExpiredComparison() })
    return () => { active = false }
  }, [comparisonExpired])
  const initialPanel = new URLSearchParams(window.location.search).get('panel')
  /* 右栏默认就是对话：场景详情、执行记录、修改设置是次级视图，按需打开。
     ?panel 仍可深链到指定视图。 */
  const [sideTab, setSideTab] = useState<SideTab>(
    new URLSearchParams(window.location.search).get('edit') === '1' ? 'edit' : initialPanel === 'sheet' || initialPanel === 'scene' || initialPanel === 'chat' || initialPanel === 'task' || initialPanel === 'edit' || initialPanel === 'settings' || initialPanel === 'versions' || initialPanel === 'review'
      ? initialPanel as SideTab
      : 'chat')
  /* ?panel / ?edit 只在这次挂载时生效：消费完就从地址栏抹掉（其余 query 与 hash 保留，不产生历史记录），
     否则切到别的项目时这些参数还在，会把上一个项目的右栏页签或编辑态带过去。 */
  useEffect(() => {
    const next = stripOneShotQuery(window.location.href)
    if (next !== null) window.history.replaceState(window.history.state, '', next)
  }, [])
  const { sessionDraft, appendWorkbenchDraftText, submissionEngine, resolvedEngine, setWorkbenchDraftText } = useDraftText({ boundSessionId, chat, projectId })
  const hasLocalTargetSnapshotRef = useRef(false)
  useLayoutEffect(() => {
    hasLocalTargetSnapshotRef.current = isLocalTargetSnapshot(sessionDraft.draft.targetSnapshot)
  }, [sessionDraft.draft.targetSnapshot])

  // 跨刷新与多轮可靠恢复待补存回复：以服务端任务记录为依据，合并本地未落盘项
  const { handleRetrySaveReply, handleRetrySaveAllReplies } = useUnsavedReplies({ boundSessionId, projectId, setNotice, setUnsavedReplies, threads, unsavedReplies })
  // 工作台全屏时隐藏主导航栏 hm-sidebar 并清除残留标记，退出时平滑恢复
  const { realRenderBusy, renderDisconnected, renderStartedAt, cancelProjectRender, cancellingRender, filmProject, setAgentReply, setAwaitingActive, setUsedResources, getRoundOutcome, setResourcePickerOpen, overlayGuides, toggleOverlayGuide, awaitingActive, submitProjectRender, usedResources, agentReply, filmRenderError, setFilmRenderError, resourcePickerOpen, recoveryRequired, setRecoveryRequired, markCurrentCreationRecovered } = useProjectRender({ boundSessionId, chat, editorExportTick, hasLocalTargetSnapshotRef, notice, immersive, projectId, realModifyBusy, referencesEdited, remoteCreationBusy, rereadRuns, restoredCreationAt, review, runsTick, sceneVersions, setCurrentSceneState, setNotice, setRealModifyError, setReferences, setRemoteCreationBusy, sourceOperation, tasks, threads })
  const [manualRecoveryOpen, setManualRecoveryOpen] = useState(false)
  const [dismissedRecoveryKey, setDismissedRecoveryKey] = useState<string | null>(null)
  const autoRecoveryKey = (recoveryRequired || isSourceRecoveryRequired(realModifyError))
    ? `${boundSessionId ?? ''}:${recoveryRequired ? '1' : '0'}:${realModifyError}`
    : null
  const sourceRecoveryOpen = manualRecoveryOpen || (autoRecoveryKey !== null && dismissedRecoveryKey !== autoRecoveryKey)
  const closeSourceRecovery = () => {
    setManualRecoveryOpen(false)
    if (autoRecoveryKey) setDismissedRecoveryKey(autoRecoveryKey)
  }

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
      if (!sourceOperation.current && !wrongSession && !supersededByNewerReply) {
        const errorMsg = creation.error || creation.reply || '上次创作任务执行失败'
        setRealModifyError(errorMsg)
        if (isSourceRecoveryRequired(errorMsg)) {
          setRecoveryRequired(true)
          setManualRecoveryOpen(true)
        }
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
        if (pendingSubmissionRef.current !== stored || (stored && stored.sessionId !== boundSessionId)) return
        applyVerifiedTask(creation, stored)
      } catch {
        /* 忽略网络核对异常 */
      }
    }
    void verifyPendingTask()
    return () => { alive = false }
  }, [projectId, boundSessionId])

  const { sceneFilmMeta, viewedPreview, viewedStanding, projectName, totalFrames, setSelectedVisual, setSelectedStageVisual, selectedVisual, monitorProblems } = useVisualSelection({ capturedPreview, catalog, outline, projectId, projectVersion, references, regionStart, sceneVersions, sessionDraft, setNotice, setPreviewDuration, setPreviewFailed, setPreviewLocation, setPreviewReady, setReferences, setRegionMode, setRegionRect, stage, stageLead, workflowsSnapshot })
  const comparablePair = useMemo<[StageVisual, StageVisual] | null>(
    () => selectComparablePair(sceneVisuals, viewedPreview),
    [sceneVisuals, viewedPreview],
  )
  useLayoutEffect(() => {
    resetVisualRef.current = () => {
      setSelectedVisual(null)
      setComparison(null)
    }
    return () => { resetVisualRef.current = null }
  }, [setSelectedVisual, setComparison])
  const [loadedMedia, setLoadedMedia] = useState<{
    visualId: string
    element: HTMLVideoElement | HTMLImageElement
  } | null>(null)
  /* 实时画面（Live-First）：只要工程源码就绪（即使尚无 v1 MP4）或看当前最新版本，都直接运行工程源码实时预览；
     历史版本、对比、编辑器模式仍放成片。 */
  const [liveMode, setLiveMode] = useState(true)
  const viewingLatestOrEmpty = !viewedPreview || !stageLead || viewedPreview.id === stageLead.id
  const hasLiveDraft = Boolean(filmProject?.ready) && viewingLatestOrEmpty && !comparison && !editMode
  const liveEligible = (hasLiveDraft || (viewedPreview?.media === 'video' && viewingLatestOrEmpty)) && !comparison && !editMode
  const live = useLivePreview({
    projectId,
    enabled: liveMode && liveEligible,
    trackWorktree: Boolean(filmProject?.ready || viewedPreview),
  })
  const { refreshWorktree } = live
  const draftDirty = live.worktree?.dirty ?? null
  // 改稿、出片及后台轮次结束时立即核对，避免沿用上一次的指纹。
  const operationRunning = realModifyBusy || realRenderBusy || remoteCreationBusy || sourceCreationBusy
  const previewRender = usePreviewRender({
    projectId,
    enabled: Boolean(filmProject?.ready) && viewingLatestOrEmpty && !comparison && !editMode && viewedStanding !== 'historical' && viewedStanding !== 'older_than_known',
    currentSourceHash: live.worktree?.sourceHash ?? null,
    draftDirty,
    hasRenderedFilm: Boolean(viewedPreview?.media === 'video' && viewedPreview.file),
    liveMode,
    onSwitchToFilmAndPlay: () => {
      setLiveMode(false)
      window.setTimeout(() => {
        const media = previewMediaRef.current
        if (!(media instanceof HTMLVideoElement)) return
        media.currentTime = 0
        setPreviewTime(0)
        void media.play().catch(() => {
          media.muted = true
          void media.play().catch(() => setNotice('已切到成片，点播放键查看。'))
        })
      }, 120)
    },
    onPauseLive: () => {
      if (live.active && live.meta) live.pause()
    },
    onNotice: setNotice,
    invalidationBusy: operationRunning,
  })
  const previewRenderVisual = useMemo<StageVisual | null>(() => {
    const v = previewRender.video
    if (!previewRender.active || !v) return null
    return {
      id: `preview-render:${v.sourceHash}`,
      origin: 'workflow',
      tier: 'animatic',
      tierLabel: '预渲染预览',
      name: '预渲染预览',
      media: 'video',
      file: v.url,
      runId: 'preview-render',
      artifactId: v.sourceHash,
      workflowId: 'preview-render',
      revision: 0,
      createdAt: '',
      artifactKind: 'animatic',
      stale: false,
    }
  }, [previewRender.active, previewRender.video])
  // 快速 MP4 只拥有本次播放的身份，不替代成片版本或批注基准。
  const timelinePreview = previewRenderVisual ?? viewedPreview
  const onMediaReady = (ready: boolean) => {
    const element = previewMediaRef.current
    setLoadedMedia(ready && timelinePreview && element ? { visualId: timelinePreview.id, element } : null)
    setPreviewReady(ready)
  }
  const availableMedia = previewReady && loadedMedia?.visualId === timelinePreview?.id ? loadedMedia?.element ?? null : null
  const mediaReady = Boolean(availableMedia)
  const resumeLive = useRef<{ projectId: string; seconds: number; hash: string } | null>(null)
  const exitPreviewRender = () => {
    const media = previewMediaRef.current
    if (media instanceof HTMLVideoElement && previewRender.video) {
      media.pause()
      resumeLive.current = { projectId, seconds: media.currentTime, hash: previewRender.video.sourceHash }
    }
    previewRender.exit()
    setLiveMode(true)
  }
  const refreshDraft = useEffectEvent(() => { void refreshWorktree().catch(() => undefined) })
  useEffect(() => {
    if (!operationRunning) refreshDraft()
  }, [operationRunning, runsTick])
  /* 技能工作流的步骤状态：只有项目确实绑定了可用的技能工作流（固定了接入说明版本）才读，
     普通项目不发这个请求。只读，不会触发步骤运行；随运行记录刷新与每轮制作结束重新读取。 */
  const projectBinding = useProjectWorkflowBinding(projectId)
  const delegated = useProjectTasks(projectId)
  const appliedTaskId = delegated.items.find(task => task.state === 'applied')?.taskId
  const [selectedLine, setSelectedLine] = useState<{ project: string; id: string }>()
  const chosenLine = selectedLine?.project === projectId ? selectedLine.id : undefined
  const workflowBinding = projectBinding.error || projectBinding.loading ? null : projectBinding.binding
  const activeLine = resolveProduction(workflowsSnapshot, projectId, workflowBinding?.workflowId, chosenLine)
  const requiredLine = resolveProduction(workflowsSnapshot, projectId, workflowBinding?.workflowId) ?? activeLine
  const skillWorkflowBound = Boolean(workflowBinding && (workflowBinding.available === false || workflowBinding.integrationRevision != null))
  // 刷新、同项目重新绑定或切换项目时，上一轮回执和错误均失效。
  const [skillWorkflowRead, setSkillWorkflowRead] = useState<{
    projectId: string; binding: typeof workflowBinding; runsTick: number; state: SkillWorkflowState | null
  } | null>(null)
  useEffect(() => {
    if (!skillWorkflowBound || operationRunning) return
    if (workflowBinding?.available === false) return
    let alive = true
    let timer: number | undefined
    const read = () => getSkillWorkflow(projectId)
      .then((state) => {
        if (!alive) return
        const ledger = matchesLedger(projectId, workflowBinding, state) ? state : null
        setSkillWorkflowRead({ projectId, binding: workflowBinding, runsTick, state: ledger })
        // 从画布返回时，后台步骤可能还在执行。只在台账仍有活动作业时串行跟读。
        if (ledger?.activeRequestId || ledger?.steps.some(step => step.status === 'running')) {
          timer = window.setTimeout(read, 3000)
        }
      })
      .catch(() => { if (alive) setSkillWorkflowRead({ projectId, binding: workflowBinding, runsTick, state: null }) })
    void read()
    return () => { alive = false; window.clearTimeout(timer) }
  }, [projectId, skillWorkflowBound, runsTick, operationRunning, workflowBinding, appliedTaskId])
  const read = skillWorkflowBound && skillWorkflowRead?.projectId === projectId
    && skillWorkflowRead.binding === workflowBinding && skillWorkflowRead.runsTick === runsTick ? skillWorkflowRead : null
  const skillWorkflow = read?.state ?? null
  const skillWorkflowUnavailableReason = projectBinding.error
    ? '无法确认项目工作流，请稍后重试'
    : workflowBinding?.available === false
      ? '技能工作流不可用：' + (workflowBinding.unavailableReason || '源技能已删除或停用')
      : read && !skillWorkflow ? '无法确认技能步骤状态，请打开工作流页刷新' : null
  const workflowLoading = projectBinding.loading || (skillWorkflowBound && !read && !skillWorkflowUnavailableReason)
  const renderBlockedReason = skillWorkflowUnavailableReason
    ?? (workflowLoading ? '正在核对项目工作流' : skillRenderBlockReason(skillWorkflow, workflowBinding))
    ?? afterProductionBlock(requiredLine, delegated.items, live.worktree ?? undefined)
    ?? afterProductionBlock(activeLine, delegated.items, live.worktree ?? undefined)
  useLayoutEffect(() => {
    refreshWorktreeAfterRestoreRef.current = () => { void refreshWorktree().catch(() => undefined) }
    return () => { refreshWorktreeAfterRestoreRef.current = null }
  }, [refreshWorktree])
  /* 实时画面跑起来就算「预览就绪」：引用当前帧、框选这类能力不该因为没挂成片视频而被禁用 */
  const liveFrameReady = !previewRenderVisual && liveMode && liveEligible && live.active && !!live.meta &&
    liveStageMode(live, viewedPreview?.media === 'video' && !!viewedPreview.file) === 'live'

  useLayoutEffect(() => {
    const pending = resumeLive.current
    if (!pending) return
    if (pending.projectId !== projectId || !liveMode || !liveEligible ||
        (live.worktree?.sourceHash && live.worktree.sourceHash !== pending.hash)) {
      resumeLive.current = null
      return
    }
    if (!liveFrameReady || !live.meta) return
    resumeLive.current = null
    live.seekSeconds(resumeLiveSeconds(pending.seconds, live.fps, live.meta.durationInFrames))
  }, [live, projectId, liveFrameReady, liveMode, liveEligible])

  const range = useStageTimeRange(liveFrameReady ? live.duration : previewDuration)
  const previousDraftKey = useRef(sessionDraft.key)
  useLayoutEffect(() => {
    const previous = previousDraftKey.current
    if (previous === sessionDraft.key) return
    previousDraftKey.current = sessionDraft.key
    if (previous === projectId + ':__draft__' && boundSessionId) {
      if (capturedPreview.current) capturedPreview.current.sessionId = boundSessionId
      const adopted = adoptedRefs.current.get(previous)
      if (adopted) adoptedRefs.current.set(sessionDraft.key, adopted)
      adoptedRefs.current.delete(previous)
      return
    }
    bumpTargetEpoch()
    range.reset()
    setLoopSpan(false)
    setPreviewLocation(null)
    closeComparison()
    capturedPreview.current = null
    setScope('project')
    setConstraints(old => ({ ...old, limitToSelection: false }))
  }, [sessionDraft.key, projectId, boundSessionId, range, closeComparison])
  useEffect(() => {
    if (!sessionDraft.draft.text.trim()) adoptedRefs.current.delete(sessionDraft.key)
  }, [sessionDraft.key, sessionDraft.draft.text])
  const { liveTimeline, setSequenceMovePending, directEditCapability, isHistoricalVersion, aiModifyTargetCapability, adjustPendingConfirm, spanModifyCapability, targetEvaluation, timelineFps, timelineManifest, referenceTimeline, trackClipCapability, manifestStatus, sequenceManifest, timelineOpsCapability } = useTimelineManifest({ timelinePreview, activeLive: liveFrameReady ? live : null, backendCapability, capturedPreview, documentsTick, previewDuration, previewFailed, previewReady: mediaReady || liveFrameReady, projectId, projectVersion, realModifyBusy, realRenderBusy, references, remoteCreationBusy, sceneFilmMeta, sessionDraft, viewedPreview, viewedStanding })
  /* 新版本可能在播放器已经 ready 后才进入视图；不依赖 onReady 事件的触发顺序。 */
  const { toggleProblem } = useProblemTracking({ capturedPreview, pendingPlayback, previewMediaRef, previewReady, projectId, range, rangeVisual, references, sessionDraft, setExpandedProblemId, setLoopSpan, setNotice, setPendingPlayback, setPreviewDuration, setPreviewLocation, setPreviewReady, setPreviewTime, setReferences, setSequenceMovePending, viewedPreview })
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
  const { openEdit, closeEdit, selectScene } = useSceneEditEntry({ outline, timelineFps: liveFrameReady ? live.meta?.fps : timelineFps, onSeekScene: seconds => handleSeekTime(seconds), directEditCapability, isHistoricalVersion, previewMediaRef, projectId, resumeFrameRef, sceneFilmMeta, setComparison, setDocumentsTick, setEditMode, setEditorDocumentId, setEditorNotice, setNotice, setPanelOpen: setPanelVisibility, setRegionMode, setRegionRect, setSelectedId, setSideTab, totalFrames, viewedPreview })
  const { previewSource, setTargetReference, currentProjectRef, defaultTarget, scopeFromReferences, clearTimeRange, effectiveTarget, openTaskRecords, scopeShort, selectTimeRange } = useTimeRangeTarget({ liveTimeline, setNotice, previewMediaRef, previewTime, previewDuration, project, projectId, projectVersion, range, references, referencesEdited, onTargetEpochBump: bumpTargetEpoch, timelineManifest, manifestStatus, sourceHash: sceneFilmMeta?.sourceHash ?? timelineManifest?.sourceHash ?? null, sessionDraft, setConstraints, setEditMode, setLoopSpan, setPreviewTime, setReferences, setRegionMode, setScope, setSideTab, setTaskReturnTab, sideTab, stageLead, viewedPreview })
  /** 切换右栏页签时退出 Remotion 编辑态，避免「参数 → 场景」后监看器仍停在编辑预览。 */
  const { focusFeedback, selectSideTab, removeReference, locateReference, toggleReferenceRole, clearReferences, saveCurrentFrame } = useTargetReferences({ onLocateScene: selectScene, aiModifyTargetCapability, backendCapability, capturedPreview, editMode, liveFrame: liveFrameReady ? { get seconds() { return live.clock.getTime() }, get frame() { return Math.round(live.clock.getTime() * live.fps) }, pause: live.pause, capture: live.capture } : null, previewMediaRef, previewSource, previewTime, project, projectVersion, range, references, referencesEdited, regionStart, resumeFrameRef, sessionDraft, setComparison, setEditMode, setFocusChatKey, setLoopSpan, setNotice, setPanelOpen, setPreviewLocation, setReferences, setRegionMode, setRegionRect, setSelectedId, setSelectedVisual, setSideTab, setTargetReference, stage, stageLead, viewedPreview })
  const removeReferenceWithEpoch = (id: string) => {
    if (references.some((ref) => ref.id === id && ref.role === 'target')) bumpTargetEpoch()
    removeReference(id)
  }
  const annotationItems = useAnnotationItems(sessionDraft, (next, targetChanged) => {
    bumpTargetEpoch()
    chat.setDraft(next.text)
    if (targetChanged) {
      const snapshot = next.targetSnapshot
      const ref = snapshot?.references?.find(item => item.role === 'target') as AgentReference | undefined
      referencesEdited.current = true
      capturedPreview.current = null
      setPreviewLocation(ref?.kind === 'preview' && ref.bbox && viewedPreview
        ? { visualId: viewedPreview.id, timeSeconds: ref.timeSeconds, bbox: ref.bbox } : null)
      setLoopSpan(false)
      if (snapshot?.rangeSpan) range.setSpan(snapshot.rangeSpan)
      else range.reset()
      setScope(snapshot ? 'selection' : 'project')
      setConstraints(old => ({ ...old, limitToSelection: !!snapshot }))
      setReferences(old => [...(ref ? [ref] : []), ...old.filter(item => item.role !== 'target')])
    }
    focusFeedback()
  }, (index, source) => {
    bumpTargetEpoch()
    if (narrow) setPanelOpen(false)
    setNotice(`重选第 ${index + 1} 条批注，请${source ? '在实时画面点选元素' : '框选画面或选择片段、时间段'}，按 Esc 取消。`)
  })
  const reselect = annotationItems.picking ? annotationItems.replace : undefined
  /* 引用当前帧 / 框选（R5-F2 + #06）：实时与成片都截当前播放头那一帧，带 sessionId 与单调 targetEpoch 守卫 */
  const frameCapture = useFrameCapture({
    projectId,
    liveTimeline, filmHash: sceneFilmMeta?.sourceHash ?? timelineManifest?.sourceHash,
    viewedPreview, previewMediaRef,
    live: liveFrameReady ? { fps: live.fps, get frame() { return Math.round(live.clock.getTime() * live.fps) }, pause: live.pause, capture: live.capture } : null,
    sessionId: boundSessionId,
    targetEpochRef,
    aiModifyTargetCapability, capturedPreview, sessionDraft, references, previewSource, projectVersion, stageLead,
    setTargetReference,
    setPreviewLocation, setNotice, focusFeedback,
  })
  /* 画面框选已并进元素点选（拖拽即框选）；这里只保留统一的 Esc 退出（对比、全屏） */
  useRegionSelect({ comparison, immersive, onExitImmersive: exitImmersive, setComparison, setComparisonAt })
  /* 制作中插话的排队规则：
     任务在跑时新发的不并行启动、不假装已干预 —— 先排队，当前任务结束（完成/失败）
     后按序启动；用户点了停止后，排队的先不动，等用户点「现在开始」或新发指令时
     再按序启动。请求在发送那一刻快照（引用与约束），排队期间改引用不影响已排的。
     排队意见的启动一律走真实创作提交；submit 由下面的 useWorkbenchSubmit 提供（它又依赖这里的队列状态），
     故用 ref 转发，避免两个 hook 互相等对方的结果。 */
  const queuedSubmitRef = useRef<(prompt: string) => Promise<boolean>>(async () => false)
  const { showPreview, buildRequest, holdQueue, isLiveTask, pendingSubmits, setHoldQueue, setPendingSubmits, cancelQueued } = useSubmitQueue({ chat, currentProjectRef, defaultTarget, progressWorkflow, projectId, references, scope, scopeFromReferences, selectedId, setBottomTab, setComparison, setEditMode, setPreviewLocation, setSelectedStageVisual, stageLead, tasks, busy: realModifyBusy || realRenderBusy || remoteCreationBusy || sourceCreationBusy, submit: (prompt) => queuedSubmitRef.current(prompt) })
  /* 出了新版本（顶栏「出片」或对话里的出片）：画面区回到「跟随最新」，退出对比，
     监视器据同一条广播从 0 自动播放新版本（R6-G1）。用户此前手选的旧版本不再挡住新片。 */
  const followLatest = useEffectEvent(() => { setComparison(null); setSelectedStageVisual(null); setLiveMode(false) })
  useEffect(() => onProjectRendered((event) => {
    if (event.projectId === projectId && typeof event.version === 'number') followLatest()
  }), [projectId])
  const skillFilms = useSkillFilms(projectId, `${runsTick}:${projectTask?.task.id ?? ''}:${projectTask?.task.status ?? ''}`)
  const { refreshCurrentScene } = useSceneRefresh({ projectId, sceneVersions, setCurrentSceneState, setNotice, tasks })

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
  const { submitRealModify, submitTimeSpan } = useRealModify({
    onDraftEdited: () => {
      setComparison(null)
      setSelectedStageVisual(null)
      setLiveMode(true)
    },
    buildRequest, capturedPreview, chat, constraints, correctionAttempt, currentSceneState, ensureBoundSession, filmProject, focusFeedback, pendingSubmissionRef, previewDuration, previewMediaRef, projectId, projectVersionLead, realModifyBusy, realRenderBusy, refreshCurrentScene, remoteCreationBusy, rereadRuns, review, sceneVersions, setAgentReply, setAwaitingActive, setBottomTab, setComparison, setCurrentSceneState, setExecutionPhase, setNotice, setPendingPlayback, setRealModifyBusy, setRealModifyError, setSelectedVisual, setSourceCreationBusy, setUnsavedReplies, setUsedResources, sourceOperation, submissionEngine, tasks, threads, updatePendingSubmission, viewedPreview })

  /**
   * 提交修改：优先真实后端，只有用户显式选择演示才走 Mock。
   *
   * <p>此前所有提交都进演示路径，界面看起来「能用」，实际什么都没改。
   * 现在默认打真实接口；演示入口保留为独立按钮，标注清楚。</p>
   */
  const { cancelTaskAndHold, handleConfirmWholeProject, startQueued, submit } = useWorkbenchSubmit({ ensureBoundSession, adjustPendingConfirm, aiModifyTargetCapability, boundSessionId, capturedPreview, chat, currentProjectRef, currentSession, engineBlockReason: resolvedEngine.blockReason, holdQueue, isLiveTask, onTargetEpochBump: bumpTargetEpoch, pendingSubmits, projectId, range, readOnlyPlan: resolvedEngine.readOnlyPlan, readOnlyPlanReason: resolvedEngine.readOnlyPlanReason, references, sessionDraft, setConstraints, setHoldQueue, setLoopSpan, setNotice, setPendingSubmits, setPreviewLocation, setRealModifyError, setReferences, setScope, spanModifyCapability, submissionEngine, submitRealModify, submitTimeSpan, targetEpochRef, targetEvaluation, tasks, threads })
  useEffect(() => { queuedSubmitRef.current = submit }, [submit])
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

  /* 点选与框选共用画面批注条。
     声明过的文字可以自己改（版本化写回），任何位置都可以交给 AI。 */
  const workbenchBusy = Boolean(liveTask) || realRenderBusy || realModifyBusy || remoteCreationBusy || sourceCreationBusy
  // 等本次批注和引用都进入同一次渲染后再走普通提交链，禁止沿用上一次的目标或发送无关草稿。
  const noteToSend = useRef<{ key: string; text: string; target: typeof sessionDraft.draft.targetSnapshot } | null>(null)
  const [noteSequence, signalNote] = useState(0)
  const requestNoteSend = (text: string) => {
    const draft = getSessionDraft(projectId, boundSessionId)
    noteToSend.current = { key: sessionDraft.key, text, target: draft.targetSnapshot }
    signalNote(value => value + 1)
  }
  const sendNote = useEffectEvent(() => {
    const directNote = noteToSend.current
    if (!directNote) return
    noteToSend.current = null
    if (directNote.key !== sessionDraft.key) return
    const draft = sessionDraft.draft
    if (workbenchBusy || !directNote.text || draft.text.trim() !== directNote.text || draft.attachments.length ||
      references.some(ref => ref.role !== 'target') || !directNote.target || directNote.target !== draft.targetSnapshot ||
      !isLocalTargetSnapshot(draft.targetSnapshot) || draft.targetSnapshot.intentAction !== 'modify') {
      setNotice('已加入待发，请核对输入框中的内容后发送。')
      return
    }
    void submit(directNote.text).catch(() => setNotice('未能发送批注，请在输入框中重试。'))
  })
  useEffect(() => { if (noteSequence) sendNote() }, [noteSequence])
  const inspector = useElementInspector({
    projectId, viewedPreview, sceneVersions, previewMediaRef, stageRef,
    mediaElement: liveFrameReady || previewRenderVisual ? null : availableMedia,
    fps: timelineFps || DEFAULT_TIMELINE_FPS,
    busy: workbenchBusy,
    worktreeDirty: Boolean(live.worktree?.dirty),
    setNotice,
    showLatest: () => { setSelectedVisual(null); setComparison(null) },
    annotation: {
      key: JSON.stringify([sessionDraft.key, annotationItems.selectionKey]),
      hasTarget: isLocalTargetSnapshot(sessionDraft.draft.targetSnapshot),
      canAppend: Boolean(sessionDraft.draft.targetSnapshot?.timelineNotes),
      canAppendSource: Boolean(live.worktree?.sourceTargetBatch && sessionDraft.draft.targetSnapshot?.sourceNotes),
      async add(target, text, current, append, sendNow) {
        if (!current()) return false
        if (!target.source) {
          const result = await frameCapture.referenceRegion(target.rect, {
            label: target.label, text, current, reselect, append: appendWorkbenchDraftText, combine: append, write: setWorkbenchDraftText,
          })
          if (result && sendNow && !reselect) requestNoteSend(text)
          return Boolean(result)
        }
        const source = target.source
        if (reselect) {
          reselect(text, { source })
          return true
        }
        const notes = prepareSourceNotes(sessionDraft.draft, source, text, append)
        const label = notes && notes.snapshot.entries.length > 1 ? `${notes.snapshot.entries.length} 处元素批注` : target.label
        clearTimeRange()
        capturedPreview.current = null
        setPreviewLocation(null)
        setReferences(old => old.filter(ref => ref.role !== 'target'))
        setScope('selection')
        setConstraints(old => ({ ...old, limitToSelection: true }))
        sessionDraft.updateDraft({
          intentAction: 'modify', continuationScopeMode: null,
          targetSnapshot: {
            scope: 'selection', version: source.baseVersion, versionSeries: 'scene', versionConfirmed: true,
            pinned: true, intentAction: 'modify', label, annotation: { label, source },
            ...(notes ? { sourceNotes: notes.snapshot } : {}),
            references: references.filter(ref => ref.role !== 'target'),
          },
        })
        if (notes?.text !== undefined) setWorkbenchDraftText(notes.text)
        else if (text) appendWorkbenchDraftText(text)
        if (sendNow) requestNoteSend(text)
        focusFeedback()
        return true
      },
    },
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
  const draftBusy = workbenchBusy || live.commit.pending || Boolean(live.worktree?.operationBusy)
  const percent = useSyncExternalStore(subscribeRenderProgress, () => sourceRenderProgress(projectId))
  const [preflightProject, setPreflightProject] = useState<string>()
  const [reviewDialog, setReviewDialog] = useState<{ project: string; taskId: string }>()
  const reviewTask = reviewDialog?.project === projectId ? latestTask(delegated.items, reviewDialog.taskId) : null
  const [checkingReview, setCheckingReview] = useState(false)
  const confirmReview = async () => {
    if (!reviewTask || checkingReview) return
    setCheckingReview(true)
    try {
      const current = await readWorktreeState(projectId)
      if (current.version !== reviewTask.baseVersion || current.sourceHash !== (reviewTask.afterHash ?? reviewTask.sourceHash)) {
        setReviewDialog(undefined)
        setNotice('审片后工作稿已变化，请重新审片。')
        return
      }
      const blocked = renderBlockedReason ?? afterProductionBlock(requiredLine, delegated.items, current) ?? afterProductionBlock(activeLine, delegated.items, current)
      if (blocked) { setNotice(blocked); return }
      setReviewDialog(undefined)
      await submitProjectRender()
    } catch { setNotice('无法核对工作稿，请稍后重试。') }
    finally { setCheckingReview(false) }
  }
  const renderWithReview = async (resumeOnly = false) => {
    if (!resumeOnly && renderBlockedReason) { setNotice(renderBlockedReason); return false }
    if (!resumeOnly && [requiredLine, activeLine].some(line => line?.production?.stations.some(item => item.side === 'after'))) {
      const current = await readWorktreeState(projectId).catch(() => undefined)
      const blocked = afterProductionBlock(requiredLine, delegated.items, current) ?? afterProductionBlock(activeLine, delegated.items, current)
      if (blocked) { setNotice(blocked); return false }
    }
    if (resumeOnly || preflightProject !== projectId) return submitProjectRender(resumeOnly)
    try {
      const task = await delegated.dispatch({ botId: 'review', selection: { beforeRender: true } })
      setReviewDialog({ project: projectId, taskId: task.taskId })
    } catch { setNotice('审片委托未送达，请检查本机服务。') }
    return false
  }
  const delivery = liveFrameReady || filmProject?.ready || realRenderBusy || renderDisconnected
    ? {
        dirty: draftDirty,
        busy: draftBusy,
        rendering: realRenderBusy,
        renderLabel: percent == null ? undefined : percent === 100 ? '正在保存成片' : `正在出片 ${percent}%`,
        reconnect: renderDisconnected,
        readFailed: live.worktreeFailed,
        version: live.worktree?.version,
        renderBlockedReason,
        onRefresh: () => void refreshWorktree().catch(() => setNotice('工作稿状态读取失败，请检查本机服务')),
        onRender: () => void renderWithReview(renderDisconnected),
      }
    : null
  /* 回到上一版：与版本面板同一个 restore（scene/versions/{v}/restore）。打开确认时把目标定住，
     确认期间版本列表刷新也不会悄悄换成另一版。 */
  const stepBack = stepBackTarget(sceneVersions.versions, currentSceneState?.initialized ? currentSceneState.version : null,
    { loading: sceneVersions.loading, loadError: sceneVersions.loadError, restoring: sceneVersions.restoring, busy: workbenchBusy })
  const [stepBackPending, setStepBackPending] = useState<{ target: number; current: number } | null>(null)

  // 回复中的区间只关联已确认的当前成片，切换历史版本时保留行内时间码。
  const filmReady = !previewRenderVisual && !liveFrameReady && mediaReady && !previewFailed && viewedPreview?.media === 'video'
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
  const handleSavePictureSpec = useCallback(async (spec: PictureSpec | null) => {
    if (!onUpdatePictureSpec) throw new Error('画面规格保存服务不可用。')
    const patch: ProjectPictureSpecPatch = spec
      ? { width: spec.width, height: spec.height, fps: spec.fps, targetDurationMs: spec.targetDurationMs || null }
      : { width: null, height: null, fps: null, targetDurationMs: null }
    const result = await onUpdatePictureSpec(projectId, patch)
    return result.savedOnServer
  }, [onUpdatePictureSpec, projectId])
  const crew: Crew = { ...delegated, preflight: preflightProject === projectId,
    setPreflight: enabled => setPreflightProject(enabled ? projectId : undefined), seek: handleSeekTime, append: appendWorkbenchDraftText,
    dispatch: (input, key) => delegated.dispatch({ harness: submissionEngine?.harness, model: submissionEngine?.model, ...input }, key) }
  const lastAdoption = delegated.items.find(task => task.state === 'applied')?.taskId
  const observed = useRef<{ project: string; task?: string } | null>(null)
  const updateAfterAdoption = useEffectEvent(() => {
    void refreshWorktree().catch(() => setNotice('已采用，请刷新工作稿'))
    live.reconnect()
    void refreshCurrentScene('bot-applied')
  })
  useEffect(() => {
    if (!delegated.roster) return
    const prev = observed.current
    observed.current = { project: projectId, task: lastAdoption }
    if (prev?.project === projectId && lastAdoption && prev.task !== lastAdoption) updateAfterAdoption()
  }, [projectId, lastAdoption, delegated.roster])
  const reviewHash = liveFrameReady ? live.worktree?.sourceHash : currentFilm ? sceneFilmMeta?.sourceHash : undefined
  const activeReview = reviewHash && delegated.items.find(t => t.role === 'review' && t.frames?.length && (t.afterHash ?? t.candidateHash ?? t.sourceHash) === reviewHash)
  const reviewPins = activeReview ? crewReviewCues(activeReview) : []
  const cueRevision = currentFilm ? viewedPreview?.revision : undefined
  const cues = useMemo(() => cueRevision == null ? [] : reviewCues(messages, projectId, cueRevision, previewDuration),
    [messages, projectId, cueRevision, previewDuration])
  const showReplyFilm = cueRevision != null && appliesToFilm(messages.findLast(m => m.role === 'user'), projectId, cueRevision)
  const [pendingReveal, setPendingReveal] = useState<{ projectId: string; messageId: string; sessionId: string } | null>(null)
  const activePendingReveal = pendingReveal && pendingReveal.projectId === projectId ? pendingReveal : null
  useEffect(() => {
    if (!activePendingReveal || boundSessionId !== activePendingReveal.sessionId || currentSession?.id !== activePendingReveal.sessionId || !panelOpen) return
    let nextFrame = 0
    const frame = requestAnimationFrame(() => {
      if (currentSession.messagesError) {
        setNotice('原对话加载失败，暂时无法定位该轮消息。')
        setPendingReveal((current) => current?.messageId === activePendingReveal.messageId && current.sessionId === activePendingReveal.sessionId ? null : current)
        return
      }
      nextFrame = requestAnimationFrame(() => {
        const target = layoutRef.current?.querySelector<HTMLElement>(`[data-round-id="${CSS.escape(activePendingReveal.messageId)}"]`)
        if (!target) return
        target.scrollIntoView({ block: 'center', behavior: 'instant' })
        target.focus({ preventScroll: true })
        if (!prefersReducedMotion()) {
          target.querySelector('.cm-user')?.animate([{ outline: '2px solid var(--acc)' }, { outline: '2px solid transparent' }], 1350)
        }
        setPendingReveal((current) => current?.messageId === activePendingReveal.messageId && current.sessionId === activePendingReveal.sessionId ? null : current)
      })
    })
    return () => {
      cancelAnimationFrame(frame)
      cancelAnimationFrame(nextFrame)
    }
  }, [activePendingReveal, boundSessionId, currentSession?.id, currentSession?.messages, currentSession?.messagesError, layoutRef, panelOpen, setNotice])
  const revealRound = (messageId: string, targetSessionId?: string | null) => {
    const sessionId = targetSessionId || boundSessionId
    if (sessionId) setPendingReveal({ projectId, messageId, sessionId })
    if (targetSessionId && targetSessionId !== boundSessionId) {
      setBoundSessionId(targetSessionId)
      onSelectSession?.(targetSessionId)
    }
    setPanelOpen(true)
    selectSideTab('chat')
  }

  const revealPending = useEffectEvent(() => {
    focusFeedback()
    onPendingFocusConsumed?.()
  })
  useEffect(() => {
    if (!pendingFocus || pendingFocus.project !== projectId || pendingFocus.session !== boundSessionId) return
    const frame = requestAnimationFrame(revealPending)
    return () => cancelAnimationFrame(frame)
  }, [pendingFocus, projectId, boundSessionId])

  const revealActivity = useEffectEvent((target: NonNullable<WorkbenchProps['activityRound']>) => {
    revealRound(target.messageId, target.sessionId)
    onActivityConsumed?.()
  })
  useEffect(() => {
    if (!activityRound || activityRound.projectId !== projectId) return
    // 等工作台挂载并完成窄窗面板初始化，再展开目标轮次。
    const frame = requestAnimationFrame(() => revealActivity(activityRound))
    return () => cancelAnimationFrame(frame)
  }, [activityRound, projectId])

  const stageAvailability = useMemo(() => stageAvailabilityOf({
    backendStatus: backendCapability.status,
    backendError: backendCapability.error,
    versionsLoadError: sceneVersions.loadError,
    messagesError: currentSession?.messagesError,
  }), [backendCapability.status, backendCapability.error, sceneVersions.loadError, currentSession?.messagesError])

  const retryStageAvailability = useCallback(() => {
    retryBackendCapability()
    void sceneVersions.refresh()
    if (boundSessionId && threads) void threads.loadMessages(boundSessionId, { force: true })
  }, [retryBackendCapability, sceneVersions, boundSessionId, threads])

  const answerPendingQuestion = () => {
    setPanelOpen(true)
    selectSideTab('chat')
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const form = layoutRef.current?.querySelector<HTMLElement>('[data-question-form-interactive="true"]')
      if (form) {
        form.scrollIntoView({ block: 'center', behavior: scrollBehavior() })
        const firstControl = form.querySelector<HTMLElement>('button, input, textarea, [tabindex="0"]')
        ;(firstControl ?? form).focus({ preventScroll: true })
      } else {
        focusFeedback()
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
    <CrewContext value={crew}>
    <Dialog open={reviewDialog?.project === projectId} onOpenChange={open => { if (!open) setReviewDialog(undefined) }}>
      <DialogContent>
        <DialogTitle>出片前审片</DialogTitle>
        <DialogDescription>白白会检查渲染入口、抽样画面和已有字幕。确认后才开始出片。</DialogDescription>
        {reviewTask ? <CrewCard key={reviewTask.taskId} task={reviewTask} crew={crew} /> : <p>{delegated.error || '正在读取审片任务…'}</p>}
        {reviewTask && ['unchanged', 'applied'].includes(reviewTask.state) && <Button
          disabled={!!delegated.error || draftBusy || checkingReview}
          onClick={() => void confirmReview()}>确认出片</Button>}
      </DialogContent>
    </Dialog>
    <AnnotationItemsContext value={annotationItems}>
    <div className="wb-a2 wb-studio flex h-full min-h-0 flex-col" data-editor={editMode}>

      {/* ═══ 基岛：顶栏。只有用户显式进入沉浸全屏才隐藏；控制台收起（含窄窗自动收起）时仍在，
           窄窗下它右侧的「控制台」按钮就是找回对话抽屉的入口。 ═════════ */}
      {!immersive && editMode && projectBar}

      {/* ═══ 三栏（paba .fw 网格）══════════════════════════════ */}
      <div ref={layoutRef} className="fw relative open-workbench-layout" data-panel={panelOpen ? 'open' : 'closed'} data-panel-animating={panelAnimating || undefined} data-editor={editMode} data-narrow={narrow || undefined} data-resizing={split.dragging || undefined}
           style={{ '--open-chat-width': `${split.width}px` } as React.CSSProperties}>
        {!panelOpen && !immersive && !narrow && !editMode && (
          <ConsoleRail sideTab={sideTab} onOpen={(tab) => {
            if (tab) selectSideTab(tab)
            toggleConsole(true)
          }} />
        )}
        {(panelOpen || (!narrow && !immersive && !editMode)) && <WorkbenchConsole
            collapsed={!panelOpen}
            narrow={narrow}
            onCollapse={() => toggleConsole(false)}
            messages={messages}
            onRevealRound={revealRound}
            currentFilm={showReplyFilm ? currentFilm : undefined}
            frameAction={canReferenceFrame
              ? { media: liveFrameReady ? null : availableMedia, version: filmReady && viewedPreview ? versionBadgeLabel(viewedPreview) : undefined, busy: frameCapture.busy, capture: () => void frameCapture.referenceFrame() } : undefined}
            draftRender={delivery}
            dirtyDraft={draftDirty}
            onRequestRestore={(ver) => {
              sceneVersions.clearFailure()
              setStepBackPending({ target: ver, current: currentSceneState?.version ?? projectVersionNumber ?? 0 })
            }}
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
            onOpenSettings={onOpenSettings}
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
            projectRuns={runs}
            workflow={{ binding: workflowBinding, ledger: skillWorkflow, error: skillWorkflowUnavailableReason,
              loading: workflowLoading, refresh: projectBinding.refresh }}
            onOpenWorkflow={onOpenWorkflow}
            range={range}
            realModifyBusy={realModifyBusy}
            realModifyError={realModifyError}
            realRenderBusy={realRenderBusy}
            renderStartedAt={renderStartedAt}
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
            onLeaveEdit={next => editorRef.current?.requestLeave(() => {
              selectSideTab(next)
              setPanelOpen(true)
            })}
            setLoopSpan={setLoopSpan}
            setNotice={setNotice}
            setRealModifyError={setRealModifyError}
            setReferences={setReferences}
            setResourcePickerOpen={setResourcePickerOpen}
            setScope={setScope}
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
            onSourceReverted={() => { void refreshWorktree().catch(() => undefined); live.reconnect(); void refreshCurrentScene('source-reverted') }}
            threads={threads}
            toggleReferenceRole={toggleReferenceRole}
            unsavedReplies={unsavedReplies}
            viewedPreview={viewedPreview}
          />}
        {panelOpen && !narrow && !editMode && !immersive && (
          <PanelDivider className="open-workbench-resize" label="调整对话区宽度" controls="wb-console" side="right"
            width={split.width} min={split.min} max={split.max}
            onPreview={split.setPreview} onCommit={split.setPreferred} onReset={split.reset} />
        )}

        {editMode ? <SceneEditorWorkspace key={projectId} leaveRef={editorRef} projectId={projectId} initialSceneId={selectedId} initialDocumentId={editorDocumentId} initialNotice={editorNotice} onClose={closeEdit} onRendered={() => { setSelectedVisual(null); setComparison(null); setEditorExportTick((n) => n + 1); /* 新试片产生了新的快照指纹，判定要重算 */ setDocumentsTick((n) => n + 1) }}/> : <>
        {/* 中栏：全局固定顶栏 + 下方内容区（监看器 / 创作要求 / 任务详情） */}
        <main className="fw-canvas flex flex-col min-h-0 overflow-hidden" inert={narrow && panelOpen}>
          <WorkbenchTopBar
            stageTools={!comparison && !previewRenderVisual && (viewedPreview || liveFrameReady) ? (
              <TopBarTools
                capturing={frameCapture.busy}
                onSaveFrame={saveCurrentFrame}
                onSaveLiveFrame={liveFrameReady ? saveCurrentFrame : undefined}
                overlayGuides={overlayGuides}
                onToggleOverlayGuide={toggleOverlayGuide}
                immersive={immersive}
                onToggleImmersive={toggleImmersive}
                hasTransport={viewedPreview?.media === 'video' || liveFrameReady}
                liveFrame={liveFrameReady}
                previewReady={previewReady || liveFrameReady}
              >
                {!(liveMode && liveEligible) && viewedPreview && <TopBarElements inspector={inspector} fps={timelineFps || DEFAULT_TIMELINE_FPS} />}
              </TopBarTools>
            ) : null}
            projectSlot={immersive ? undefined : projectBar}
            botSlot={!immersive && onOpenBots && (
              <ProjectBotMenu key={projectId} projectId={projectId} projectName={project.name} onOpen={onOpenBots}
                onReference={(text, recordId?: string, referenceMode?: 'full' | 'voice') => {
                  const { adoptionId, mode } = recordId
                    ? { adoptionId: recordId, mode: referenceMode ?? 'full' }
                    : adoptionForMenuText(projectId, text) ?? {}
                  const ids = adoptedRefs.current.get(sessionDraft.key) ?? new Set<string>()
                  const key = JSON.stringify([adoptionId, mode])
                  if (!adoptionId || !ids.has(key)) {
                    if (adoptionId) {
                      ids.add(key)
                      adoptedRefs.current.set(sessionDraft.key, ids)
                    }
                    appendWorkbenchDraftText(text)
                    toast('已将采用稿放入当前对话草稿，确认后发送')
                  } else toast('这份内容已在当前草稿中')
                  focusFeedback()
                }} />
            )}
            onShowConsole={immersive || panelOpen || !narrow ? undefined : () => toggleConsole(true)}
            onOpenSourceRecovery={() => setManualRecoveryOpen(true)}
            sourceRecoveryRequired={recoveryRequired}
            viewedPreview={viewedPreview}
            projectVersionNumber={projectVersionNumber}
            projectVersionAuthoritative={projectVersion.authoritative}
            projectVersionVisual={projectVersionVisual}
            /* 「最新 vN」与导出目标都只认可交付整片：
               编辑器试片也带 revision（第几次导出），混进来会报出错误的版本号。 */
            deliverableLead={deliverableLead}
            availableVisuals={sceneVisuals.length > 0 ? sceneVisuals : stage.visuals}
            liveFrame={liveFrameReady}
            liveSpec={liveFrameReady && live.meta ? { width: live.meta.width, height: live.meta.height, fps: live.fps } : undefined}
            comparison={activeComparison}
            comparablePair={comparablePair}
            live={{ on: liveMode && liveEligible, available: liveEligible && !previewRenderVisual, status: live.status, message: live.message, onChange: (enabled) => {
              if (enabled && liveMode && live.status === 'unavailable') live.reconnect()
              setLiveMode(enabled)
            } }}
            onStartCompare={() => {
              if (!comparablePair) return
              if (previewMediaRef.current instanceof HTMLVideoElement) previewMediaRef.current.pause()
              setEditMode(false)
              setComparison([comparablePair[0], comparablePair[1]])
              /* 两路停在当前播放头（R5-F2）：原来传 null，对比总从 0 秒开始。
                 仅当当前局部目标确实属于左侧基准版本、且时间与当前播放头接近时才带入原框，避免把最新版或其它时刻的框套到基准画面。 */
              const currentAt = liveFrameReady ? live.clock.getTime() : previewMediaRef.current instanceof HTMLVideoElement ? previewMediaRef.current.currentTime : previewTime
              const baseline = comparablePair[0]
              const targetOnBaseline = effectiveTarget.kind === 'preview'
                ? Boolean(effectiveTarget.bbox)
                  && (effectiveTarget.source?.visualId === baseline.id
                    || (!effectiveTarget.source?.visualId && !liveFrameReady && viewedPreview?.id === baseline.id))
                  && (typeof effectiveTarget.timeSeconds !== 'number' || Math.abs(effectiveTarget.timeSeconds - currentAt) <= 0.35)
                : effectiveTarget.kind === 'region' && !liveFrameReady && viewedPreview?.id === baseline.id
              const bbox = targetOnBaseline && (effectiveTarget.kind === 'preview' || effectiveTarget.kind === 'region')
                ? effectiveTarget.bbox
                : undefined
              if (bbox) setComparisonAt({ timeSeconds: currentAt, bbox })
              else setComparisonAt({ timeSeconds: currentAt })
              setTrayOpen(false)
            }}
            onCloseCompare={closeComparison}
            onSelectVisual={(visual) => showPreview(visual)}
            onOpenVersionHistory={() => openReview('versions')}
            canExport={Boolean(stageDeliverable)}
            exporting={exporting}
            onExport={() => void exportDeliverable()}
            exportTarget={exportTarget}
            timelineFps={timelineFps || DEFAULT_TIMELINE_FPS}
            mediaElement={availableMedia}
            /* 运行中状态改到画面外顶边一行（WorkbenchMonitor 的状态行），顶栏不再放任务菜单 */
            /* 与原来画面角上的判定同源：工作稿状态优先，读不到时看本次预览写回过几处 */
            skillFilms={skillFilms.candidates.length > 0 ? {
              items: skillFilms.candidates,
              busy: skillFilms.busy,
              onRegister: (path) => {
                void (async () => {
                  let version = currentSceneState?.projectId === projectId && currentSceneState.initialized
                    ? currentSceneState.version : undefined
                  if (version === undefined || version === null) {
                    try {
                      const authoritative = await tasks.currentScene(projectId)
                      if (!authoritative.scene) throw new Error('无法读取当前场景版本')
                      setCurrentSceneState(authoritative.scene)
                      version = authoritative.scene.version
                    } catch {
                      setNotice('暂时无法读取当前版本，请刷新工作台后重试登记。')
                      return null
                    }
                  }
                  return skillFilms.register(path, version)
                })()
                  .then((result) => { if (!result) return; setNotice(`已把 ${path} 登记为 v${result.version}`); void sceneVersions.refresh(true); void refreshCurrentScene(`已把 ${path} 登记为 v${result.version}`) })
                  .catch((error: unknown) => setNotice(`没能登记成片：${error instanceof Error ? error.message : String(error)}`))
              },
            } : null}
            draft={delivery}
            filmProject={filmProject}
            onResetLayout={() => {
              split.reset()
              setPanelOpen(true)
              try {
                localStorage.removeItem('fm-tl-height:' + projectId)
                localStorage.removeItem('fm-tl-groups:' + projectId)
              } catch { /* 仍重置当前界面 */ }
              window.dispatchEvent(new Event('fm-reset-timeline'))
            }}
            sceneEdit={{ allowed: directEditCapability.allowed, reason: directEditCapability.reason, onOpen: openEdit,
              onOpenEditor: () => {
                if (previewMediaRef.current instanceof HTMLVideoElement) previewMediaRef.current.pause()
                closeComparison()
                setEditorDocumentId(null)
                setEditorNotice('')
                setPanelOpen(true)
                setEditMode(true)
                setSideTab('edit')
              },
            }}
            stepBack={{
              allowed: stepBack.ok,
              reason: stepBack.ok ? undefined : stepBack.reason,
              label: stepBack.ok ? `回到上一版（v${stepBack.target}）` : '回到上一版',
              onOpen: () => { if (!stepBack.ok) return; sceneVersions.clearFailure(); setStepBackPending({ target: stepBack.target, current: stepBack.current }) },
            }}
            onOpenWorkflowPage={onOpenWorkflow ? () => onOpenWorkflow({ projectId }) : () => onNavigate('methods')}
          />

          {!immersive && onOpenWorkflow && <ProductionStrip key={projectId} projectId={projectId} workflows={workflowsSnapshot} bindingId={workflowBinding?.workflowId}
            chosen={chosenLine} onChoose={id => setSelectedLine({ project: projectId, id })}
            ledger={skillWorkflow} tasks={delegated.items} onOpen={onOpenWorkflow} revision={runsTick} busy={operationRunning}
            version={projectVersion.authoritative && stageDeliverable ? projectVersionNumber ?? 0 : 0} />}
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden relative">
            {/* 画面区只有监视器：项目要求是居中悬浮弹窗（BriefDrawer），「记录」页签不再替换画面（R6-G1 删 TaskDetailWorkspace） */}
              <>

          {activeComparison ? <WorkbenchPreviewCompare key={`${activeComparison[0].id}:${activeComparison[1].id}:${comparisonAt?.timeSeconds ?? 'x'}:${comparisonAt?.bbox ? `${comparisonAt.bbox.x},${comparisonAt.bbox.y},${comparisonAt.bbox.w},${comparisonAt.bbox.h}` : 'n'}`} left={activeComparison[0]} right={activeComparison[1]} initialTime={comparisonAt?.timeSeconds} bbox={comparisonAt?.bbox ?? null} focused={immersive} onFocus={toggleImmersive} onClose={closeComparison} onDiscuss={(visual, seconds, image, regionOrMeta?: CompareDiscussMeta | NonNullable<Extract<AgentReference, { kind: 'preview' }>['bbox']> | null, meta?: CompareDiscussMeta) => {
            const info = regionOrMeta && 'width' in regionOrMeta ? regionOrMeta : meta
            const region = regionOrMeta && 'w' in regionOrMeta ? regionOrMeta : undefined
            const capture = info?.capture ?? (info && buildFrameCapture({
              source: 'film', seconds: seconds ?? 0, image, rect: region, frameWidth: info.width, frameHeight: info.height,
            }))
            if (!capture) { setNotice('未取得画面尺寸，请重新引用。'); return }
            const { image: previewImage, ...captureMeta } = capture
            const timeSeconds = capture.atMs / 1000
            const bbox = capture.region ? toNormRegion(capture.region, capture.frameWidth, capture.frameHeight) : region
            const id = `preview:${visual.id}:film:${capture.atMs}:${bbox ? JSON.stringify(bbox) : ''}`
            const label = versionBadgeLabel(visual) + (seconds !== undefined ? ' · ' + formatTenths(seconds) : '') + (bbox ? ' · 框选区域' : '')
            const targetRef: AgentReference = { id, role: 'target', kind: 'preview', source: previewSource(visual), timeSeconds, bbox, label }
            closeComparison()
            setLiveMode(false)
            showPreview(visual)
            // setTargetReference 同步执行 bumpTargetEpoch()，写入时取切换后的代际。
            setTargetReference(targetRef)
            const identity = { sessionId: boundSessionId, targetEpoch: targetEpochRef.current }
            capturedPreview.current = { id, image: previewImage, capture, ...identity }
            rememberFrameCapture(id, capture)
            setPreviewLocation({ visualId: visual.id, timeSeconds, bbox })
            const targetSnapshot = {
              ...identity,
              version: visual.revision ?? stageLead?.revision ?? null,
              versionSeries: versionSeriesOf(visual), versionConfirmed: projectVersion.authoritative,
              scope: bbox ? 'selection' as const : 'scene' as const, rangeSpan: null,
              bbox: bbox ? [bbox.x, bbox.y, bbox.w, bbox.h] as [number, number, number, number] : null,
              label, previewImage, pinned: true,
              references: [{ ...targetRef, capture: captureMeta }, ...references.filter(r => r.role !== 'target')],
              intentAction: sessionDraft.draft.targetSnapshot?.intentAction ?? sessionDraft.draft.intentAction ?? 'modify' as const,
            }
            sessionDraft.updateDraft({ targetSnapshot })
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
          }}/> : (
            <WorkbenchMonitor
              currentSessionId={boundSessionId}
              sessionMessages={messages}
              availability={stageAvailability}
              onRetryAvailability={retryStageAvailability}
              onAnswerQuestion={answerPendingQuestion}
              liveConnection={{
                enabled: liveMode && liveEligible,
                status: live.status,
                message: live.message,
                dirty: draftDirty,
                onReconnect: live.reconnect,
              }}
              framing={!stageAvailability && !stage.hasRun && !currentSession?.messagesError
                && !(currentSession && threads?.isSessionLoadingMessages(currentSession.id)) && !viewedPreview && !filmProject?.ready ? {
                key: projectId,
                project: projectSpec(project.settings, project.targetDuration),
                hasSettings: Boolean(project.settings),

                showChat: !panelOpen || sideTab !== 'chat',
                onSave: handleSavePictureSpec,
              } : undefined}
              reviewCues={{ cues: [...cues, ...reviewPins], auditAudio: !!activeReview, onReveal: id => {
                if (id.startsWith('crew:')) setNotice('已定位审片问题，可在顶栏 Bot 任务中派修')
                else revealRound(id)
              } }}
              projectName={project.name}
              immersive={immersive}
              onToggleImmersive={toggleImmersive}
              onStopTask={cancelTaskAndHold}
              onCancelRender={() => void cancelProjectRender()}
              cancellingRender={cancellingRender}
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
              previewReady={mediaReady}
              previewSource={previewSource}
              previewTime={previewTime}
              projectTask={projectTask}
              range={range}
              realModifyBusy={realModifyBusy}
              realRenderBusy={realRenderBusy}
              renderLabel={delivery?.renderLabel}
              referenceTimeline={referenceTimeline}
              remoteCreationBusy={remoteCreationBusy}
              retryBackendCapability={retryBackendCapability}
              review={review}
              sceneFilmMeta={sceneFilmMeta}
              selectTimeRange={(span, clip, note) => selectTimeRange(span, clip, note && { ...note, reselect })}
              onTimelineNote={(text, numbered, sendNow) => {
                capturedPreview.current = null
                setPreviewLocation(null)
                if (numbered) setWorkbenchDraftText(text)
                else if (text) appendWorkbenchDraftText(text)
                if (sendNow) requestNoteSend(text)
                focusFeedback()
              }}
              selectedVisual={selectedVisual}
              sequenceManifest={sequenceManifest}
              setAgentReply={setAgentReply}
              setBottomTab={setBottomTab}
              setFilmRenderError={setFilmRenderError}
              setLoopSpan={setLoopSpan}
              setNotice={setNotice}
              setPreviewDuration={setPreviewDuration}
              setPreviewFailed={setPreviewFailed}
              setPreviewReady={onMediaReady}
              setPreviewTime={setPreviewTime}
              setTargetReference={setTargetReference}
              setTrayOpen={setTrayOpen}
              setUsedResources={setUsedResources}
              sourceCreationBusy={sourceCreationBusy}
              stage={stage}
              stageLead={stageLead}
              stageLive={stageLive}
              stageRef={stageRef}
              submit={submit}
              submitProjectRender={renderWithReview}
              submitRealModify={submitRealModify}
              timelineFps={previewRenderVisual ? previewRender.video?.fps ?? live.meta?.fps ?? DEFAULT_TIMELINE_FPS : timelineFps}
              timelineManifest={timelineManifest}
              timelineOpsCapability={timelineOpsCapability}
              toggleProblem={toggleProblem}
              trackClipCapability={trackClipCapability}
              usedResources={usedResources}
              viewedPreview={viewedPreview}
              viewedStanding={viewedStanding}
              projectVersion={projectVersion}
              isHistoricalVersion={isHistoricalVersion}
              previewFailed={previewFailed}
              renderBlockedReason={renderBlockedReason}
              previewRender={
                filmProject?.ready && viewingLatestOrEmpty && !comparison && !editMode && !isHistoricalVersion
                  ? {
                      active: previewRender.active,
                      rendering: previewRender.rendering,
                      progressPercent: previewRender.progressPercent,
                      visual: previewRenderVisual,
                      disabled: operationRunning && !previewRender.rendering,
                      disabledReason: operationRunning ? '工程正在制作或出片中，完成后可用' : undefined,
                      onTrigger: previewRenderVisual ? exitPreviewRender : previewRender.trigger,
                      onExit: exitPreviewRender,
                      consumeAutoplay: previewRender.consumeAutoplay,
                    }
                  : undefined
              }
              draftComposeState={{
                composeMode: selectedComposeMode(sessionDraft.draft.targetSnapshot, sessionDraft.draft.intentAction),
                hasLocalTarget: isLocalTargetSnapshot(sessionDraft.draft.targetSnapshot)
                  || Boolean(range.span)
                  || references.some((ref) => ref.role === 'target' && ref.kind !== 'project'),
                canAppend: Boolean(sessionDraft.draft.targetSnapshot?.timelineNotes),
                draftText: sessionDraft.draft.text,
                onPrefillDraft: setWorkbenchDraftText,
              }}
            />
          )}
          {trayOpen && (
                <BottomTray records={projectRecords} activeId={tasks.active?.task.id ?? null} onCancel={cancelTaskAndHold} />
              )}
            </>
          </div>
        </main>

        </>}
      </div>

      <SourceRecoveryDialog
        projectId={projectId}
        open={sourceRecoveryOpen}
        onClose={closeSourceRecovery}
        onRecovered={() => {
          markCurrentCreationRecovered()
          setRecoveryRequired(false)
          setDismissedRecoveryKey(null)
          setManualRecoveryOpen(false)
          setRealModifyError('')
          setFilmRenderError('')
          void refreshWorktree().catch(() => undefined)
          live.reconnect()
          void refreshCurrentScene('source-recovery')
          void sceneVersions.refresh(true)
          rereadRuns()
          toast('工作稿已恢复，已刷新场景状态与版本列表。')
        }}
      />

      <StepBackDialog
        pending={stepBackPending}
        restoring={sceneVersions.restoring}
        failure={sceneVersions.failure}
        dirtyDraft={draftDirty}
        onCancel={() => setStepBackPending(null)}
        onConfirm={async () => {
          if (!stepBackPending) return
          const ok = await sceneVersions.restore(stepBackPending.target, stepBackPending.current || undefined)
          if (ok) { setNotice(`已恢复到 v${stepBackPending.target} 的内容，并存为新版本。`); setStepBackPending(null) }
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
          const base = { name: ref.label, size: 0 }
          const attachment: DraftAttachment | null = ref.kind === 'asset'
            ? { ...base, source: 'asset', kind: 'file', assetId: ref.assetId, purpose: ref.purpose, note: ref.note }
            : ref.kind === 'reference'
              ? { ...base, source: 'ref', kind: 'video', assetId: ref.segmentId, refVideoId: ref.videoId,
                  refStart: ref.startMs == null ? undefined : ref.startMs / 1000,
                  refEnd: ref.endMs == null ? undefined : ref.endMs / 1000, refWants: ref.wants, refAvoid: ref.avoid }
              : ref.kind === 'technique'
                ? { ...base, source: 'fx', kind: 'technique', fxId: ref.techniqueId, fxVersion: ref.techniqueVersion ?? ref.version, purpose: ref.intent }
                : null
          if (attachment) sessionDraft.updateDraft(draft => ({
            attachments: [attachment, ...draft.attachments.filter(item => draftAttachmentToReference(item)?.id !== ref.id)],
          }))
          setNotice(`已引用「${ref.label}」，写一句要求后提交。`)
        }}
      />

      {/* 底部状态栏已移除：画面区底部已有「最终文件 / 输出规格 / 审片 / 检查」一行，
          再挂一条演示模式、任务面板、版本号的胶囊，等于把同批信息说第三遍，
          还把画面往上挤。任务面板入口移到顶栏。 */}
    </div>
    </AnnotationItemsContext>
    </CrewContext>
  )
}
