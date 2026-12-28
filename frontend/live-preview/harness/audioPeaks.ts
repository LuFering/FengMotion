export interface AudioPeaksResult {
  status: 'idle' | 'ready' | 'silent'
  /** 归一化后的峰值包络（0..1） */
  peaks: Float32Array | null
  /** 归一化后的 RMS 能量包络（0..1），用于双层声波质感 */
  rms: Float32Array | null
  duration: number
  /** 100 毫秒连续窗口，保留原始幅度，末窗可不足 100 毫秒（旧版审片兼容）。 */
  levels?: { rms: Float32Array; nearFullScale: Float32Array }
}

const maxAudioBytes = 96 * 1024 * 1024
export const emptyAudio: AudioPeaksResult = { status: 'idle', peaks: null, rms: null, duration: 0 }

/** 仅缓存本预览的 public 音频峰值。页面热重载后先 HEAD 校验，避免重新读取整个媒体文件。 */
export async function cachedPublicPeaks(src: string, signal: AbortSignal): Promise<AudioPeaksResult> {
  const url = new URL(src, location.href)
  if (url.origin !== location.origin || !url.pathname.startsWith('/public/')) return emptyAudio
  const key = 'fm-peaks-v1:' + url.pathname
  let version: string | null = null
  try {
    const head = await fetch(url, { method: 'HEAD', signal })
    if (!head.ok || Number(head.headers.get('content-length')) > maxAudioBytes) return emptyAudio
    version = head.headers.get('etag') ?? head.headers.get('last-modified')
    const stored = version && sessionStorage.getItem(key)
    if (stored) {
      const cached = JSON.parse(stored)
      if (cached.version === version && cached.duration > 0 && cached.peaks?.length <= 2800 && cached.peaks.length === cached.rms?.length) {
        return { status: 'ready', duration: cached.duration, peaks: Float32Array.from(cached.peaks), rms: Float32Array.from(cached.rms) }
      }
    }
  } catch { /* 缓存不可用时仍可解码 */ }
  if (signal.aborted) return emptyAudio
  const result = await decodeAudioPeaks(src, signal)
  if (!signal.aborted && result.peaks && result.rms && version) {
    try {
      const keys = Object.keys(sessionStorage).filter(k => k.startsWith('fm-peaks-v1:'))
      if (keys.length >= 8 && !keys.includes(key)) sessionStorage.removeItem(keys[0])
      sessionStorage.setItem(key, JSON.stringify({ version, duration: result.duration, peaks: [...result.peaks], rms: [...result.rms] }))
    } catch { /* 存储配额不足不影响当次波形 */ }
  }
  return result
}

/**
 * 对视频/音频文件做一次原生 Web Audio 解码并缓存真实波形（峰值 + RMS 双层）。
 * 若媒体文件不含音轨或浏览器无法解码，如实返回 silent，绝不伪造假振幅。
 */
export async function decodeAudioPeaks(src: string, signal?: AbortSignal): Promise<AudioPeaksResult> {
  if (typeof window === 'undefined' || !src) return { status: 'silent', peaks: null, rms: null, duration: 0 }
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!AudioCtx) return { status: 'silent', peaks: null, rms: null, duration: 0 }
  let ctx: AudioContext | null = null
  try {
    const resp = await fetch(src, { signal })
    if (!resp.ok || Number(resp.headers.get('content-length')) > maxAudioBytes) {
      await resp.body?.cancel()
      return { ...emptyAudio, status: 'silent' }
    }
    const buf = await resp.arrayBuffer()
    signal?.throwIfAborted()
    if (!buf.byteLength || buf.byteLength > maxAudioBytes) return { status: 'silent', peaks: null, rms: null, duration: 0 }
    ctx = new AudioCtx()
    const audio = await ctx.decodeAudioData(buf)
    signal?.throwIfAborted()
    const channels = audio.numberOfChannels
    const length = audio.length
    if (!channels || !length || !(audio.duration > 0)) return { status: 'silent', peaks: null, rms: null, duration: 0 }

    const bins = Math.max(160, Math.min(2800, Math.round(audio.duration * 48)))

    const peaks = new Float32Array(bins)
    const rms = new Float32Array(bins)
    let maxPeak = 0
    const chData: Float32Array[] = []
    for (let c = 0; c < channels; c++) chData.push(audio.getChannelData(c))
    const levels = await measureLevels(chData, audio.sampleRate, signal)

    let sliceStart = performance.now()
    for (let i = 0; i < bins; i++) {
      if (signal && i % 32 === 0 && performance.now() - sliceStart >= 5) {
        await new Promise(resolve => window.setTimeout(resolve, 0))
        signal.throwIfAborted()
        sliceStart = performance.now()
      }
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
    if (maxPeak < 1e-4) return { status: 'silent', peaks: null, rms: null, duration: audio.duration, levels }
    for (let i = 0; i < bins; i++) {
      peaks[i] = Math.min(1, peaks[i] / maxPeak)
      rms[i] = Math.min(peaks[i], rms[i] / maxPeak)
    }
    return { status: 'ready', peaks, rms, duration: audio.duration, levels }
  } catch {
    return { status: 'silent', peaks: null, rms: null, duration: 0 }
  } finally {
    if (ctx) void ctx.close().catch(() => undefined)
  }
}

/** 审片使用各声道的全部采样，避免波形缩放或抽点漏掉短音。 */
export async function measureLevels(channels: Float32Array[], rate: number, signal?: AbortSignal) {
  const length = channels[0].length
  const windows = Math.ceil(length * 10 / rate)
  const rms = new Float32Array(windows)
  const nearFullScale = new Float32Array(windows)
  let last = performance.now()
  for (let i = 0; i < windows; i++) {
    const from = Math.floor(i * rate / 10)
    const to = Math.min(length, Math.floor((i + 1) * rate / 10))
    let power = 0
    for (const channel of channels) {
      let high = 0
      for (let j = from; j < to; j++) {
        const v = channel[j]
        power += v * v
        if (Math.abs(v) >= 0.99) high++
      }
      nearFullScale[i] = Math.max(nearFullScale[i], high / (to - from))
    }
    rms[i] = Math.sqrt(power / ((to - from) * channels.length))
    if (performance.now() - last > 16) {
      await new Promise(resolve => setTimeout(resolve, 0))
      signal?.throwIfAborted()
      last = performance.now()
    }
  }
  return { rms, nearFullScale }
}
