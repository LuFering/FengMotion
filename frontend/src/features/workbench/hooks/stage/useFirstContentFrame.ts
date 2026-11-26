import { useEffect, useRef, useState } from 'react'
import { averageLuma, firstContentTime } from '@/features/workbench/model/frameCapture'

/**
 * 找视频里第一个「有内容」的时间：片头淡入时第 0 帧纯黑，打开就停在那儿像没加载（R5-F2）。
 *
 * <p>做法：另开一个离屏 &lt;video&gt;（不影响用户看到的那一个），按 0 / 0.25 / 0.5 / 1 秒，再按片长 5% 步进采样，
 * 每个采样点缩成 32×18 读平均亮度，第一个超过阈值的时间就是首个非黑帧；都黑或读不到返回 null（保持 0）。
 * 结果按视频地址缓存：同一版本来回切换不再重复采样。</p>
 */
const cache = new Map<string, number | null>()

export function sampleTimes(duration: number): number[] {
  if (!(duration > 0)) return []
  const out = [0, 0.25, 0.5, 1].filter((t) => t < duration)
  for (let f = 0.05; f <= 0.5 && out.length < 12; f += 0.05) {
    const t = Math.round(duration * f * 100) / 100
    if (t > (out[out.length - 1] ?? 0)) out.push(t)
  }
  return out
}

function seek(video: HTMLVideoElement, t: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => { video.removeEventListener('seeked', done); resolve() }
    video.addEventListener('seeked', done)
    video.currentTime = t
    window.setTimeout(done, 1500)
  })
}

export async function findFirstContent(src: string): Promise<number | null> {
  if (cache.has(src)) return cache.get(src) ?? null
  const video = document.createElement('video')
  video.crossOrigin = 'anonymous'
  video.muted = true
  video.preload = 'auto'
  video.src = src
  try {
    await new Promise<void>((resolve, reject) => {
      video.addEventListener('loadeddata', () => resolve(), { once: true })
      video.addEventListener('error', () => reject(new Error('load')), { once: true })
      window.setTimeout(() => reject(new Error('timeout')), 6000)
    })
    const canvas = document.createElement('canvas')
    canvas.width = 32; canvas.height = 18
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return null
    const samples: { t: number; luma: number }[] = []
    for (const t of sampleTimes(video.duration)) {
      await seek(video, t)
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
      const luma = averageLuma(ctx.getImageData(0, 0, canvas.width, canvas.height).data)
      samples.push({ t, luma })
      if (firstContentTime(samples) !== null) break
    }
    const found = firstContentTime(samples)
    cache.set(src, found)
    return found
  } catch {
    return null
  } finally {
    video.removeAttribute('src')
    video.load()
  }
}

/**
 * 打开一个视频版本时它该停在哪：首个非黑帧（找不到就是 0）。
 * 只在「这个版本第一次打开、播放头还在 0、用户没动过」时生效，key 换了才重新判断。
 */
export function useFirstContentFrame(src: string | null | undefined) {
  const [found, setFound] = useState<{ src: string; t: number | null } | null>(null)
  const started = useRef<string | null>(null)
  useEffect(() => {
    if (!src || started.current === src) return
    started.current = src
    let alive = true
    void findFirstContent(src).then((t) => { if (alive) setFound({ src, t }) })
    return () => { alive = false }
  }, [src])
  return found && found.src === src ? found.t : undefined
}
