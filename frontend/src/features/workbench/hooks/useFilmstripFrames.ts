import { useEffect, useRef, useState } from 'react'
import { decodeFrame } from '../services/videoFrameDecoder'

/** 仅为已挂载的画布排队。缩放、折叠、切换版本时丢弃旧任务。 */
export function useFilmstripFrames(src: string, duration: number, samples: number[], delay = 0) {
  const canvases = useRef<(HTMLCanvasElement | null)[]>([])
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!src || !samples.length || !Number.isFinite(duration) || duration <= 0) return
    const controller = new AbortController()
    const { signal } = controller
    const draw = async () => {
      setFailed(false)
      for (const [index, time] of samples.entries()) {
        const canvas = canvases.current[index]
        if (!canvas) continue
        const { image } = await decodeFrame(src, Math.min(time, duration - .001), signal)
        if (signal.aborted) return
        if (canvas !== canvases.current[index]) continue
        canvas.width = image.width
        canvas.height = image.height
        canvas.getContext('2d')?.drawImage(image, 0, 0)
      }
    }
    const start = window.setTimeout(() => {
      void draw().catch(() => { if (!signal.aborted) setFailed(true) })
    }, delay)
    return () => {
      window.clearTimeout(start)
      controller.abort()
    }
  }, [src, duration, samples, delay])
  return { canvases, failed }
}
