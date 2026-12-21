import { useEffect, useRef, useState } from 'react'
import { commentsInView, type TimelineReview } from '../../model/reviewCues'
import { Button } from '@/shared/ui/button'
import { formatTenths, formatTenthsRange } from '@/shared/lib/time'
import type * as React from 'react'
import { createPortal } from 'react-dom'
import { CATEGORY_ICON, KIND_ICON, clipLabel, clipTime, displayClip } from '@/features/workbench/components/timeline/timelineDisplay'
import { sequenceClipKey as clipKey, type SequenceEntry, type SequenceTrack } from '@/features/workbench/model/sequenceManifest'
import type { TrackGroup } from '@/features/workbench/model/timelineGroups'
import { shortSrc } from '@/features/workbench/model/liveEdit'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import type { WorkbenchTimelineSpan } from '@/features/workbench/components/WorkbenchTimeline'

export interface TimelineRowsProps {
  review?: TimelineReview
  onSeek?: (seconds: number) => void
  groups: TrackGroup[]
  mainTrack: SequenceTrack | null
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
}

/** 比视野窄这么多的片段只画色块，不放字 */
const TINY_PCT = 2.4
/** 相邻片段之间留的缝（规范 §8.5：3px） */
const CLIP_GAP = 3
/** 悬停多久出提示（规范 §7：350ms） */
const TIP_DELAY = 350

type Tip = { clip: SequenceEntry; track: SequenceTrack; rect: DOMRect }

/**
 * 时间线的轨道列表：按类别（场景 / 文字 / 图形 / 背景 / 图片与视频 / 音频）收成抽屉。
 * 抽屉收起时只留一组按真实起止画出的基线，看得出这一类东西在哪些时间出现，点一下就跳过去选中那一刻最显眼的一个；
 * 展开后每条轨一行，同时出现的元素分在不同的轨上。只有一条轨的类别直接摊开，不多占一行。
 */
export function TimelineRows(props: TimelineRowsProps) {
  const { groups, isCollapsed, onToggleGroup, fps, pct, pickedId, pickedSrc, onClipActivate, onClipZoom, onGroupPick, matches, focusKey, changed, onJumpChange, playhead, hoverGuide, header, span, spanEnd, spanStart, trackStatus, unavailable, viewEnd, viewStart } = props
  const { review, onSeek } = props
  const comments = review && onSeek && !unavailable ? commentsInView(review.cues, viewStart, viewEnd) : []
  const [tip, setTip] = useState<Tip | null>(null)
  const tipTimer = useRef(0)
  useEffect(() => () => window.clearTimeout(tipTimer.current), [])
  const hideTip = () => { window.clearTimeout(tipTimer.current); setTip(null) }

  /** index：场景片段在轨上的序号（块面左下角的小字标），其余类别不标 */
  const clipNode = (track: SequenceTrack, clip: SequenceEntry, index?: number) => {
    const key = clipKey(track.id, clip.id)
    const left = Math.max(clip.start, viewStart)
    const right = Math.min(clip.start + clip.duration, viewEnd)
    if (right <= left) return null
    const widthPct = pct(right) - pct(left)
    const tiny = widthPct < TINY_PCT
    const picked = pickedId === key
    /* 通用名「序列」显示成「场景 N」；名字里已经有序号，角标就不再重复 */
    const shown = displayClip(clip, index)
    const renamed = shown !== clip
    const { lead, sub } = clipLabel(shown)
    return (
      <button
        key={clip.id}
        type="button"
        className="wb-tl-clip"
        style={{ left: `${pct(left)}%`, width: `max(3px, calc(${widthPct}% - ${CLIP_GAP}px))` }}
        aria-label={`${shown.name} ${clipTime(clip.start, fps)}–${clipTime(clip.start + clip.duration, fps)}`}
        disabled={unavailable}
        data-kind={clip.kind}
        data-tiny={tiny || undefined}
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
        {!tiny && clip.kind !== 'text' && widthPct >= 13 && (
          <span className="wb-tl-clip-icon"><UiIcon icon={KIND_ICON[clip.kind]} size="xs" /></span>
        )}
        {!tiny && index !== undefined && !renamed && widthPct >= 5 && <span className="wb-tl-clip-tag" aria-hidden="true">{index}</span>}
        {!tiny && <span className="wb-tl-clip-name">{lead}</span>}
        {!tiny && sub && widthPct >= 9 && <span className="wb-tl-clip-sub">{sub}</span>}
      </button>
    )
  }

  return (
    <div className="wb-tl-scroller" tabIndex={0} role="region" aria-label="轨道列表" onScroll={hideTip}>
      <div className="wb-tl-sticky-head">{header}</div>
      <div className="wb-tl-rows">
        {/* 贯穿全轨的时间选区高亮底带与播放头：严格对齐右侧轨道槽，不横穿左侧轨头文字 */}
        <div className="wb-tl-rows-overlay" aria-hidden="true">
          {span && spanEnd > spanStart && (
            <span
              className="wb-tl-span-layer"
              style={{ left: `${pct(spanStart)}%`, width: `${pct(spanEnd) - pct(spanStart)}%` }}
            />
          )}
          {hoverGuide}
          {playhead}
        </div>

        {groups.length === 0 && !props.mainTrack && !unavailable && (
          <div className="wb-tl-empty" role="status">
            {trackStatus || '当前版本暂无可识别的轨道'}，仍可选择时间范围
          </div>
        )}

        {comments.length > 0 && review && onSeek && (
          <div className="wb-tl-comments">
            <span><UiIcon icon={SemIcons.chat} size="sm" />对话定位</span>
            <div>
              {comments.map(cue => (
                <Button key={cue.time} className="wb-tl-comment" variant="ghost" size="sm" type="button"
                  title={cue.text} aria-label={`查看第 ${cue.round} 轮对话，${cue.text}`}
                  onClick={() => { onSeek(Math.max(cue.time, viewStart)); review.onReveal(cue.messageId) }}>
                  <b>{cue.end != null ? formatTenthsRange(cue.time, cue.end) : formatTenths(cue.time)}</b>
                  <span>{cue.text || `第 ${cue.round} 轮`}</span>
                  <UiIcon icon={SemIcons.chevronRight} size="xs" />
                </Button>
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
          const secondaryScene = group.category === 'scene' && props.mainTrack && single
          const groupTitle = (() => {
            if (secondaryScene) return group.tracks[0].name.replace(/^场景\s*·\s*/, '')
            if (!(single && group.tracks[0].clips.length === 1)) return group.label
            /* 单片段轨写「类别 · 名称」；名称换成人话后与类别重复或为兜底「整片」时直接显示短名，避免左轨头截断 */
            const shownName = displayClip(group.tracks[0].clips[0]).name
            if (shownName === group.label || group.tracks[0].id === 'composition') return shownName
            return `${group.label} · ${shownName}`
          })()
          const stripGroupPrefix = (name: string) => {
            const prefix = `${group.label}`
            const match = new RegExp(`^${prefix}\\s*[·・]\\s*`).exec(name)
            return match ? name.slice(match[0].length) || name : name
          }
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
              <div className="wb-tl-group-head-row">
                <div className="wb-tl-group-label" data-single={single || undefined} title={secondaryScene ? group.tracks[0].name : `${group.label} · ${countText}`}>
                  {single ? <span className="wb-tl-track-fold" aria-hidden="true" /> : (
                    <button
                      type="button"
                      className="wb-tl-track-fold"
                      aria-expanded={!collapsed}
                      aria-label={collapsed ? `展开${group.label}` : `收起${group.label}`}
                      onClick={() => onToggleGroup(group)}
                    >
                      <UiIcon icon={SemIcons.expand} size="xs" className={`wb-tl-fold-arrow ${collapsed ? '' : 'is-expanded'}`} />
                    </button>
                  )}
                  <span className="wb-tl-track-type-icon" aria-hidden="true"><UiIcon icon={CATEGORY_ICON[group.category]} size="sm" /></span>
                  <span className="wb-tl-group-name">{groupTitle}</span>
                  {!single && <span className="wb-tl-group-count">{group.tracks.length} 轨</span>}
                  {matches && hits > 0 && <span className="wb-tl-group-hits" title={`${hits} 处符合`}>{hits}</span>}
                  {changedSrcs.size > 0 && (
                    <button type="button" className="wb-tl-change-badge" title={`有 ${changedSrcs.size} 处改动，点一下跳到下一处`}
                            aria-label={`${group.label}有 ${changedSrcs.size} 处改动，跳到下一处`} onClick={() => onJumpChange(group)}>
                      {changedSrcs.size}
                    </button>
                  )}
                </div>
                <div className="wb-tl-lane wb-tl-group-lane" data-empty-header={!single && !collapsed || undefined}>
                  {single ? group.tracks[0].clips.map((clip, i) => clipNode(group.tracks[0], clip, !secondaryScene && group.category === 'scene' ? i + 1 : undefined))
                    : collapsed ? <Density group={group} viewStart={viewStart} viewEnd={viewEnd} disabled={unavailable} onPick={(t) => onGroupPick(group, t)} />
                    : null}
                </div>
              </div>
              {!single && !collapsed && group.tracks.map((track) => (
                <div className="wb-tl-lane-row" key={track.id}>
                  <div className="wb-tl-lane-label" title={`${track.name} · ${track.clips.length} 段`}>
                    <span className="wb-tl-lane-name">{stripGroupPrefix(track.name)}</span>
                  </div>
                  <div className="wb-tl-lane">
                    {track.clips.map((clip, i) => clipNode(track, clip, group.category === 'scene' ? i + 1 : undefined))}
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
              style={{
                left: `${((left - viewStart) / range) * 100}%`,
                width: `max(3px, ${((right - left) / range) * 100}%)`,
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
      {sub && <span className="wb-tl-tip-text">{sub}</span>}
      <span className="wb-tl-tip-time">{clipTime(clip.start, fps)} – {clipTime(end, fps)}<i>{clip.duration.toFixed(clip.duration < 10 ? 2 : 1)}s</i></span>
      <span className="wb-tl-tip-src">{track.name}{clip.src ? ` · ${shortSrc(clip.src)}` : ''}</span>
    </div>,
    host,
  )
}
