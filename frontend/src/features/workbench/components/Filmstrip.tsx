import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { useFilmstripFrames } from '../hooks/useFilmstripFrames'
import type { SequenceTrack } from '../model/sequenceManifest'
import { filmstripCells, filmstripWindow } from './timeline/timelineDisplay'

/** 滚动时按原时间坐标移动已取帧的片带，视窗稳定后按新范围解码。 */
export function TimelineFilmstrip({ src, duration, sampleCount, viewStart, viewEnd, sequence }: {
  src: string
  duration: number
  sampleCount: number
  viewStart: number
  viewEnd: number
  sequence: SequenceTrack | null
}) {
  const target = useMemo(() => filmstripWindow(viewStart, viewEnd, duration, sampleCount),
    [viewStart, viewEnd, duration, sampleCount])
  const [sampled, setSampled] = useState(target)
  const width = viewEnd - viewStart
  const whole = viewStart === 0 && viewEnd === duration
  useEffect(() => {
    if (whole || target === sampled) return
    const timer = window.setTimeout(() => setSampled(target), 140)
    return () => window.clearTimeout(timer)
  }, [target, sampled, whole])
  if (!(width > 0)) return null
  const showDetail = !whole && sampled.end > viewStart && sampled.start < viewEnd &&
    (sampled.start > 0 || sampled.end < duration || sampled.count !== sampleCount)
  const placement = (start: number, end: number) => ({
    left: (start - viewStart) * 100 / width + '%',
    width: (end - start) * 100 / width + '%',
  })
  return (
    <div className="wb-tl-film-window">
      {/* 保留同一时间坐标的整片帧做底图。局部帧逐格覆盖，不因重取帧闪黑。 */}
      <div className="wb-tl-film-position" style={placement(0, duration)}>
        <Filmstrip src={src} duration={duration} sampleCount={sampleCount} sequence={sequence} />
      </div>
      {showDetail && (
        <div className="wb-tl-film-position" style={placement(sampled.start, sampled.end)}>
          <Filmstrip key={[sampled.start, sampled.end, sampled.count].join('-')} src={src} duration={duration}
            sequence={sequence} start={sampled.start} end={sampled.end} sampleCount={sampled.count} />
        </div>
      )}
    </div>
  )
}

/** 真实视频缩略帧序列。时间线与对话引用共用解码流程。 */
export function Filmstrip({ src, duration, sampleCount, sequence, renderSample, lastFrame, start = 0, end = duration, className = 'wb-tl-filmstrip' }: {
  src: string
  duration: number
  sampleCount: number
  sequence?: SequenceTrack | null
  lastFrame?: number
  start?: number
  end?: number
  className?: string
  renderSample?: (canvas: ReactNode, index: number) => ReactNode
}) {
  const cells = useMemo(() => {
    if (!(duration > 0)) return []
    if (lastFrame != null) return [start, lastFrame].map(at => ({ at, weight: 1 }))
    return filmstripCells(start, end, sampleCount, sequence)
  }, [duration, sampleCount, start, end, lastFrame, sequence])
  const samples = useMemo(() => cells.map(cell => cell.at), [cells])
  const { canvases, failed } = useFilmstripFrames(src, duration, samples)
  return (
    <span className={className} data-failed={failed || undefined} aria-hidden={renderSample ? undefined : true} title={failed ? '缩略帧暂时无法显示' : undefined}>
      {cells.map(({ weight }, index) => {
        const canvas = <canvas key={index} ref={(node) => { canvases.current[index] = node }}
          aria-hidden="true" style={sequence ? { flexGrow: weight / (end - start) * sampleCount } : undefined} width={256} height={144} />
        return renderSample ? renderSample(canvas, index) : canvas
      })}
    </span>
  )
}
