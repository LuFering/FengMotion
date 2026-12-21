import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import type { SequenceTrack } from '@/features/workbench/model/sequenceManifest'

/** 真实视频缩略帧序列（按源画幅抽帧，片带由 CSS 裁切，分镜保留完整构图） */
export function Filmstrip({ src, duration, sequence, sampleCount, renderSample, lastFrame, start = 0, end = duration, className = 'wb-tl-filmstrip' }: {
  src: string
  duration: number
  sequence?: SequenceTrack | null
  sampleCount: number
  lastFrame?: number
  start?: number
  end?: number
  className?: string
  renderSample?: (canvas: ReactNode, index: number) => ReactNode
}) {
  const canvases = useRef<(HTMLCanvasElement | null)[]>([])
  const samples = useMemo(() => {
    if (!(duration > 0)) return []
    if (lastFrame != null) return [start, lastFrame].map(at => ({ at, weight: 1 }))
    if (sequence && sequence.clips.length <= 32) {
      return sequence.clips.map(clip => ({ at: clip.start + clip.duration / 2, weight: clip.duration }))
    }
    return Array.from({ length: sampleCount }, (_, index) => ({ at: start + (end - start) * (index + 0.5) / sampleCount, weight: 1 }))
  }, [sequence, duration, sampleCount, start, end, lastFrame])
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!src || !Number.isFinite(duration) || duration <= 0) return
    let cancelled = false
    let timer = 0
    let paint = 0
    const video = document.createElement('video')
    video.muted = true
    video.preload = 'auto'
    video.src = src
    const fail = () => { if (!cancelled) setFailed(true) }
    const capture = (index: number) => {
      if (cancelled || index >= samples.length) return
      const canvas = canvases.current[index]
      try {
        if (!canvas || !video.videoWidth || !video.videoHeight) { fail(); return }
        const scale = Math.min(1, 320 / Math.max(video.videoWidth, video.videoHeight))
        canvas.width = Math.max(1, Math.round(video.videoWidth * scale))
        canvas.height = Math.max(1, Math.round(video.videoHeight * scale))
        canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height)
      } catch { fail(); return }
      seek(index + 1)
    }
    const seek = (index: number) => {
      if (cancelled || index >= samples.length) return
      const at = Math.min(Math.max(0, duration - 0.001), samples[index].at)
      timer = window.setTimeout(fail, 8000)
      video.onseeked = () => {
        window.clearTimeout(timer)
        video.onseeked = null
        paint = requestAnimationFrame(() => {
          if (cancelled) return
          if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || video.seeking) { fail(); return }
          capture(index)
        })
      }
      try { video.currentTime = at } catch { window.clearTimeout(timer); fail() }
    }
    video.onloadedmetadata = () => { setFailed(false); seek(0) }
    video.onerror = fail
    video.load()
    return () => {
      cancelled = true
      window.clearTimeout(timer)
      cancelAnimationFrame(paint)
      video.onloadedmetadata = null
      video.onseeked = null
      video.onerror = null
      video.removeAttribute('src')
      video.load()
    }
  }, [src, duration, samples])

  return (
    <span className={className} data-failed={failed || undefined} aria-hidden={renderSample ? undefined : true} title={failed ? '缩略帧暂时无法显示' : undefined}>
      {samples.map((sample, index) => {
        const canvas = <canvas key={index} ref={(node) => { canvases.current[index] = node }}
          aria-hidden="true" style={{ flexGrow: sample.weight }} width={256} height={144} />
        return renderSample ? renderSample(canvas, index) : canvas
      })}
    </span>
  )
}
