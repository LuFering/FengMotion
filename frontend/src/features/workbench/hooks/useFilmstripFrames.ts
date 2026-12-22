import { useEffect, useRef, useState } from 'react'

/** 一组画布共用一个解码器。折叠的轨道没有挂载画布，直接略过。 */
export function useFilmstripFrames(src: string, duration: number, samples: number[], delay = 0) {
  const canvases = useRef<(HTMLCanvasElement | null)[]>([])
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!src || !samples.length || !Number.isFinite(duration) || duration <= 0) return
    let cancelled = false
    let timer = 0
    let paint = 0
    const video = document.createElement('video')
    video.muted = true
    video.preload = 'auto'
    const fail = () => { if (!cancelled) setFailed(true) }
    const capture = (index: number) => {
      if (cancelled || index >= samples.length) return
      const canvas = canvases.current[index]
      try {
        if (!canvas) { seek(index + 1); return }
        if (!video.videoWidth || !video.videoHeight) { fail(); return }
        const scale = Math.min(1, 320 / Math.max(video.videoWidth, video.videoHeight))
        canvas.width = Math.max(1, Math.round(video.videoWidth * scale))
        canvas.height = Math.max(1, Math.round(video.videoHeight * scale))
        canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height)
      } catch { fail(); return }
      seek(index + 1)
    }
    const seek = (index: number) => {
      if (cancelled || index >= samples.length) return
      if (!canvases.current[index]) { seek(index + 1); return }
      const at = Math.min(Math.max(0, duration - 0.001), samples[index])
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
    const start = window.setTimeout(() => {
      video.src = src
      video.load()
    }, delay)
    return () => {
      window.clearTimeout(start)
      cancelled = true
      window.clearTimeout(timer)
      cancelAnimationFrame(paint)
      video.onloadedmetadata = null
      video.onseeked = null
      video.onerror = null
      video.removeAttribute('src')
      video.load()
    }
  }, [src, duration, samples, delay])

  return { canvases, failed }
}
