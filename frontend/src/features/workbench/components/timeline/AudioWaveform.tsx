import { useEffect, useLayoutEffect, useRef } from 'react'
import type { PlaybackClock } from '../../model/playbackClock'
import type { AudioPeaksResult } from '../../hooks/useAudioPeaks'

/** 成片只提供混音。只在实际解码到声音后绘制峰值和 RMS。 */
export function AudioWaveform({ audio, visibleStart, visibleEnd, playedUntil, clock }: {
  audio: AudioPeaksResult
  visibleStart: number
  visibleEnd: number
  /** 播放头时间：之前的峰值用实墨、之后用淡墨（只换墨色，不改峰值） */
  playedUntil?: number
  clock?: PlaybackClock
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  const playedRef = useRef<HTMLCanvasElement>(null)
  const showProgress = playedUntil !== undefined || !!clock
  // 只移动已经着色的副本的裁剪边界。峰值解码、绘制及观察器均不依赖播放时钟。
  useLayoutEffect(() => {
    const overlay = playedRef.current
    if (!overlay || visibleEnd <= visibleStart) return
    const update = () => {
      const time = clock?.getTime() ?? playedUntil ?? 0
      const ratio = Math.max(0, Math.min(1, (time - visibleStart) / (visibleEnd - visibleStart)))
      overlay.style.clipPath = `inset(0 ${100 - ratio * 100}% 0 0)`
    }
    update()
    return clock?.subscribe(update)
  }, [clock, playedUntil, visibleStart, visibleEnd])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const draw = () => {
      const rect = canvas.getBoundingClientRect()
      if (!(rect.width > 2) || !(rect.height > 2)) return
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      const w = Math.round(rect.width * dpr)
      const h = Math.round(rect.height * dpr)
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w
        canvas.height = h
      }
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.clearRect(0, 0, w, h)

      const style = getComputedStyle(canvas)
      const ink = style.color || '#71717a'
      ctx.fillStyle = ink
      const midY = h / 2
      const span = visibleEnd - visibleStart
      if (audio.peaks && audio.duration > 0 && span > 0) {
        const barW = 2 * dpr
        const gap = 1.2 * dpr
        const stepPx = barW + gap
        const bars = Math.max(1, Math.floor(w / stepPx))
        const maxHalf = Math.max(3 * dpr, h * 0.43)
        const peaks = audio.peaks
        const rmsArr = audio.rms
        for (let i = 0; i < bars; i++) {
          const t0 = visibleStart + (i / bars) * span
          const t1 = visibleStart + ((i + 1) / bars) * span
          const i0 = Math.max(0, Math.min(peaks.length - 1, Math.floor((t0 / audio.duration) * peaks.length)))
          const i1 = Math.max(i0 + 1, Math.min(peaks.length, Math.ceil((t1 / audio.duration) * peaks.length)))
          let pk = 0
          let rm = 0
          for (let k = i0; k < i1; k++) {
            if (peaks[k] > pk) pk = peaks[k]
            if (rmsArr && rmsArr[k] > rm) rm = rmsArr[k]
          }
          if (pk === 0 || t0 >= audio.duration) continue
          const x = i * stepPx
          // 外层峰值包络
          const bh = Math.pow(pk, 0.82) * maxHalf
          ctx.globalAlpha = 0.42
          ctx.beginPath()
          ctx.roundRect(x, midY - bh, barW, bh * 2, Math.min(barW / 2, bh))
          ctx.fill()
          // 内层 RMS 能量核
          const rh = Math.pow(rm, 0.85) * maxHalf
          ctx.globalAlpha = 0.94
          ctx.beginPath()
          ctx.roundRect(x, midY - rh, barW, rh * 2, Math.min(barW / 2, rh))
          ctx.fill()
        }
      }
      const overlay = playedRef.current
      if (overlay) {
        overlay.width = w
        overlay.height = h
        const foreground = overlay.getContext('2d')
        if (!foreground) return
        foreground.drawImage(canvas, 0, 0)
        foreground.globalCompositeOperation = 'source-in'
        foreground.fillStyle = getComputedStyle(overlay).color
        foreground.fillRect(0, 0, w, h)
      }
    }

    draw()
    const cleanups: (() => void)[] = []
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(draw)
      ro.observe(canvas)
      cleanups.push(() => ro.disconnect())
    }
    if (typeof MutationObserver !== 'undefined' && typeof document !== 'undefined') {
      const mo = new MutationObserver(draw)
      mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
      cleanups.push(() => mo.disconnect())
    }
    return () => { for (const fn of cleanups) fn() }
  }, [audio, visibleStart, visibleEnd, showProgress])

  return <>
    <canvas ref={canvasRef} className="wb-tl-audio-wave" aria-hidden="true" />
    {showProgress && <canvas ref={playedRef} className="wb-tl-audio-wave is-played" aria-hidden="true" />}
  </>
}
