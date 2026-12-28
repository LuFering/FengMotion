import { useEffect, useRef, useState } from 'react'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { playbackClock } from '../timeline/timelineDisplay'
import { Button } from '@/shared/ui/button'

export type FrameAction = {
  media: HTMLImageElement | HTMLVideoElement | null
  version?: string
  busy: boolean
  capture: () => void
}

/** 与监看器共享视频源。只在媒体事件时更新小图，不逐帧刷新整个会话。 */
export function FrameShortcut({ media, busy, capture, version }: FrameAction) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [drawn, setDrawn] = useState<{ media: HTMLVideoElement; stamp: string } | null>(null)
  const stamp = media instanceof HTMLVideoElement && drawn?.media === media ? drawn.stamp : ''
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d')
    if (ctx) ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height)
    if (!(media instanceof HTMLVideoElement) || !ctx) return
    const draw = () => {
      if (media.seeking || media.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return
      const w = media.videoWidth
      const h = media.videoHeight
      if (!w || !h) return
      const scale = Math.max(ctx.canvas.width / w, ctx.canvas.height / h)
      try {
        ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height)
        ctx.drawImage(media, (ctx.canvas.width - w * scale) / 2, (ctx.canvas.height - h * scale) / 2, w * scale, h * scale)
        setDrawn({ media, stamp: playbackClock(media.currentTime) })
      } catch {
        ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height)
        setDrawn(null)
      }
    }
    draw()
    const events = ['loadeddata', 'timeupdate', 'seeked', 'pause']
    events.forEach(event => media.addEventListener(event, draw))
    return () => {
      events.forEach(event => media.removeEventListener(event, draw))
      ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height)
    }
  }, [media])
  const showFrame = media instanceof HTMLVideoElement && !!stamp
  return (
    <Button type="button" variant="ghost" size="xs" className="wb-frame-shortcut" disabled={busy} onClick={capture}>
      <canvas ref={canvas} hidden={!showFrame} width={96} height={54} aria-hidden="true" />
      {!showFrame && <UiIcon icon={SemIcons.frameRef} size="sm" />}
      {showFrame && <span className="wb-current-time">{stamp}</span>}
      {busy ? '正在截取…' : '引用当前帧'}
      {version && <span>{version}</span>}
      {!busy && <UiIcon icon={SemIcons.plus} size="xs" />}
    </Button>
  )
}
