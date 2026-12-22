import { useEffect, useState } from 'react'

export interface AudioPeaksResult {
  status: 'idle' | 'ready' | 'silent'
  /** 归一化后的峰值包络（0..1） */
  peaks: Float32Array | null
  /** 归一化后的 RMS 能量包络（0..1），用于双层声波质感 */
  rms: Float32Array | null
  duration: number
}

const maxAudioBytes = 96 * 1024 * 1024
const emptyAudio: AudioPeaksResult = { status: 'idle', peaks: null, rms: null, duration: 0 }
const peaksCache = new Map<string, Promise<AudioPeaksResult>>()

/**
 * 对视频/音频文件做一次原生 Web Audio 解码并缓存真实波形（峰值 + RMS 双层）。
 * 若媒体文件不含音轨或浏览器无法解码，如实返回 silent，绝不伪造假振幅。
 */
async function decodeAudioPeaks(src: string): Promise<AudioPeaksResult> {
  if (typeof window === 'undefined' || !src) return { status: 'silent', peaks: null, rms: null, duration: 0 }
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!AudioCtx) return { status: 'silent', peaks: null, rms: null, duration: 0 }
  let ctx: AudioContext | null = null
  try {
    const resp = await fetch(src)
    if (!resp.ok || Number(resp.headers.get('content-length')) > maxAudioBytes) {
      await resp.body?.cancel()
      return { ...emptyAudio, status: 'silent' }
    }
    const buf = await resp.arrayBuffer()
    if (!buf.byteLength || buf.byteLength > maxAudioBytes) return { status: 'silent', peaks: null, rms: null, duration: 0 }
    ctx = new AudioCtx()
    const audio = await ctx.decodeAudioData(buf)
    const channels = audio.numberOfChannels
    const length = audio.length
    if (!channels || !length || !(audio.duration > 0)) return { status: 'silent', peaks: null, rms: null, duration: 0 }

    const bins = Math.max(160, Math.min(2800, Math.round(audio.duration * 48)))

    const peaks = new Float32Array(bins)
    const rms = new Float32Array(bins)
    let maxPeak = 0
    const chData: Float32Array[] = []
    for (let c = 0; c < channels; c++) chData.push(audio.getChannelData(c))

    for (let i = 0; i < bins; i++) {
      const start = Math.floor(i * length / bins)
      const end = Math.floor((i + 1) * length / bins)
      let sumSq = 0
      let peak = 0
      const stride = Math.max(1, Math.floor((end - start) / 64))
      let count = 0
      for (let j = start; j < end; j += stride) {
        let v = 0
        for (let c = 0; c < channels; c++) v += Math.abs(chData[c][j])
        v /= channels
        if (v > peak) peak = v
        sumSq += v * v
        count++
      }
      peaks[i] = peak
      rms[i] = count > 0 ? Math.sqrt(sumSq / count) : 0
      if (peak > maxPeak) maxPeak = peak
    }
    if (maxPeak < 1e-4) return { status: 'silent', peaks: null, rms: null, duration: audio.duration }
    for (let i = 0; i < bins; i++) {
      peaks[i] = Math.min(1, peaks[i] / maxPeak)
      rms[i] = Math.min(peaks[i], rms[i] / maxPeak)
    }
    return { status: 'ready', peaks, rms, duration: audio.duration }
  } catch {
    return { status: 'silent', peaks: null, rms: null, duration: 0 }
  } finally {
    if (ctx) void ctx.close().catch(() => undefined)
  }
}

export function useAudioPeaks(src: string | undefined, enabled: boolean): AudioPeaksResult {
  const [result, setResult] = useState<{ src: string; data: AudioPeaksResult }>()
  useEffect(() => {
    if (!enabled || !src) return
    let alive = true
    let pending = peaksCache.get(src)
    if (!pending) {
      pending = decodeAudioPeaks(src)
      if (peaksCache.size >= 8) peaksCache.delete(peaksCache.keys().next().value!)
      peaksCache.set(src, pending)
    }
    void pending.then(data => {
      if (data.status !== 'ready' && peaksCache.get(src) === pending) peaksCache.delete(src)
      if (alive) setResult({ src, data })
    })
    return () => { alive = false }
  }, [src, enabled])
  return enabled && result && result.src === src ? result.data : emptyAudio
}
