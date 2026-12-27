import { useEffect, useRef, useState } from 'react'
import { decodeFrame } from '../../services/videoFrameDecoder'
import { clipTime } from '@/features/workbench/components/timeline/timelineDisplay'

/**
 * 标尺 / 缩略帧带上悬停时浮出的那一帧：不用先点过去，就能看到那里是什么画面。
 *
 * <p>画面来自出片的视频（一个看不见的 video 元素跳到那个时间再画到画布上），
 * 实时模式下源码可能已经改过，所以标上「上次出片」，不冒充当前画面。</p>
 */
export function HoverFrame({ src, time, ratio, fps, note }: { src: string; time: number; ratio: number; fps: number | undefined; note?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [drawn, setDrawn] = useState<string | null>(null)
  useEffect(() => {
    if (!src) return
    const controller = new AbortController()
    const { signal } = controller
    const timer = window.setTimeout(() => {
      void decodeFrame(src, time, signal).then(({ image }) => {
        const c = canvas.current
        const ctx = c?.getContext('2d')
        if (signal.aborted || !c || !ctx) return
        const scale = Math.min(c.width / image.width, c.height / image.height)
        const width = image.width * scale
        const height = image.height * scale
        ctx.clearRect(0, 0, c.width, c.height)
        ctx.drawImage(image, (c.width - width) / 2, (c.height - height) / 2, width, height)
        setDrawn(src)
      }).catch(() => { if (!signal.aborted) setDrawn(null) })
    }, 40)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [src, time])

  return (
    <div
      className="wb-tl-hover-frame"
      aria-hidden="true"
      style={{ left: `calc(var(--wb-tl-gutter, 0px) + (100% - var(--wb-tl-gutter, 0px)) * ${ratio})` }}
      data-edge={ratio < 0.14 ? 'start' : ratio > 0.86 ? 'end' : undefined}
    >
      <div className="wb-tl-hover-shot" data-empty={drawn !== src || undefined}>
        <canvas ref={canvas} width={192} height={108} />
        {note && <span className="wb-tl-hover-note">{note}</span>}
      </div>
      <span className="wb-tl-hover-time">{clipTime(time, fps)}</span>
    </div>
  )
}
