import { useSlidingIndicator } from '@/shared/hooks/useSlidingIndicator'
import { rememberTracks } from '@/features/bots/services/crewTracks'
import { usePreviewTaskId } from '@/features/bots/components/taskPreviewContext'
import { previewTarget } from '../model/reviewPreview'
import { useCrew } from '@/features/bots/components/crewContext'
import { quietSpans } from '../model/crewReview'
import { frameAwareMaxZoom, isTimelineShortcutKey } from '@/features/workbench/model/timelineControls'
import { TimelineFilmstrip } from './Filmstrip'
import { useAudioPeaks } from '../hooks/useAudioPeaks'
import { useTimelineGutter } from '../hooks/stage/useTimelineGutter'
import { AudioWaveform } from './timeline/AudioWaveform'
import type { TimelinePlayback } from '@/features/workbench/components/timeline/TimelineHead'
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent, ReactNode } from 'react'
/* 时间轨道图标全部用 lucide（第三轮统一）：选区起止用 |< >|，与原 phosphor CaretLine 语义一致。 */
import { usePlaybackPreference } from '@/features/workbench/model/playbackPreferences'
import { formatMediaTime, formatTenths } from '@/shared/lib/time'
import { sequenceClipKey as clipKey, type SequenceEntry, type SequenceTrack } from '@/features/workbench/model/sequenceManifest'
import type { CapabilityResult } from '@/features/workbench/services/workbenchCapabilityEvaluator'
import '@/features/workbench/styles/workbench-timeline.css'
import { TimelineAnnotation, type TimelineTarget } from './timeline/TimelineAnnotation'
import { TimelineLocator } from './timeline/TimelineLocator'
import { TimelineHead } from '@/features/workbench/components/timeline/TimelineHead'
import { adjacentBoundary, adjacentFrame, lastFrameOfRange, anchoredViewStart, clamp, clipLabel, displayClip, filmstripSampleCount, focusWindow, playheadLabel, tickLabel } from '@/features/workbench/components/timeline/timelineDisplay'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { TimelineRows, TrackControls } from '@/features/workbench/components/timeline/TimelineRows'
import { TimelineRuler, TimelineNotes } from '@/features/workbench/components/timeline/TimelineRuler'
import { ReviewHandoff } from './timeline/ReviewHandoff'
import { HoverFrame } from '@/features/workbench/components/timeline/HoverFrame'
import {
  adjacentCut, categoryOf, cutPoints, defaultCollapsed, elementsInSpan, groupTracks, primarySequence, sceneIndexAt, prominentClipAt, searchClips, snapTo,
  type SpanElement, type TrackGroup,
} from '@/features/workbench/model/timelineGroups'

export type WorkbenchTimelineSpan = { start: number; end: number }

export interface WorkbenchTimelineProps {
  transport?: (reveal: (time: number) => void, locator: ReactNode) => ReactNode
  onPause: () => number
  reviewCues?: import('../model/reviewCues').TimelineReview
  videoUrl: string
  duration: number
  currentTime: number
  /** 工程声明的帧率；没有就不显示，也不假装能按帧微调。 */
  fps?: number
  /** 真实轨道清单；为空时只有一条成片轨。 */
  tracks?: SequenceTrack[]
  versionLabel?: string
  tracksVerified?: boolean
  trackStatus?: string
  multitrackSplit?: { allowed: boolean; reason?: string; onTrigger: () => void }
  span: WorkbenchTimelineSpan | null
  disabled: boolean
  /** 仅禁用写/提交操作（AI 制作中允许只读浏览时间线、展开轨组、点选片段与拖动播放头） */
  editsDisabled?: boolean
  looping: boolean
  maxZoom: number
  onSeek: (seconds: number) => void
  onScrub?: (seconds: number) => void
  onScrubEnd?: () => void
  onSpanChange: (span: WorkbenchTimelineSpan | null) => void
  onClearElement: () => void
  annotation: {
    key: string
    hasTarget: boolean
    canAppend?: boolean
    blocked: boolean
    stageSelected: boolean
    add: (target: TimelineTarget, text: string, append?: boolean) => boolean
  }
  onClear: () => void
  onToggleLoop: () => void
  /** 播放 / 暂停；不给就不显示播放键 */
  playback?: TimelinePlayback
  /** 成片播放时逐帧读它的时间画播放头（timeupdate 每秒只有约 4 次，播放头会一跳一跳）；实时模式不给 */
  filmMediaRef?: React.RefObject<HTMLVideoElement | HTMLImageElement | null>
  filmPlaying?: boolean
  /** 轨道显隐与静音在原确认条中等待确认。 */
  pending?: { brief: string; label?: string } | null
  onPendingAccept?: () => void
  onPendingDrop?: () => void
  onTrackAction?: (action: 'toggle-visibility' | 'toggle-muted', track: SequenceTrack) => void
  soloTrackId?: string | null
  onToggleSolo?: (track: SequenceTrack | null) => void
  lockedTrackIds?: ReadonlySet<string>
  onToggleLock?: (track: SequenceTrack) => void
  timelineOpsCapability?: CapabilityResult
  trackClipCapability?: CapabilityResult
  /** 画面上选中的元素出现的时间段：只画一条标记，不当成修改选区 */
  marker?: { start: number; end: number; label: string } | null
  /** 点了轨道上的某个片段（定位之外的额外动作，例如实时模式下在画面里选中这个元素）；at = 想看的那一刻（秒） */
  onClipPick?: (clip: SequenceEntry, track: SequenceTrack, at?: number) => void
  /** 外部要求选中的片段（画面里选中元素时，高亮它在元素轨上的那一段）；clipKey(轨道, 片段) */
  externalPick?: string | null
  /** 轨道区标题旁的一句说明（例如「正在采集元素轨」） */
  note?: string
  /** 记住各类别抽屉收起 / 展开的键（按项目） */
  persistKey?: string
  /** 改过的元素（源码位置），轨道上打点标出 */
  changed?: ReadonlySet<string>
  onClearChanges?: () => void
  /** 悬停预览画面的来源说明（实时模式下是「上次出片」） */
  previewNote?: string
  /**
   * 成片混音波形是否对应当前时间线。实时模式下视频是「上次出片」、时长却按当前工作稿排布，
   * 上次成片的混音会被拉伸错位；传 false 时不解码、不画混音行，只留干净的轨道条。
   */
  filmMix?: boolean
}

type Drag = {
  pointerId: number
  kind: 'create' | 'start' | 'end'
  anchor: number
  x: number
  original: WorkbenchTimelineSpan | null
  originalTime: number
  moved: boolean
  viewStart: number
  viewWidth: number
}
const round = (v: number) => Math.round(v * 1000) / 1000
const NO_TRACKS: SequenceTrack[] = []
const TICK_STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600]
/** 刻度步长：按轨道区实际宽度定刻度数（每个时码至少留 80px），窄面板上不会叠字 */
const tickStepFor = (visible: number, maxTicks = 7) => TICK_STEPS.find((s) => visible / s <= maxTicks) ?? 7200
const TICK_MIN_PX = 80
const TICK_CHAR_PX = 7
/** 拖动 / 点击离切点这么近（像素）就贴上去 */
const SNAP_PX = 6

export function WorkbenchTimeline({
  transport, onPause, reviewCues: originalReview, filmMediaRef, filmPlaying, videoUrl, duration, currentTime, fps, tracks = NO_TRACKS, span, disabled, editsDisabled = false, looping, maxZoom,
  onSeek, onScrub, onScrubEnd, onSpanChange, onClearElement, annotation, onClear, onToggleLoop, pending, onPendingAccept, onPendingDrop, trackStatus, tracksVerified = false,
  timelineOpsCapability, trackClipCapability, marker, onClipPick, externalPick, note, versionLabel, multitrackSplit,
  soloTrackId, onToggleSolo, lockedTrackIds, onToggleLock,
  persistKey, changed, onClearChanges, previewNote, filmMix = true, onTrackAction,
}: WorkbenchTimelineProps) {
  const [showLayers, setShowLayers] = useState(true)
  const [dense, setDense] = usePlaybackPreference('dense')
  const densityRef = useSlidingIndicator({ activeKey: dense })
  const track = useRef<HTMLDivElement>(null)
  const workspace = useRef<HTMLDivElement>(null)
  const panBar = useRef<HTMLDivElement>(null)
  const panThumbDrag = useRef<{ pointerId: number; x: number; start: number } | null>(null)
  const drag = useRef<Drag | null>(null)

  const [dragging, setDragging] = useState(false)
  // 画面联动只高亮。用户主动选中轨道目标时，工具行才显示批注操作。
  const [activeTool, setActiveTool] = useState<string | null>(null)
  const [toolContext, setToolContext] = useState(annotation.key)
  if (toolContext !== annotation.key || (activeTool && annotation.stageSelected)) {
    setToolContext(annotation.key)
    setActiveTool(null)
  }
  const [pickedId, setPickedId] = useState<string | null>(externalPick ?? null)
  /* 画面里选中了元素：轨道上跟着高亮它那一段；画面取消选中时同步清除由外部驱动的高亮（渲染期间比对，不用 effect） */
  const [externalSeen, setExternalSeen] = useState(externalPick ?? null)
  if ((externalPick ?? null) !== externalSeen) {
    const prevExternal = externalSeen
    setExternalSeen(externalPick ?? null)
    if (externalPick) {
      setPickedId(externalPick)
      setActiveTool(null)
    } else if (prevExternal) {
      setPickedId((current) => (current === prevExternal ? null : current))
    }
  }
  /* 抽屉收起 / 展开：用户点过的按项目记住，小工程直接展开，较大的工程按类别折叠 */
  const storeKey = persistKey ? `fm-tl-groups:${persistKey}` : null
  const [groupCollapsed, setGroupCollapsed] = useState<Record<string, boolean>>(() => {
    try { return storeKey ? JSON.parse(localStorage.getItem(storeKey) ?? '{}') as Record<string, boolean> : {} } catch { return {} }
  })
  useEffect(() => {
    const reset = () => setGroupCollapsed({})
    window.addEventListener('fm-reset-timeline', reset)
    return () => window.removeEventListener('fm-reset-timeline', reset)
  }, [])
  const setCollapsedFor = (category: string, collapsed: boolean) => setGroupCollapsed((prev) => {
    const next = { ...prev, [category]: collapsed }
    try { if (storeKey) localStorage.setItem(storeKey, JSON.stringify(next)) } catch { /* 存不下就只在这次有效 */ }
    return next
  })
  const [query, setQuery] = useState('')
  const [searchIndex, setSearchIndex] = useState(-1)
  const searchInput = useRef<HTMLInputElement>(null)
  /* 悬停在标尺 / 缩略帧带上：浮出那一帧 */
  const [hover, setHover] = useState<{ time: number; ratio: number } | null>(null)

  const limit = Number.isFinite(duration) && duration > 0 ? duration : 0
  const { filmMainSeq, groups, rowGroups } = useMemo(() => {
    const sequence = videoUrl && tracksVerified ? primarySequence(tracks, limit) : null
    const filmMainSeq = sequence && sequence.clips.length >= 2 ? sequence : null
    const groups = groupTracks(tracks)
    const rowGroups = filmMainSeq ? groupTracks(tracks.filter(t => t !== filmMainSeq)) : groups
    return { filmMainSeq, groups, rowGroups }
  }, [videoUrl, tracksVerified, tracks, limit])
  // 片带负责整片定位。只有清单或实时采集到的轨道能作为独立图层选中。
  const safeTrackAction = tracksVerified && !editsDisabled ? onTrackAction : undefined
  const unavailable = disabled || limit === 0 || !(timelineOpsCapability?.allowed ?? true)
  const opsDisabledReason = timelineOpsCapability && !timelineOpsCapability.allowed
    ? timelineOpsCapability.reason
    : limit === 0
      ? '正在读取媒体时长…'
      : '预览画面未就绪'
  const frameFps = fps && Number.isFinite(fps) && fps > 0 ? fps : undefined
  const maxZoomForFps = frameAwareMaxZoom(maxZoom, limit, frameFps)

  const [zoom, setZoom] = useState(1)
  const [start, setStart] = useState(0)

  const effectiveZoom = clamp(zoom, 1, Math.max(1, maxZoomForFps))
  const width = limit / effectiveZoom
  const viewStart = clamp(start, 0, Math.max(0, limit - width))
  const viewEnd = viewStart + width
  const pct = useCallback((t: number) => (width > 0 ? ((t - viewStart) / width) * 100 : 0), [viewStart, width])
  const timeAt = (clientX: number) => {
    const rect = track.current?.getBoundingClientRect()
    const ratio = rect && rect.width ? clamp((clientX - rect.left) / rect.width, 0, 1) : 0
    return round(clamp(viewStart + ratio * width, 0, limit))
  }
  /* 切点：所有片段的起止。拖动、点击时靠近就吸上去，按住 Shift 不吸 */
  const points = useMemo(() => cutPoints(tracks, limit), [tracks, limit])
  const snapAt = (clientX: number, free: boolean) => {
    const t = timeAt(clientX)
    const px = track.current?.getBoundingClientRect().width ?? 0
    if (free || !px || !points.length) return t
    return snapTo(points, t, (SNAP_PX / px) * width)
  }

  const setZoomTo = (value: number, anchor?: { time: number; ratio: number }) => {
    const next = clamp(value, 1, Math.max(1, maxZoomForFps))
    const nextWidth = limit / next
    if (anchor) {
      setStart(anchoredViewStart(nextWidth, limit, anchor))
    } else if (span) {
      setStart(anchoredViewStart(nextWidth, limit, { time: (span.start + span.end) / 2, ratio: 0.5 }))
    } else if (width > 0 && currentTime >= viewStart && currentTime <= viewEnd) {
      /* 播放头在视野内时保持它在屏幕上的相对位置，避免点 + / - 时整条轨道左右跳动 */
      setStart(anchoredViewStart(nextWidth, limit, { time: currentTime, ratio: (currentTime - viewStart) / width }))
    } else {
      setStart(anchoredViewStart(nextWidth, limit, { time: clamp(currentTime, 0, limit), ratio: 0.5 }))
    }
    setZoom(next)
  }

  const nextSpan = (d: Drag, time: number): WorkbenchTimelineSpan => {
    if (d.kind === 'create') return { start: Math.min(d.anchor, time), end: Math.max(d.anchor, time) }
    const old = d.original!
    const gap = Math.min(frameFps ? 1 / frameFps : 0.05, old.end - old.start, limit)
    return d.kind === 'start'
      ? { start: round(clamp(time, 0, old.end - gap)), end: old.end }
      : { start: old.start, end: round(clamp(time, old.start + gap, limit)) }
  }

  const cancelDrag = () => {
    const d = drag.current
    if (!d) return false
    drag.current = null
    setDragging(false)
    onSpanChange(d.original)
    if (d.moved) onSeek(d.originalTime)
    if (track.current?.hasPointerCapture(d.pointerId)) track.current.releasePointerCapture(d.pointerId)
    return true
  }

  const begin = (e: PointerEvent<HTMLDivElement>) => {
    if (unavailable || e.button !== 0 || drag.current) return
    const edge = (e.target as HTMLElement).closest<HTMLElement>('[data-edge]')?.dataset.edge
    const kind = edge === 'start' || edge === 'end' ? edge : 'create'
    if (kind !== 'create' && !span) return
    e.preventDefault()
    /* preventDefault 会连带取消浏览器的默认聚焦：手动把焦点交给时间线，点完轨道接着按 I / O 才有效。
       拖的是边缘手柄时焦点留在手柄上，方向键继续逐帧微调。 */
    if (kind === 'create') root.current?.focus({ preventScroll: true })
    else (e.target as HTMLElement).closest<HTMLElement>('[data-edge]')?.focus({ preventScroll: true })
    drag.current = { pointerId: e.pointerId, kind, anchor: snapAt(e.clientX, e.shiftKey), x: e.clientX, originalTime: onPause(), original: span, moved: false, viewStart, viewWidth: width }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  const move = (e: PointerEvent<HTMLDivElement>) => {
    hoverAt(e.clientX)
    const d = drag.current
    if (!d || d.pointerId !== e.pointerId) return
    if (!d.moved && Math.abs(e.clientX - d.x) >= 3) {
      d.moved = true
      setDragging(true)
    }
    if (d.moved) {
      const time = snapAt(e.clientX, e.shiftKey)
      const next = nextSpan(d, time)
      onSpanChange(next)
      onSeek(d.kind === 'start' || (d.kind === 'create' && time < d.anchor)
        ? next.start : lastFrameOfRange(next.start, next.end, frameFps))
    }
  }

  const clearPick = () => {
    setActiveTool(null)
    setPickedId(null)
    onClearElement()
  }
  const pickRange = (next: WorkbenchTimelineSpan) => {
    clearPick()
    onSpanChange(next)
    setActiveTool('range')
  }
  const finish = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d || d.pointerId !== e.pointerId) return
    drag.current = null
    setDragging(false)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    const time = snapAt(e.clientX, e.shiftKey)
    if (!d.moved) {
      if (d.kind === 'create') {
        const clip = filmMainSeq?.clips[sceneIndexAt(filmMainSeq, time)]
        if (clip && filmMainSeq) {
          pickClip(clip, filmMainSeq, time)
          return
        }
        clearPick()
        onSeek(time)
      }
      return
    }
    const next = nextSpan(d, time)
    /* 拉出了时间选区：顶栏改显示选区（和里面的元素），不再显示之前点的片段 */
    if (next.end > next.start) {
      pickRange(next)
      onSeek(d.kind === 'end' ? lastFrameOfRange(next.start, next.end, frameFps) : next.start)
    } else {
      onSpanChange(d.original)
      onSeek(d.originalTime)
    }
  }

  const markBoundary = (edge: 'start' | 'end') => {
    if (unavailable) return
    const time = round(clamp(onPause(), 0, limit))
    const next = edge === 'start'
      ? { start: time, end: span && span.end > time ? span.end : limit }
      : { start: span && span.start < time ? span.start : 0, end: time }
    if (next.end > next.start) pickRange(next)
  }

  const keyHandle = (e: KeyboardEvent<HTMLButtonElement>, edge: 'start' | 'end') => {
    if (unavailable) return
    if (!span) return
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClear(); return }
    const stepVal = e.shiftKey ? 1 : 0.1
    let value = span[edge]
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      value = frameFps && !e.shiftKey ? adjacentBoundary(value, -1, frameFps, limit) : value - stepVal
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      value = frameFps && !e.shiftKey ? adjacentBoundary(value, 1, frameFps, limit) : value + stepVal
    } else if (e.key === 'Home') value = 0
    else if (e.key === 'End') value = limit
    else return
    e.preventDefault()
    const next = nextSpan({ pointerId: 0, kind: edge, anchor: 0, x: 0, originalTime: currentTime, original: span, moved: true, viewStart, viewWidth: width }, value)
    pickRange(next)
    const at = edge === 'start' ? next.start : lastFrameOfRange(next.start, next.end, frameFps)
    onSeek(at)
    reveal(at)
  }

  const pickedTrack = pickedId ? tracks.find((row) => row.clips.some((clip) => clipKey(row.id, clip.id) === pickedId)) : undefined
  const picked = pickedTrack?.clips.find((clip) => clipKey(pickedTrack.id, clip.id) === pickedId) ?? null

  const hasAudioTrack = rowGroups.some(group => group.category === 'audio')
  /* 工程清单只提供时间信息。成片音频是混音，不能复制成每条素材的波形。
     视频不是当前时间线对应的成片时（实时模式下的「上次出片」）不解码：时长对不上，画出来会被拉伸错位。 */
  const audioPeaks = useAudioPeaks(videoUrl, filmMix && (hasAudioTrack || !!originalReview?.auditAudio) && !disabled && limit > 0 && limit <= 600)
  const crew = useCrew()
  const setCrewPick = crew?.setPicked
  const { sourceHash, version, origin } = crew?.timeline ?? {}
  const crewProject = crew?.projectId
  useEffect(() => {
    if (crewProject && tracksVerified && rowGroups.length) rememberTracks(crewProject, rowGroups, sourceHash)
  }, [crewProject, rowGroups, tracksVerified, sourceHash])

  // 仅分享已核验的片段给显式委托。普通输入仍由原来的引用与批注决定范围。
  useEffect(() => {
    if (!setCrewPick || !sourceHash || version == null || !origin || !tracksVerified
        || !picked || !pickedTrack || pickedTrack === filmMainSeq || trackClipCapability?.allowed === false) return
    setCrewPick({ sourceHash, version, span: { start: picked.start, end: picked.start + picked.duration },
      clip: { origin, trackId: pickedTrack.id, trackName: pickedTrack.name, clipId: picked.id, clipName: picked.name } })
    return () => setCrewPick(undefined)
  }, [setCrewPick, sourceHash, version, origin, tracksVerified, picked, pickedTrack, filmMainSeq, trackClipCapability?.allowed])
  const [openedPin, setOpenedPin] = useState<string>()
  const [hoveredPin, setHoveredPin] = useState<string>()
  const previewTaskId = usePreviewTaskId(crewProject)
  const sourceTask = previewTaskId && crew?.items.find(t => t.taskId === previewTaskId && t.projectId === crewProject)
  const target = tracksVerified && sourceTask ? previewTarget(sourceTask, sourceHash, version) : undefined
  const partnerPin = target?.report && originalReview?.cues.find(cue =>
    cue.reviewPin?.taskId === target.report && cue.reviewPin?.index === target.index)
  const previewId = partnerPin ? partnerPin.messageId : hoveredPin
  const reviewCues = useMemo(() => {
    if (!originalReview) return undefined
    const cues = [...originalReview.cues, ...(originalReview.auditAudio ? quietSpans(audioPeaks) : [])]
    return { cues, openedPin, previewId, onPreview: setHoveredPin, onReveal: (id: string) => {
      const issue = cues.find(cue => cue.messageId === id)
      if (issue?.reviewPin && crew) {
        setHoveredPin(undefined)
        setOpenedPin(id)
      } else if (issue && id.startsWith('crew:') && crew?.append) {
        crew.append('请复核 ' + formatTenths(issue.time) + ' 的审片提示「' + issue.text + '」，修复后请 @白白 复验。')
      } else originalReview.onReveal(id)
    } }
  }, [originalReview, audioPeaks, crew, openedPin, previewId])
  const pin = reviewCues?.cues.find(cue => cue.messageId === openedPin)?.reviewPin
  const report = pin && crew?.items.find(task => task.taskId === pin.taskId && task.projectId === crewProject)
  const previewCue = previewId ? reviewCues?.cues.find(cue => cue.messageId === previewId) : undefined
  if (hoveredPin && !reviewCues?.cues.some(cue => cue.messageId === hoveredPin)) setHoveredPin(undefined)
  const pinId = (index: number) => reviewCues?.cues.find(cue => cue.reviewPin?.taskId === report?.taskId && cue.reviewPin?.index === index)?.messageId
  if (openedPin && !report) setOpenedPin(undefined)
  const closeReview = () => {
    workspace.current?.querySelector<HTMLElement>('[data-review-pin][aria-expanded="true"]')?.focus({ preventScroll: true })
    setHoveredPin(undefined)
    setOpenedPin(undefined)
  }
  /* 搜索：命中的片段按时间排；有命中的抽屉自动展开 */
  const hits = useMemo(() => (query.trim() ? searchClips(tracks, query) : null), [tracks, query])
  const hitKeys = useMemo(() => (hits ? new Set(hits.map((h) => clipKey(h.track.id, h.clip.id))) : null), [hits])
  const hitCats = useMemo(() => new Set(hits?.map((h) => categoryOf(h.track)) ?? []), [hits])
  const isCollapsed = (g: TrackGroup) =>
    !hitCats.has(g.category) && !g.tracks.some(track => track === pickedTrack) &&
    (groupCollapsed[g.category] ?? (tracks.length > 8 && rowGroups.length > 2 && defaultCollapsed(g)))
  const layersRequired = !!hits || !!changed?.size || (!!pickedTrack && pickedTrack !== filmMainSeq)
  const compactFilm = tracks.length > 0 && !showLayers && !layersRequired

  /** 视野外的时间拉进视野（放大时跳到别处用） */
  const reveal = (t: number) => {
    if (t >= viewStart && (t < viewEnd || viewEnd === limit && t === limit)) return
    setStart(clamp(t - width * 0.2, 0, Math.max(0, limit - width)))
  }
  const pickClip = (clip: SequenceEntry, row: SequenceTrack, at?: number) => {
    if (span) onClear()
    setPickedId(clipKey(row.id, clip.id))
    setActiveTool(clipKey(row.id, clip.id))
    const t = at ?? clip.start
    onSeek(t)
    reveal(t)
    onClipPick?.(clip, row, at)
  }
  /* 跳到某个片段时它所在的抽屉要打开，不然选中了也看不见 */
  const pickAndOpen = (clip: SequenceEntry, row: SequenceTrack) => {
    const g = groups.find((x) => x.tracks.includes(row))
    if (g && isCollapsed(g)) setCollapsedFor(g.category, false)
    pickClip(clip, row)
  }
  const destination = crew?.destination
  const visited = useRef<typeof destination>(undefined)
  const locateCrew = useEffectEvent(() => {
    if (unavailable || !destination || visited.current === destination) return
    const row = tracks.find(t => t.id === destination.trackId)
    if (destination.trackId && (!tracksVerified || !row)) return
    const time = destination.seconds
    const clip = row && (row.clips.find(c => c.id === destination.clipId)
      ?? row.clips.find(c => time != null && c.start <= time && c.start + c.duration > time) ?? row.clips[0])
    visited.current = destination
    if (row && clip) {
      const group = groups.find(g => g.tracks.includes(row))
      if (group && isCollapsed(group)) setCollapsedFor(group.category, false)
      pickClip(clip, row, time)
      requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-crew-track="' + CSS.escape(row.id) + '"]')
        ?.scrollIntoView({ block: 'nearest' }))
    } else if (time != null) { onSeek(time); reveal(time) }
    crew?.located?.()
  })
  useEffect(() => {
    if (unavailable || !destination || (destination.trackId && !tracksVerified)) return
    const frame = requestAnimationFrame(locateCrew)
    return () => cancelAnimationFrame(frame)
  }, [destination, unavailable, tracksVerified, tracks])
  const safeSearchIndex = hits && searchIndex >= 0 && searchIndex < hits.length ? searchIndex : -1
  const stepSearch = (direction: -1 | 1) => {
    if (!hits?.length) return
    const next = ((safeSearchIndex < 0 && direction < 0 ? 0 : safeSearchIndex) + direction + hits.length) % hits.length
    setSearchIndex(next)
    pickClip(hits[next].clip, hits[next].track)
  }
  const cutPrev = adjacentCut(points, currentTime, -1)
  const cutNext = adjacentCut(points, currentTime, 1)
  const goCut = (direction: -1 | 1) => {
    if (unavailable) return
    const t = direction < 0 ? cutPrev : cutNext
    if (t === null) return
    onSeek(t)
    reveal(t)
  }
  /* 改动：同一元素多段只算一处；「下一处」从播放头往后找，到头了回到开头 */
  const changedClips = (within: SequenceTrack[]) => {
    const out: { clip: SequenceEntry; track: SequenceTrack }[] = []
    if (!changed?.size) return out
    for (const row of within) for (const clip of row.clips) if (clip.src && changed.has(clip.src)) out.push({ clip, track: row })
    return out.sort((a, b) => a.clip.start - b.clip.start)
  }
  const jumpChange = (within: SequenceTrack[]) => {
    const list = changedClips(within)
    if (!list.length) return
    const hit = list.find((x) => x.clip.start > currentTime + 0.02) ?? list[0]
    pickAndOpen(hit.clip, hit.track)
  }
  const changedCount = new Set(changedClips(tracks).map((x) => x.clip.src)).size
  const spanElements = useMemo(() => (span ? elementsInSpan(tracks, span) : []), [tracks, span])
  const pickSpanElement = ({ track: row, clip }: SpanElement) => {
    const at = span ? clamp(span.start, clip.start, clip.start + clip.duration - 1e-3) : undefined
    const group = groups.find((entry) => entry.tracks.includes(row))
    if (group && isCollapsed(group)) setCollapsedFor(group.category, false)
    pickClip(clip, row, at)
  }
  const applyWindow = (target: { start: number; zoom: number }) => {
    setStart(target.start)
    setZoom(target.zoom)
  }
  const zoomToClip = (clip: SequenceEntry) => {
    const target = focusWindow(clip, limit, maxZoomForFps, frameFps)
    if (!unavailable) applyWindow(target ?? { start: 0, zoom: 1 })
  }
  const hoverAt = (clientX: number | null) => {
    const rect = track.current?.getBoundingClientRect()
    if (clientX === null || !rect?.width || !videoUrl) { setHover(null); return }
    const ratio = clamp((clientX - rect.left) / rect.width, 0, 1)
    setHover({ time: clamp(viewStart + ratio * width, 0, limit), ratio })
  }

  const hasLinkedTrack = Boolean(crew?.roster && rowGroups.some(group =>
    group.tracks.some(row => crew.links.has(row.id))))
  const { containerRef: root, ...gutter } = useTimelineGutter(hasLinkedTrack)

  /* 轨道区宽度：刻度密度与标签避让都按它算 */
  const [laneWidth, setLaneWidth] = useState(0)
  useEffect(() => {
    const lane = track.current
    if (!lane || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => {
      const size = Math.round(lane.getBoundingClientRect().width)
      if (size > 0) setLaneWidth(size)
    })
    ro.observe(lane)
    return () => ro.disconnect()
  }, [])

  /* 滚轮缩放与平移 */
  useEffect(() => {
    const node = workspace.current
    if (!node) return
    const wheel = (e: WheelEvent) => {
      if (unavailable || maxZoomForFps <= 1) return
      const rect = track.current?.getBoundingClientRect()
      if (!rect?.width || e.clientX < rect.left || e.clientX > rect.right) return
      const horizontal = e.shiftKey || (!e.ctrlKey && !e.metaKey && Math.abs(e.deltaX) > Math.abs(e.deltaY))
      if (horizontal) {
        if (effectiveZoom <= 1.001) return
        e.preventDefault()
        const delta = e.shiftKey && Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX
        const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? rect.width : 1
        setStart(clamp(viewStart + delta * unit * width / rect.width, 0, Math.max(0, limit - width)))
        return
      }
      const rows = node.querySelector<HTMLElement>('.wb-tl-rows')
      const scroller = node.querySelector<HTMLElement>('.wb-tl-scroller')
      if (!e.ctrlKey && !e.metaKey && rows && scroller && rows.contains(e.target as Node) && scroller.scrollHeight > scroller.clientHeight + 1) return
      e.preventDefault()
      const ratio = clamp((e.clientX - rect.left) / rect.width, 0, 1)
      const next = clamp(effectiveZoom * Math.exp(-e.deltaY / 300), 1, Math.max(1, maxZoomForFps))
      const nextWidth = limit / next
      const anchor = viewStart + ratio * width
      setStart(clamp(anchor - ratio * nextWidth, 0, Math.max(0, limit - nextWidth)))
      setZoom(next)
    }
    node.addEventListener('wheel', wheel, { passive: false })
    return () => node.removeEventListener('wheel', wheel)
  }, [unavailable, maxZoomForFps, effectiveZoom, viewStart, width, limit])

  const beginPanThumb = (e: PointerEvent<HTMLDivElement>) => {
    if (unavailable || e.button !== 0 || effectiveZoom <= 1.001) return
    const rect = e.currentTarget.getBoundingClientRect()
    if (!rect.width) return
    e.preventDefault()
    const clickedThumb = (e.target as HTMLElement).closest('.wb-tl-pan-thumb')
    const thumbWidth = e.currentTarget.querySelector('.wb-tl-pan-thumb')?.getBoundingClientRect().width ?? 0
    const travel = Math.max(1, rect.width - thumbWidth)
    const initial = clickedThumb ? viewStart : clamp((e.clientX - rect.left - thumbWidth / 2) / travel * (limit - width), 0, limit - width)
    if (!clickedThumb) setStart(initial)
    panThumbDrag.current = { pointerId: e.pointerId, x: e.clientX, start: initial }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const movePanThumb = (e: PointerEvent<HTMLDivElement>) => {
    const d = panThumbDrag.current
    const rect = panBar.current?.getBoundingClientRect()
    if (!d || d.pointerId !== e.pointerId || !rect?.width) return
    const thumbWidth = panBar.current?.querySelector('.wb-tl-pan-thumb')?.getBoundingClientRect().width ?? 0
    const travel = Math.max(1, rect.width - thumbWidth)
    setStart(clamp(d.start + (e.clientX - d.x) * Math.max(0, limit - width) / travel, 0, Math.max(0, limit - width)))
  }
  const endPanThumb = (e: PointerEvent<HTMLDivElement>) => {
    if (panThumbDrag.current?.pointerId !== e.pointerId) return
    panThumbDrag.current = null
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
  }

  const stepFrame = (direction: -1 | 1) => {
    if (!frameFps || unavailable) return
    const next = adjacentFrame(currentTime, direction, frameFps, limit)
    onSeek(next)
    if (next < viewStart || next > viewEnd) setStart(clamp(next - width / 2, 0, Math.max(0, limit - width)))
  }

  /* 标尺主次刻度计算 */
  const step = tickStepFor(width, laneWidth ? Math.max(2, Math.min(13, Math.floor(laneWidth / TICK_MIN_PX))) : 7)
  const ticks: number[] = []
  for (let t = Math.ceil((viewStart - 1e-8) / step) * step; t <= viewEnd + 1e-8 && ticks.length < 14; t += step) ticks.push(round(t))
  if (limit > 0 && Math.abs(viewEnd - limit) < 0.0001 && ticks.at(-1) !== round(limit)) ticks.push(round(limit))
  const spacedTicks = laneWidth ? ticks.reduce<{ time: number; right: number }[]>((kept, t, i) => {
    const x = (pct(t) / 100) * laneWidth
    const w = tickLabel(t, step).length * TICK_CHAR_PX + 12
    const flip = i === ticks.length - 1 && pct(t) > 80
    const from = flip ? x - w : x
    while (flip && kept.length && from < kept[kept.length - 1].right + 6) kept.pop()
    if (!kept.length || from >= kept[kept.length - 1].right + 6) kept.push({ time: t, right: flip ? x : x + w })
    return kept
  }, []).map((k) => k.time) : ticks
  /* 三级刻度：半格（长）· 十分格（短）；放大到每帧 ≥ 6px 时改画逐帧刻度。半格够宽时带标签 */
  const pxPerSec = laneWidth && width > 0 ? laneWidth / width : 0
  const fine = frameFps && pxPerSec / frameFps >= 6 && step <= 1 ? 1 / frameFps : (step / 10) * pxPerSec >= 12 ? step / 10 : step / 4
  const minorTicks: { time: number; mid: boolean; label?: string }[] = []
  if (width > 0 && fine > 0) {
    const firstMajor = Math.floor(viewStart / step) * step
    const halfLabel = pxPerSec * step / 2 >= 96
    for (let m = firstMajor; m <= viewEnd + step && minorTicks.length < 240; m += step) {
      const subs = Math.round(step / fine)
      for (let sub = 1; sub < subs; sub++) {
        const mt = round(m + sub * fine)
        if (!(mt > viewStart + 1e-5 && mt < viewEnd - 1e-5)) continue
        const mid = Math.abs(mt - (m + step / 2)) < fine / 2
        minorTicks.push({ time: mt, mid, label: mid && halfLabel && (viewEnd - mt) * pxPerSec >= 40 ? tickLabel(round(m + step / 2), step / 2) : undefined })
      }
    }
  }
  /* 主序列切点（不含片头片尾），在标尺底边标剪辑点 */
  const sceneCuts = filmMainSeq ? filmMainSeq.clips.slice(1).map((clip) => clip.start).filter((t) => t > viewStart && t < viewEnd) : []

  const spanStart = span ? Math.max(viewStart, span.start) : 0
  const spanEnd = span ? Math.min(viewEnd, span.end) : 0
  const playheadVisible = currentTime >= viewStart && currentTime <= viewEnd
  /* 成片播放中：逐帧把播放头（轨道竖线 + 刻度顶帽）挪到视频当前时间，直接写 DOM，不重渲染整条时间线。
     暂停 / 拖动 / 跳转仍走 currentTime；播放中 React 偶尔按 timeupdate 写回的位置，下一帧即被纠正。 */
  useEffect(() => {
    const media = filmMediaRef?.current
    const host = root.current
    if (!filmPlaying || !(media instanceof HTMLVideoElement) || !host || width <= 0) return
    let raf = 0
    const tick = () => {
      const pctVal = ((media.currentTime - viewStart) / width) * 100
      const left = `${pctVal}%`
      host.querySelectorAll<HTMLElement>('.wb-tl-playhead').forEach((el) => { el.style.left = left })
      const flag = host.querySelector<HTMLElement>('.wb-tl-playhead-flag')
      if (flag) {
        flag.style.left = left
        const { label, edge } = playheadLabel(media.currentTime, frameFps, limit, pctVal, laneWidth)
        if (flag.dataset.edge !== edge) flag.dataset.edge = edge
        if (flag.textContent !== label) flag.textContent = label
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [root, filmMediaRef, filmPlaying, viewStart, width, frameFps, limit, laneWidth])
  const playhead = playheadVisible ? <span className="wb-tl-playhead" style={{ left: `${pct(currentTime)}%` }} aria-hidden="true" /> : null
  const reply = !span && !unavailable && reviewCues?.cues.find(cue => cue.reply)
  const hoverGuide = <>
    {!unavailable && previewCue?.end != null && previewCue.time < viewEnd && previewCue.end > viewStart && (
      <span className="wb-tl-review-guide" aria-hidden="true"
        style={{ left: Math.max(0, pct(previewCue.time)) + '%', right: Math.max(0, 100 - pct(previewCue.end)) + '%' }} />
    )}
    {reply && reply.end != null && reply.time < viewEnd && reply.end > viewStart && (
      <span className="wb-tl-reply-guide" aria-hidden="true"
        style={{ left: `${Math.max(0, pct(reply.time))}%`, right: `${Math.max(0, 100 - pct(reply.end))}%` }} />
    )}
    {hover && !unavailable && <span className="wb-tl-hover-guide" style={{ left: `${hover.ratio * 100}%` }} aria-hidden="true" />}
  </>
  const sampleCount = filmstripSampleCount(laneWidth)
  const frameRateLabel = frameFps ? `${Number(frameFps.toFixed(2))} fps` : ''
  const focusRange = picked ?? (span && { start: span.start, duration: span.end - span.start })
  const focusTarget = focusRange && focusWindow(focusRange, limit, maxZoomForFps, frameFps)
  const focusLabel = picked ? '聚焦片段' : '聚焦选区'
  const timelineTarget: TimelineTarget | null = picked && pickedTrack && activeTool === pickedId
    && tracksVerified && (trackClipCapability?.allowed ?? true)
    ? { clip: picked, track: pickedTrack, span: { start: picked.start, end: picked.start + picked.duration } }
    : !picked && span && activeTool === 'range' ? { span } : null
  const filmMeta = filmMainSeq ? `${filmMainSeq.clips.length} 段 · ${Number(limit.toFixed(1))}s` : versionLabel
  const filmCount = filmMainSeq ? String(filmMainSeq.clips.length) : undefined
  const filmGutterTitle = !tracks.length
    ? '整片'
    : filmMainSeq
      ? (filmMainSeq.name.replace(/^场景\s*[·・]\s*/, '') || '主序列')
      : videoUrl
        ? (previewNote || '主画面')
        : '时间范围'

  return (
    <section
      className="wb-tl"
      style={{ '--wb-tl-gutter': `${gutter.width}px` } as React.CSSProperties}
      data-gutter-compact={gutter.width < 172 || undefined}
      data-resizing-gutter={gutter.resizing || undefined}
      data-reel={compactFilm || undefined}
      data-compact={dense || undefined}
      data-whole={!tracks.length || undefined}
      data-preview={videoUrl ? 'film' : 'range'}
      data-pending={pending ? true : undefined}
      data-disabled={unavailable || undefined}
      ref={root}
      aria-label="时间线"
      aria-disabled={unavailable}
      /* 可聚焦：I / O 标入出点、+ / - 缩放、[ / ] 跳剪辑点都挂在这一层的 onKeyDown 上。
         原先 section 不可聚焦，点轨道后焦点落到 body，快捷键永远收不到；键盘用户也 Tab 不进来。 */
      tabIndex={0}
      aria-keyshortcuts="I O + - 0 [ ] ArrowLeft ArrowRight"
      onKeyDownCapture={(e) => {
        if (!unavailable) return
        const target = e.target as HTMLElement | null
        if (target && (!e.currentTarget.contains(target) || target.closest('.fw-transport, [role="separator"]') || target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return
        if (!isTimelineShortcutKey(e.key)) return
        e.preventDefault()
        e.stopPropagation()
      }}
      onKeyDown={(e) => {
        if (unavailable) return
        const target = e.target as HTMLElement | null
        if (target && (!e.currentTarget.contains(target) || target.closest('.fw-transport') || target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return
        if (e.defaultPrevented || e.nativeEvent.isComposing || e.metaKey || e.ctrlKey || e.altKey) return
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          if (frameFps && !target?.closest('[role="slider"]')) {
            e.preventDefault()
            stepFrame(e.key === 'ArrowLeft' ? -1 : 1)
          }
          return
        }
        if (e.key === '=' || e.key === '+') { e.preventDefault(); setZoomTo(effectiveZoom * 1.5); return }
        if (e.key === '-' || e.key === '_') { e.preventDefault(); setZoomTo(effectiveZoom / 1.5); return }
        if (e.key === '0') { e.preventDefault(); setStart(0); setZoom(1); return }
        if (e.key === '[' || e.key === ']') { e.preventDefault(); goCut(e.key === '[' ? -1 : 1); return }
        if ((e.key === 'i' || e.key === 'I') && !e.metaKey && !e.ctrlKey) { e.preventDefault(); markBoundary('start'); return }
        if ((e.key === 'o' || e.key === 'O') && !e.metaKey && !e.ctrlKey) { e.preventDefault(); markBoundary('end'); return }
        if (e.key === '/') { e.preventDefault(); searchInput.current?.focus(); return }
        if (e.key !== 'Escape') return
        e.preventDefault()
        if (cancelDrag()) return
        if (openedPin) { closeReview(); return }
        if (pickedId) { clearPick(); return }
        if (span) onClear()
      }}
    >
      {/* ── 1. 播放与时间线工具 ── */}
      <TimelineHead
        focusAction={timelineTarget && !dragging && !unavailable ? (
          <TimelineAnnotation key={JSON.stringify([annotation.key, activeTool, timelineTarget.span])}
            root={root} viewStart={viewStart} viewEnd={viewEnd} target={timelineTarget}
            hasTarget={annotation.hasTarget} canAppend={annotation.canAppend} disabled={annotation.blocked || editsDisabled} add={annotation.add}
            focus={() => applyWindow(focusTarget ?? { start: 0, zoom: 1 })}
            seek={edge => {
              const { start, end } = timelineTarget.span
              const at = edge === 'start' ? start : lastFrameOfRange(start, end, frameFps)
              reveal(at)
              onSeek(at)
            }}
            dismiss={() => setActiveTool(null)}
            cancel={picked ? clearPick : onClear} />
        ) : !timelineTarget && focusTarget && effectiveZoom <= 1.001 ? (
          <Button type="button" size="xs" variant="ghost" className="wb-tl-focus-window" disabled={unavailable}
            aria-label={focusLabel} title={focusLabel} onClick={() => applyWindow(focusTarget)}>
            <UiIcon icon={SemIcons.scan} size="xs" /><span>{focusLabel}</span>
          </Button>
        ) : undefined}
        layerSwitch={rowGroups.length > 0 ? (
          <Button type="button" size="xs" variant="ghost" className="wb-tl-layers" aria-expanded={!compactFilm}
            disabled={layersRequired}
            aria-label={compactFilm ? '展开图层轨道' : '收起图层轨道'} onClick={() => setShowLayers(!showLayers)}>
            <UiIcon icon={SemIcons.layers} size="xs" />
            <span>时间线</span><span className="wb-tl-track-count">{tracks.length} 轨</span>
            <UiIcon icon={compactFilm ? SemIcons.chevronDown : SemIcons.chevronUp} size="xs" />
          </Button>
        ) : <span className="wb-tl-title">时间线</span>}
        densityAction={rowGroups.length > 0 && !compactFilm ? (
          <div ref={densityRef} className="wb-tl-well wb-tl-density-seg fm-slide fm-slide-track" role="group" aria-label="轨道高度">
            <span className="fm-slide-thumb" aria-hidden="true" />
            <Button type="button" variant="ghost" size="xs" className="wb-tl-seg-btn" aria-pressed={!dense}
              title="标准轨高" onClick={() => setDense(false)}>
              <span>标准</span>
            </Button>
            <Button type="button" variant="ghost" size="xs" className="wb-tl-seg-btn" aria-pressed={dense}
              aria-label="紧凑轨道" title="紧凑轨高" onClick={() => setDense(true)}>
              <span>紧凑</span>
            </Button>
          </div>
        ) : undefined}
        transport={transport?.(reveal, <TimelineLocator
          key={annotation.key} time={currentTime} duration={limit} tracks={tracks}
          referenceOnly={!tracksVerified || trackClipCapability?.allowed === false}
          selected={picked ? { start: picked.start, end: picked.start + picked.duration } : span}
          disabled={unavailable} pause={onPause}
          focusTimeline={() => root.current?.focus({ preventScroll: true })}
          onClip={({ clip, track: row }, at) => {
            setQuery('')
            setSearchIndex(-1)
            pickClip(clip, row, at)
          }}
          onRange={next => {
            pickRange(next)
            onSeek(next.start)
            if (next.start < viewStart || next.end > viewEnd) {
              applyWindow(focusWindow({ start: next.start, duration: next.end - next.start }, limit, maxZoomForFps, frameFps)
                ?? { start: 0, zoom: 1 })
            }
          }}
        />)}
        currentTime={currentTime}
        frameFps={frameFps}
        limit={limit}
        looping={looping}
        markBoundary={markBoundary}
        maxZoom={maxZoomForFps}
        onClear={onClear}
        onToggleLoop={onToggleLoop}
        opsDisabledReason={opsDisabledReason}
        picked={picked}
        pickedTrack={pickedTrack}
        clearPick={clearPick}
        setStart={setStart}
        setZoom={setZoom}
        setZoomTo={setZoomTo}
        span={span}
        stepFrame={stepFrame}
        trackClipCapability={trackClipCapability}
        tracksVerified={tracksVerified}
        unavailable={unavailable}
        zoom={effectiveZoom}
        search={{
          query, count: hits?.length ?? 0, index: Math.max(0, safeSearchIndex), step: stepSearch,
          setQuery: (q) => { setQuery(q); setSearchIndex(-1) },
        }}
        searchInput={searchInput}
        cut={{ prev: cutPrev, next: cutNext, go: goCut }}
        spanElements={spanElements}
        onSpanPick={pickSpanElement}
        changes={changedCount ? { count: changedCount, next: () => jumpChange(tracks), clear: () => onClearChanges?.() } : null}
        trackCount={tracks.length}
        trackStatus={trackStatus}
        multitrackSplit={multitrackSplit}
        note={note}
        viewWindow={effectiveZoom > 1.001 ? `${formatTenths(viewStart)}–${formatTenths(viewEnd)}` : undefined}
      />

      <div
        className="wb-tl-gutter-resizer"
        role="separator"
        aria-orientation="vertical"
        aria-label="调整轨道名称栏宽度"
        aria-valuemin={gutter.min}
        aria-valuemax={gutter.max}
        aria-valuenow={gutter.width}
        aria-valuetext={`${gutter.width} 像素`}
        tabIndex={0}
        title={gutter.resizing ? '' : '拖动调整轨道名称栏宽度，双击恢复默认'}
        {...gutter.separatorProps}
      />

      {/* ── 2. 待确认修改浮层（若存在，浮在顶部通知，不挤压内容） ── */}
      {pending && (
        <div className="wb-tl-pending" role="status">
          <div className="wb-tl-pending-copy">
            <strong>{pending.label ? `待交给 AI · ${pending.label}` : '待交给 AI 修改'}</strong>
            <span title={pending.brief}>{pending.brief}</span>
          </div>
          <button type="button" className="wb-tl-pending-drop" onClick={onPendingDrop}>取消</button>
          <button type="button" className="wb-tl-pending-go" disabled={unavailable || editsDisabled} title={editsDisabled ? 'AI 正在制作，完成后可提交修改' : undefined} onClick={onPendingAccept}>交给 AI</button>
        </div>
      )}

      {/* ── 3. 主工作区：通栏标尺、缩略帧带与轨道，纵向滚动时标尺和缩略帧带固定在顶部 ── */}
      <div className="wb-tl-workspace" ref={workspace} data-disabled={unavailable || undefined}>
        {pin && report && crew && !unavailable && <ReviewHandoff key={report.taskId}
          crew={crew} report={report} index={pin.index} disabled={editsDisabled} currentTime={currentTime}
          previewIndex={previewCue?.reviewPin?.taskId === report.taskId ? previewCue.reviewPin.index : undefined}
          preview={index => setHoveredPin(index == null ? undefined : pinId(index))}
          seek={time => { reveal(time); onSeek(time) }} close={closeReview}
          trackName={id => tracksVerified ? tracks.find(row => row.id === id)?.name : undefined}
          openTrack={id => {
            const group = rowGroups.find(item => item.tracks.some(track => track.id === id))
            if (!group || !tracksVerified) return
            if (isCollapsed(group)) setCollapsedFor(group.category, false)
            requestAnimationFrame(() => {
              const trigger = workspace.current?.querySelector<HTMLButtonElement>('[data-crew-track="' + CSS.escape(id) + '"]')
              if (!trigger) return
              trigger.scrollIntoView({ block: 'nearest' })
              trigger.focus({ preventScroll: true })
              trigger.click()
            })
          }}
          selectPin={index => {
            setHoveredPin(undefined)
            setOpenedPin(pinId(index))
          }} />}
        <TimelineRows
          previewTrack={target?.trackId}
          header={(
            <>
              <TimelineRuler
                currentTime={currentTime}
                frameFps={frameFps}
                limit={limit}
                minorTicks={minorTicks}
                onSeek={onSeek}
                onScrub={onScrub}
                onScrubEnd={onScrubEnd}
                onResetZoom={() => { setStart(0); setZoom(1) }}
                pct={pct}
                playheadVisible={playheadVisible}
                step={step}
                ticks={spacedTicks}
                scrubAt={snapAt}
                onHover={hoverAt}
                gutter={<span className="wb-tl-fps-label">{frameRateLabel}</span>}
                hoverRatio={hover?.ratio ?? null}
                spanRange={span && spanEnd > spanStart ? { start: spanStart, end: spanEnd } : null}
                markRange={!span && picked ? { start: picked.start, end: picked.start + picked.duration } : null}
                cuts={sceneCuts}
                viewStart={viewStart}
                viewEnd={viewEnd}
                laneWidth={laneWidth}
                unavailable={unavailable}
              />

              <div className="wb-tl-ruler-film" data-segmented={filmMainSeq ? true : undefined}>
                <div className="wb-tl-film-gutter" title={filmMeta ? `${filmGutterTitle} · ${filmMeta}` : filmGutterTitle}>
                  <span className="wb-tl-gutter-icon" data-cat="scene" aria-hidden="true">
                    <UiIcon icon={videoUrl ? SemIcons.film : SemIcons.clock} size="sm" />
                  </span>
                  <span className="wb-tl-head-text">
                    <span className="wb-tl-film-gutter-title">{filmGutterTitle}</span>
                    {filmCount
                      ? <span className="wb-tl-head-count" title={`${filmCount} 段`} aria-label={`${filmCount} 段`}>{filmCount}</span>
                      : filmMeta && <span className="wb-tl-head-meta">{filmMeta}</span>}
                  </span>
                  {filmMainSeq && (
                    <TrackControls track={filmMainSeq} title={filmGutterTitle} audio={false}
                      disabled={unavailable || editsDisabled} onTrackAction={safeTrackAction} />
                  )}
                </div>
                <div className="wb-tl-lane">
                  <div
                    ref={track}
                    className="wb-tl-track"
                    onDoubleClick={(event) => {
                      const clip = filmMainSeq?.clips[sceneIndexAt(filmMainSeq, timeAt(event.clientX))]
                      if (clip) zoomToClip(clip)
                    }}
                    onPointerDown={begin}
                    onPointerMove={move}
                    onPointerUp={finish}
                    onPointerCancel={cancelDrag}
                    onLostPointerCapture={cancelDrag}
                    onPointerEnter={(e) => hoverAt(e.clientX)}
                    onPointerLeave={() => hoverAt(null)}
                  >
                    {videoUrl ? (
                      <TimelineFilmstrip key={videoUrl} src={videoUrl} duration={limit} sampleCount={sampleCount}
                        viewStart={viewStart} viewEnd={viewEnd} sequence={filmMainSeq} />
                    ) : <span className="wb-tl-range-hint">{unavailable ? '等待画面' : '拖动选择时间范围'}</span>}
                    {/* 主序列真实分段胶片叠层：按真实切点切开画面、标注镜头名与时长，避免下方重复绘制文本长条 */}
                    {filmMainSeq && (
                      <div className="wb-tl-film-segments" aria-label="主序列片段">
                        {filmMainSeq.clips.map((clip, index) => {
                          const left = Math.max(clip.start, viewStart)
                          const right = Math.min(clip.start + clip.duration, viewEnd)
                          if (right <= left) return null
                          const widthPct = pct(right) - pct(left)
                          const pixels = widthPct * laneWidth / 100
                          const key = clipKey(filmMainSeq.id, clip.id)
                          const pickedSeg = pickedId === key
                          const shown = displayClip(clip, index + 1)
                          const { lead } = clipLabel(shown)
                          const liveSeg = currentTime >= clip.start && currentTime < clip.start + clip.duration
                          return (
                            <Button
                              type="button" variant="ghost" size="xs" key={clip.id}
                              disabled={unavailable}
                              aria-pressed={pickedSeg}
                              aria-label={lead + '，从 ' + clip.start + ' 秒开始'}
                              className="wb-tl-film-seg"
                              data-film-clip-id={clip.id}
                              data-picked={pickedSeg || undefined}
                              data-live={liveSeg || undefined}
                              data-cut-in={clip.start < viewStart || undefined}
                              data-match={hitKeys?.has(key) || undefined}
                              data-dim={hitKeys && !hitKeys.has(key) || undefined}
                              data-focus={hits && safeSearchIndex >= 0 && hits[safeSearchIndex] && clipKey(hits[safeSearchIndex].track.id, hits[safeSearchIndex].clip.id) === key || undefined}
                              style={{ left: `${pct(left)}%`, width: `${widthPct}%` }}
                              title={`${lead} · ${formatTenths(clip.start)}–${formatTenths(clip.start + clip.duration)} · ${Number(clip.duration.toFixed(2))}s`}
                              onClick={(event) => { if (!event.detail && filmMainSeq) pickClip(clip, filmMainSeq) }}
                            >
                              {pixels >= 42 && (
                                <span className="wb-tl-film-seg-meta">
                                  {pixels >= 92 && <span className="wb-tl-film-seg-index" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>}
                                  <span className="wb-tl-film-seg-name">{lead}</span>
                                  {pixels >= 136 && <span className="wb-tl-film-seg-dur">{Number(clip.duration.toFixed(1))}s</span>}
                                </span>
                              )}
                            </Button>
                          )
                        })}
                      </div>
                    )}
                    {/* 选中元素出现的时间段：淡色底 + 两侧细线，元素名贴在左上 */}
                    {marker && marker.end > viewStart && marker.start < viewEnd && (
                      <div className="wb-tl-marker" aria-label={`${marker.label} 出现的时间段`}
                           style={{ left: `${pct(Math.max(viewStart, marker.start))}%`, width: `${pct(Math.min(viewEnd, marker.end)) - pct(Math.max(viewStart, marker.start))}%` }}>
                        <span>{marker.label}</span>
                      </div>
                    )}
                    {/* 缩略条中的选区指示 */}
                    {span && spanEnd > spanStart && (
                      <div
                        className="wb-tl-range"
                        data-looping={looping || undefined}
                        style={{ left: `${pct(spanStart)}%`, width: `${pct(spanEnd) - pct(spanStart)}%` }}
                      >
                        {(['start', 'end'] as const).map((edge) =>
                          span[edge] >= viewStart && span[edge] <= viewEnd ? (
                            <button
                              key={edge}
                              type="button"
                              className="wb-tl-handle"
                              data-edge={edge}
                              disabled={unavailable}
                              role="slider"
                              aria-label={edge === 'start' ? '选区开始' : '选区结束'}
                              aria-valuemin={edge === 'start' ? 0 : span.start}
                              aria-valuemax={edge === 'start' ? span.end : limit}
                              aria-valuenow={span[edge]}
                              aria-valuetext={formatMediaTime(span[edge])}
                              onKeyDown={(e) => keyHandle(e, edge)}
                            />
                          ) : null,
                        )}
                      </div>
                    )}
                    {hoverGuide}
                    {playhead}
                  </div>
                  {reviewCues && !unavailable && (
                    <TimelineNotes review={reviewCues} laneWidth={laneWidth} pct={pct} onSeek={(time) => { reveal(time); onSeek(time) }} />
                  )}
                </div>
              </div>
              {audioPeaks.status === 'ready' && (
                <div className="wb-tl-mix" title="成片混音，包含该时段所有可听声音">
                  <span className="wb-tl-mix-head">
                    <span className="wb-tl-gutter-icon" data-cat="audio" aria-hidden="true"><UiIcon icon={SemIcons.volume} size="sm" /></span>
                    <span className="wb-tl-head-text">
                      <span className="wb-tl-group-name">成片混音</span>
                    </span>
                    {/* 成片混音不是工程轨，没有显隐 / 静音能力：只占位，让行尾与其他轨的按钮列对齐 */}
                    <span className="wb-tl-track-ctls" data-placeholder aria-hidden="true" />
                  </span>
                  <div className="wb-tl-mix-lane">
                    <AudioWaveform audio={audioPeaks} visibleStart={viewStart} visibleEnd={viewEnd} playedUntil={currentTime} />
                    {/* 选中片段在混音上的时段投影：只标范围，不代表该轨自己的波形 */}
                    {!span && picked && picked.start < viewEnd && picked.start + picked.duration > viewStart && (
                      <span className="wb-tl-mix-proj" aria-hidden="true"
                        style={{ left: `${pct(Math.max(viewStart, picked.start))}%`, width: `${pct(Math.min(viewEnd, picked.start + picked.duration)) - pct(Math.max(viewStart, picked.start))}%` }} />
                    )}
                    {span && spanEnd > spanStart && (
                      <span className="wb-tl-span-layer" aria-hidden="true"
                        style={{ left: `${pct(spanStart)}%`, width: `${pct(spanEnd) - pct(spanStart)}%` }} />
                    )}
                    <input type="range" aria-label="定位成片混音" disabled={unavailable}
                      min={viewStart} max={viewEnd} step={frameFps ? 1 / frameFps : 0.01}
                      value={clamp(currentTime, viewStart, viewEnd)}
                      aria-valuetext={formatMediaTime(clamp(currentTime, viewStart, viewEnd))}
                      onPointerMove={(event) => hoverAt(event.clientX)}
                      onPointerLeave={() => hoverAt(null)}
                      onChange={(event) => onSeek(event.currentTarget.valueAsNumber)} />
                    {hoverGuide}
                    {playhead}
                  </div>
                </div>
              )}
            </>
          )}
          review={!tracks.length ? reviewCues : undefined}
          onSeek={onSeek}
          groups={rowGroups}
          videoUrl={tracksVerified ? videoUrl : ''}
          duration={limit}
          hasMainFilm={Boolean(filmMainSeq)}
          ticks={spacedTicks}
          laneWidth={laneWidth}
          isCollapsed={isCollapsed}
          onToggleGroup={(g) => {
            if (pickedTrack && g.tracks.includes(pickedTrack)) clearPick()
            setCollapsedFor(g.category, !isCollapsed(g))
          }}
          fps={frameFps}
          pct={pct}
          pickedId={pickedId}
          pickedSrc={picked?.src ?? null}
          onClipActivate={(clip, row) => pickClip(clip, row)}
          onClipZoom={zoomToClip}
          onGroupPick={(g, t) => {
            const hit = prominentClipAt(g, t)
            if (!hit) { onSeek(t); return }
            const inside = t >= hit.clip.start && t < hit.clip.start + hit.clip.duration
            pickClip(hit.clip, hit.track, inside ? round(t) : undefined)
          }}
          matches={hitKeys}
          focusKey={hits && safeSearchIndex >= 0 && hits[safeSearchIndex] ? clipKey(hits[safeSearchIndex].track.id, hits[safeSearchIndex].clip.id) : null}
          changed={changed}
          onJumpChange={(g) => jumpChange(g.tracks)}
          playhead={playhead}
          hoverGuide={hoverGuide}
          span={span}
          spanEnd={spanEnd}
          spanStart={spanStart}
          trackStatus={trackStatus}
          unavailable={unavailable}
          viewEnd={viewEnd}
          viewStart={viewStart}
          currentTime={currentTime}
          onTrackAction={safeTrackAction}
          soloTrackId={soloTrackId}
          onToggleSolo={onToggleSolo}
          lockedTrackIds={lockedTrackIds}
          onToggleLock={onToggleLock}
        />

        {hover && videoUrl && !dragging && !unavailable && <HoverFrame src={videoUrl} time={hover.time} ratio={hover.ratio} fps={frameFps} note={previewNote} />}
      </div>

      {/* ── 5. 底部安静平移导航条（高 12px，仅放大时显示） ── */}
      <div
        ref={panBar}
        className="wb-tl-pan"
        role="slider"
        tabIndex={unavailable || zoom <= 1.001 ? -1 : 0}
        aria-label="平移时间线"
        aria-valuemin={0}
        aria-valuemax={Math.max(0, limit - width)}
        aria-valuenow={viewStart}
        aria-disabled={unavailable || zoom <= 1.001}
        data-disabled={unavailable || zoom <= 1.001 || undefined}
        onPointerDown={beginPanThumb}
        onPointerMove={movePanThumb}
        onPointerUp={endPanThumb}
        onPointerCancel={endPanThumb}
        onKeyDown={(e) => {
          if (unavailable) return
          if (zoom <= 1.001) return
          const delta = width * (e.shiftKey ? 0.8 : 0.1)
          if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') setStart(clamp(viewStart - delta, 0, limit - width))
          else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') setStart(clamp(viewStart + delta, 0, limit - width))
          else if (e.key === 'Home') setStart(0)
          else if (e.key === 'End') setStart(limit - width)
          else return
          e.preventDefault()
        }}
      >
        <span
          className="wb-tl-pan-thumb"
          style={{
            left: `calc((100% - max(16px, ${limit ? width / limit * 100 : 100}%)) * ${limit > width ? viewStart / (limit - width) : 0})`,
            width: `max(16px, ${limit ? width / limit * 100 : 100}%)`,
          }}
        />
      </div>
    </section>
  )
}

export default WorkbenchTimeline
