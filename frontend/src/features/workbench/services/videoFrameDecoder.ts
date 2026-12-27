/** 胶片带、悬停和开场检测按地址串行取帧。同一份素材只占一个离屏解码器。 */
interface Decoder {
  video: HTMLVideoElement
  ready: Promise<void>
  tail: Promise<void>
  pending: number
  timer?: number
}
const decoders = new Map<string, Decoder>()
const frames = new Map<string, HTMLCanvasElement>()
const MAX_FRAMES = 96

function waitFor(video: HTMLVideoElement, event: 'loadeddata' | 'seeked', start: () => void) {
  return new Promise<void>((resolve, reject) => {
    const finish = (error?: unknown) => {
      window.clearTimeout(timer)
      video.removeEventListener(event, success)
      video.removeEventListener('error', failure)
      if (error) reject(error)
      else resolve()
    }
    const success = () => finish()
    const failure = () => finish(new Error('缩略帧解码失败'))
    const timer = window.setTimeout(failure, 6000)
    video.addEventListener(event, success)
    video.addEventListener('error', failure)
    try { start() } catch (error) { finish(error) }
  })
}

function acquire(src: string) {
  let decoder = decoders.get(src)
  if (!decoder) {
    const video = document.createElement('video')
    video.crossOrigin = 'anonymous'
    video.muted = true
    video.preload = 'auto'
    const ready = waitFor(video, 'loadeddata', () => { video.src = src })
    decoder = { video, ready, tail: ready.catch(() => undefined), pending: 0 }
    decoders.set(src, decoder)
  }
  decoder.pending++
  window.clearTimeout(decoder.timer)
  return decoder
}

function release(src: string, decoder: Decoder) {
  if (--decoder.pending) return
  decoder.timer = window.setTimeout(() => {
    if (decoder.pending || decoder !== decoders.get(src)) return
    decoders.delete(src)
    decoder.video.removeAttribute('src')
    decoder.video.load()
  }, 2500)
}

/** 每个请求最多占用一次 seek。取消的请求在出队时跳过，已经解码的画面按毫秒复用。 */
export function decodeFrame(src: string, seconds: number, signal?: AbortSignal) {
  const decoder = acquire(src)
  const run = decoder.tail.then(async () => {
    signal?.throwIfAborted()
    await decoder.ready
    const { video } = decoder
    const at = Math.max(0, Math.min(video.duration - .001, seconds))
    const key = JSON.stringify([src, Math.round(at * 1000)])
    let image = frames.get(key)
    if (image) frames.delete(key)
    else {
      if (video.seeking || Math.abs(video.currentTime - at) > .0001) {
        await waitFor(video, 'seeked', () => { video.currentTime = at })
      }
      signal?.throwIfAborted()
      if (!video.videoWidth || !video.videoHeight || video.readyState < 2) throw new Error('视频帧不可用')
      const scale = Math.min(1, 320 / Math.max(video.videoWidth, video.videoHeight))
      image = document.createElement('canvas')
      image.width = Math.max(1, Math.round(video.videoWidth * scale))
      image.height = Math.max(1, Math.round(video.videoHeight * scale))
      const ctx = image.getContext('2d')
      if (!ctx) throw new Error('缩略图画布不可用')
      ctx.drawImage(video, 0, 0, image.width, image.height)
    }
    frames.set(key, image)
    if (frames.size > MAX_FRAMES) frames.delete(frames.keys().next().value!)
    return { image, duration: video.duration }
  })
  decoder.tail = run.then(() => {}, () => {})
  return run.finally(() => release(src, decoder))
}
