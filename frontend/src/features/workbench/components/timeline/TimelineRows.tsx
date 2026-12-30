import { useCrew } from '@/features/bots/components/crewContext'
import { TrackCrew } from '@/features/bots/components/TrackCrew'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { commentsInView, type TimelineReview } from '../../model/reviewCues'
import { preferredClipForTrack } from './multitrackUpgrade'
import { HintTooltip } from '@/shared/ui/tooltip'
import { Button } from '@/shared/ui/button'
import { formatTenths, formatTenthsRange } from '@/shared/lib/time'
import type * as React from 'react'
import { createPortal } from 'react-dom'
import { CATEGORY_ICON, clipLabel, clipTime, displayClip, textWidth } from '@/features/workbench/components/timeline/timelineDisplay'
import { useFilmstripFrames } from '../../hooks/useFilmstripFrames'
import { AudioWaveform } from './AudioWaveform'
import { sequenceClipKey as clipKey, type SequenceEntry, type SequenceTrack, type TrackCategory } from '@/features/workbench/model/sequenceManifest'
import type { TrackGroup } from '@/features/workbench/model/timelineGroups'
import { shortSrc } from '@/features/workbench/model/liveEdit'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Tooltip, TooltipTrigger, TooltipContent } from '@/shared/ui/tooltip'
import type { WorkbenchTimelineSpan } from '@/features/workbench/components/WorkbenchTimeline'

export interface TimelineRowsProps {
  previewTrack?: string
  review?: TimelineReview
  onSeek?: (seconds: number) => void
  groups: TrackGroup[]
  videoUrl: string
  duration: number
  hasMainFilm?: boolean
  ticks: number[]
  laneWidth: number
  isCollapsed: (group: TrackGroup) => boolean
  onToggleGroup: (group: TrackGroup) => void
  fps: number | undefined
  pct: (t: number) => number
  pickedId: string | null
  /** 选中片段所属的元素：同一元素在别处出现的片段淡淡标出 */
  pickedSrc: string | null
  onClipActivate: (clip: SequenceEntry, track: SequenceTrack) => void
  onClipZoom: (clip: SequenceEntry) => void
  /** 收起的抽屉里点了某个时间 */
  onGroupPick: (group: TrackGroup, seconds: number) => void
  /** 搜索命中的片段（clipKey）；null = 没在搜 */
  matches: ReadonlySet<string> | null
  /** 搜索时当前定位到的那一个 */
  focusKey: string | null
  /** 改过的元素（源码位置） */
  changed: ReadonlySet<string> | undefined
  onJumpChange: (group: TrackGroup) => void
  playhead: React.JSX.Element | null
  hoverGuide?: React.JSX.Element | null
  header: React.ReactNode
  span: WorkbenchTimelineSpan | null
  spanEnd: number
  spanStart: number
  trackStatus: string | undefined
  unavailable: boolean
  viewEnd: number
  viewStart: number
  /** 播放头时间：落在片段起止内的片段标为「在播」 */
  currentTime?: number
  /** 轨头的显示 / 隐藏、静音：生成确认请求交给 AI，不直接改工程 */
  onTrackAction?: (action: 'toggle-visibility' | 'toggle-muted', track: SequenceTrack) => void
  soloTrackId?: string | null
  onToggleSolo?: (track: SequenceTrack | null) => void
  lockedTrackIds?: ReadonlySet<string>
  onToggleLock?: (track: SequenceTrack) => void
}

/** 清理轨道名中的分类前缀（兼容「类别 · 名称」及真实后端「文字 1 / 场景层 1 / 音频」等任意写法） */
function cleanTrackName(name: string, groupLabel: string): string {
  if (/^场景层 \d+ \d+$/.test(name)) return name.replace(/^场景层 \d+ /, '场景 ')
  const escaped = groupLabel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const stripped = name.replace(new RegExp(`^${escaped}\\s*[·・:/\\-]\\s*`), '').trim()
  return stripped || name.trim()
}
/** 仅在多片段轨或折叠组补充数量 */
function CountBadge({ count, title }: { count: number; title: string }) {
  if (count === 1) return null
  return <span className="wb-tl-head-count" title={title} aria-label={title}>{count}</span>
}
/** 缝隙只占右侧，片段起点始终与标尺对齐。 */
const CLIP_GAP = 2
/** 悬停多久出提示（规范 §7：350ms） */
const TIP_DELAY = 350

/** 固定周期的音纹是音频类型标识。只有单列的「成片混音」显示可读数的峰值。 */
function SoundRibbon() {
  const pattern = useId()
  return (
    <svg className="wb-tl-sound-ribbon" aria-hidden="true" width="100%" height="24">
      <defs>
        <pattern id={pattern} width="72" height="24" patternUnits="userSpaceOnUse">
          <g stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M2 11v2 M6 9v6 M10 6v12 M14 3v18 M18 5v14 M22 8v8 M26 10v4 M30 11v2" />
            <path opacity=".64" d="M34 10v4 M38 8v8 M42 6v12 M46 8v8 M50 10v4 M54 11v2 M58 10v4 M62 8v8 M66 10v4 M70 11v2" />
          </g>
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${pattern})`} />
    </svg>
  )
}

/** 几何轮廓作为图形轨标识，与素材形状、动画关键帧无关。 */
function ShapeMark() {
  return (
    <svg className="wb-tl-shape-mark" width="24" height="18" viewBox="0 0 24 18" aria-hidden="true">
      <rect x="1" y="3" width="12" height="12" rx="2" fill="currentColor" opacity=".46" />
      <circle cx="15" cy="9" r="7" fill="none" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  )
}

type Tip = { clip: SequenceEntry; track: SequenceTrack; rect: DOMRect }

/**
 * 时间线的轨道列表：按类别（场景 / 文字 / 图形 / 背景 / 图片与视频 / 音频）收成抽屉。
 * 抽屉收起时只留一组按真实起止画出的基线，看得出这一类东西在哪些时间出现，点一下就跳过去选中那一刻最显眼的一个；
 * 展开后每条轨一行，同时出现的元素分在不同的轨上。只有一条轨的类别直接摊开，不多占一行。
 */
export function TimelineRows(props: TimelineRowsProps) {
  const { groups, videoUrl, duration, hasMainFilm, isCollapsed, onToggleGroup, fps, pct, pickedId, pickedSrc, onClipActivate, onClipZoom, onGroupPick, matches, focusKey, changed, onJumpChange, playhead, hoverGuide, header, span, spanEnd, spanStart, trackStatus, unavailable, viewEnd, viewStart, currentTime = -1 } = props
  const crew = useCrew()
  const { review, onSeek, laneWidth, onTrackAction, soloTrackId, onToggleSolo, lockedTrackIds, onToggleLock } = props

  const comments = review && onSeek && !unavailable ? commentsInView(review.cues, viewStart, viewEnd) : []
  // 沿用原来的名称和折叠控件，点击名称时按播放头选择真实片段。
  function trackNameProps(track: SequenceTrack, collapsedGroup?: TrackGroup) {
    const clip = preferredClipForTrack(track, currentTime)
    if (!collapsedGroup && (unavailable || !clip)) return {}
    const activate = () => {
      if (collapsedGroup) onToggleGroup(collapsedGroup)
      else if (clip) onClipActivate(clip, track)
    }
    return {
      role: 'button', tabIndex: 0,
      'aria-label': collapsedGroup ? `展开${collapsedGroup.label}（${collapsedGroup.tracks.length} 条轨道）` : `选中轨道「${track.name}」的片段`,
      onClick: activate,
      onKeyDown: (event: React.KeyboardEvent) => {
        if (event.key !== 'Enter' && event.key !== ' ') return
        event.preventDefault()
        event.stopPropagation()
        activate()
      },
    }
  }
  const [tip, setTip] = useState<Tip | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  // 实时轨道分批到达，补齐轨道时也要让选中的片段保持可见。
  const rowCount = groups.reduce((count, group) => count + group.tracks.length, 0)
  // 搜索、画面点选或点分布条后，只滚动轨道列表，避开吸顶的标尺与片带。
  useEffect(() => {
    const host = scroller.current
    const clip = host?.querySelector<HTMLElement>('.wb-tl-clip[data-picked]')
    const header = host?.querySelector('.wb-tl-sticky-head')
    if (!host || !clip || !header) return
    const reveal = () => {
      const bounds = host.getBoundingClientRect()
      const top = getComputedStyle(header).position === 'sticky' ? header.getBoundingClientRect().bottom : bounds.top
      const rect = clip.getBoundingClientRect()
      if (rect.top < top) host.scrollTop -= Math.ceil(top - rect.top)
      else if (rect.bottom > bounds.bottom) host.scrollTop += Math.ceil(rect.bottom - bounds.bottom)
    }
    reveal()
    // 放大后平移条出现，或分栏改变高度时，末轨依然要露出完整片段。
    const observer = new ResizeObserver(reveal)
    observer.observe(host)
    return () => observer.disconnect()
  }, [pickedId, rowCount])
  /* 轨上有「在播」片段（与片段 data-live 同口径：贯穿全片的底板 / 配乐不算） */
  const trackLive = (track: SequenceTrack) => !track.hidden && track.clips.some(c => !c.hidden && c.duration < duration * 0.9 && currentTime >= c.start && currentTime < c.start + c.duration)
  const tipTimer = useRef(0)
  useEffect(() => () => window.clearTimeout(tipTimer.current), [])
  const hideTip = () => { window.clearTimeout(tipTimer.current); setTip(null) }

  // src 是组件源码位置，不是素材地址。只取可见区间内的成片帧，绝不请求源码路径。
  const foldedMedia = groups.filter(g => (g.category === 'media' || g.category === 'scene') &&
    g.tracks.length > 1 && isCollapsed(g)).map(g => g.category).join(',')
  /* 媒体片段：在片段可见区间内等距取成片帧（那一刻的真实画面），每格约 44px，单段至多 6 格，总数不超过 24 */
  const previews = useMemo(() => {
    const indices = new Map<SequenceEntry, number[]>()
    const times: number[] = []
    if (videoUrl) {
      for (const group of groups) {
        if ((group.category !== 'media' && group.category !== 'scene') || foldedMedia.includes(group.category)) continue
        for (const track of group.tracks) for (const clip of track.clips) {
          const from = Math.max(viewStart, clip.start)
          const to = Math.min(viewEnd, clip.start + clip.duration)
          const px = (to - from) * laneWidth / (viewEnd - viewStart)
          if (track.hidden || clip.hidden || !(to > from) || px < 78 || times.length >= 24) continue
          const n = Math.max(1, Math.min(6, Math.floor(px / 44), 24 - times.length))
          const list: number[] = []
          for (let i = 0; i < n; i++) { list.push(times.length); times.push(from + (i + 0.5) * (to - from) / n) }
          indices.set(clip, list)
        }
      }
    }
    return { indices, times }
  }, [videoUrl, groups, viewStart, viewEnd, foldedMedia, laneWidth])
  const { canvases, failed } = useFilmstripFrames(videoUrl, duration, previews.times, 120)

  const clipNode = (track: SequenceTrack, clip: SequenceEntry, category: TrackCategory, index?: number) => {
    const key = clipKey(track.id, clip.id)
    const left = Math.max(clip.start, viewStart)
    const right = Math.min(clip.start + clip.duration, viewEnd)
    if (right <= left) return null
    const widthPct = pct(right) - pct(left)
    const pixels = widthPct * laneWidth / 100
    const tiny = pixels < 32
    const preview = previews.indices.get(clip)
    const picked = pickedId === key
    const shown = displayClip(clip.displayName ? { ...clip, name: clip.displayName } : clip, index)
    const { lead } = clipLabel(shown)
    const durText = `${Number(clip.duration.toFixed(3))}s`
    const end = clip.start + clip.duration
    // 轨内只放名称和时长，精确入出点由悬停提示、选中工具和读屏标签提供。
    const media = category === 'media' || category === 'scene'
    // 给引号、几何符号、音纹等留足空间。窄段先收时长，再收名称。
    const room = pixels - CLIP_GAP - (category === 'audio' ? 100 : category === 'shape' ? 86 : category === 'text' ? 84 : 60)
    const nameW = textWidth(lead, 13)
    const durW = textWidth(durText, 11, true) + 12
    const fileW = category === 'audio' && lead !== clip.name ? textWidth(clip.name, 11, true) + 6 : 0
    const fileShown = !!fileW && nameW + fileW + durW <= room
    /* 贯穿全片（≥ 90%）的底板 / 配乐永远在播，不标，免得「在播」失去意义 */
    const live = !clip.hidden && !track.hidden && clip.duration < duration * 0.9 && currentTime >= clip.start && currentTime < end
    const film = media && preview !== undefined && !failed
    const showDuration = nameW + durW <= room && !film
    const hasSourceWave = category === 'audio' && Boolean(clip.audio?.peaks) && pixels > nameW + 110
    return (
      <button
        key={clip.id}
        type="button"
        className="wb-tl-clip"
        style={{ left: `${pct(left)}%`, width: `max(4px, calc(${widthPct}% - ${CLIP_GAP}px))` }}
        aria-label={`${shown.name} ${clipTime(clip.start, fps)}–${clipTime(end, fps)}`}
        disabled={unavailable}
        data-cat={category}
        data-kind={clip.kind}
        data-film={film || undefined}
        data-live={live || undefined}
        data-cut-in={clip.start < viewStart || undefined}
        data-cut-out={end > viewEnd || undefined}
        data-hidden={clip.hidden || track.hidden || undefined}
        data-muted={track.muted || undefined}
        data-tiny={tiny || undefined}
        data-size={pixels < 84 ? 'xs' : pixels < 136 ? 'sm' : undefined}
        data-picked={picked || undefined}
        data-related={!picked && !!pickedSrc && clip.src === pickedSrc || undefined}
        data-match={matches?.has(key) || undefined}
        data-dim={matches && !matches.has(key) || undefined}
        data-focus={focusKey === key || undefined}
        data-changed={!!clip.src && changed?.has(clip.src) || undefined}
        aria-pressed={picked}
        onPointerEnter={(e) => {
          const target = e.currentTarget
          window.clearTimeout(tipTimer.current)
          tipTimer.current = window.setTimeout(() => setTip({ clip: shown, track, rect: target.getBoundingClientRect() }), TIP_DELAY)
        }}
        onPointerLeave={hideTip}
        onPointerDown={hideTip}
        onClick={() => onClipActivate(clip, track)}
        onDoubleClick={() => onClipZoom(clip)}
      >
        {/* 视频和场景取同一时段的真实成片帧，保留片名角标。 */}
        {!tiny && preview !== undefined && (
          <span className="wb-tl-clip-strip" hidden={failed} aria-hidden="true" title="该时段的成片画面">
            {preview.map((slot) => (
              <canvas key={`${videoUrl}-${slot}`} ref={node => { canvases.current[slot] = node }} width={96} height={54} />
            ))}
          </span>
        )}
        {tiny && category === 'audio' && <SoundRibbon />}
        {!tiny && <span className="wb-tl-clip-row">
          {category === 'shape' && <ShapeMark />}
          {category === 'text' && <span className="wb-tl-quote" aria-hidden="true">“</span>}
          {media && !film && (
            <UiIcon icon={clip.kind === 'image' ? SemIcons.image : SemIcons.film} size="sm" />
          )}
          {category === 'audio' && <UiIcon icon={track.muted ? SemIcons.mute : SemIcons.audio} size="xs" className="wb-tl-clip-glyph" />}
          {category === 'background' && <UiIcon icon={CATEGORY_ICON[category]} size="xs" className="wb-tl-clip-glyph" />}
          <span className="wb-tl-clip-name">{lead}</span>
          {hasSourceWave && (
            <span className="wb-tl-source-wave" aria-hidden="true">
              <AudioWaveform audio={clip.audio!} visibleStart={left - clip.start} visibleEnd={right - clip.start} />
            </span>
          )}
          {fileShown && <span className="wb-tl-audio-file">{clip.name}</span>}
          {category === 'audio' && !hasSourceWave && <SoundRibbon />}
          {!film && category !== 'audio' && <span className="wb-tl-continuation" aria-hidden="true">
            {category === 'shape' && <svg width="100%" height="16" viewBox="0 0 120 16" preserveAspectRatio="none">
              <path d="M0 12 C60 12 60 4 120 4" fill="none" stroke="currentColor" strokeWidth="1.25" vectorEffect="non-scaling-stroke" />
            </svg>}
          </span>}
          {showDuration && <span className="wb-tl-clip-meta">{durText}</span>}
          {category === 'text' && <span className="wb-tl-quote" aria-hidden="true">”</span>}
        </span>}
      </button>
    )
  }

  /* 泳道里的空档：两段之间（及片头 / 片尾）没有元素的时长，只读真实起止。
     只在悬停这条轨时浮出，避免选中时和片段时长混读 */
  const gapNodes = (track: SequenceTrack) => {
    if (!duration || unavailable) return null
    const sorted = track.clips.filter(c => c.duration > 0).slice().sort((a, b) => a.start - b.start)
    const out: React.JSX.Element[] = []
    let cursor = 0
    const push = (from: number, to: number) => {
      const l = Math.max(from, viewStart)
      const r = Math.min(to, viewEnd)
      if (!(r > l) || (pct(r) - pct(l)) * laneWidth / 100 < 88 || to - from < 0.5) return
      out.push(<span key={`gap-${from}`} className="wb-tl-gap" aria-hidden="true"
        style={{ left: `${pct(l)}%`, width: `${pct(r) - pct(l)}%` }}>{`${Number((to - from).toFixed(1))}s`}</span>)
    }
    for (const c of sorted) { if (c.start > cursor) push(cursor, c.start); cursor = Math.max(cursor, c.start + c.duration) }
    if (cursor < duration) push(cursor, duration)
    return out
  }

  return (
    <div ref={scroller} className="wb-tl-scroller" tabIndex={0} role="region" aria-label="轨道列表" onScroll={hideTip}>
      <div className="wb-tl-sticky-head">{header}</div>
      <div className="wb-tl-rows">
        {/* 贯穿全轨的时间选区高亮底带与播放头：严格对齐右侧轨道槽，不横穿左侧轨头文字 */}
        {!!groups.length && <div className="wb-tl-rows-overlay" aria-hidden="true">
          {span && spanEnd > spanStart && (
            <span
              className="wb-tl-span-layer"
              style={{ left: `${pct(spanStart)}%`, width: `${pct(spanEnd) - pct(spanStart)}%` }}
            />
          )}
          {hoverGuide}
          {playhead}
        </div>}

        {groups.length === 0 && !hasMainFilm && !unavailable && (
          <div className="wb-tl-empty" role="status">
            <span title={trackStatus}>当前仅有整片</span>拖动画面条选择时间范围
          </div>
        )}

        {comments.length > 0 && review && onSeek && (
          <div className="wb-tl-comments">
            <span><UiIcon icon={SemIcons.chat} size="sm" />对话定位</span>
            <div>
              {comments.map(cue => (
                <HintTooltip key={cue.messageId + cue.time} label={cue.text || `第 ${cue.round} 轮`}>
                  <Button className="wb-tl-comment" variant="ghost" size="sm" type="button"
                    aria-expanded={cue.reviewPin ? review.openedPin === cue.messageId : undefined}
                    aria-label={cue.reviewPin ? `查看审片标记，${cue.text}`
                      : cue.round ? `查看第 ${cue.round} 轮对话，${cue.text}` : `定位并放入草稿，${cue.text}`}
                    onClick={() => { onSeek(Math.max(cue.time, viewStart)); review.onReveal(cue.messageId) }}>
                    <b>{cue.end != null ? formatTenthsRange(cue.time, cue.end) : formatTenths(cue.time)}</b>
                    <span>{cue.text || `第 ${cue.round} 轮`}</span>
                    <UiIcon icon={SemIcons.chevronRight} size="xs" />
                  </Button>
                </HintTooltip>
              ))}
            </div>
          </div>
        )}
        {groups.map((group) => {
          const collapsed = isCollapsed(group)
          const single = group.tracks.length === 1
          const changedSrcs = new Set<string>()
          let hits = 0
          let active = false
          for (const t of group.tracks) for (const c of t.clips) {
            if (c.src && changed?.has(c.src)) changedSrcs.add(c.src)
            if (matches?.has(clipKey(t.id, c.id))) hits++
            if (clipKey(t.id, c.id) === pickedId) active = true
          }
          const countText = single ? `${group.count} 个` : `${group.tracks.length} 轨 · ${group.count} 个`
          const linked = collapsed && !single ? group.tracks.filter(track => crew?.links.has(track.id)).length : 0
          const firstTrack = group.tracks[0]
          const firstTitle = collapsed && !single ? group.label : cleanTrackName(firstTrack.name, group.label)
          return (
            <div
              className="wb-tl-group"
              key={group.category}
              data-cat={group.category}
              data-single={single || undefined}
              data-collapsed={collapsed && !single || undefined}
              data-expanded={!collapsed && !single || undefined}
              data-active={active || undefined}
            >
              <div className="wb-tl-group-head-row"
                data-partner-preview={!!props.previewTrack && (collapsed ? group.tracks.some(t => t.id === props.previewTrack) : firstTrack.id === props.previewTrack) || undefined}
                data-live={(!collapsed || single) && trackLive(firstTrack) || undefined}
                data-off={(!collapsed || single) && firstTrack.hidden || undefined}
                data-solo-dimmed={(!collapsed || single) && Boolean(soloTrackId && soloTrackId !== firstTrack.id && group.category !== 'audio') || undefined}
                data-locked={(!collapsed || single) && Boolean(firstTrack.locked || lockedTrackIds?.has(firstTrack.id)) || undefined}>
                <div className="wb-tl-group-label" data-single={single || undefined} title={collapsed && !single ? `${group.label} · ${countText}` : firstTrack.name}>
                  {collapsed && !single ? <span className="wb-tl-gutter-icon" data-cat={group.category} aria-hidden="true">
                    <UiIcon icon={CATEGORY_ICON[group.category]} size="sm" />
                  </span> : <TrackCrew id={firstTrack.id} name={firstTrack.name} disabled={unavailable}
                      locked={Boolean(firstTrack.locked || lockedTrackIds?.has(firstTrack.id))}
                      text={firstTrack.clips.map(c => c.text).filter(Boolean).join('\n').slice(0, 8000)}
                      role={group.category === 'text' ? 'subtitle' : group.category === 'media' ? 'visual' : group.category === 'audio' ? 'polish' : 'review'}
                      selection={{ atSeconds: currentTime, clipId: firstTrack.clips.find(c => clipKey(firstTrack.id, c.id) === pickedId)?.id }}
                      fallback={<span className="wb-tl-gutter-icon" data-cat={group.category} aria-hidden="true">
                    <UiIcon icon={CATEGORY_ICON[group.category]} size="sm" />
                  </span>} />}
                  <span className="wb-tl-head-text">
                    <span className="wb-tl-group-name" {...trackNameProps(firstTrack, collapsed && !single ? group : undefined)}>{firstTitle}</span>
                    {!single && collapsed
                      ? <CountBadge count={group.count} title={`${group.tracks.length} 轨 · ${group.count} 段`} />
                      : <CountBadge count={firstTrack.clips.length} title={`${firstTrack.clips.length} 段`} />}
                    {!single && (
                      <button
                        type="button"
                        className="wb-tl-track-fold"
                        aria-expanded={!collapsed}
                        aria-label={collapsed ? `展开${group.label}` : `收起${group.label}`}
                        title={collapsed ? `展开 ${group.tracks.length} 条${group.label}轨` : `收起${group.label}`}
                        onClick={() => onToggleGroup(group)}
                      >
                        <UiIcon icon={SemIcons.expand} size="xs" className={`wb-tl-fold-arrow ${collapsed ? '' : 'is-expanded'}`} />
                      </button>
                    )}
                  </span>
                  {matches && hits > 0 && <span className="wb-tl-group-hits" title={`${hits} 处符合`}>{hits}</span>}
                  {changedSrcs.size > 0 && (
                    <button type="button" className="wb-tl-change-badge" title={`有 ${changedSrcs.size} 处改动，点一下跳到下一处`}
                            aria-label={`${group.label}有 ${changedSrcs.size} 处改动，跳到下一处`} onClick={() => onJumpChange(group)}>
                      {changedSrcs.size}
                    </button>
                  )}
                  {(!collapsed || single)
                    ? <TrackControls track={firstTrack} title={firstTitle} audio={group.category === 'audio'}
                        disabled={unavailable} onTrackAction={onTrackAction}
                        isSolo={soloTrackId === firstTrack.id} onToggleSolo={onToggleSolo}
                        userLocked={Boolean(lockedTrackIds?.has(firstTrack.id))} onToggleLock={onToggleLock} />
                    : linked ? <Button variant="ghost" size="xs" className="bt-linked-count" aria-label={`展开${group.label}，${linked} 条轨道已连接`}
                        onClick={() => onToggleGroup(group)}><UiIcon icon={SemIcons.link} size="xs" />{linked}</Button>
                    : <span className="wb-tl-track-ctls" data-placeholder aria-hidden="true" />}
                </div>
                <div className="wb-tl-lane wb-tl-group-lane">
                  {collapsed && !single
                    ? <Density group={group} viewStart={viewStart} viewEnd={viewEnd} disabled={unavailable} onPick={(t) => onGroupPick(group, t)} />
                    : <>{gapNodes(firstTrack)}{firstTrack.clips.map((clip, i) => clipNode(firstTrack, clip, group.category, group.category === 'scene' ? i + 1 : undefined))}</>}
                </div>
              </div>
              {!single && !collapsed && group.tracks.slice(1).map((track, subIdx) => (
                <div className="wb-tl-lane-row" key={track.id} data-partner-preview={props.previewTrack === track.id || undefined} data-last={subIdx === group.tracks.length - 2 || undefined}
                  data-live={trackLive(track) || undefined} data-off={track.hidden || undefined}
                  data-solo-dimmed={Boolean(soloTrackId && soloTrackId !== track.id && group.category !== 'audio') || undefined}
                  data-locked={Boolean(track.locked || lockedTrackIds?.has(track.id)) || undefined}>
                  <div className="wb-tl-lane-label" title={track.name}>
                    <TrackCrew id={track.id} name={track.name} disabled={unavailable}
                      locked={Boolean(track.locked || lockedTrackIds?.has(track.id))}
                      text={track.clips.map(c => c.text).filter(Boolean).join('\n').slice(0, 8000)}
                      role={group.category === 'text' ? 'subtitle' : group.category === 'media' ? 'visual' : group.category === 'audio' ? 'polish' : 'review'}
                      selection={{ atSeconds: currentTime, clipId: track.clips.find(c => clipKey(track.id, c.id) === pickedId)?.id }}
                      fallback={<span className="wb-tl-gutter-icon is-sub" aria-hidden="true">
                      <UiIcon icon={CATEGORY_ICON[group.category]} size="sm" />
                    </span>} />
                    <span className="wb-tl-head-text">
                      <span className="wb-tl-lane-name" {...trackNameProps(track)}>{cleanTrackName(track.name, group.label)}</span>
                      <CountBadge count={track.clips.length} title={`${track.clips.length} 段`} />
                    </span>
                    <TrackControls track={track} title={cleanTrackName(track.name, group.label)} audio={group.category === 'audio'}
                      disabled={unavailable} onTrackAction={onTrackAction}
                      isSolo={soloTrackId === track.id} onToggleSolo={onToggleSolo}
                      userLocked={Boolean(lockedTrackIds?.has(track.id))} onToggleLock={onToggleLock} />
                  </div>
                  <div className="wb-tl-lane">
                    {gapNodes(track)}
                    {track.clips.map((clip, i) => clipNode(track, clip, group.category, group.category === 'scene' ? i + 1 : undefined))}
                  </div>
                </div>
              ))}
            </div>
          )
        })}
      </div>

      {tip && <ClipTip tip={tip} fps={fps} changed={!!tip.clip.src && !!changed?.has(tip.clip.src)} />}
    </div>
  )
}

/**
 * 轨头控制：显示 / 隐藏（所有轨）、静音（仅音频轨）。
 *
 * 后端没有确定性的轨道开关（ProjectTrackController 只读）：点了不直接改工程，
 * 而是生成一条待确认的请求，确认后交给 AI 改源码。提示与无障碍标签都写明「请求 AI」，
 * 不让人以为是即时的音频或显隐开关；状态只读工程声明的 hidden / muted。
 * 单片段与多片段轨道都可发起（多片段按整轨提交）。
 * 锁定的轨道按钮禁用并说明原因。没有 onTrackAction（轨道未核对）时退回成纯状态标记。
 * 按钮列固定两格宽、靠右：眼睛永远在最右一格，静音在它左边，各行眼睛上下对齐。
 */
export function TrackControls({ track, title, audio, disabled, onTrackAction, isSolo = false, onToggleSolo, userLocked = false, onToggleLock }: {
  track: SequenceTrack
  title: string
  audio: boolean
  disabled: boolean
  onTrackAction?: (action: 'toggle-visibility' | 'toggle-muted', track: SequenceTrack) => void
  isSolo?: boolean
  onToggleSolo?: (track: SequenceTrack | null) => void
  userLocked?: boolean
  onToggleLock?: (track: SequenceTrack) => void
}) {
  const locked = Boolean(track.locked || userLocked)
  const canSolo = Boolean(onToggleSolo && !audio && track.clips.some((c) => !c.id.startsWith('el:') && c.kind !== 'audio'))
  const flag = (icon: typeof SemIcons.eyeOff, label: string) => (
    <span className="wb-tl-track-flag" role="img" aria-label={label} title={label}><UiIcon icon={icon} size="xs" /></span>
  )
  const soloBtn = canSolo ? (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" className="wb-tl-icon wb-tl-track-ctl" data-kind="solo" data-on={isSolo || undefined}
          aria-pressed={isSolo} aria-label={isSolo ? `取消独显「${title}」` : `独显轨道「${title}」`}
          disabled={disabled}
          onClick={(e) => { e.stopPropagation(); onToggleSolo?.(isSolo ? null : track) }}>
          S
        </button>
      </TooltipTrigger>
      <TooltipContent>{isSolo ? '退出独显，恢复显示全部轨道' : '独显此轨试看（不改源码），再点恢复全部'}</TooltipContent>
    </Tooltip>
  ) : null
  const lockBtn = onToggleLock ? (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" className="wb-tl-icon wb-tl-track-ctl" data-kind="lock" data-on={userLocked || undefined}
          aria-pressed={userLocked} aria-label={userLocked ? `解锁轨道「${title}」` : `锁定轨道「${title}」`}
          onClick={(e) => { e.stopPropagation(); onToggleLock(track) }}>
          <UiIcon icon={SemIcons.lock} size="xs" />
        </button>
      </TooltipTrigger>
      <TooltipContent>{userLocked ? '已锁定：AI 改稿与 Bot 派单将保护此轨不被改动，点击解锁' : '锁定此轨：防止 AI 改稿与 Bot 派单误动'}</TooltipContent>
    </Tooltip>
  ) : null
  // 轨道未核对时没有可提交的来源，只显示工程声明状态 + 实时独显 / 保护锁。
  if (!onTrackAction || !track.clips.length) {
    return (
      <span className="wb-tl-track-ctls" data-static>
        {soloBtn}
        {lockBtn ?? (locked && flag(SemIcons.lock, '已锁定'))}
        {track.muted && flag(SemIcons.mute, '已静音')}
        {track.hidden && flag(SemIcons.eyeOff, '已隐藏')}
      </span>
    )
  }
  const lockNote = userLocked ? '轨道已锁定，不能切换（AI 改稿与 Bot 派单将保护此轨）' : '轨道已锁定，不能切换'
  const viaAi = '确认后交给 AI 修改工程源码，不是即时开关'
  const visLabel = track.hidden ? `请求 AI 显示轨道「${title}」` : `请求 AI 隐藏轨道「${title}」`
  const muteLabel = track.muted ? `请求 AI 取消静音「${title}」` : `请求 AI 静音「${title}」`
  const button = (kind: 'toggle-muted' | 'toggle-visibility', on: boolean, label: string, icon: typeof SemIcons.eye, tip: string) => (
    <Tooltip>
      <TooltipTrigger asChild>
        {/* 锁定 / 不可用时仍要能悬停看到原因：用 aria-disabled 而非 disabled */}
        <button type="button" className="wb-tl-icon wb-tl-track-ctl" data-on={on || undefined} data-kind={kind}
          aria-pressed={on} aria-label={locked ? `${label}（${lockNote}）` : label}
          aria-disabled={locked || disabled || undefined} data-locked={locked || undefined}
          onClick={(e) => { e.stopPropagation(); if (!locked && !disabled) onTrackAction(kind, track) }}>
          <UiIcon icon={icon} size="xs" />
        </button>
      </TooltipTrigger>
      <TooltipContent>{locked ? lockNote : `${tip}（${viaAi}）`}</TooltipContent>
    </Tooltip>
  )
  return (
    <span className="wb-tl-track-ctls" role="group" aria-label={`${title}轨道控制`} data-locked={locked || undefined}>
      {soloBtn}
      {lockBtn}
      {audio && button('toggle-muted', !!track.muted, muteLabel, track.muted ? SemIcons.mute : SemIcons.volume,
        track.muted ? '请求 AI 取消这条轨的静音' : '请求 AI 静音这条轨')}
      {button('toggle-visibility', !!track.hidden, visLabel, track.hidden ? SemIcons.eyeOff : SemIcons.eye,
        track.hidden ? '请求 AI 显示这条轨' : '请求 AI 隐藏这条轨')}
    </span>
  )
}

/** 收起的抽屉：按每条轨真实起止画出的分层细条，一眼看出多轨节奏与分布 */
function Density({ group, viewStart, viewEnd, disabled, onPick }: { group: TrackGroup; viewStart: number; viewEnd: number; disabled: boolean; onPick: (seconds: number) => void }) {
  const range = viewEnd - viewStart
  const lanes = Math.min(group.tracks.length, 4)
  return (
    <div
      className="wb-tl-density"
      style={{ '--density-lanes': lanes } as React.CSSProperties}
      role="button"
      tabIndex={disabled ? -1 : 0}
      aria-label={`${group.label}的分布，点一下跳到那里并选中`}
      aria-disabled={disabled}
      onKeyDown={(event) => {
        if (disabled || (event.key !== 'Enter' && event.key !== ' ')) return
        event.preventDefault()
        const first = group.tracks.flatMap((track) => track.clips).filter((clip) => clip.start < viewEnd && clip.start + clip.duration > viewStart)
          .reduce((earliest, clip) => Math.min(earliest, Math.max(clip.start, viewStart)), viewEnd)
        if (first < viewEnd) onPick(first)
      }}
      onClick={(e) => {
        if (disabled) return
        const rect = e.currentTarget.getBoundingClientRect()
        if (!rect.width) return
        onPick(viewStart + ((e.clientX - rect.left) / rect.width) * range)
      }}
    >
      {range > 0 && group.tracks.flatMap((track, trackIdx) => {
        const laneIndex = trackIdx % lanes
        const topPct = lanes <= 1 ? 50 : 20 + (laneIndex / (lanes - 1)) * 60
        return track.clips.map((clip) => {
          const left = Math.max(clip.start, viewStart)
          const right = Math.min(clip.start + clip.duration, viewEnd)
          if (right <= left) return null
          return (
            <span
              key={clipKey(track.id, clip.id)}
              data-muted={track.muted || undefined}
              data-hidden={track.hidden || clip.hidden || undefined}
              style={{
                left: `${((left - viewStart) / range) * 100}%`,
                width: `max(3px, calc(${((right - left) / range) * 100}% - ${CLIP_GAP}px))`,
                top: `${topPct}%`,
              }}
            />
          )
        })
      })}
    </div>
  )
}

/** 片段悬停提示：名称、文字、起止时间、源码位置；挂在 #pane-flow 里用工作台的颜色 */
function ClipTip({ tip, fps, changed }: { tip: Tip; fps: number | undefined; changed: boolean }) {
  const host = typeof document !== 'undefined' ? document.getElementById('pane-flow') ?? document.body : null
  if (!host) return null
  const { clip, track, rect } = tip
  const end = clip.start + clip.duration
  const { lead, sub } = clipLabel(clip)
  const x = Math.min(window.innerWidth - 240, Math.max(8, rect.left + Math.min(rect.width / 2, 120) - 20))
  return createPortal(
    <div className="wb-tl-tip" role="tooltip" style={{ left: x, top: rect.top - 6 }}>
      <strong>{lead}{changed && <em>改过</em>}</strong>
      {clip.kind === 'audio' && <span className="wb-tl-tip-text">音纹标识音频片段，不表示音量</span>}
      {sub && <span className="wb-tl-tip-text">{sub}</span>}
      <span className="wb-tl-tip-time">{clipTime(clip.start, fps)} – {clipTime(end, fps)}<i>{clip.duration.toFixed(clip.duration < 10 ? 2 : 1)}s</i></span>
      <span className="wb-tl-tip-src">{track.name}{clip.src ? ` · ${shortSrc(clip.src)}` : ''}</span>
    </div>,
    host,
  )
}
