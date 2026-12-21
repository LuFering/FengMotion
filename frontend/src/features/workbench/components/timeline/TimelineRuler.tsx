import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/shared/ui/tooltip'
import { Button } from '@/shared/ui/button'
import { visibleCues, type TimelineReview } from '../../model/reviewCues'
import { formatTimecode } from '@/features/workbench/model/timeRange'
import { clamp, playbackClock, tickLabel } from '@/features/workbench/components/timeline/timelineDisplay'

export interface TimelineRulerProps {
  reviewCues?: TimelineReview
  laneWidth: number
  currentTime: number
  frameFps: number | undefined
  limit: number
  minorTicks: { time: number; mid: boolean }[]
  onSeek: (seconds: number) => void
  onResetZoom?: () => void
  pct: (t: number) => number
  playheadVisible: boolean
  step: number
  ticks: number[]
  /** 指针位置 → 时间；free = 按住 Shift，不吸附到切点 */
  scrubAt: (clientX: number, free: boolean) => number
  /** 指针悬停在标尺上（null = 离开），用来浮出那一帧 */
  onHover: (clientX: number | null) => void
  /** 标尺左侧轨头文字（真实版本 / 帧率 / 整片标识） */
  gutterLabel?: string
  /** 当前悬停在轨道上的比例（0..1），用来画细引导线 */
  hoverRatio?: number | null
  /** 当前选区在视野内的起止，在标尺底边同步标亮 */
  spanRange?: { start: number; end: number } | null
  unavailable: boolean
}

/** 时间线的标尺行：左轨头标签 + 右侧主次刻度与播放头标记，点击、拖动或方向键定位播放位置，双击适配整片。 */
export function TimelineRuler({
  reviewCues, laneWidth, currentTime, frameFps, limit, minorTicks, onSeek, onResetZoom, pct, playheadVisible,
  step, ticks, scrubAt, onHover, gutterLabel, hoverRatio, spanRange, unavailable,
}: TimelineRulerProps) {
  const notes = reviewCues && !unavailable ? visibleCues(reviewCues.cues, laneWidth, pct) : []
  const playheadPct = pct(currentTime)
  return (
    <div className="wb-tl-ruler-row" data-notes={notes.length > 0 || undefined}>
      {reviewCues && notes.length > 0 && <div className="wb-tl-discussion">
        {notes.map(cue => {
          const stamp = playbackClock(cue.time)
          const range = cue.end == null ? stamp : stamp + '–' + playbackClock(cue.end)
          return (
            <Tooltip key={cue.time}>
              <TooltipTrigger asChild>
                <Button type="button" size="xs" variant="ghost" data-reply={cue.reply || undefined}
                  style={{ left: cue.left, width: cue.width }}
                  aria-label={`定位到 ${stamp} 并查看第 ${cue.round} 轮对话`}
                  onClick={() => { onSeek(cue.time); reviewCues.onReveal(cue.messageId) }}>
                  <UiIcon icon={SemIcons.chat} size="xs" />
                  {cue.width >= 70 && <span>{cue.text || `第 ${cue.round} 轮`}</span>}
                </Button>
              </TooltipTrigger>
              <TooltipContent>第 {cue.round} 轮 · {range}<br />{cue.text}</TooltipContent>
            </Tooltip>
          )
        })}
      </div>}
      <div className="wb-tl-ruler-gutter">
        {gutterLabel ? <span className="wb-tl-ruler-badge" title={gutterLabel}>{gutterLabel}</span> : null}
      </div>
      <div
        className="wb-tl-ruler"
        role="slider"
        tabIndex={unavailable ? -1 : 0}
        aria-label="播放位置"
        aria-valuemin={0}
        aria-valuemax={limit}
        aria-valuenow={Math.min(currentTime, limit)}
        aria-valuetext={formatTimecode(currentTime, true)}
        aria-disabled={unavailable}
        onPointerDown={(e) => {
          if (unavailable || e.button !== 0) return
          e.stopPropagation()
          e.currentTarget.setPointerCapture(e.pointerId)
          onSeek(scrubAt(e.clientX, e.shiftKey))
        }}
        onPointerMove={(e) => {
          onHover(e.clientX)
          if (!unavailable && e.currentTarget.hasPointerCapture(e.pointerId)) onSeek(scrubAt(e.clientX, e.shiftKey))
        }}
        onPointerLeave={() => onHover(null)}
        onPointerUp={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
        }}
        onDoubleClick={() => { if (!unavailable) onResetZoom?.() }}
        onKeyDown={(e) => {
          const frame = frameFps ? 1 / frameFps : 0.1
          if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
          e.preventDefault()
          onSeek(clamp(currentTime + (e.key === 'ArrowLeft' ? -frame : frame), 0, limit))
        }}
      >
        {/* 选区在标尺上的底边指示 */}
        {spanRange && spanRange.end > spanRange.start && (
          <span
            className="wb-tl-ruler-span"
            style={{ left: `${pct(spanRange.start)}%`, width: `${pct(spanRange.end) - pct(spanRange.start)}%` }}
            aria-hidden="true"
          />
        )}
        {/* 标尺次刻度（短线） */}
        {minorTicks.map((mt) => (
          <span
            key={`m-${mt.time}`}
            className="wb-tl-tick-minor"
            data-mid={mt.mid || undefined}
            style={{ left: `${pct(mt.time)}%` }}
            aria-hidden="true"
          />
        ))}
        {/* 标尺主刻度（长线 + 时码文字） */}
        {ticks.map((tick, i) => (
          <span
            key={tick}
            className="wb-tl-tick"
            data-first={i === 0 && pct(tick) < 3 || undefined}
            /* 最后一个刻度靠右时改为右对齐：窄窗下标签宽度占轨道比例大，阈值放宽到 80%，避免「0:04」被裁掉 */
            data-last={i === ticks.length - 1 && pct(tick) > 80 || undefined}
            style={{ left: `${pct(tick)}%` }}
          >
            {tickLabel(tick, step)}
          </span>
        ))}
        {/* 悬停垂线引导 */}
        {hoverRatio != null && !unavailable && (
          <span className="wb-tl-hover-guide" style={{ left: `${hoverRatio * 100}%` }} aria-hidden="true" />
        )}
        {/* 播放头顶部标记 */}
        {playheadVisible && <span className="wb-tl-playhead-cap" style={{ left: `${playheadPct}%` }} aria-hidden="true" />}
      </div>
    </div>
  )
}
