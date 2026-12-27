import { createPlaybackClock } from '../../model/playbackClock'
import { playbackValue, rememberPlayback, usePlaybackPreference } from '@/features/workbench/model/playbackPreferences'
import { versionBadgeLabel, type ProjectVersionInfo, type VersionStanding } from '@/features/workbench/model/versionIdentity'
import type * as React from 'react'
import { memo, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { withFilmSamples, type FilmSamples } from '../../model/trackSamples'
import { cutPoints, DEFAULT_TIMELINE_FPS, primarySequence } from '@/features/workbench/model/timelineGroups'
import { timelineArtifactPath } from '@/features/workbench/services/videoTimeline'
import { AMBIGUOUS_CLIP_NOTICE, hasAmbiguousClip } from '@/features/workbench/services/workbenchTargetEvaluator'
import { evaluateMultitrackSplitAction, planMultitrackPrefill, planTrackAction, resolveTimelineTrackDisplay } from '@/features/workbench/components/timeline/multitrackUpgrade'
import { lastFrameOfRange } from '../timeline/timelineDisplay'
import { useFirstContentFrame } from '@/features/workbench/hooks/stage/useFirstContentFrame'
import { useActiveCreation, useProgressClock, type ActiveCreationLiveActivity } from '@/features/workbench/hooks/stage/useActiveCreation'
import { cancelCreationTurn } from '@/features/chat/services/creationTurnsStore'
import { errorMessage } from '@/shared/lib/errorMessage'
import { creationPhaseLabel, progressFrameCaption } from '@/features/chat/model/creationTurn'
import { onProjectRendered } from '@/features/project/services/projectRenderEvents'
import { rewindOnPlay } from '@/features/workbench/model/openingFrame'
import type { LiveAiSubmit } from '@/api/sourceRender'
import { MonitorProblemsCollapsed, type MonitorProblem } from '@/features/workbench/components/MonitorZones'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { lazyView } from '@/shared/components/lazyView'
import { LoadingState } from '@/shared/components/fm/LoadingState'
import { useTimelineSplit } from '@/features/workbench/hooks/stage/useTimelineSplit'
import { useProjectRender } from '@/features/workbench/hooks/stage/useProjectRender'
import { useTimeRangeTarget } from '@/features/workbench/hooks/modify-target/useTimeRangeTarget'
import { useTargetReferences } from '@/features/workbench/hooks/modify-target/useTargetReferences'
import { useTimelineManifest } from '@/features/workbench/hooks/modify-target/useTimelineManifest'
import { useVisualSelection } from '@/features/workbench/hooks/stage/useVisualSelection'
import { useStageTimeRange } from '@/features/workbench/hooks/stage/useStageTimeRange'
import { useWorkbenchReview } from '@/features/workbench/hooks/useWorkbenchReview'
import { useWorkbenchSubmit } from '@/features/workbench/hooks/submit/useWorkbenchSubmit'
import { useRealModify } from '@/features/workbench/hooks/submit/useRealModify'
import type { BackendCapabilityInfo } from '@/features/workbench/services/workbenchCapabilityEvaluator'
import type { SideTab } from '@/features/workbench/model/workbenchConsole'
import type { TaskRecord } from '@/features/creation/hooks/useAgentTasks'
import type { StageVisual } from '@/features/workbench/model/stageVisual'
import type { WorkbenchProps } from '@/features/workbench/Workbench'
import { MonitorStatusLine, type MonitorStatus } from '@/features/workbench/components/stage/MonitorStatusLine'
import { MonitorVisual } from '@/features/workbench/components/stage/MonitorVisual'
import { MonitorTransport } from '@/features/workbench/components/stage/MonitorTransport'
import { Button } from '@/shared/ui/button'
import type { ElementInspector } from '@/features/workbench/hooks/stage/useElementInspector'
import { LAYER_CLIP_PREFIX, layerClipFor, type LivePreview } from '@/features/workbench/hooks/stage/useLivePreview'
import { sequenceClipKey } from '@/features/workbench/model/sequenceManifest'
import { liveStageMode } from '@/features/workbench/model/liveFallback'
import { useMediaPlaying } from '@/features/workbench/hooks/stage/useMediaPlaying'
import { canUseLiveFilmstrip, nativeTimelineForWorktree } from '@/features/workbench/model/nativeTimelineIdentity'
import { useProjectTracks } from '@/features/workbench/hooks/projectTracks'
import { useAwaitingSketch } from '@/features/workbench/hooks/stage/useAwaitingSketch'
import { isPlainAskTurn, livePreviewFailureOf, pendingQuestionOf, type StageAvailabilityIssue } from '@/features/workbench/model/stageRecovery'

const WorkbenchTimeline = lazyView('时间线', async () => (await import('@/features/workbench/components/WorkbenchTimeline')).WorkbenchTimeline,
  <LoadingState variant="list" rows={2} label="正在打开时间线" />)
import { sketchChoiceMessage } from '@/features/chat/model/sketchChoice'

/* 没有任何轨道来源时的空集合：共享引用，避免每次渲染都给时间线一个新数组。 */
const NO_TRACKS: ReturnType<typeof useProjectTracks>['tracks'] = []

export interface WorkbenchMonitorProps {
  currentSessionId?: string | null
  sessionMessages?: import('@/features/chat/hooks/useChat').ChatMessage[]
  availability?: StageAvailabilityIssue | null
  onRetryAvailability?: () => void
  onAnswerQuestion?: () => void
  liveConnection?: {
    enabled: boolean
    status: 'off' | 'starting' | 'ready' | 'unavailable'
    message: string
    dirty: boolean | null
    onReconnect: () => void
  }
  framing?: import('../MonitorStageEmpty').FramingOptions
  reviewCues?: import('../../model/reviewCues').TimelineReview
  projectName: string
  immersive: boolean
  onToggleImmersive: () => void
  /** 状态行里的「停止」：停掉本地任务（与托盘、对话里的停止同一处理）；不给就不显示停止 */
  onStopTask?: (taskId: string) => void
  /** 取消正在进行的出片（POST /render-jobs/{requestId}/cancel） */
  onCancelRender?: () => void
  cancellingRender?: boolean
  /** 时间线按项目记住抽屉收起状态 */
  projectId: string
  /** 画面元素编辑（点选 / 框选 / 属性小窗） */
  inspector: ElementInspector
  /** 实时画面（运行工程源码）；null = 放成片 */
  live: LivePreview | null
  askAiLive: LiveAiSubmit
  workbenchBusy: boolean
  agentReply: ReturnType<typeof useProjectRender>['agentReply']
  askFix: (p: MonitorProblem) => void
  awaitingActive: ReturnType<typeof useProjectRender>['awaitingActive']
  backendCapability: BackendCapabilityInfo
  chat: WorkbenchProps['chat']
  onTimelineNote: (text: string, numbered?: boolean, sendNow?: boolean) => void
  expandedProblemId: string | null
  filmProject: ReturnType<typeof useProjectRender>['filmProject']
  filmRenderError: ReturnType<typeof useProjectRender>['filmRenderError']
  focusFeedback: ReturnType<typeof useTargetReferences>['focusFeedback']
  liveTask: { label: string; state: string; taskId: string } | null
  locateProblem: (p: MonitorProblem) => void
  loopSpan: boolean
  manifestStatus: ReturnType<typeof useTimelineManifest>['manifestStatus']
  monitorProblems: ReturnType<typeof useVisualSelection>['monitorProblems']
  notice: string
  openEdit: () => void
  openReview: (tab: SideTab) => void
  overlayGuides: ReturnType<typeof useProjectRender>['overlayGuides']
  previewDuration: number
  previewLocation: { visualId: string; timeSeconds?: number; bbox?: { x: number; y: number; w: number; h: number } } | null
  previewMediaRef: React.RefObject<HTMLVideoElement | HTMLImageElement | null>
  previewReady: boolean
  previewSource: ReturnType<typeof useTimeRangeTarget>['previewSource']
  previewTime: number
  projectTask: TaskRecord | null
  range: ReturnType<typeof useStageTimeRange>
  realModifyBusy: boolean
  realRenderBusy: ReturnType<typeof useProjectRender>['realRenderBusy']
  renderLabel?: string
  referenceTimeline: ReturnType<typeof useTimelineManifest>['referenceTimeline']
  remoteCreationBusy: boolean
  retryBackendCapability: () => void
  review: ReturnType<typeof useWorkbenchReview>
  sceneFilmMeta: ReturnType<typeof useVisualSelection>['sceneFilmMeta']
  selectTimeRange: ReturnType<typeof useTimeRangeTarget>['selectTimeRange']
  selectedVisual: ReturnType<typeof useVisualSelection>['selectedVisual']
  sequenceManifest: ReturnType<typeof useTimelineManifest>['sequenceManifest']
  setAgentReply: ReturnType<typeof useProjectRender>['setAgentReply']
  setBottomTab: React.Dispatch<React.SetStateAction<'versions' | 'activity' | 'changes'>>
  setFilmRenderError: ReturnType<typeof useProjectRender>['setFilmRenderError']
  setLoopSpan: React.Dispatch<React.SetStateAction<boolean>>
  setNotice: React.Dispatch<React.SetStateAction<string>>
  setPreviewDuration: React.Dispatch<React.SetStateAction<number>>
  setPreviewFailed: React.Dispatch<React.SetStateAction<boolean>>
  setPreviewReady: (ready: boolean) => void
  setPreviewTime: React.Dispatch<React.SetStateAction<number>>
  setTargetReference: ReturnType<typeof useTimeRangeTarget>['setTargetReference']
  setTrayOpen: React.Dispatch<React.SetStateAction<boolean>>
  setUsedResources: ReturnType<typeof useProjectRender>['setUsedResources']
  sourceCreationBusy: boolean
  stage: { visuals: StageVisual[]; hasRun: boolean; lastRunStatus: 'none' | 'running' | 'completed' | 'failed' | 'cancelled' | 'awaiting_info'; requestOnly: boolean }
  stageLead: StageVisual
  stageLive: boolean
  stageRef: React.RefObject<HTMLDivElement | null>
  submit: ReturnType<typeof useWorkbenchSubmit>['submit']
  submitProjectRender: ReturnType<typeof useProjectRender>['submitProjectRender']
  submitRealModify: ReturnType<typeof useRealModify>['submitRealModify']
  timelineFps: ReturnType<typeof useTimelineManifest>['timelineFps']
  timelineManifest: ReturnType<typeof useTimelineManifest>['timelineManifest']
  timelineOpsCapability: ReturnType<typeof useTimelineManifest>['timelineOpsCapability']
  toggleProblem: (id: string) => void
  trackClipCapability: ReturnType<typeof useTimelineManifest>['trackClipCapability']
  usedResources: ReturnType<typeof useProjectRender>['usedResources']
  viewedPreview: ReturnType<typeof useVisualSelection>['viewedPreview']
  viewedStanding?: VersionStanding
  projectVersion?: ProjectVersionInfo
  isHistoricalVersion?: boolean
  previewFailed?: boolean
  /** 技能工作流的步骤还没走到能出片的那一步：实时预览失败时「直接生成成片」同样会被拦下，先说明原因。 */
  renderBlockedReason?: string | null
  /** 视频预览区「渲染后播放」快速预渲染控制器 */
  previewRender?: {
    active: boolean
    rendering: boolean
    progressPercent: number | null
    visual: StageVisual | null
    disabled?: boolean
    disabledReason?: string
    onTrigger: () => void
    onExit: () => void
    consumeAutoplay: () => boolean
  }
  draftComposeState?: {
    canAppend?: boolean
    composeMode: 'modify' | 'ask'
    hasLocalTarget: boolean
    draftText: string
    onPrefillDraft: (text: string) => void
  }
}

/**
 * 工作台中间的监看器：画面区，视频预览下方的时间线（片段与轨道操作转成待确认的修改请求），
 * 以及提示、进行中任务和问题列表。
 */
export const WorkbenchMonitor = memo(function WorkbenchMonitor({ currentSessionId = null, sessionMessages, availability = null, onRetryAvailability, onAnswerQuestion, liveConnection, framing, reviewCues, projectName, immersive, onToggleImmersive, onStopTask, onCancelRender, cancellingRender = false, projectId, inspector, live, askAiLive, workbenchBusy, agentReply, askFix, awaitingActive, backendCapability, chat, onTimelineNote, expandedProblemId, filmProject, filmRenderError, focusFeedback, liveTask, locateProblem, loopSpan, manifestStatus, monitorProblems, notice, openEdit, openReview, overlayGuides, previewDuration, previewLocation, previewMediaRef, previewReady, previewTime, projectTask, range, realModifyBusy, realRenderBusy, renderLabel, referenceTimeline, remoteCreationBusy, retryBackendCapability, review, sceneFilmMeta, selectTimeRange, selectedVisual, sequenceManifest, setAgentReply, setBottomTab, setFilmRenderError, setLoopSpan, setNotice, setPreviewDuration, setPreviewFailed, setPreviewReady, setPreviewTime, setTrayOpen, setUsedResources, sourceCreationBusy, stage, stageLead, stageLive, stageRef, submit, submitProjectRender, submitRealModify, timelineFps, timelineManifest, timelineOpsCapability, toggleProblem, trackClipCapability, usedResources, viewedPreview, viewedStanding = 'not_applicable', projectVersion, isHistoricalVersion = true, previewFailed = false, renderBlockedReason = null, previewRender, draftComposeState }: WorkbenchMonitorProps) {
  const threadMessages = sessionMessages ?? chat.messages
  /* 上一轮停在样图确认点：只看当前会话最新一轮；对话里选过就消失 */
  const awaitingSketch = useAwaitingSketch(projectId, currentSessionId, threadMessages)
  const pendingQuestion = useMemo(() => pendingQuestionOf(threadMessages, Boolean(awaitingActive)), [threadMessages, awaitingActive])
  const plainAskTurn = useMemo(
    () => isPlainAskTurn(threadMessages, Boolean(pendingQuestion), Boolean(awaitingSketch)),
    [threadMessages, pendingQuestion, awaitingSketch],
  )
  const livePreviewFailure = liveConnection
    ? livePreviewFailureOf({
        enabled: liveConnection.enabled,
        status: liveConnection.status,
        message: liveConnection.message,
        hasFilm: Boolean(viewedPreview?.media === 'video' && viewedPreview.file),
        filmLabel: viewedPreview ? (viewedPreview.origin === 'scene' ? `成片 v${viewedPreview.revision}` : versionBadgeLabel(viewedPreview)) : undefined,
        dirty: liveConnection.dirty,
      })
    : null
  const liveStarting = Boolean(liveConnection?.enabled && liveConnection.status === 'starting' && !viewedPreview)
  /* 实时预览启动失败但已有成片可回看：由画面下方的状态条呈现（MonitorVisual），
     切到历史版本、对比模式或重连成功后自动收起。 */
  const { height: timelineHeight, containerRef: monitorRef, handle: splitHandle } = useTimelineSplit(projectId)
  const [timelineOpen, setTimelineOpen] = useState(true)
  // 折叠、全屏时播放工具栏会在时间线内外切换，重挂载后把键盘焦点交还给同一个控件。
  const transportFocus = useRef<string | null>(null)
  useLayoutEffect(() => {
    if (!transportFocus.current) return
    const target = monitorRef.current?.querySelector<HTMLElement>(transportFocus.current)
    if (!target) return
    transportFocus.current = null
    target.focus({ preventScroll: true })
  }, [immersive, timelineOpen, monitorRef])
  useEffect(() => {
    if (!immersive) return
    const rememberFocus = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && (event.target as HTMLElement)?.closest?.('.fw-fullscreen-toggle')) {
        transportFocus.current = '.fw-fullscreen-toggle'
      }
    }
    document.addEventListener('keydown', rememberFocus)
    return () => document.removeEventListener('keydown', rememberFocus)
  }, [immersive])
  /* 创作任务在跑：计时与实时活动用后端共享流（无论从对话页还是工作台发起都能同步），
     主预览空态与实时画面上方都实时反映当前制作进度。 */
  const creation = useActiveCreation(projectId)
  /* 运行计时：从看到「在跑」那一刻算起（任务本身没有开始时间时的近似），停下就清零 */
  const busyNow = Boolean(liveTask) || Boolean(creation) || realRenderBusy || realModifyBusy || remoteCreationBusy || sourceCreationBusy
  const [runStartedAt, setRunStartedAt] = useState<number | null>(() => busyNow ? Date.now() : null)
  useEffect(() => {
    if (!busyNow) return
    const first = window.requestAnimationFrame(() => setRunStartedAt(previous => previous ?? Date.now()))
    return () => window.cancelAnimationFrame(first)
  }, [busyNow])
  if (!busyNow && runStartedAt !== null) setRunStartedAt(null)
  const statusStartedAt = creation ? creation.runStartedAt : runStartedAt
  const now = useProgressClock(Boolean(creation?.frame || creation?.frames.length))
  const progressFrame = creation?.frame && creation.frameUrl
    ? { url: creation.frameUrl, caption: progressFrameCaption(creation.frame, now) }
    : null
  const [preferLiveReqId, setPreferLiveReqId] = useState<string | null>(null)
  const activeMakingKey = creation?.requestId ?? (progressFrame ? 'progress' : null)
  const preferLiveWhileMaking = Boolean(activeMakingKey && preferLiveReqId === activeMakingKey)
  const progressFrames = (creation?.frames ?? []).map((item) => ({
    key: item.key,
    url: item.url,
    caption: progressFrameCaption(item.meta, now),
    shortLabel: item.meta.label?.trim() || `第 ${Math.max(1, item.meta.pass)} 轮`,
  }))
  /* 画面区与时间线同一个判定：预渲染播放态优先走原生 <video>；其余按实时/成片同源判定（见 model/liveFallback.ts） */
  const previewRenderActive = Boolean(previewRender?.active && previewRender.visual)
  const effectiveLive = previewRenderActive ? null : live
  const effectiveViewedPreview = previewRenderActive ? previewRender!.visual! : viewedPreview
  const liveStage = previewRenderActive ? 'film' : liveStageMode(effectiveLive, effectiveViewedPreview?.media === 'video' && !!effectiveViewedPreview.file)
  const tl = liveStage === 'live' ? effectiveLive : null
  const [filmClock] = useState(createPlaybackClock)
  useLayoutEffect(() => { filmClock.setTime(0) }, [filmClock, effectiveViewedPreview?.id, projectId])
  const clock = tl?.clock ?? filmClock
  const nativeTimeline = tl?.meta
    ? nativeTimelineForWorktree(timelineManifest, tl.worktree, projectId, tl.duration) : null
  /* 预渲染播放时保留最近一次完整的实时轨道快照，避免无正式版本项目在切入预渲染 MP4 时时间线变空。 */
  const [savedLiveTracks, setSavedLiveTracks] = useState<{ projectId: string; tracks: ReturnType<typeof useProjectTracks>['tracks'] } | null>(null)
  if (projectId && live?.meta && live.tracks.length > 0 && savedLiveTracks?.tracks !== live.tracks) {
    setSavedLiveTracks({ projectId, tracks: live.tracks })
  }
  /* 项目自己的轨道：实时预览与成片清单都拿不到结构时，时间线仍显示项目当前的真实结构。
     它不是对成片的猜测，也不参与任何修改判定——只解决「没出片就一片空白」。 */
  const projectTracks = useProjectTracks(projectId)
  const retainedLiveTracks = previewRenderActive && savedLiveTracks?.projectId === projectId ? savedLiveTracks.tracks : NO_TRACKS
  const fallbackTracks = !tl?.meta && !timelineManifest && !referenceTimeline
    ? (retainedLiveTracks.length > 0 ? retainedLiveTracks : projectTracks.tracks)
    : NO_TRACKS
  const artifactPath = previewRenderActive ? null : timelineArtifactPath(projectId, effectiveViewedPreview)
  const filmstripAvailable = !previewRenderActive && (!tl || (tl.meta && !tl.reloading && !tl.buildError && !tl.runtimeError
    && canUseLiveFilmstrip(tl.worktree, projectId, artifactPath, sceneFilmMeta, tl.meta)))
  /* 实时模式优先用运行中登记的 tl.tracks：它带画面元素片段（el:），点元素轨能联动画面、画面选元素能高亮轨道、「改过」标记也对得上。
     成片清单恢复出的 nativeTimeline 只在 tl.tracks 还为空时兜底。 */
  const liveTracks = tl?.meta ? (tl.tracks.length > 0 ? tl.tracks : nativeTimeline?.tracks ?? NO_TRACKS) : NO_TRACKS
  const timelineDisplay = resolveTimelineTrackDisplay({
    liveActive: Boolean(tl?.meta),
    liveTracks,
    liveLayersPending: Boolean(tl?.layersPending),
    manifestStatus,
    sequenceManifest,
    timelineManifest,
    referenceTimeline,
    fallbackTracks,
    media: {
      artifactPath,
      sourceHash: sceneFilmMeta?.sourceHash,
      duration: previewDuration,
    },
  })
  // 切到成片会卸载播放器。仅保留这个工作台最近一次完整采样，跨工程或换版禁止复用。
  const [filmSamples, setFilmSamples] = useState<FilmSamples | null>(null)
  const sampledHash = tl?.meta && !tl.layersPending && !tl.reloading && !tl.runtimeError && !tl.buildError &&
    tl.worktree?.projectId === projectId && !tl.worktree.operationBusy ? tl.worktree.sourceHash : null
  if (projectId && sampledHash && filmSamples?.tracks !== liveTracks &&
    liveTracks.some(t => t.clips.some(c => c.thumbnail || c.audio || c.mediaName))) {
    setFilmSamples({ projectId, sourceHash: sampledHash, tracks: liveTracks })
  }
  const monitorTracks = useMemo(() => previewRenderActive && retainedLiveTracks.length > 0
    ? retainedLiveTracks
    : !tl?.meta && timelineManifest && projectId
      ? withFilmSamples(timelineManifest, projectId, filmSamples) : timelineDisplay.tracks,
  [previewRenderActive, retainedLiveTracks, tl?.meta, timelineManifest, projectId, filmSamples, timelineDisplay.tracks])
  const monitorDuration = tl?.meta ? tl.duration : previewDuration
  const verified = !previewRenderActive && timelineDisplay.verified
  const multitrackSplitState = evaluateMultitrackSplitAction({
    compositionOnly: !previewRenderActive && timelineDisplay.compositionOnly,
    hasProject: Boolean(projectId),
    filmProjectReady: Boolean(filmProject?.ready),
    liveActive: Boolean(tl?.meta),
    viewedPreviewOrigin: viewedPreview?.origin ?? null,
    viewedStanding,
    projectVersionAuthoritative: Boolean(projectVersion?.authoritative),
    isHistoricalVersion,
    previewReady,
    previewFailed,
    busy: busyNow || workbenchBusy || Boolean(tl?.worktree?.operationBusy),
    readOnlyMode: draftComposeState?.composeMode === 'ask',
    hasConflictingTarget: Boolean(draftComposeState?.hasLocalTarget || range.span),
    backendDisconnected: backendCapability.status === 'connection_error',
  })
  const handleTriggerMultitrackSplit = () => {
    if (!draftComposeState) return
    const plan = planMultitrackPrefill({
      state: multitrackSplitState,
      currentDraftText: draftComposeState.draftText,
    })
    if (!plan.ok) {
      setNotice(plan.reason)
      return
    }
    if (plan.mode !== 'already_present') {
      draftComposeState.onPrefillDraft(plan.nextText)
    }
    focusFeedback()
    setNotice(plan.notice)
  }
  const actionVersion = tl?.meta ? tl.worktree?.version : viewedPreview?.revision
  const actionHash = tl?.meta ? tl.worktree?.sourceHash : timelineManifest?.sourceHash
  const actionSource = verified && actionVersion != null && actionHash && (tl?.meta
    ? tl.worktree?.projectId === projectId && !tl.worktree.operationBusy && !tl.reloading && !tl.runtimeError && !tl.buildError
    : trackClipCapability.allowed)
    ? { origin: tl?.meta ? 'live' as const : 'film' as const, version: actionVersion, sourceHash: actionHash } : null
  const trackContextKey = JSON.stringify([
    projectId,
    currentSessionId,
    actionSource?.origin ?? (tl?.meta ? 'live' : 'film'),
    actionVersion ?? null,
    actionHash ?? null,
  ])
  const [trackConfirmation, setTrackConfirmation] = useState<{
    contextKey: string; request: NonNullable<ReturnType<typeof planTrackAction>>
  } | null>(null)
  const [seenTrackContextKey, setSeenTrackContextKey] = useState(trackContextKey)
  if (seenTrackContextKey !== trackContextKey) {
    setSeenTrackContextKey(trackContextKey)
    if (trackConfirmation && trackConfirmation.contextKey !== trackContextKey) {
      setTrackConfirmation(null)
    }
  }
  const pendingTrack = trackConfirmation?.contextKey === trackContextKey
    ? trackConfirmation.request : null
  const trackActionBlockedReason = previewRenderActive ? '返回实时编辑后可调整轨道'
    : busyNow || workbenchBusy ? '制作中，请完成后再调整轨道'
    : draftComposeState?.composeMode === 'ask' ? '请先切换到制作模式'
    : draftComposeState?.hasLocalTarget ? '请先处理输入框中的修改目标'
    : backendCapability.status === 'connection_error' ? '请先连接本地服务'
    : !actionSource ? '当前轨道尚未通过版本校验' : undefined
  const actionBlocked = Boolean(trackActionBlockedReason)
  const pendingRow = pendingTrack && monitorTracks.find(row => row.id === pendingTrack.trackId)
  const trackActionSource = actionSource && tl?.meta
    ? { ...actionSource, liveDurationMs: Math.round(tl.duration * 1000) } : actionSource
  /* 每次渲染按当前轨道与来源重算：轨道变了（重载、换版、重新采集）确认条就自动作废。
     多片段轨道按整轨时段提交，不依赖单个片段身份；单片段轨道仍要排除同名同时段的歧义片段。 */
  const currentRequest = pendingTrack && pendingRow && trackActionSource
    && !(pendingRow.clips.length === 1 && hasAmbiguousClip(monitorTracks, pendingRow, pendingRow.clips[0]))
    ? planTrackAction(pendingTrack.action, pendingRow, trackActionSource) : null
  // 预览重载、切换来源、换版或重新采集时，旧确认不得套用到另一条轨道。
  const pending = currentRequest && JSON.stringify(currentRequest) === JSON.stringify(pendingTrack) ? pendingTrack : null
  const mainTrack = useMemo(() => verified ? primarySequence(monitorTracks, monitorDuration) : null, [verified, monitorTracks, monitorDuration])
  const cuts = useMemo(() => verified ? cutPoints(mainTrack && mainTrack.clips.length > 1 ? [mainTrack] : monitorTracks, monitorDuration) : [], [verified, mainTrack, monitorTracks, monitorDuration])
  /* 同一版本点“重新加载预览”也会换掉 video，重挂所有播放监听。 */
  const viewKey = effectiveViewedPreview ? `${tl?.meta ? 'live' : 'film'}:${effectiveViewedPreview.id}` : null
  const mediaKey = previewFailed ? null : viewKey
  const filmPlaying = useMediaPlaying(previewMediaRef, mediaKey)
  const [filmMuted, setFilmMuted] = useState(false)
  const [repeatFilm, setRepeatFilm] = usePlaybackPreference('repeat')
  // 实时预览的播放器在 iframe 内，不能依赖 StageFrame 的 video 事件。循环边界按它上报的帧号核对。
  const checkLiveLoop = useEffectEvent(() => {
    if (!tl?.meta || !tl.playing || !loopSpan || !range.span) return
    const { start, end } = range.span
    const from = Math.min(tl.meta.durationInFrames - 1, Math.round(start * tl.fps))
    const last = Math.round(lastFrameOfRange(start, end, tl.fps) * tl.fps)
    const at = Math.round(tl.clock.getTime() * tl.fps)
    if (at < from || at > last) tl.seekFrame(from)
  })
  useEffect(() => {
    checkLiveLoop()
    if (loopSpan && tl?.playing) return clock.subscribe(() => checkLiveLoop())
  }, [clock, tl?.playing, tl?.meta, loopSpan, range.span?.start, range.span?.end])
  useEffect(() => {
    const media = previewMediaRef.current
    if (!(media instanceof HTMLVideoElement) || tl?.meta) return
    media.loop = repeatFilm && !loopSpan
    return () => { media.loop = false }
  }, [repeatFilm, loopSpan, previewMediaRef, previewReady, tl?.meta, viewedPreview?.id])
  useEffect(() => {
    const media = previewMediaRef.current
    if (!(media instanceof HTMLVideoElement)) return
    const sync = () => setFilmMuted(media.muted)
    sync()
    media.addEventListener('volumechange', sync)
    return () => media.removeEventListener('volumechange', sync)
  }, [previewMediaRef, mediaKey])
  /* 打开 / 切换版本时避开空白片头（R6-G1）：定位到首个有主体的帧，判不出就到片长 40%（model/openingFrame.ts）。
     实时与成片同一个结果、同一套条件：每个「模式 + 版本」只定位一次；播放头不在 0 或正在播（用户动过）就不动；
     有定位目标（审阅意见、引用）时让给它；刚出片要自动播放的版本也不动（从 0 播）。
     自动定位的那一帧记在 autoAt：用户按播放时若还停在那儿，先回到 0 再播（与成片卡一致）。 */
  const opening = useFirstContentFrame(viewedPreview?.media === 'video' ? viewedPreview.file : null)
  const openedFor = useRef<string | null>(null)
  const autoAt = useRef<{ key: string; t: number } | null>(null)
  const autoplayFor = useRef<number | null>(null)
  const positionOpening = useEffectEvent(() => {
    if (previewRenderActive || !viewedPreview || !viewKey || opening === undefined || openedFor.current === viewKey) return
    const done = () => { openedFor.current = viewKey }
    if (autoplayFor.current !== null && viewedPreview.revision === autoplayFor.current) return done()
    if (previewLocation?.visualId === viewedPreview.id && previewLocation.timeSeconds !== undefined) return done()
    if (!opening || opening.reason !== 'subject' || opening.t <= 0) return done()
    if (tl?.meta) {
      if (tl.frame !== 0 || tl.playing) return done()
      const t = Math.min(opening.t, Math.max(0, tl.duration - 1 / tl.fps))
      done()
      tl.seekSeconds(t)
      autoAt.current = { key: viewKey, t: Math.round(t * tl.fps) / tl.fps }
      return
    }
    const media = previewMediaRef.current
    if (!(media instanceof HTMLVideoElement)) return
    const seekFilm = () => {
      done()
      if (media.currentTime > 0.01 || !media.paused) return
      media.currentTime = Math.min(opening.t, media.duration || opening.t)
      setPreviewTime(media.currentTime)
      autoAt.current = { key: viewKey, t: media.currentTime }
    }
    /* 实时 → 成片切换时 <video> 刚挂上、还没数据，这时 previewReady 可能沿用旧值不再变化：
       等它自己的 loadeddata 再定位（在 StageFrame 的 loadedmetadata 归零之后） */
    if (media.readyState >= 2) { seekFilm(); return }
    media.addEventListener('loadeddata', seekFilm, { once: true })
    return () => media.removeEventListener('loadeddata', seekFilm)
  })
  useEffect(() => positionOpening(), [mediaKey, opening, previewReady, tl?.meta])
  /* 成片：任何途径开始播放（播放键、空格）时，还停在自动定位处就先回到 0 */
  useEffect(() => {
    const media = previewMediaRef.current
    if (tl?.meta || !(media instanceof HTMLVideoElement) || !viewKey) return
    const onPlay = () => {
      const at = autoAt.current
      autoAt.current = null
      if (at?.key === viewKey && rewindOnPlay(media.currentTime, at.t)) { media.currentTime = 0; setPreviewTime(0) }
    }
    media.addEventListener('play', onPlay)
    return () => media.removeEventListener('play', onPlay)
  }, [previewMediaRef, tl?.meta, mediaKey, viewKey, setPreviewTime])
  /* 实时：时间线播放键与空格键走这里（实时画面的播放只经它和外壳，外壳不回报「按下播放」这一动作） */
  const toggleLive = () => {
    if (!tl) return
    const at = autoAt.current
    if (!tl.playing) autoAt.current = null
    if (!tl.playing && at?.key === viewKey && rewindOnPlay(tl.time, at.t)) { tl.seekFrame(0); tl.play(); return }
    tl.toggle()
  }
  const toggleFilm = () => {
    const media = previewMediaRef.current
    if (!(media instanceof HTMLVideoElement)) return
    if (media.paused || media.ended) void media.play().catch(() => setNotice('无法播放'))
    else media.pause()
  }
  const onPlaybackKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.defaultPrevented || e.repeat || e.altKey || e.isComposing) return
    if (e.composedPath().some(node => node instanceof HTMLElement && (node.isContentEditable ||
      node.matches('input, textarea, select, [role=textbox], [role=slider], [role=menu], [aria-modal=true]')))) return
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && tl?.edits && !workbenchBusy) {
      e.preventDefault()
      tl.undo()
    } else if (e.key === 'Escape' && tl?.selection) {
      e.preventDefault()
      tl.clearSelection()
    } else if (e.code === 'Space' && !e.metaKey && !e.ctrlKey && (tl?.meta || previewReady)) {
      if (e.target instanceof HTMLElement && e.target.closest('button,[role=button]')) return
      e.preventDefault()
      if (tl) toggleLive()
      else toggleFilm()
    }
  })
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => onPlaybackKey(event)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  /* 出片后新版本从 0 自动播放（R6-G1）：顶栏「出片」、对话里的出片都会广播 project-rendered；
     等这一版成了当前画面再播。实时模式发 seek(0) + play，2.5 秒内没进入播放就提示手动播放；
     成片模式先有声播放，被浏览器拦下（无用户手势）就静音重试并提示开声音，仍被拦则提示点播放键。 */
  const livePlaying = useRef(false)
  useEffect(() => { livePlaying.current = !!tl?.playing }, [tl?.playing])
  useEffect(() => onProjectRendered((event) => {
    if (event.projectId === projectId && typeof event.version === 'number') autoplayFor.current = event.version
  }), [projectId])
  const playNewRender = useEffectEvent(() => {
    const want = autoplayFor.current
    if (want === null || viewedPreview?.origin !== 'scene' || viewedPreview.revision !== want) return
    if (tl?.meta) {
      autoplayFor.current = null
      autoAt.current = null
      tl.seekFrame(0)
      tl.play()
      const timer = window.setTimeout(() => {
        if (!livePlaying.current) setNotice(`v${want} 已出片；实时画面没能自动播放，点播放键查看。`)
      }, 2500)
      return () => window.clearTimeout(timer)
    }
    if (!previewReady) return
    const media = previewMediaRef.current
    if (!(media instanceof HTMLVideoElement)) return
    autoplayFor.current = null
    autoAt.current = null
    media.currentTime = 0
    setPreviewTime(0)
    let active = true
    const current = () => active && previewMediaRef.current === media
    void media.play()
      .catch(() => {
        if (!current()) return
        media.muted = true
        return media.play().then(() => current() && setNotice(`v${want} 已出片；浏览器不允许有声自动播放，已静音播放，点时间线上的音量键开声音。`))
      })
      .catch(() => current() && setNotice(`v${want} 已出片；浏览器没有允许自动播放，点播放键查看。`))
    return () => { active = false }
  })
  useEffect(() => playNewRender(), [previewReady, viewedPreview?.id, viewedPreview?.revision, tl?.meta])
  /* 快速预渲染缓存就绪后自动从 0 播放；被浏览器自动播放策略拦截则静音降级并提示。 */
  const playPreviewRender = useEffectEvent(() => {
    if (!previewRenderActive || !previewReady) return
    const media = previewMediaRef.current
    if (!(media instanceof HTMLVideoElement)) return
    if (!previewRender?.consumeAutoplay()) return
    autoAt.current = null
    media.currentTime = 0
    setPreviewTime(0)
    let active = true
    const current = () => active && previewMediaRef.current === media
    void media.play()
      .catch(() => {
        if (!current()) return
        media.muted = true
        return media.play().then(() => current() && setNotice('预渲染已完成；浏览器不允许有声自动播放，已静音播放，点音量键开声音。'))
      })
      .catch(() => current() && setNotice('预渲染已完成，点播放键查看。'))
    return () => { active = false }
  })
  useEffect(() => playPreviewRender(), [previewRenderActive, previewReady, effectiveViewedPreview?.id])
  /* 画面外顶边一行仅用于运行中（带停止按钮）或出片失败（可关闭）；并入跨页共享的 useActiveCreation，
     确保从对话页发起制作后工作台顶边也能实时跳动当前步骤与最新叙述，不再死停在旧预览画面上。 */
  const creationStatusText = creation
    ? (creation.cancelling ? '正在停止制作' : creation.queued ? '排队等待开始' : formatMonitorCreationStatus(creation.liveActivity))
    : null
  const runningLabel = liveTask ? `${liveTask.state} · ${liveTask.label}`
    : creationStatusText ? creationStatusText
    : realRenderBusy ? renderLabel ?? '正在出片'
    : realModifyBusy || remoteCreationBusy || sourceCreationBusy ? '正在修改工程'
    : null
  const [stopState, setStopState] = useState<{ id: string; error?: string } | null>(null)
  const cancelStatus = !liveTask && creation && stopState?.id === creation.requestId ? stopState : null
  const stopRunning = liveTask && onStopTask
    ? () => onStopTask(liveTask.taskId)
    : creation
      ? () => {
          const id = creation.requestId
          setStopState({ id })
          void cancelCreationTurn(projectId, id).then(
            () => setStopState(prev => prev?.id === id ? null : prev),
            cause => setStopState(prev => prev?.id === id
              ? { id, error: errorMessage(cause, '未能停止制作，请重试。') } : prev),
          )
        }
      : realRenderBusy && onCancelRender
        ? onCancelRender
        : null
  const renderStopping = !liveTask && !creation && realRenderBusy && cancellingRender
  const monitorStatus: MonitorStatus | null = runningLabel
    ? { kind: 'running', label: runningLabel, stopping: (!liveTask && creation?.cancelling) || (!!cancelStatus && !cancelStatus.error) || renderStopping, stopError: creation?.cancelling ? undefined : cancelStatus?.error, startedAt: statusStartedAt, onStop: stopRunning, steps: creation?.liveActivity?.toolCount ?? null }
    : filmRenderError
      ? { kind: 'failed', label: '出片失败', detail: filmRenderError.slice(0, 300), onDismiss: () => setFilmRenderError('') }
      : null
  const toggleFilmMute = () => {
    const media = previewMediaRef.current
    if (media instanceof HTMLVideoElement) {
      media.muted = !media.muted
      rememberPlayback('mute', media.muted)
    }
  }
  // 选段、查找和逐帧定位都先停住。成片直接读播放器，避免 timeupdate 延迟导致选到上一段。
  const pausePreview = () => {
    autoAt.current = null
    if (tl) { tl.pause(); return tl.clock.getTime() }
    const media = previewMediaRef.current
    if (!(media instanceof HTMLVideoElement)) return previewTime
    media.pause()
    setPreviewTime(media.currentTime)
    return media.currentTime
  }
  const transportSeek = (seconds: number) => {
    autoAt.current = null
    if (tl) { tl.pause(); tl.seekSeconds(seconds); return }
    const media = previewMediaRef.current
    if (media instanceof HTMLVideoElement) {
      media.pause()
      media.currentTime = seconds
      clock.setTime(media.currentTime)
      setPreviewTime(media.currentTime)
    }
  }
  const showTimeline = timelineOpen && !immersive
  const hasTimelineMedia = effectiveViewedPreview?.media === 'video' || Boolean(tl?.meta)
  const transportProps = {
    clock, timelineOpen,
    onToggleTimeline: () => {
      transportFocus.current = '.fw-timeline-toggle'
      setTimelineOpen(open => !open)
    },
    immersive,
    onToggleImmersive: () => {
      transportFocus.current = '.fw-fullscreen-toggle'
      onToggleImmersive()
    },
    repeat: repeatFilm,
    onToggleRepeat: hasTimelineMedia && !tl?.meta && !loopSpan ? () => setRepeatFilm(!repeatFilm) : undefined,
    repeatDisabledReason: !hasTimelineMedia
      ? '画面生成后可用'
      : tl?.meta
        ? '实时预览暂不支持循环整片'
        : loopSpan
          ? '选区循环中暂不可切换整片循环'
          : undefined,
    cuts, playing: tl?.meta ? tl.playing : filmPlaying, onToggle: tl?.meta ? toggleLive : toggleFilm,
    muted: tl?.meta ? undefined : filmMuted,
    onToggleMuted: hasTimelineMedia && !tl?.meta ? toggleFilmMute : undefined,
    mutedDisabledReason: !hasTimelineMedia
      ? '画面生成后可用'
      : tl?.meta
        ? '实时预览暂不支持静音控制'
        : undefined,
    currentTime: tl ? tl.time : previewTime, duration: monitorDuration,
    fps: tl?.meta ? tl.fps : timelineFps, disabled: tl ? !tl.meta : !previewReady,
    renderPlay: previewRender && (hasTimelineMedia || filmProject?.ready)
      ? {
          active: previewRenderActive,
          rendering: previewRender.rendering,
          progressPercent: previewRender.progressPercent,
          disabled: Boolean(previewRender.disabled),
          disabledReason: previewRender.disabledReason,
          onClick: previewRender.onTrigger,
        }
      : undefined,
  }
  const transport = (reveal: (time: number) => void, tools: { start: React.ReactNode; end: React.ReactNode }) => (
    <MonitorTransport key={viewKey} {...transportProps} tools={tools} onSeek={time => { reveal(time); transportSeek(time) }} />
  )
  return (
    <div className="fw-monitor" ref={monitorRef}>
      {monitorStatus && monitorStatus.kind !== 'running' && (
        <MonitorStatusLine status={monitorStatus} />
      )}
      {notice && (
        <Button type="button" variant="ghost" size="xs" className="fw-mon-notice" onClick={() => setNotice('')}>
          <span className="truncate" role="status">{notice}</span><UiIcon icon={SemIcons.close} className="ml-1 inline size-3" />
        </Button>
      )}
      <MonitorVisual
        availability={availability}
        onRetryAvailability={onRetryAvailability}
        livePreviewFailure={livePreviewFailure}
        liveStarting={liveStarting}
        renderBlockedReason={renderBlockedReason}
        onReconnectLive={liveConnection?.onReconnect}
        pendingQuestion={pendingQuestion}
        onAnswerQuestion={onAnswerQuestion}
        plainAskTurn={plainAskTurn}
        framing={framing}
        projectName={projectName}
        inspector={inspector}
        clock={filmClock}
        live={live}
        liveStage={liveStage}
        onExitPreviewRender={previewRenderActive ? previewRender?.onExit : undefined}
        progressFrame={progressFrame}
        progressFrames={progressFrames}
        liveActivity={creation?.liveActivity ?? null}
        creationRunning={Boolean(creation)}
        awaitingSketch={awaitingSketch}
        onChooseSketch={(sketch) => { void submit(sketchChoiceMessage(sketch.id, sketch.label)) }}
        onOtherDirection={focusFeedback}
        preferLiveWhileMaking={preferLiveWhileMaking}
        onPreferLiveWhileMaking={(prefer) => setPreferLiveReqId(prefer ? activeMakingKey : null)}
        runStartedAt={statusStartedAt}
        liveFallbackRatio={sceneFilmMeta?.width && sceneFilmMeta?.height ? sceneFilmMeta.width / sceneFilmMeta.height : null}
        askAiLive={askAiLive}
        workbenchBusy={workbenchBusy}
        agentReply={agentReply}
        awaitingActive={awaitingActive}
        backendCapability={backendCapability}
        chat={chat}
        filmProject={filmProject}
        filmRenderError={filmRenderError}
        focusFeedback={focusFeedback}
        liveTask={liveTask}
        repeatFilm={repeatFilm}
        loopSpan={loopSpan}
        openEdit={openEdit}
        openReview={openReview}
        overlayGuides={overlayGuides}
        previewLocation={previewLocation}
        previewMediaRef={previewMediaRef}
        previewTime={previewTime}
        projectTask={projectTask}
        range={range}
        realModifyBusy={realModifyBusy}
        realRenderBusy={realRenderBusy}
        remoteCreationBusy={remoteCreationBusy}
        retryBackendCapability={retryBackendCapability}
        review={review}
        selectedVisual={selectedVisual}
        setAgentReply={setAgentReply}
        setBottomTab={setBottomTab}
        setFilmRenderError={setFilmRenderError}
        setPreviewDuration={setPreviewDuration}
        setPreviewFailed={setPreviewFailed}
        setPreviewReady={setPreviewReady}
        setPreviewTime={setPreviewTime}
        setTrayOpen={setTrayOpen}
        setUsedResources={setUsedResources}
        sourceCreationBusy={sourceCreationBusy}
        stage={stage}
        stageLead={stageLead}
        stageLive={stageLive}
        stageRef={stageRef}
        submitProjectRender={submitProjectRender}
        submitRealModify={submitRealModify}
        timelineFps={timelineFps}
        usedResources={usedResources}
        viewedPreview={effectiveViewedPreview}
      />
      {!immersive && !showTimeline && (
        <MonitorTransport
          key={viewKey}
          {...transportProps}
          disabled={!hasTimelineMedia || transportProps.disabled}
          onSeek={hasTimelineMedia ? transportSeek : () => {}}
        />
      )}
      {/* 画面与时间线的分隔条：上下拖动分高度，双击回到自动；空工程常驻骨架槽防止画布高度跳动 */}
      <>
          <div className="fw-tl-split" hidden={!showTimeline} role="separator" aria-orientation="horizontal" aria-label="调整时间线高度" tabIndex={0}
               data-sized={timelineHeight !== null || undefined} {...splitHandle} />
          <div className="fw-tl-slot" hidden={!showTimeline}
               data-empty={!hasTimelineMedia || undefined}
               data-sized={timelineHeight !== null || undefined}
               style={timelineHeight !== null ? { height: timelineHeight } : undefined}>
          {hasTimelineMedia ? (
          <WorkbenchTimeline
        transport={showTimeline ? transport : undefined}
        onRevealTimeline={() => { if (immersive) onToggleImmersive(); setTimelineOpen(true) }}
        onPause={pausePreview}
        reviewCues={reviewCues}
        clock={clock}
        /* 同一项目内实时预览与成片互切、或切换成片版本时不重挂载：缩放、搜索与选中状态都保留；换项目才重置 */
        key={projectId} videoUrl={filmstripAvailable ? effectiveViewedPreview?.file ?? '' : ''}
        duration={tl?.meta ? tl.duration : previewDuration} currentTime={tl ? tl.time : previewTime} span={range.span}
        fps={tl?.meta ? tl.fps : timelineFps}
        /* 实时模式的轨道来自运行中的片段登记（和出片时采集的是同一套），一定属于当前源码 */
        tracks={monitorTracks}
        inspectFrame={tl?.meta && !tl.playing && !tl.reloading && !tl.buildError && !tl.runtimeError ? tl.inspectFrame : undefined}
        versionLabel={tl?.meta ? '实时' : previewRenderActive ? '预渲染' : viewedPreview?.origin === 'scene' ? `成片 ${versionBadgeLabel(viewedPreview)}` : versionBadgeLabel(viewedPreview)}
        tracksVerified={verified}
        multitrackSplit={multitrackSplitState.visible && draftComposeState
          ? { ...multitrackSplitState, onTrigger: handleTriggerMultitrackSplit }
          : undefined}
        trackStatus={timelineDisplay.compositionOnly ? '当前工程没有独立轨道' : tl?.meta ? undefined : trackClipCapability && !trackClipCapability.allowed ? trackClipCapability.reason : (manifestStatus === 'loading' ? '正在读取轨道信息' : manifestStatus === 'missing' ? '当前项目没有轨道清单' : manifestStatus === 'invalid' ? '轨道清单格式无效' : manifestStatus === 'error' ? '轨道信息读取失败' : !sequenceManifest?.sourceHash || !sceneFilmMeta?.sourceHash ? '缺少版本校验信息，无法确认轨道归属' : '轨道清单与当前版本不匹配')}
        looping={loopSpan}
        note={tl?.meta && tl.layersPending ? '采集元素…' : undefined}
        /* 实时模式：点元素轨上的片段，跳到它出现处并在画面里选中它；画面里选中元素时，轨道上高亮它那一段 */
        onClipPick={tl ? (clip, _track, atSeconds) => {
          if (tl.selection) tl.clearSelection()
          const body = clip.id.startsWith(LAYER_CLIP_PREFIX) ? clip.id.slice(LAYER_CLIP_PREFIX.length) : ''
          const src = clip.src ?? body.slice(0, body.lastIndexOf('@'))
          if (!src || clip.kind === 'audio') return
          const from = Math.round(clip.start * tl.fps)
          const span = Math.round(clip.duration * tl.fps)
          /* 指定了时刻（点疏密条、选区里的元素）就落在那一刻；否则落在片段靠前的位置而不是第一帧 ——
             很多元素第一帧还在淡入，几乎看不见 */
          const at = atSeconds !== undefined ? Math.round(atSeconds * tl.fps) : from + Math.min(Math.max(1, Math.round(span / 3)), 15)
          tl.selectSource(src, Math.min(Math.max(at, from), from + Math.max(0, span - 1)))
        } : inspector.close}
        persistKey={projectId || undefined}
        changed={tl?.meta ? tl.changed : undefined}
        onClearChanges={tl?.clearChanges}
        previewNote={tl ? '上次出片' : undefined}
        /* 实时预览下视频是上次出片、时长按当前工作稿排布：停用会被拉伸错位的成片混音波形 */
        filmMix={!tl?.meta}
        /* 画面里选中的元素对应轨道上的哪一段：按时间线实际展示的轨道列表匹配 */
        externalPick={tl && tl.selection?.kind === 'element' && !tl.selection.fromTimeline ? (() => {
          const hit = layerClipFor(monitorTracks, tl.selection.element.chain.slice(tl.selection.element.level).map((c) => c.src), tl.time)
          return hit ? sequenceClipKey(hit.trackId, hit.clipId) : null
        })() : null}
        /* 元素时段标记按成片帧率换算，只适用于成片模式；实时模式由 externalPick 在元素轨上高亮那一段 */
        marker={!tl?.meta && inspector.target?.kind === 'element' && inspector.target.element.placement ? {
          start: inspector.target.element.placement.startFrame / (timelineFps || DEFAULT_TIMELINE_FPS),
          end: inspector.target.element.placement.endFrame / (timelineFps || DEFAULT_TIMELINE_FPS),
          label: inspector.target.element.label,
        } : null}
        /* 成片模式的轨道能力按「轨道清单是否属于这个视频」判定；实时模式的轨道来自正在运行的源码，本来就对得上 */
        timelineOpsCapability={tl?.meta ? undefined : timelineOpsCapability}
        trackClipCapability={tl?.meta ? undefined : trackClipCapability}
        /* 上限按「能看清单帧」定：最细视野 = 12 帧（30fps 约 0.4 秒），
           一帧约占视野 1/12，足以逐帧对照。原来固定 1.5 秒视野，
           4 秒的片子只能放到 2.7 倍，根本看不到细节。 */
        maxZoom={Math.max(1, Math.min(240, (tl?.meta ? tl.duration * tl.fps : previewDuration * (timelineFps || DEFAULT_TIMELINE_FPS)) / 12))}
        disabled={tl ? !tl.meta : !previewReady}
        editsDisabled={realModifyBusy || realRenderBusy || remoteCreationBusy}
        onToggleLoop={clipRange => {
          const selected = clipRange ?? range.span
          const media = previewMediaRef.current
          if (!loopSpan && selected && tl?.meta) {
            tl.seekSeconds(selected.start)
            tl.play()
          } else if (!loopSpan && selected && media instanceof HTMLVideoElement) {
            if (media.currentTime < selected.start || media.currentTime >= selected.end) media.currentTime = selected.start
            void media.play().catch(() => setNotice('无法播放选区'))
          }
          rememberPlayback('selection', !loopSpan)
          setLoopSpan(!loopSpan)
        }}
        onSeek={transportSeek}
        onSpanChange={span => {
          range.setSpan(span)
          setLoopSpan(Boolean(span && playbackValue('selection')))
        }}
        onClearElement={() => {
          inspector.close()
          if (tl?.selection) tl.clearSelection()
        }}
        onClear={() => { range.reset(); setLoopSpan(false) }}
        trackActionBlockedReason={trackActionBlockedReason}
        trackReplacesRange={Boolean(range.span)}
        onTrackAction={actionSource && trackActionSource ? (action, track) => {
          if (actionBlocked) {
            setNotice(trackActionBlockedReason!)
            return
          }
          if (track.clips.length === 1 && hasAmbiguousClip(monitorTracks, track, track.clips[0])) {
            setNotice(AMBIGUOUS_CLIP_NOTICE)
            return
          }
          if (!track.clips.length) return
          if (previewMediaRef.current instanceof HTMLVideoElement) previewMediaRef.current.pause()
          const request = planTrackAction(action, track, trackActionSource)
          if (request) setTrackConfirmation({ contextKey: trackContextKey, request })
        } : undefined}
        pending={pending}
        onPendingDrop={() => setTrackConfirmation(null)}
        onPendingAccept={() => {
          if (!pending || actionBlocked) {
            setNotice('当前无法提交轨道调整，请核对制作模式和修改目标。')
            return
          }
          if (range.span) { range.reset(); setLoopSpan(false) }
          void submitRealModify(pending.brief, pending.span, undefined, undefined, undefined, pending.selection)
            .then(ok => { if (ok) setTrackConfirmation(previous => previous?.request === pending ? null : previous) })
        }}
        annotation={{
          key: JSON.stringify([inspector.annotation.key, Boolean(tl), actionHash, actionVersion]),
          hasTarget: inspector.annotation.hasTarget,
          canAppend: draftComposeState?.canAppend,
          stageSelected: tl ? Boolean(tl.selection && !(tl.selection.kind === 'element' && tl.selection.fromTimeline)) : Boolean(inspector.target),
          blocked: previewRenderActive || busyNow || workbenchBusy || Boolean(pending) || backendCapability.status === 'connection_error',
          add: ({ span, clip, track }, text, append, sendNow) => {
            if (previewRenderActive) throw new Error('请返回实时编辑后再批注。')
            if (tl && (!tl.meta || !tl.worktree?.sourceHash || tl.worktree.operationBusy || tl.reloading || tl.runtimeError || tl.buildError)) {
              throw new Error('实时工作稿尚未就绪，请稍后重新选择。')
            }
            if (!tl && isHistoricalVersion) throw new Error('请切回最新成片后再引用选区。')
            if (clip && track) {
              if (!actionSource) throw new Error(trackClipCapability.reason || '请等待当前轨道版本校验完成。')
              if (hasAmbiguousClip(monitorTracks, track, clip)) throw new Error(AMBIGUOUS_CLIP_NOTICE)
            }
            const ok = selectTimeRange(span, clip && track ? {
              live: Boolean(tl), clipId: clip.id, trackId: track.id, trackName: track.name,
              clipName: clip.name, sourceHash: actionHash,
            } : undefined, {
              liveHash: tl?.worktree?.sourceHash, text, append,
            })
            if (!ok) return false
            if (typeof ok === 'object') return true
            if (typeof ok === 'string') onTimelineNote(ok, true)
            else onTimelineNote(text, false, sendNow)
            return true
          },
        }}
      />
          ) : (() => {
            const targetSec = framing?.project?.targetDurationMs ? Math.max(1, framing.project.targetDurationMs / 1000) : 0
            const rulerSec = targetSec > 0 ? targetSec : 10
            const rulerStep = rulerSec <= 6 ? 1 : rulerSec <= 15 ? 2 : rulerSec <= 30 ? 5 : 10
            const rulerTicks: number[] = []
            for (let t = rulerStep; t < rulerSec; t += rulerStep) rulerTicks.push(t)
            rulerTicks.push(rulerSec)
            const emptyFps = framing?.project?.fps ?? (timelineFps || 30)
            return (
              <div className="wb-tl wb-tl-empty-slot" aria-label="多轨时间线">
                <div className="wb-tl-head wb-tl-empty-head">
                  <MonitorTransport
                    key={viewKey}
                    {...transportProps}
                    disabled
                    tools={{ start: <span className="wb-tl-empty-title"><UiIcon icon={SemIcons.layers} size="xs" />时间线 <span className="wb-tl-track-count">0 轨</span></span>, end: null }}
                    currentTime={0}
                    duration={targetSec}
                    cuts={[]}
                    playing={false}
                    onSeek={() => {}}
                  />
                </div>
                <div className="wb-tl-empty-workspace">
                  <div className="wb-tl-empty-ruler" aria-hidden="true">
                    <span className="wb-tl-empty-gutter">{Number(emptyFps.toFixed(2))} fps</span>
                    <div className="wb-tl-empty-scale">
                      <span className="wb-tl-empty-origin">0帧</span>
                      {rulerTicks.map((t) => (
                        <span
                          key={t}
                          className="wb-tl-empty-tick"
                          style={{ left: `${(t / rulerSec) * 100}%` }}
                          data-edge={t === rulerSec ? 'end' : undefined}
                        >
                          {Number.isInteger(t) ? `${t}s` : `${t.toFixed(1)}s`}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div className="wb-tl-empty-bed" aria-hidden="true" />
                </div>
              </div>
            )
          })()}
          </div>
      </>
      {/* 缩略条与交付信息行已按要求移除：
          缩略条是「这一档画面有哪几个版本」，和控制台的「场景版本」页签重复；
          交付信息（最终文件 / 输出规格 / 审片 / 检查）属于交付环节，
          挂在监看器下面只是把画面往下挤。画面区只留画面本身。 */}
      {/* 运行状态已移到画面上方的状态行（MonitorStatusLine），这里不再重复 */}
      <MonitorProblemsCollapsed problems={monitorProblems} expandedId={expandedProblemId}
                                onToggle={toggleProblem} onLocate={locateProblem} onAskFix={askFix} />

    </div>
  )
})

function formatMonitorCreationStatus(activity: ActiveCreationLiveActivity | null | undefined): string {
  /* 一行只说「现在在做什么」；步数和耗时由状态行另列，叙述原文在左栏对话里，不往这一行里塞 */
  if (!activity) return '正在制作'
  if (activity.activeActivity === 'tool' && activity.activeToolName) {
    const n = activity.activeToolName.toLowerCase()
    if (n === 'read_image' || n === 'imageview' || n === 'view_image') return '正在审看画面'
    if (n === 'write' || n === 'edit' || n === 'filechange' || n === 'apply_patch') return '正在写画面代码'
    if (n === 'read') return '正在读技能与工程文件'
    if (n === 'bash' || n === 'commandexecution' || n === 'shell') return '正在运行出图或分析命令'
    if (n === 'web_search' || n === 'web_fetch' || n === 'websearch') return '正在查参考资料'
    if (n === 'plan') return '正在整理计划'
    if (n === 'imagegeneration') return '正在生成参考图'
    return `正在调用 ${activity.activeToolName}`
  }
  if (activity.activeActivity === 'diagnostic') {
    const d = activity.activeDiagnosticDetail?.trim()
    return d ? (d.length > 48 ? `${d.slice(0, 48)}…` : d) : '连接波动，正在自动重试'
  }
  if (activity.activeActivity === 'thinking') return '正在思考'
  if (activity.activeActivity === 'text') return '正在说明进展'
  return creationPhaseLabel(activity.phase)
}
