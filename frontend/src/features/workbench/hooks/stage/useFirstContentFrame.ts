import { useEffect, useRef, useState } from 'react'
import { edgeRatio, fallbackOpening, hasSubject, pickOpening, type OpeningPick } from '@/features/workbench/model/openingFrame'

/**
 * 打开一个版本时监视器停在哪：首个「有主体」的帧，判不出就退到片长约 40%（R6-G1，规则见 model/openingFrame.ts）。
 *
 * <p>做法：另开一个离屏 &lt;video&gt;（不影响用户看到的那一个），按 0 / 0.25 / 0.5 / 1 秒，再按片长 5% 步进采样，
 * 每个采样点缩成 64×36 量边缘占比，第一个达标的时间就是首个有主体的帧。
 * 全部不达标、读不到像素（跨域）或超时 → 片长 40%；连片长都拿不到 → null（保持原位）。
 * 结果按视频地址缓存：同一版本来回切换不再重复采样。实时模式用同一个结果（实时画面就是这一版的工程）。</p>
 */
const cache = new Map<string, OpeningPick | null>()
const W = 64
const H = 36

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

export async function findOpening(src: string): Promise<OpeningPick | null> {
  if (cache.has(src)) return cache.get(src) ?? null
  const video = document.createElement('video')
  video.crossOrigin = 'anonymous'
  video.muted = true
  video.preload = 'auto'
  video.src = src
  let result: OpeningPick | null = null
  try {
    await new Promise<void>((resolve, reject) => {
      video.addEventListener('loadeddata', () => resolve(), { once: true })
      video.addEventListener('error', () => reject(new Error('load')), { once: true })
      window.setTimeout(() => reject(new Error('timeout')), 6000)
    })
    const canvas = document.createElement('canvas')
    canvas.width = W; canvas.height = H
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    const samples: { t: number; subject: boolean }[] = []
    if (ctx) {
      for (const t of sampleTimes(video.duration)) {
        await seek(video, t)
        ctx.drawImage(video, 0, 0, W, H)
        const subject = hasSubject(edgeRatio(ctx.getImageData(0, 0, W, H).data, W, H))
        samples.push({ t, subject })
        if (subject) break
      }
    }
    result = pickOpening(samples, video.duration)
  } catch {
    /* 读不到像素（跨域）或加载超时：判定成本太高，按片长 40% 兜底 */
    const t = fallbackOpening(video.duration)
    result = t === null ? null : { t, reason: 'fallback' }
  } finally {
    video.removeAttribute('src')
    video.load()
  }
  cache.set(src, result)
  if (cache.size > 64) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
  return result
}

/**
 * 这个视频该停在哪：undefined = 还在判断；null = 不动；否则是定位结果。
 * 只负责「算」，何时跳、跳不跳由监视器决定（用户动过就不跳）。
 */
export function useFirstContentFrame(src: string | null | undefined): OpeningPick | null | undefined {
  const [found, setFound] = useState<{ src: string; pick: OpeningPick | null } | null>(null)
  const started = useRef<string | null>(null)
  useEffect(() => {
    if (!src || started.current === src) return
    started.current = src
    let alive = true
    void findOpening(src).then((pick) => { if (alive) setFound({ src, pick }) })
    return () => {
      alive = false
      // React 19 StrictMode 会卸载再挂载一次；清理时重置 started 避免二次挂载永远停在 undefined
      if (started.current === src) started.current = null
    }
  }, [src])
  return found && found.src === src ? found.pick : undefined
}
