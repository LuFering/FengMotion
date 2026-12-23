import { versionBadgeLabel } from '@/features/workbench/model/versionIdentity'
import type * as React from 'react'
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { cutPoints, primarySequence } from '@/features/workbench/model/timelineGroups'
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
import { lazy } from 'react'
import { useTimelineSplit } from '@/features/workbench/hooks/stage/useTimelineSplit'
import { formatMediaTime } from '@/features/workbench/model/previewGeometry'
import { duplicateClip } from '@/features/workbench/model/timelineEdit'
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
import type { ElementInspector } from '@/features/workbench/hooks/stage/useElementInspector'
import { LAYER_CLIP_PREFIX, layerClipFor, type LivePreview } from '@/features/workbench/hooks/stage/useLivePreview'
import { sequenceClipKey } from '@/features/workbench/model/sequenceManifest'
import { monitorNoticePlacement } from '@/features/workbench/model/monitorNotice'
import { liveStageMode } from '@/features/workbench/model/liveFallback'
import { FILM_FPS } from '@/demo/timeline'
import { useMediaPlaying } from '@/features/workbench/hooks/stage/useMediaPlaying'
import { nativeTimelineForWorktree } from '@/features/workbench/model/nativeTimelineIdentity'
import { useProjectTracks } from '@/features/workbench/hooks/projectTracks'
import { useAwaitingSketch } from '@/features/workbench/hooks/stage/useAwaitingSketch'

const WorkbenchTimeline = lazy(() => import('@/features/workbench/components/WorkbenchTimeline').then(module => ({ default: module.WorkbenchTimeline })))
import { sketchChoiceMessage } from '@/features/chat/model/sketchChoice'

/* 没有任何轨道来源时的空集合：共享引用，避免每次渲染都给时间线一个新数组。 */
const NO_TRACKS: ReturnType<typeof useProjectTracks>['tracks'] = []

export interface WorkbenchMonitorProps {
  framing?: import('../MonitorStageEmpty').FramingOptions
  reviewCues?: import('../../model/reviewCues').TimelineReview
  projectName: string
  immersive: boolean
  onToggleImmersive: () => void
  /** 状态行里的「停止」：停掉本地任务（与托盘、对话里的停止同一处理）；不给就不显示停止 */
  onStopTask?: (taskId: string) => void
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
  clearTimeRange: ReturnType<typeof useTimeRangeTarget>['clearTimeRange']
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
  referenceTimeline: ReturnType<typeof useTimelineManifest>['referenceTimeline']
  remoteCreationBusy: boolean
  retryBackendCapability: () => void
  review: ReturnType<typeof useWorkbenchReview>
  sceneFilmMeta: ReturnType<typeof useVisualSelection>['sceneFilmMeta']
  selectTimeRange: ReturnType<typeof useTimeRangeTarget>['selectTimeRange']
  selectedVisual: ReturnType<typeof useVisualSelection>['selectedVisual']
  sequenceManifest: ReturnType<typeof useTimelineManifest>['sequenceManifest']
  sequenceMovePending: ReturnType<typeof useTimelineManifest>['sequenceMovePending']
  setAgentReply: ReturnType<typeof useProjectRender>['setAgentReply']
  setBottomTab: React.Dispatch<React.SetStateAction<'versions' | 'activity' | 'changes'>>
  setFilmRenderError: ReturnType<typeof useProjectRender>['setFilmRenderError']
  setLoopSpan: React.Dispatch<React.SetStateAction<boolean>>
  setNotice: React.Dispatch<React.SetStateAction<string>>
  setPreviewDuration: React.Dispatch<React.SetStateAction<number>>
  setPreviewFailed: React.Dispatch<React.SetStateAction<boolean>>
  setPreviewReady: (ready: boolean) => void
  setPreviewTime: React.Dispatch<React.SetStateAction<number>>
  setSequenceMovePending: ReturnType<typeof useTimelineManifest>['setSequenceMovePending']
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
}

/**
 * 工作台中间的监看器：画面区，视频预览下方的时间线（片段与轨道操作转成待确认的修改请求），
 * 以及提示、进行中任务和问题列表。
 */
export function WorkbenchMonitor({ framing, reviewCues, projectName, immersive, onToggleImmersive, onStopTask, projectId, inspector, live, askAiLive, workbenchBusy, agentReply, askFix, awaitingActive, backendCapability, chat, clearTimeRange, expandedProblemId, filmProject, filmRenderError, focusFeedback, liveTask, locateProblem, loopSpan, manifestStatus, monitorProblems, notice, openEdit, openReview, overlayGuides, previewDuration, previewLocation, previewMediaRef, previewReady, previewTime, projectTask, range, realModifyBusy, realRenderBusy, referenceTimeline, remoteCreationBusy, retryBackendCapability, review, sceneFilmMeta, selectTimeRange, selectedVisual, sequenceManifest, sequenceMovePending, setAgentReply, setBottomTab, setFilmRenderError, setLoopSpan, setNotice, setPreviewDuration, setPreviewFailed, setPreviewReady, setPreviewTime, setSequenceMovePending, setTrayOpen, setUsedResources, sourceCreationBusy, stage, stageLead, stageLive, stageRef, submit, submitProjectRender, submitRealModify, timelineFps, timelineManifest, timelineOpsCapability, toggleProblem, trackClipCapability, usedResources, viewedPreview }: WorkbenchMonitorProps) {
  /* 上一轮停在样图确认点：画面区直接放大这张图（只看本项目最新一轮；对话里选过就消失） */
  const awaitingSketch = useAwaitingSketch(projectId, null, chat.messages)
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
  /* 画面区与时间线同一个判定：实时没就绪 / 运行出错且有成片 → 放成片，时间线也控制成片（见 model/liveFallback.ts） */
  const liveStage = liveStageMode(live, viewedPreview?.media === 'video' && !!viewedPreview.file)
  const tl = liveStage === 'live' ? live : null
  const nativeTimeline = tl?.meta
    ? nativeTimelineForWorktree(timelineManifest, tl.worktree, projectId, tl.duration) : null
  /* 项目自己的轨道：实时预览与成片清单都拿不到结构时，时间线仍显示项目当前的真实结构。
     它不是对成片的猜测，也不参与任何修改判定——只解决「没出片就一片空白」。 */
  const projectTracks = useProjectTracks(projectId)
  const fallbackTracks = !tl?.meta && !timelineManifest && !referenceTimeline ? projectTracks.tracks : NO_TRACKS
  const monitorTracks = tl?.meta ? (nativeTimeline?.tracks ?? tl.tracks) : (timelineManifest ?? referenceTimeline)?.tracks ?? fallbackTracks
  const monitorDuration = tl?.meta ? tl.duration : previewDuration
  const verified = !!tl?.meta || !!timelineManifest
  const mainTrack = useMemo(() => verified ? primarySequence(monitorTracks, monitorDuration) : null, [verified, monitorTracks, monitorDuration])
  const cuts = useMemo(() => verified ? cutPoints(mainTrack ? [mainTrack] : monitorTracks, monitorDuration) : [], [verified, mainTrack, monitorTracks, monitorDuration])
  /* 键里带上模式：实时 → 成片切换时片子 id 不变，但成片 <video> 这时才挂上，监听要重挂 */
  const filmPlaying = useMediaPlaying(previewMediaRef, `${tl?.meta ? 'live' : 'film'}:${viewedPreview?.id ?? ''}`)
  const [filmMuted, setFilmMuted] = useState(false)
  const [repeatFilm, setRepeatFilm] = useState(false)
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
  }, [previewMediaRef, tl?.meta, viewedPreview?.id])
  /* 打开 / 切换版本时避开空白片头（R6-G1）：定位到首个有主体的帧，判不出就到片长 40%（model/openingFrame.ts）。
     实时与成片同一个结果、同一套条件：每个「模式 + 版本」只定位一次；播放头不在 0 或正在播（用户动过）就不动；
     有定位目标（审阅意见、引用）时让给它；刚出片要自动播放的版本也不动（从 0 播）。
     自动定位的那一帧记在 autoAt：用户按播放时若还停在那儿，先回到 0 再播（与成片卡一致）。 */
  const opening = useFirstContentFrame(viewedPreview?.media === 'video' ? viewedPreview.file : null)
  const viewKey = viewedPreview ? `${tl?.meta ? 'live' : 'film'}:${viewedPreview.id}` : null
  const openedFor = useRef<string | null>(null)
  const autoAt = useRef<{ key: string; t: number } | null>(null)
  const autoplayFor = useRef<number | null>(null)
  const positionOpening = useEffectEvent(() => {
    if (!viewedPreview || !viewKey || opening === undefined || openedFor.current === viewKey) return
    const done = () => { openedFor.current = viewKey }
    if (autoplayFor.current !== null && viewedPreview.revision === autoplayFor.current) return done()
    if (previewLocation?.visualId === viewedPreview.id && previewLocation.timeSeconds !== undefined) return done()
    if (!opening || opening.t <= 0) return done()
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
  useEffect(() => positionOpening(), [viewKey, opening, previewReady, tl?.meta])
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
  }, [previewMediaRef, tl?.meta, viewKey, setPreviewTime])
  /* 实时：时间线播放键与空格键走这里（实时画面的播放只经它和外壳，外壳不回报「按下播放」这一动作） */
  const toggleLive = () => {
    if (!tl) return
    const at = autoAt.current
    if (!tl.playing) autoAt.current = null
    if (!tl.playing && at?.key === viewKey && rewindOnPlay(tl.time, at.t)) { tl.seekFrame(0); tl.play(); return }
    tl.toggle()
  }
  const toggleLiveRef = useRef(toggleLive)
  useEffect(() => { toggleLiveRef.current = toggleLive })
  /* 空格键切换实时草稿播放：焦点在输入框/按钮/滑块里时不抢（与成片模式 useElementInspector 同规则） */
  useEffect(() => {
    if (!tl?.meta) return
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return
      const editing = e.composedPath().some((node) => node instanceof HTMLElement
        && (node.isContentEditable || /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(node.tagName) || node.getAttribute('role') === 'slider'))
      if (editing) return
      e.preventDefault()
      toggleLiveRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [tl?.meta])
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
  /* 画面外顶边一行仅用于运行中（带停止按钮）或出片失败（可关闭）；并入跨页共享的 useActiveCreation，
     确保从对话页发起制作后工作台顶边也能实时跳动当前步骤与最新叙述，不再死停在旧预览画面上。 */
  const creationStatusText = creation
    ? (creation.cancelling ? '正在停止制作' : creation.queued ? '排队等待开始' : formatMonitorCreationStatus(creation.liveActivity))
    : null
  const runningLabel = liveTask ? `${liveTask.state} · ${liveTask.label}`
    : creationStatusText ? creationStatusText
    : realRenderBusy ? '正在出片'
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
      : null
  const monitorStatus: MonitorStatus | null = runningLabel
    ? { kind: 'running', label: runningLabel, stopping: (!liveTask && creation?.cancelling) || (!!cancelStatus && !cancelStatus.error), stopError: creation?.cancelling ? undefined : cancelStatus?.error, startedAt: statusStartedAt, onStop: stopRunning, steps: creation?.liveActivity?.toolCount ?? null }
    : filmRenderError
      ? { kind: 'failed', label: '出片失败', detail: filmRenderError.slice(0, 300), onDismiss: () => setFilmRenderError('') }
      : null
  const toggleFilmMute = () => {
    const media = previewMediaRef.current
    if (media instanceof HTMLVideoElement) media.muted = !media.muted
  }
  const toggleFilm = () => {
    const media = previewMediaRef.current
    if (!(media instanceof HTMLVideoElement)) return
    if (media.paused || media.ended) void media.play().catch(() => setNotice('无法播放'))
    else media.pause()
  }
  const transportSeek = (seconds: number) => {
    if (tl) { tl.pause(); tl.seekSeconds(seconds); return }
    const media = previewMediaRef.current
    if (media instanceof HTMLVideoElement) { media.currentTime = seconds; setPreviewTime(seconds) }
  }
  const showTimeline = timelineOpen && !immersive
  const transportProps = {
    timelineOpen,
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
    onToggleRepeat: !tl?.meta && !loopSpan ? () => setRepeatFilm(value => !value) : undefined,
    cuts, playing: tl?.meta ? tl.playing : filmPlaying, onToggle: tl?.meta ? toggleLive : toggleFilm,
    muted: tl?.meta ? undefined : filmMuted,
    onToggleMuted: tl?.meta ? undefined : toggleFilmMute,
    currentTime: tl ? tl.time : previewTime, duration: monitorDuration,
    fps: tl?.meta ? tl.fps : timelineFps, disabled: tl ? !tl.meta : !previewReady,
  }
  const transport = (reveal?: (time: number) => void) => (
    <MonitorTransport key={viewKey} {...transportProps} onSeek={time => { reveal?.(time); transportSeek(time) }} />
  )
  return (
    <div className="fw-monitor" ref={monitorRef}>
      <MonitorStatusLine status={monitorStatus} />
      <MonitorVisual
        framing={framing}
        projectName={projectName}
        inspector={inspector}
        live={live}
        liveStage={liveStage}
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
        loopSpan={loopSpan}
        notice={notice}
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
        setNotice={setNotice}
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
        viewedPreview={viewedPreview}
      />
      {(viewedPreview?.media === 'video' || Boolean(tl?.meta)) && <>
      {!showTimeline && <MonitorTransport key={viewKey} {...transportProps} onSeek={transportSeek} />}
      {/* 画面与时间线的分隔条：上下拖动分高度，双击回到自动 */}
      <div className="fw-tl-split" hidden={!showTimeline} role="separator" aria-orientation="horizontal" aria-label="调整时间线高度" tabIndex={0}
           data-sized={timelineHeight !== null || undefined} {...splitHandle} />
      <div className="fw-tl-slot" hidden={!showTimeline} data-sized={timelineHeight !== null || undefined} style={timelineHeight !== null ? { height: timelineHeight } : undefined}>
      <WorkbenchTimeline
        transport={showTimeline ? transport : undefined}
        reviewCues={reviewCues}
        filmMediaRef={tl?.meta ? undefined : previewMediaRef}
        filmPlaying={!tl?.meta && filmPlaying}
        key={viewedPreview?.id ?? 'live'} videoUrl={viewedPreview?.file ?? ''}
        duration={tl?.meta ? tl.duration : previewDuration} currentTime={tl ? tl.time : previewTime} span={range.span}
        fps={tl?.meta ? tl.fps : timelineFps}
        /* 实时模式的轨道来自运行中的片段登记（和出片时采集的是同一套），一定属于当前源码 */
        tracks={monitorTracks}
        /* 版本标签已由顶栏版本胶囊显示，时间线顶栏不再重复第三处「成片 vN」 */
        versionLabel={tl?.meta ? '实时' : viewedPreview?.origin === 'scene' ? `成片 ${versionBadgeLabel(viewedPreview)}` : versionBadgeLabel(viewedPreview)}
        tracksVerified={verified}
        trackStatus={tl?.meta ? undefined : trackClipCapability && !trackClipCapability.allowed ? trackClipCapability.reason : (manifestStatus === 'loading' ? '正在读取轨道信息' : manifestStatus === 'missing' ? '当前项目没有轨道清单' : manifestStatus === 'invalid' ? '轨道清单格式无效' : manifestStatus === 'error' ? '轨道信息读取失败' : !sequenceManifest?.sourceHash || !sceneFilmMeta?.sourceHash ? '缺少版本校验信息，无法确认轨道归属' : '轨道清单与当前版本不匹配')}
        looping={loopSpan}
        note={tl?.meta ? (tl.layersPending ? '采集元素…' : '实时') : undefined}
        /* 实时模式：点元素轨上的片段，跳到它出现处并在画面里选中它；画面里选中元素时，轨道上高亮它那一段 */
        onClipPick={tl ? (clip, _track, atSeconds) => {
          if (!clip.id.startsWith(LAYER_CLIP_PREFIX)) return
          const body = clip.id.slice(LAYER_CLIP_PREFIX.length)
          const src = body.slice(0, body.lastIndexOf('@'))
          const from = Math.round(clip.start * tl.fps)
          const span = Math.round(clip.duration * tl.fps)
          /* 指定了时刻（点疏密条、选区里的元素）就落在那一刻；否则落在片段靠前的位置而不是第一帧 ——
             很多元素第一帧还在淡入，几乎看不见 */
          const at = atSeconds !== undefined ? Math.round(atSeconds * tl.fps) : from + Math.min(Math.max(1, Math.round(span / 3)), 15)
          tl.selectSource(src, Math.min(Math.max(at, from), from + Math.max(0, span - 1)))
        } : undefined}
        persistKey={projectId || undefined}
        changed={tl?.meta ? tl.changed : undefined}
        onClearChanges={tl?.clearChanges}
        onSpanAsk={tl?.meta ? askAiLive : undefined}
        askBusy={workbenchBusy}
        previewNote={tl ? '上次出片' : undefined}
        externalPick={tl && tl.selection?.kind === 'element' ? (() => {
          const hit = layerClipFor(tl.tracks, tl.selection.element.chain.slice(tl.selection.element.level).map((c) => c.src), tl.time)
          return hit ? sequenceClipKey(hit.trackId, hit.clipId) : null
        })() : null}
        marker={inspector.target?.kind === 'element' && inspector.target.element.placement ? {
          start: inspector.target.element.placement.startFrame / (timelineFps || FILM_FPS),
          end: inspector.target.element.placement.endFrame / (timelineFps || FILM_FPS),
          label: inspector.target.element.label,
        } : null}
        /* 成片模式的轨道能力按「轨道清单是否属于这个视频」判定；实时模式的轨道来自正在运行的源码，本来就对得上 */
        timelineOpsCapability={tl?.meta ? undefined : timelineOpsCapability}
        trackClipCapability={tl?.meta ? undefined : trackClipCapability}
        /* 上限按「能看清单帧」定：最细视野 = 12 帧（30fps 约 0.4 秒），
           一帧约占视野 1/12，足以逐帧对照。原来固定 1.5 秒视野，
           4 秒的片子只能放到 2.7 倍，根本看不到细节。 */
        maxZoom={Math.max(1, Math.min(240, (tl?.meta ? tl.duration * tl.fps : previewDuration * 30) / 12))}
        disabled={(tl ? !tl.meta : !previewReady) || realModifyBusy || realRenderBusy || remoteCreationBusy}
        onToggleLoop={() => {
          const media = previewMediaRef.current
          if (!loopSpan && range.span && media instanceof HTMLVideoElement) {
            if (media.currentTime < range.span.start || media.currentTime >= range.span.end) media.currentTime = range.span.start
            void media.play().catch(() => setNotice('无法播放选区'))
          }
          setLoopSpan((on) => !on)
        }}
        onSeek={transportSeek}
        onSpanChange={range.setSpan} onSpanCommit={selectTimeRange} onClear={clearTimeRange}
        onClipReference={(clip, track) => {
          if (!viewedPreview) return
          if (!tl && !trackClipCapability.allowed) {
            setNotice(trackClipCapability.reason || '当前轨道片段无法作为修改目标')
            return
          }
          const maxDuration = tl?.meta ? tl.duration : previewDuration
          const span = { start: clip.start, end: Math.min(maxDuration, clip.start + clip.duration) }
          if (span.end <= span.start) return
          const clipLabel = `${viewedPreview.tierLabel} · ${track.name} · ${clip.name} · ${formatMediaTime(span.start)}–${formatMediaTime(span.end)}`
          const clipSourceHash = tl?.worktree?.sourceHash ?? timelineManifest?.sourceHash ?? sceneFilmMeta?.sourceHash ?? null
          selectTimeRange(span, {
            clipId: clip.id,
            trackId: track.id,
            trackName: track.name,
            clipName: clip.name,
            label: clipLabel,
            sourceHash: clipSourceHash,
          })
          focusFeedback()
        }}
        onClipAction={(action, clip, track) => {
          /* 删除 / 复制 / 拆分同样不直接改代码：转成一条明确的请求，
             由用户确认后交给 AI。复制先按同轨约束算出合法落点。 */
          if (previewMediaRef.current instanceof HTMLVideoElement) previewMediaRef.current.pause()
          let brief = ''
          let next = { start: clip.start, duration: clip.duration }
          let intent: 'move' | 'trim-start' | 'trim-end' = 'move'
          if (action === 'remove') {
            brief = `删掉「${track.name}」轨道上的「${clip.name}」这一整段，其余内容与时间不变。`
          } else if (action === 'split') {
            brief = `在 ${formatMediaTime(previewTime)} 把「${track.name}」轨道上的「${clip.name}」切成两段，切点前后内容连续、总时长不变；其余内容不动。`
          } else {
            const placed = track ? duplicateClip(track, clip, clip.start + clip.duration, previewDuration) : null
            if (!placed) { setNotice('这条轨道没有放得下的空位，先挪开别的片段再复制。'); return }
            next = { start: placed.clip.start, duration: placed.clip.duration }
            intent = 'move'
            brief = `把「${track.name}」轨道上的「${clip.name}」复制一份，放到 ${formatMediaTime(placed.clip.start)} 开始，原片段保留；其余内容不动。`
          }
          setSequenceMovePending({ item: clip, next, brief, intent, label: action === 'remove' ? '删除' : action === 'split' ? '拆分' : '复制' })
        }}
        pending={sequenceMovePending}
        onPendingAccept={() => {
          if (!sequenceMovePending) return
          const request = sequenceMovePending
          const maxDur = tl?.meta ? tl.duration : previewDuration
          const span = 'item' in request
            ? { start: request.item.start, end: Math.min(maxDur, request.item.start + request.item.duration) }
            : null
          void (span && span.end > span.start ? submitRealModify(request.brief, span) : submit(request.brief))
            .then((ok) => { if (ok) setSequenceMovePending((current) => current === request ? null : current) })
        }}
        onPendingDrop={() => setSequenceMovePending(null)}
        onSequenceMove={(item, next, intent, track) => {
          /* 拖动片段不直接改代码，也不假装能写进输入框：
             LeiBox 输入框是官方原版、文本不收外部控制。所以把这次调整
             记成一条「待发送的调整」，由用户确认后提交给 AI。 */
          if (previewMediaRef.current instanceof HTMLVideoElement) previewMediaRef.current.pause()
          const from = formatMediaTime(item.start)
          const to = formatMediaTime(next.start)
          const before = (item.duration).toFixed(2)
          const after = (next.duration).toFixed(2)
          const brief = intent === 'trim-start'
            ? `把「${item.name}」的起点从 ${from} 改到 ${to}，时长由 ${before} 秒变为 ${after} 秒；其余元素与节奏不变。`
            : intent === 'trim-end'
              ? `把「${item.name}」的终点改到 ${formatMediaTime(next.start + next.duration)}，时长由 ${before} 秒变为 ${after} 秒；其余元素与节奏不变。`
              : `把「${item.name}」从 ${from} 移到 ${to}，时长保持 ${before} 秒；其余元素与节奏不变。`
          setSequenceMovePending({ item, next, brief: `目标轨道「${track.name}」。${brief}`, intent })
        }}
        onTrackAction={(action, track) => {
          /* 轨道显隐也不直接改代码：生成一条明确的请求，确认后交给 AI。
             这样时间线看到的始终是「工程当前真实版本」，不出现 UI 先行撒谎。 */
          if (previewMediaRef.current instanceof HTMLVideoElement) previewMediaRef.current.pause()
          const parts = track.name.split(/\s*[·・]\s*/, 2)
          const title = parts.length > 1 ? parts[1] : track.name
          const brief = action === 'toggle-visibility'
            ? (track.hidden
              ? `把「${title}」这条轨道重新显示出来，其他轨道、元素和时间不变。`
              : `把「${title}」这条轨道隐藏起来（不参与画面），其他轨道、元素和时间不变。`)
            : (track.muted
                ? `取消「${title}」这条轨道的静音，恢复它的声音，画面和其他轨道不变。`
                : `把「${title}」这条轨道静音，保留画面但不发声，其他轨道和元素不变。`)
          const label = action === 'toggle-visibility'
            ? (track.hidden ? '显示轨道' : '隐藏轨道')
            : (track.muted ? '取消静音' : '静音轨道')
          setSequenceMovePending({ brief, label })
        }} />
      </div>
      </>}
      {/* 同一条 notice 只显示一处（判定见 model/monitorNotice.ts）：有画面时在画面右上浮条（MonitorVisual），
          其余情况（实时画面、素材预览、空态）画面里没有浮条，就在这里显示 —— 轨道操作失败等提示不会丢。 */}
      {notice && monitorNoticePlacement(!!viewedPreview, !!tl) === 'bar' && (
        <button type="button" className="fw-mon-notice" onClick={() => setNotice('')}>
          {notice}<UiIcon icon={SemIcons.close} className="ml-1 inline size-3" />
        </button>
      )}

      {/* 缩略条与交付信息行已按要求移除：
          缩略条是「这一档画面有哪几个版本」，和控制台的「场景版本」页签重复；
          交付信息（最终文件 / 输出规格 / 审片 / 检查）属于交付环节，
          挂在监看器下面只是把画面往下挤。画面区只留画面本身。 */}
      {/* 运行状态已移到画面上方的状态行（MonitorStatusLine），这里不再重复 */}
      <MonitorProblemsCollapsed problems={monitorProblems} expandedId={expandedProblemId}
                                onToggle={toggleProblem} onLocate={locateProblem} onAskFix={askFix} />

    </div>
  )
}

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
