import { Storyboard } from './timeline/Storyboard'
import { Filmstrip } from './Filmstrip'
import type { TimelinePlayback } from '@/features/workbench/components/timeline/TimelineHead'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
/* 时间轨道图标全部用 lucide（第三轮统一）：选区起止用 |< >|，与原 phosphor CaretLine 语义一致。 */
import { formatTimecode } from '@/features/workbench/model/timeRange'
import { sequenceClipKey as clipKey, type SequenceEntry, type SequenceTrack } from '@/features/workbench/model/sequenceManifest'
import type { CapabilityResult } from '@/features/workbench/services/workbenchCapabilityEvaluator'
import '@/features/workbench/styles/workbench-timeline.css'
import { TimelineHead } from '@/features/workbench/components/timeline/TimelineHead'
import { anchoredViewStart, clamp, displayClip, filmstripSampleCount, tickLabel } from '@/features/workbench/components/timeline/timelineDisplay'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { TimelineRows } from '@/features/workbench/components/timeline/TimelineRows'
import { TimelineRuler } from '@/features/workbench/components/timeline/TimelineRuler'
import { HoverFrame } from '@/features/workbench/components/timeline/HoverFrame'
import {
  adjacentCut, categoryOf, cutPoints, defaultCollapsed, elementsInSpan, groupTracks, prominentClipAt, sceneIndexAt, searchClips, snapTo,
  type SpanElement, type TrackGroup,
} from '@/features/workbench/model/timelineGroups'

export type WorkbenchTimelineSpan = { start: number; end: number }

export interface WorkbenchTimelineProps {
  reviewCues?: import('../model/reviewCues').TimelineReview
  videoUrl: string
  duration: number
  currentTime: number
  /** 工程声明的帧率；没有就不显示，也不假装能按帧微调。 */
  fps?: number
  /** 真实轨道清单；为空时只有一条成片轨。 */
  tracks?: SequenceTrack[]
  mainTrack?: SequenceTrack | null
  versionLabel?: string
  tracksVerified?: boolean
  trackStatus?: string
  span: WorkbenchTimelineSpan | null
  disabled: boolean
  looping: boolean
  maxZoom: number
  onSeek: (seconds: number) => void
  onSpanChange: (span: WorkbenchTimelineSpan | null) => void
  onSpanCommit: (span: WorkbenchTimelineSpan) => void
  onClear: () => void
  onToggleLoop: () => void
  /** 播放 / 暂停；不给就不显示播放键 */
  playback?: TimelinePlayback
  /** 成片播放时逐帧读它的时间画播放头（timeupdate 每秒只有约 4 次，播放头会一跳一跳）；实时模式不给 */
  filmMediaRef?: React.RefObject<HTMLVideoElement | HTMLImageElement | null>
  filmPlaying?: boolean
  /** 刚拖动完、等待确认的调整。它浮在轨道区内部，不占布局高度。 */
  pending?: { brief: string; label?: string } | null
  onPendingAccept?: () => void
  onPendingDrop?: () => void
  onClipAction?: (action: 'remove' | 'duplicate' | 'split', clip: SequenceEntry, track: SequenceTrack) => void
  onClipReference?: (clip: SequenceEntry, track: SequenceTrack) => void
  onSequenceMove?: (
    item: SequenceEntry,
    next: { start: number; duration: number },
    intent: 'move' | 'trim-start' | 'trim-end',
    track: SequenceTrack,
  ) => void
  onTrackAction?: (action: 'toggle-visibility' | 'toggle-muted', track: SequenceTrack) => void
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
  /** 把时间选区连同里面的元素交给 AI（实时模式） */
  onSpanAsk?: (prompt: string) => Promise<boolean>
  askBusy?: boolean
  /** 悬停预览画面的来源说明（实时模式下是「上次出片」） */
  previewNote?: string
}

type Drag = {
  pointerId: number
  kind: 'create' | 'start' | 'end'
  anchor: number
  x: number
  original: WorkbenchTimelineSpan | null
  moved: boolean
  viewStart: number
  viewWidth: number
}
const round = (v: number) => Math.round(v * 1000) / 1000
const NO_TRACKS: SequenceTrack[] = []
const TICK_STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600]
/** 刻度步长：按轨道区实际宽度定刻度数（每个时码至少留 58px），窄面板上不会叠字 */
const tickStepFor = (visible: number, maxTicks = 7) => TICK_STEPS.find((s) => visible / s <= maxTicks) ?? 7200
const TICK_MIN_PX = 58
const TICK_CHAR_PX = 6.4
/** 拖动 / 点击离切点这么近（像素）就贴上去 */
const SNAP_PX = 6

/** 时间线快捷键：禁用 / 不可用时统一提前返回，不改选区或播放头（#29）。 */
export const TIMELINE_SHORTCUT_KEYS = new Set([
  'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', '[', ']', 'i', 'I', 'o', 'O', '+', '=', '-', '_', '0',
])
export function isTimelineShortcutKey(key: string): boolean {
  return TIMELINE_SHORTCUT_KEYS.has(key)
}

/** 至少能看清单帧（12 帧）所需的最大缩放；按实际 frameFps 计算，避免写死 30fps 假设（#30）。 */
export const MIN_VISIBLE_FRAMES = 12
export function frameAwareMaxZoom(maxZoom: number, limit: number, frameFps: number | undefined): number {
  const base = Math.max(1, Number.isFinite(maxZoom) ? maxZoom : 1)
  if (!frameFps || !Number.isFinite(frameFps) || frameFps <= 0 || !(limit > 0)) return base
  const framePrecisionZoom = (limit * frameFps) / MIN_VISIBLE_FRAMES
  return Number.isFinite(framePrecisionZoom) ? Math.max(base, framePrecisionZoom) : base
}

export function WorkbenchTimeline({
  reviewCues, filmMediaRef, filmPlaying, videoUrl, duration, currentTime, fps, tracks: tracksProp = NO_TRACKS, span, disabled, looping, maxZoom,
  onSeek, onSpanChange, onSpanCommit, onClear, onToggleLoop, pending, onPendingAccept, onPendingDrop, onClipReference, trackStatus, tracksVerified = false,
  timelineOpsCapability, trackClipCapability, marker, onClipPick, externalPick, note, mainTrack = null, versionLabel,
  persistKey, changed, onClearChanges, onSpanAsk, askBusy, previewNote,
}: WorkbenchTimelineProps) {
  const [showLayers, setShowLayers] = useState(false)
  const [showBoard, setShowBoard] = useState(false)
  const boardTrack = tracksVerified && filmMediaRef && videoUrl && mainTrack && mainTrack.clips.length > 1 ? mainTrack : null
  const boardOpen = showBoard && !!boardTrack
  const track = useRef<HTMLDivElement>(null)
  const workspace = useRef<HTMLDivElement>(null)
  const panBar = useRef<HTMLDivElement>(null)
  const panThumbDrag = useRef<{ pointerId: number; x: number; start: number } | null>(null)
  const drag = useRef<Drag | null>(null)

  const [pickedId, setPickedId] = useState<string | null>(null)
  /* 画面里选中了元素：轨道上跟着高亮它那一段（渲染期间比对，不用 effect） */
  const [externalSeen, setExternalSeen] = useState(externalPick ?? null)
  if ((externalPick ?? null) !== externalSeen) {
    setExternalSeen(externalPick ?? null)
    if (externalPick) setPickedId(externalPick)
  }
  /* 抽屉收起 / 展开：用户点过的按项目记住，没点过的按默认规则（场景展开，超过 2 条轨的收起） */
  const storeKey = persistKey ? `fm-tl-groups:${persistKey}` : null
  const [groupCollapsed, setGroupCollapsed] = useState<Record<string, boolean>>(() => {
    try { return storeKey ? JSON.parse(localStorage.getItem(storeKey) ?? '{}') as Record<string, boolean> : {} } catch { return {} }
  })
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
  /* 没有轨道清单时只有一条整片轨（不改传进来的 tracks：后面的 useMemo 都依赖它保持不变）。
     轨名写「整片」而不是「成片」：运行中轨道清单暂时读不到时，轨名不该跳成另一个词（R5-F2） */
  const tracks = useMemo<SequenceTrack[]>(() => (tracksProp.length || !(limit > 0) ? tracksProp : [{ id: 'composition', name: '整片', clips: [
    { id: 'composition', name: '整片', kind: 'video', start: 0, duration: limit },
  ] }]), [tracksProp, limit])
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

  const width = limit / clamp(zoom, 1, Math.max(1, maxZoomForFps))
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
    const gap = Math.min(0.05, limit)
    return d.kind === 'start'
      ? { start: round(clamp(time, 0, old.end - gap)), end: old.end }
      : { start: old.start, end: round(clamp(time, old.start + gap, limit)) }
  }

  const cancelDrag = () => {
    const d = drag.current
    if (!d) return false
    drag.current = null
    onSpanChange(d.original)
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
    drag.current = { pointerId: e.pointerId, kind, anchor: snapAt(e.clientX, e.shiftKey), x: e.clientX, original: span, moved: false, viewStart, viewWidth: width }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  const move = (e: PointerEvent<HTMLDivElement>) => {
    hoverAt(e.clientX)
    const d = drag.current
    if (!d || d.pointerId !== e.pointerId) return
    if (Math.abs(e.clientX - d.x) >= 3) d.moved = true
    if (d.moved) onSpanChange(nextSpan(d, snapAt(e.clientX, e.shiftKey)))
  }

  const finish = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d || d.pointerId !== e.pointerId) return
    drag.current = null
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    const time = snapAt(e.clientX, e.shiftKey)
    if (!d.moved) {
      if (d.kind === 'create') {
        const scene = mainTrack?.clips[sceneIndexAt(mainTrack, time)]
        if (scene && mainTrack && !span) pickClip(scene, mainTrack, time)
        else onSeek(time)
      }
      return
    }
    const next = nextSpan(d, time)
    /* 拉出了时间选区：顶栏改显示选区（和里面的元素），不再显示之前点的片段 */
    if (next.end > next.start) { setPickedId(null); onSpanChange(next); onSpanCommit(next) } else onSpanChange(d.original)
  }

  const markBoundary = (edge: 'start' | 'end') => {
    if (unavailable) return
    const time = round(clamp(currentTime, 0, limit))
    const next = edge === 'start'
      ? { start: time, end: span && span.end > time + 0.05 ? span.end : limit }
      : { start: span && span.start < time - 0.05 ? span.start : 0, end: time }
    if (next.end - next.start >= Math.min(0.05, limit)) { setPickedId(null); onSpanChange(next); onSpanCommit(next) }
  }

  const keyHandle = (e: KeyboardEvent<HTMLButtonElement>, edge: 'start' | 'end') => {
    if (unavailable) return
    if (!span) return
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClear(); return }
    const frame = frameFps ? 1 / frameFps : 0.1
    const stepVal = e.shiftKey ? 1 : frame
    let value = span[edge]
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      value = frameFps && !e.shiftKey ? (Math.ceil(value * frameFps - 0.001) - 1) / frameFps : value - stepVal
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      value = frameFps && !e.shiftKey ? (Math.floor(value * frameFps + 0.001) + 1) / frameFps : value + stepVal
    } else if (e.key === 'Home') value = 0
    else if (e.key === 'End') value = limit
    else return
    e.preventDefault()
    const next = nextSpan({ pointerId: 0, kind: edge, anchor: 0, x: 0, original: span, moved: true, viewStart, viewWidth: width }, value)
    onSpanChange(next)
    onSpanCommit(next)
  }

  const pickedTrack = pickedId ? tracks.find((row) => row.clips.some((clip) => clipKey(row.id, clip.id) === pickedId)) : undefined
  const picked = pickedTrack?.clips.find((clip) => clipKey(pickedTrack.id, clip.id) === pickedId) ?? null

  const groups = useMemo(() => groupTracks(tracks), [tracks])
  const rows = useMemo(() => mainTrack ? groupTracks(tracks.filter((row) => row !== mainTrack)) : groups, [groups, mainTrack, tracks])
  /* 搜索：命中的片段按时间排；有命中的抽屉自动展开 */
  const hits = useMemo(() => (query.trim() ? searchClips(tracks, query) : null), [tracks, query])
  const hitKeys = useMemo(() => (hits ? new Set(hits.map((h) => clipKey(h.track.id, h.clip.id))) : null), [hits])
  const hitCats = useMemo(() => new Set(hits?.map((h) => categoryOf(h.track)) ?? []), [hits])
  const isCollapsed = (g: TrackGroup) => !hitCats.has(g.category) && (groupCollapsed[g.category] ?? defaultCollapsed(g))
  const layersRequired = !!hits || !!changed?.size || (!!pickedTrack && pickedTrack !== mainTrack)
  const compactFilm = !!boardTrack && !showLayers && !layersRequired
  const trackSummary = tracksProp.length ? `${tracksProp.length} 轨 · ${groups.length} 类` : ''

  /** 视野外的时间拉进视野（放大时跳到别处用） */
  const reveal = (t: number) => {
    if (t >= viewStart && t <= viewEnd) return
    setStart(clamp(t - width * 0.2, 0, Math.max(0, limit - width)))
  }
  const pickClip = (clip: SequenceEntry, row: SequenceTrack, at?: number) => {
    setPickedId(clipKey(row.id, clip.id))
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
  const stepSearch = (direction: -1 | 1) => {
    if (!hits?.length) return
    const next = ((searchIndex < 0 && direction < 0 ? 0 : searchIndex) + direction + hits.length) % hits.length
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
  /** 双击片段：把视野放大到正好看清这一段 */
  const zoomToClip = (clip: SequenceEntry) => {
    if (unavailable || maxZoomForFps <= 1 || !(clip.duration > 0)) return
    const pad = Math.max(clip.duration * 0.15, frameFps ? 2 / frameFps : 0.05)
    const next = clamp(limit / (clip.duration + pad * 2), 1, Math.max(1, maxZoomForFps))
    const nextWidth = limit / next
    setStart(clamp(clip.start + clip.duration / 2 - nextWidth / 2, 0, Math.max(0, limit - nextWidth)))
    setZoom(next)
  }
  const hoverAt = (clientX: number | null) => {
    const rect = track.current?.getBoundingClientRect()
    if (clientX === null || !rect?.width || !videoUrl) { setHover(null); return }
    const ratio = clamp((clientX - rect.left) / rect.width, 0, 1)
    setHover({ time: clamp(viewStart + ratio * width, 0, limit), ratio })
  }

  /* 轨道区宽度：刻度密度与标签避让都按它算 */
  const root = useRef<HTMLElement>(null)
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
        if (zoom <= 1.001) return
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
      const next = clamp(zoom * Math.exp(-e.deltaY / 300), 1, Math.max(1, maxZoomForFps))
      const nextWidth = limit / next
      const anchor = viewStart + ratio * width
      setStart(clamp(anchor - ratio * nextWidth, 0, Math.max(0, limit - nextWidth)))
      setZoom(next)
    }
    node.addEventListener('wheel', wheel, { passive: false })
    return () => node.removeEventListener('wheel', wheel)
  }, [unavailable, maxZoomForFps, zoom, viewStart, width, limit])

  const beginPanThumb = (e: PointerEvent<HTMLDivElement>) => {
    if (unavailable || e.button !== 0 || zoom <= 1.001) return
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
    const at = currentTime * frameFps
    const frame = direction < 0 ? Math.ceil(at - 0.001) - 1 : Math.floor(at + 0.001) + 1
    const next = clamp(frame / frameFps, 0, limit)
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
  const minorSubdivisions = step >= 1 ? 5 : 4
  const minorStep = step / minorSubdivisions
  const minorTicks: { time: number; mid: boolean }[] = []
  if (width > 0 && minorStep > 0) {
    const firstMajor = Math.floor(viewStart / step) * step
    for (let m = firstMajor; m <= viewEnd + step; m += step) {
      for (let sub = 1; sub < minorSubdivisions; sub++) {
        const mt = round(m + sub * minorStep)
        if (mt > viewStart + 1e-5 && mt < viewEnd - 1e-5 && minorTicks.length < 70) {
          minorTicks.push({ time: mt, mid: sub * 2 === minorSubdivisions })
        }
      }
    }
  }

  const spanStart = span ? Math.max(viewStart, span.start) : 0
  const spanEnd = span ? Math.min(viewEnd, span.end) : 0
  const playheadVisible = currentTime >= viewStart && currentTime <= viewEnd
  /* 成片播放中：逐帧把播放头（轨道竖线 + 刻度顶帽 + 浮动时码）挪到视频当前时间，直接写 DOM，不重渲染整条时间线。
     暂停 / 拖动 / 跳转仍走 currentTime；播放中 React 偶尔按 timeupdate 写回的位置，下一帧即被纠正。 */
  useEffect(() => {
    const media = filmMediaRef?.current
    const host = root.current
    if (boardOpen || !filmPlaying || !(media instanceof HTMLVideoElement) || !host || width <= 0) return
    let raf = 0
    const tick = () => {
      const pctVal = ((media.currentTime - viewStart) / width) * 100
      const left = `${pctVal}%`
      host.querySelectorAll<HTMLElement>('.wb-tl-playhead, .wb-tl-playhead-cap').forEach((el) => { el.style.left = left })
      host.querySelectorAll<HTMLElement>('.wb-tl-head-time').forEach((el) => {
        el.style.left = `clamp(38px, ${pctVal}%, calc(100% - 38px))`
      })
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [boardOpen, filmMediaRef, filmPlaying, viewStart, width])
  const playhead = playheadVisible ? <span className="wb-tl-playhead" style={{ left: `${pct(currentTime)}%` }} aria-hidden="true" /> : null
  const reply = !span && !unavailable && reviewCues?.cues.find(cue => cue.reply)
  const hoverGuide = <>
    {reply && reply.end != null && reply.time < viewEnd && reply.end > viewStart && (
      <span className="wb-tl-reply-guide" aria-hidden="true"
        style={{ left: `${Math.max(0, pct(reply.time))}%`, right: `${Math.max(0, 100 - pct(reply.end))}%` }} />
    )}
    {hover && !unavailable && <span className="wb-tl-hover-guide" style={{ left: `${hover.ratio * 100}%` }} aria-hidden="true" />}
  </>
  const sampleCount = filmstripSampleCount(laneWidth)
  const rulerGutterLabel = versionLabel || (frameFps ? `${Math.round(frameFps)} fps` : (mainTrack ? '主序列' : '整片'))
  const activeIndex = sceneIndexAt(mainTrack, currentTime)
  const activeScene = mainTrack?.clips[activeIndex]
  const activeName = activeScene ? displayClip(activeScene, activeIndex + 1).name : undefined
  const filmGutterTitle = mainTrack ? '场景' : '画面'
  const filmGutterSub = mainTrack ? (mainTrack.name.replace(/^场景\s*·\s*/, '') || '主序列') : '缩略片带'

  return (
    <section
      className="wb-tl"
      data-board={boardOpen || undefined}
      data-reel={compactFilm || undefined}
      data-sequence={!!boardTrack || undefined}
      data-whole={!tracksProp.length || undefined}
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
        if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return
        if (!isTimelineShortcutKey(e.key)) return
        e.preventDefault()
        e.stopPropagation()
      }}
      onKeyDown={(e) => {
        if (unavailable) return
        if (boardOpen) return
        const target = e.target as HTMLElement | null
        if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return
        if (e.key === '=' || e.key === '+') { e.preventDefault(); setZoomTo(zoom * 1.5); return }
        if (e.key === '-' || e.key === '_') { e.preventDefault(); setZoomTo(zoom / 1.5); return }
        if (e.key === '0') { e.preventDefault(); setStart(0); setZoom(1); return }
        if (e.key === '[' || e.key === ']') { e.preventDefault(); goCut(e.key === '[' ? -1 : 1); return }
        if ((e.key === 'i' || e.key === 'I') && !e.metaKey && !e.ctrlKey) { e.preventDefault(); markBoundary('start'); return }
        if ((e.key === 'o' || e.key === 'O') && !e.metaKey && !e.ctrlKey) { e.preventDefault(); markBoundary('end'); return }
        if (e.key === '/') { e.preventDefault(); searchInput.current?.focus(); return }
        if (e.key !== 'Escape') return
        e.preventDefault()
        if (cancelDrag()) return
        if (pickedId) { setPickedId(null); return }
        if (span) onClear()
      }}
    >
      {/* ── 1. 顶栏工具条（高 44px） ── */}
      {boardOpen && boardTrack && <Storyboard track={boardTrack} src={videoUrl} duration={limit} review={reviewCues}
        currentTime={currentTime} disabled={unavailable}
        onSeek={time => { onSeek(time); reveal(time) }}
        onReference={trackClipCapability?.allowed ? onClipReference : undefined}
        onClose={() => { setShowBoard(false); requestAnimationFrame(() => root.current?.querySelector<HTMLButtonElement>('.wb-tl-head .wb-tracks-open')?.focus()) }} />}
      <TimelineHead
        layerSwitch={boardTrack && rows.length > 0 && !layersRequired ? (
          <Button type="button" size="xs" variant="ghost" className="wb-tl-layers" aria-expanded={showLayers}
            aria-label={showLayers ? '收起图层轨道' : '展开图层轨道'} onClick={() => setShowLayers(!showLayers)}>
            <UiIcon icon={SemIcons.layers} size="sm" />
            <span>{showLayers ? '收起轨道' : `${tracksProp.length} 条轨道`}</span>
            <UiIcon icon={showLayers ? SemIcons.chevronUp : SemIcons.chevronDown} size="xs" />
          </Button>
        ) : undefined}
        shotAction={compactFilm && activeScene && trackClipCapability?.allowed && onClipReference && !span ? (
          <Button type="button" variant="ghost" size="xs" className="wb-use-shot" disabled={unavailable}
            aria-label={`引用当前镜头 ${activeName}`} title={`引用此镜 · ${activeName}`}
            onClick={() => onClipReference(activeScene, boardTrack)}>
            <UiIcon icon={SemIcons.frameRef} size="sm" /><span>引用此镜</span>
          </Button>
        ) : undefined}
        onShowBoard={boardTrack ? () => {
          setShowBoard(true)
          requestAnimationFrame(() => root.current?.querySelector<HTMLButtonElement>('.wb-board-head .wb-board-open')?.focus())
        } : undefined}
        currentTime={currentTime}
        frameFps={frameFps}
        limit={limit}
        looping={looping}
        markBoundary={markBoundary}
        maxZoom={maxZoomForFps}
        onClear={onClear}
        onClipReference={onClipReference}
        onToggleLoop={onToggleLoop}
        opsDisabledReason={opsDisabledReason}
        picked={picked}
        pickedTrack={pickedTrack}
        setPickedId={setPickedId}
        setStart={setStart}
        setZoom={setZoom}
        setZoomTo={setZoomTo}
        span={span}
        stepFrame={stepFrame}
        trackClipCapability={trackClipCapability}
        tracksVerified={tracksVerified}
        unavailable={unavailable}
        zoom={zoom}
        search={{
          query, count: hits?.length ?? 0, index: Math.max(0, searchIndex), step: stepSearch,
          setQuery: (q) => { setQuery(q); setSearchIndex(-1) },
        }}
        searchInput={searchInput}
        cut={{ prev: cutPrev, next: cutNext, go: goCut }}
        spanElements={spanElements}
        onSpanPick={pickSpanElement}
        onSpanAsk={onSpanAsk}
        askBusy={askBusy}
        changes={changedCount ? { count: changedCount, next: () => jumpChange(tracks), clear: () => onClearChanges?.() } : null}
        trackCount={tracksProp.length}
        trackSummary={boardTrack ? '' : trackSummary}
        note={note}
      />

      {/* ── 2. 待确认修改浮层（若存在，浮在顶部通知，不挤压内容） ── */}
      {pending && (
        <div className="wb-tl-pending" role="status">
          <div className="wb-tl-pending-copy">
            <strong>{pending.label ? `待交给 AI · ${pending.label}` : '待交给 AI 修改'}</strong>
            <span title={pending.brief}>{pending.brief}</span>
          </div>
          <button type="button" className="wb-tl-pending-drop" onClick={onPendingDrop}>取消</button>
          <button type="button" className="wb-tl-pending-go" onClick={onPendingAccept}>交给 AI</button>
        </div>
      )}

      {/* ── 3. 主工作区：通栏标尺、缩略帧带与轨道，纵向滚动时标尺和缩略帧带固定在顶部 ── */}
      <div className="wb-tl-workspace" ref={workspace} data-disabled={unavailable || undefined}>
        <TimelineRows
          header={(
            <>
              <TimelineRuler
                reviewCues={reviewCues}
                laneWidth={laneWidth}
                currentTime={currentTime}
                frameFps={frameFps}
                limit={limit}
                minorTicks={minorTicks}
                onSeek={onSeek}
                onResetZoom={() => { setStart(0); setZoom(1) }}
                pct={pct}
                playheadVisible={playheadVisible}
                step={step}
                ticks={spacedTicks}
                scrubAt={snapAt}
                onHover={hoverAt}
                gutterLabel={rulerGutterLabel}
                hoverRatio={hover?.ratio ?? null}
                spanRange={span && spanEnd > spanStart ? { start: spanStart, end: spanEnd } : null}
                unavailable={unavailable}
              />

              <div className="wb-tl-ruler-film">
                <div className="wb-tl-film-gutter" title={`${filmGutterTitle} · ${filmGutterSub}`}>
                  {boardTrack && activeScene ? <>
                    <div className="wb-shot-name">
                      <span className="wb-tl-film-gutter-row">
                        <UiIcon icon={SemIcons.creations} size="sm" />
                        <strong className="wb-tl-film-gutter-title">场景</strong>
                      </span>
                      <span className="wb-tl-film-gutter-sub" title={activeName}>{String(activeIndex + 1).padStart(2, '0')} {activeName}</span>
                    </div>
                    {!compactFilm && trackClipCapability?.allowed && onClipReference && !span && (
                      <Button type="button" variant="ghost" size="xs" className="wb-use-shot" disabled={unavailable}
                        aria-label={`引用当前镜头 ${activeName}`} title={`引用此镜 · ${activeName}`}
                        onClick={() => onClipReference(activeScene, boardTrack)}>
                        <UiIcon icon={SemIcons.frameRef} size="sm" />
                      </Button>
                    )}
                  </> : <>
                  <span className="wb-tl-film-gutter-row">
                    <span className="wb-tl-track-type-icon" aria-hidden="true">
                      <UiIcon icon={mainTrack ? SemIcons.creations : SemIcons.film} size="sm" />
                    </span>
                    <span className="wb-tl-film-gutter-title">{filmGutterTitle}</span>
                  </span>
                  <span className="wb-tl-film-gutter-sub">{filmGutterSub}</span>
                  </>}
                </div>
                <div className="wb-tl-lane">
                  <div
                    ref={track}
                    className="wb-tl-track"
                    data-has-scenes={mainTrack ? true : undefined}
                    onPointerDown={begin}
                    onPointerMove={move}
                    onPointerUp={finish}
                    onPointerCancel={cancelDrag}
                    onLostPointerCapture={cancelDrag}
                    onPointerEnter={(e) => hoverAt(e.clientX)}
                    onPointerLeave={() => hoverAt(null)}
                    onDoubleClick={(event) => {
                      if ((event.target as HTMLElement).closest('[data-edge]')) return
                      const scene = mainTrack?.clips[sceneIndexAt(mainTrack, timeAt(event.clientX))]
                      if (scene) zoomToClip(scene)
                    }}
                  >
                    {videoUrl ? (
                      <div className="wb-tl-film-window">
                        <div
                          className="wb-tl-film-position"
                          style={{ width: `${(limit / (width || 1)) * 100}%`, left: `${(-viewStart / (width || 1)) * 100}%` }}
                        >
                          <Filmstrip key={videoUrl} src={videoUrl} duration={limit} sequence={mainTrack} sampleCount={sampleCount} />
                        </div>
                      </div>
                    ) : null}
                    {mainTrack?.clips.map((clip, index) => {
                      const left = Math.max(clip.start, viewStart)
                      const right = Math.min(clip.start + clip.duration, viewEnd)
                      if (right <= left) return null
                      const key = clipKey(mainTrack.id, clip.id)
                      const name = displayClip(clip, index + 1).name
                      const durationText = `${clip.duration.toFixed(1)}s`
                      const number = String(index + 1).padStart(2, '0')
                      return (
                        <Button key={key} type="button" variant="ghost" className="wb-tl-scene"
                          style={{ left: `${pct(left)}%`, width: `${pct(right) - pct(left)}%` }}
                          disabled={unavailable} aria-pressed={pickedId === key}
                          aria-label={`${number} ${name} ${durationText}`}
                          aria-current={index === activeIndex ? 'true' : undefined}
                          data-narrow={laneWidth * (right - left) / width < 96 || undefined}
                          data-match={hitKeys?.has(key) || undefined} data-dim={hitKeys && !hitKeys.has(key) || undefined}
                          data-changed={!!clip.src && changed?.has(clip.src) || undefined}
                          onClick={(event) => { if (event.detail === 0) pickClip(clip, mainTrack) }}>
                          <span><b>{number}</b> {name}</span><small>{durationText}</small>
                        </Button>
                      )
                    })}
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
                              aria-valuetext={formatTimecode(span[edge], true)}
                              onKeyDown={(e) => keyHandle(e, edge)}
                            />
                          ) : null,
                        )}
                      </div>
                    )}
                    {hoverGuide}
                    {playhead}
                  </div>
                </div>
              </div>
            </>
          )}
          review={!tracksProp.length ? reviewCues : undefined}
          onSeek={onSeek}
          groups={rows}
          mainTrack={mainTrack}
          isCollapsed={isCollapsed}
          onToggleGroup={(g) => setCollapsedFor(g.category, !isCollapsed(g))}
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
          focusKey={hits && searchIndex >= 0 && hits[searchIndex] ? clipKey(hits[searchIndex].track.id, hits[searchIndex].clip.id) : null}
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
        />

        {hover && !unavailable && <HoverFrame src={videoUrl} time={hover.time} ratio={hover.ratio} fps={frameFps} note={previewNote} />}
      </div>

      {/* ── 5. 底部安静平移导航条（高 14px） ── */}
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
