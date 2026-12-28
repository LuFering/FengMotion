/** 视觉导演的输入是文字。在本机取样，草稿中明确区分测量值与未提供的媒体内容。 */
function sampleColor(source: CanvasImageSource) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 32
  const context = canvas.getContext('2d')
  if (!context) return ''
  context.drawImage(source, 0, 0, 32, 32)
  const pixels = context.getImageData(0, 0, 32, 32).data
  const rgb = [0, 0, 0]
  let total = 0
  for (let i = 0; i < pixels.length; i += 4) {
    const alpha = pixels[i + 3]
    total += alpha
    for (let channel = 0; channel < 3; channel++) rgb[channel] += pixels[i + channel] * alpha
  }
  return total ? '，采样均色 #' + rgb.map(n => Math.round(n / total).toString(16).padStart(2, '0')).join('') : ''
}

async function describe(file: File) {
  const url = URL.createObjectURL(file)
  const image = file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(file.name)
  const media = image ? new Image() : document.createElement('video')
  const error = new Error('读不到「' + file.name + '」的媒体信息，请检查文件或换用浏览器支持的编码')
  try {
    return await new Promise<string>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(error), 10000)
      const finish = (details?: string) => {
        window.clearTimeout(timer)
        if (details) resolve(file.name + ' · ' + details)
        else reject(error)
      }
      media.onerror = () => finish()
      if (media instanceof HTMLImageElement) {
        media.onload = () => finish('图片 ' + media.naturalWidth + '×' + media.naturalHeight + sampleColor(media))
      } else {
        media.preload = 'metadata'
        media.onloadedmetadata = () => {
          if (!Number.isFinite(media.duration)) return finish()
          const duration = media.duration.toFixed(2) + ' 秒'
          if (!media.videoWidth) return finish('音频 ' + duration)
          media.onseeked = () => finish('视频 ' + media.videoWidth + '×' + media.videoHeight + '，' + duration + '，中间帧' + sampleColor(media))
          media.currentTime = media.duration / 2
        }
      }
      media.src = url
    })
  } finally {
    media.onerror = null
    if (media instanceof HTMLVideoElement) {
      media.onloadedmetadata = media.onseeked = null
      media.removeAttribute('src')
      media.load()
    } else media.onload = null
    URL.revokeObjectURL(url)
  }
}

export async function referenceDraft(files: File[]) {
  const measurements: string[] = []
  for (const file of files) measurements.push(await describe(file))
  return '请根据以下本地采样数据，建议适合本项目的画幅、配色和剪辑节奏。仅提供文字数据，未附原始画面或声音，请标明还需补充的信息。\n\n'
    + measurements.join('\n')
}
