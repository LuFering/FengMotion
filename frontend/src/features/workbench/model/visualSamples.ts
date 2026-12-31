/** 同一时刻的缩略像素差，只供定位，不对作品打分。 */
export function meanDifference(a: Uint8ClampedArray, b: Uint8ClampedArray) {
  if (a.length !== b.length || !a.length) throw Error('采样大小不一致')
  let sum = 0
  for (let i = 0; i < a.length; i += 4) {
    sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2])
  }
  return sum / (a.length / 4 * 3 * 255)
}

function wait(video: HTMLVideoElement, name: string, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const clear = () => {
      clearTimeout(timer)
      video.removeEventListener(name, done)
      video.removeEventListener('error', fail)
      signal.removeEventListener('abort', fail)
    }
    const done = () => { clear(); resolve() }
    const fail = () => { clear(); reject(Error('画面采样不可用')) }
    const timer = setTimeout(fail, 10000)
    video.addEventListener(name, done)
    video.addEventListener('error', fail)
    signal.addEventListener('abort', fail)
    if (signal.aborted) fail()
  })
}

export async function compareSamples(files: string[], duration: number, signal: AbortSignal) {
  const videos = files.map(() => document.createElement('video'))
  const canvas = document.createElement('canvas')
  canvas.width = 96
  canvas.height = 54
  const context = canvas.getContext('2d', { willReadFrequently: true })!
  const samples = []
  try {
    await Promise.all(videos.map((v, i) => {
      v.crossOrigin = 'anonymous'
      v.muted = true
      v.preload = 'auto'
      const ready = wait(v, 'loadeddata', signal)
      v.src = files[i]
      return ready
    }))
    const count = Math.min(48, Math.max(2, Math.ceil(duration * 3)))
    for (let i = 0; i < count; i++) {
      const at = duration * (i + 0.5) / count
      const [a, b] = await Promise.all(videos.map(async v => {
        const ready = wait(v, 'seeked', signal)
        v.currentTime = at
        await ready
        context.drawImage(v, 0, 0, 96, 54)
        return context.getImageData(0, 0, 96, 54).data
      }))
      samples.push({ at, difference: meanDifference(a, b) })
    }
    return samples
  } finally {
    for (const v of videos) { v.removeAttribute('src'); v.load() }
  }
}
