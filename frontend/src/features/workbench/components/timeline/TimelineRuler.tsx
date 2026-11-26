import { Tooltip, TooltipTrigger, TooltipContent } from '@/shared/ui/tooltip'
import { formatTimecode } from '@/features/workbench/model/timeRange'
import { clamp, tickLabel } from '@/features/workbench/components/timeline/timelineDisplay'
import type { SequenceTrack } from '@/features/workbench/model/sequenceManifest'

export interface TimelineRulerProps {
  currentTime: number
  frameFps: number | undefined
  limit: number
  minorTicks: { time: number; mid: boolean }[]
  onSeek: (seconds: number) => void
  pct: (t: number) => number
  playheadVisible: boolean
  step: number
  ticks: number[]
  /** 指针位置 → 时间；free = 按住 Shift，不吸附到切点 */
  scrubAt: (clientX: number, free: boolean) => number
  /** 指针悬停在标尺上（null = 离开），用来浮出那一帧 */
  onHover: (clientX: number | null) => void
  tracks: SequenceTrack[]
  tracksVerified: boolean
  unavailable: boolean
}

/** 时间线的标尺行：刻度与播放头标记，点击、拖动或方向键定位播放位置；轨道未与当前版本确认时标出「参考」。 */
export function TimelineRuler({ currentTime, frameFps, limit, minorTicks, onSeek, pct, playheadVisible, step, ticks, scrubAt, onHover, tracks, tracksVerified, unavailable, note }: TimelineRulerProps & { note?: string }) {
  /* 原来的「内容 / 参考ⓘ / 30fps」三层标签删掉（R5-F2）：帧率与「轨道尚未确认对应当前版本」放悬停，
     未确认时只留一个小圆点；实时模式的「采集元素…」等短状态照常显示 */
  const hint = [
    frameFps ? `${Math.round(frameFps * 100) / 100} fps` : null,
    tracks.length > 0 && !tracksVerified ? '轨道尚未确认与当前版本对应，可浏览和定位' : null,
  ].filter(Boolean).join(' · ')
  return (
    <div className="wb-tl-grid wb-tl-ruler-row">
      <div className="wb-tl-ruler-meta" title={hint || undefined}>
        {tracks.length > 0 && !tracksVerified && (
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="wb-tl-ref-flag" tabIndex={0} role="status" aria-label="轨道尚未确认与当前版本对应">
                {/* 圆点旁必须带文字（frontend/AGENTS.md §1.4）：R6-G1 补「轨道未核对」，细节仍在悬停里 */}
                <span className="wb-tl-ref-dot" aria-hidden="true" />
                <small className="wb-tl-note">轨道未核对</small>
              </span>
            </TooltipTrigger>
            <TooltipContent>这些轨道尚未确认与当前版本对应，可浏览和定位。</TooltipContent>
          </Tooltip>
        )}
        {note && <small className="wb-tl-note" role="status">{note}</small>}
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
        onKeyDown={(e) => {
          const frame = frameFps ? 1 / frameFps : 0.1
          if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
          e.preventDefault()
          onSeek(clamp(currentTime + (e.key === 'ArrowLeft' ? -frame : frame), 0, limit))
        }}
      >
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
        {/* 播放头顶部标记 */}
        {playheadVisible && (
          <span
            className="wb-tl-playhead-cap"
            style={{ left: `${pct(currentTime)}%` }}
            aria-hidden="true"
          />
        )}
      </div>
    </div>
  )
}
