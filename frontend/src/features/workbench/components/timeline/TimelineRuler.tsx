import type { ReactNode } from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/shared/ui/tooltip'
import { Button } from '@/shared/ui/button'
import { visibleCues, type TimelineReview } from '../../model/reviewCues'
import { formatMediaTime } from '@/shared/lib/time'
import { adjacentFrame, clamp, frameTag, playbackClock, textWidth, tickLabel } from '@/features/workbench/components/timeline/timelineDisplay'

export interface TimelineRulerProps {
  currentTime: number
  frameFps: number | undefined
  limit: number
  minorTicks: { time: number; mid: boolean; label?: string }[]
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
  gutter: ReactNode
  /** 当前悬停在轨道上的比例（0..1），用来画细引导线 */
  hoverRatio?: number | null
  /** 当前选区在视野内的起止，在标尺底边同步标亮 */
  spanRange?: { start: number; end: number } | null
  /** 选中片段的入出点（没有时间选区时才显示） */
  markRange?: { start: number; end: number } | null
  /** 主序列剪辑点 */
  cuts?: number[]
  viewStart?: number
  viewEnd?: number
  /** 轨道区像素宽：旗标下方的刻度字让位 */
  laneWidth?: number
  unavailable: boolean
}

/** 时间线的标尺行：左轨头标签 + 右侧主次刻度与播放头标记，点击、拖动或方向键定位播放位置，双击适配整片。 */
export function TimelineRuler({
  currentTime, frameFps, limit, minorTicks, onSeek, onResetZoom, pct, playheadVisible,
  step, ticks, scrubAt, onHover, gutter, hoverRatio, spanRange, markRange, cuts, viewStart = 0, viewEnd = limit, laneWidth = 0, unavailable,
}: TimelineRulerProps) {
  const playheadPct = pct(currentTime)
  const io = spanRange ?? markRange
  const ioKind = spanRange ? 'span' : 'clip'
  /* 旗标按真实读数估宽（mono 10.5px ≈ 6.3px/字 + 内距），贴近两端时单侧对齐；与它相交的刻度字让位 */
  const edge = playheadPct < 6 ? 'start' : playheadPct > 94 ? 'end' : 'mid'
  /* 第 0 帧不挂帧号：时码 00:00.00 已说明，旗标收窄后 1s 刻度字不必让位 */
  const showFrame = !!frameFps && Math.round(currentTime * frameFps) > 0
  const flagW = 12 + 8 * 6.3 + (showFrame && frameFps ? 6 + textWidth(frameTag(currentTime, frameFps, limit), 10.5) : 0)
  const playX = playheadPct * laneWidth / 100
  const flagFrom = edge === 'start' ? playX : edge === 'end' ? playX - flagW : playX - flagW / 2
  const flagTo = flagFrom + flagW
  const underFlag = (t: number, chars: number, flip = false) => {
    if (!playheadVisible || !laneWidth) return false
    const x = pct(t) * laneWidth / 100
    const from = flip ? x - chars * 6.4 - 6 : x + 2
    const to = flip ? x : x + 6 + chars * 6.4
    return to > flagFrom - 4 && from < flagTo + 4
  }
  return (
    <div className="wb-tl-ruler-row">
      <div className="wb-tl-ruler-gutter">{gutter}</div>
      <div
        className="wb-tl-ruler"
        role="slider"
        tabIndex={unavailable ? -1 : 0}
        aria-label="播放位置"
        aria-valuemin={0}
        aria-valuemax={limit}
        aria-valuenow={Math.min(currentTime, limit)}
        aria-valuetext={formatMediaTime(currentTime)}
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
          if (unavailable || e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
          e.preventDefault()
          const dir = e.key === 'ArrowLeft' ? -1 : 1
          onSeek(frameFps ? adjacentFrame(currentTime, dir, frameFps, limit) : clamp(currentTime + dir * 0.1, 0, limit))
        }}
      >
        {/* 入出点：选区或选中片段的范围，底边细带 + 两端括角，端点在视野内才画括角 */}
        {io && io.end > viewStart && io.start < viewEnd && (
          <span
            className="wb-tl-ruler-io"
            data-kind={ioKind}
            data-in={io.start >= viewStart || undefined}
            data-out={io.end <= viewEnd || undefined}
            style={{ left: `${pct(Math.max(io.start, viewStart))}%`, width: `${pct(Math.min(io.end, viewEnd)) - pct(Math.max(io.start, viewStart))}%` }}
            aria-hidden="true"
          />
        )}
        {/* 主序列剪辑点：标尺底边的小缺口 */}
        {cuts?.map((at) => (
          <span key={`cut-${at}`} className="wb-tl-ruler-cut" style={{ left: `${pct(at)}%` }} aria-hidden="true" />
        ))}
        {/* 标尺次刻度（短线） */}
        {minorTicks.map((mt) => (
          <span
            key={`m-${mt.time}`}
            className="wb-tl-tick-minor"
            data-mid={mt.mid || undefined}
            style={{ left: `${pct(mt.time)}%` }}
            aria-hidden="true"
          >{mt.label && !underFlag(mt.time, mt.label.length - 1) && <span className="wb-tl-tick-half">{mt.label.replace(/s$/, '')}</span>}</span>
        ))}
        {/* 标尺主刻度（长线 + 时码文字） */}
        {ticks.map((tick, i) => (
          <span
            key={tick}
            className="wb-tl-tick"
            data-first={i === 0 && pct(tick) < 3 || undefined}
            /* 最后一个刻度靠右时改为右对齐：窄窗下标签宽度占轨道比例大，阈值放宽到 80%，避免「0:04」被裁掉 */
            data-last={i === ticks.length - 1 && pct(tick) > 80 || undefined}
            data-under={underFlag(tick, tickLabel(tick, step).length, i === ticks.length - 1 && pct(tick) > 80) || undefined}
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
        {/* 播放头时码旗标：mono 时码 + 帧号，贴近两端时改为单侧对齐 */}
        {playheadVisible && (
          <span className="wb-tl-playhead-flag" aria-hidden="true"
            data-edge={edge}
            style={{ left: `${playheadPct}%` }}>
            <b>{playbackClock(currentTime)}</b>
            {showFrame && frameFps && <i>{frameTag(currentTime, frameFps, limit)}</i>}
          </span>
        )}
      </div>
    </div>
  )
}

/** 标记贴合片带上沿，以极细范围线 + 小巧序号点表达对话定位，不遮挡缩略帧画面。 */
export function TimelineNotes({ review, laneWidth, pct, onSeek }: {
  review: TimelineReview
  laneWidth: number
  pct: (time: number) => number
  onSeek: (time: number) => void
}) {
  const notes = visibleCues(review.cues, laneWidth, pct)
  if (!notes.length) return null
  return (
    <div className="wb-tl-discussion">
      {notes.map(cue => {
        const stamp = playbackClock(cue.time)
        const range = cue.end == null ? stamp : stamp + '–' + playbackClock(cue.end)
        return (
          <div key={cue.time} className="wb-tl-cue" data-range={cue.end != null || undefined}
            style={{ left: cue.left, width: cue.width }}>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button type="button" size="xs" variant="ghost" data-reply={cue.reply || undefined}
                  aria-label={`定位到 ${stamp} 并查看第 ${cue.round} 轮对话`}
                  onClick={() => { onSeek(cue.time); review.onReveal(cue.messageId) }}>
                  <i className="wb-tl-cue-dot" aria-hidden="true" />
                  <span>{cue.round}</span>
                </Button>
              </TooltipTrigger>
              <TooltipContent>第 {cue.round} 轮 · {range}<br />{cue.text}</TooltipContent>
            </Tooltip>
          </div>
        )
      })}
    </div>
  )
}
