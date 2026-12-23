import type { FilmCreateResult, UploadSpeech } from '@/api/workflowContext'

export interface SpeechSummary {
  title: string
  warning: boolean
  items: Array<{ label: string; status: string }>
}

function speechStatus(speech: UploadSpeech): string | null {
  if (speech.source !== 'asr' && speech.source !== 'user-srt') return null
  const reason = typeof speech.reason === 'string' ? speech.reason : ''
  switch (speech.status) {
    case 'ok': {
      if (speech.captionCount === 0) return '未返回可用字幕'
      const user = speech.source === 'user-srt'
      const count = user ? speech.captionCount : speech.sentenceCount
      const source = user ? '已读取自带字幕' : '本地转写完成'
      return Number.isSafeInteger(count) && count && count > 0 ? source + ' · ' + count + (user ? ' 条' : ' 句') : source
    }
    case 'no_speech': return '未检测到人声'
    case 'capability_unavailable':
      if (/下载失败/.test(reason)) return '模型下载失败'
      if (/正在下载|开始下载/.test(reason)) return '转写时模型仍在下载'
      return '本地转写暂不可用'
    case 'failed': return /超时|timeout|timed out/i.test(reason) ? '本地转写超时' : '本地转写失败'
    default: return null
  }
}

/** 只显示实际回传的上传解析结果。不读取转写文本、文件路径或底层错误，避免泄露文件内容。 */
export function speechSummary(resources?: FilmCreateResult['resources']): SpeechSummary | null {
  if (!Array.isArray(resources)) return null
  const items: SpeechSummary['items'] = []
  let failures = 0
  for (const item of resources) {
    if (item?.kind !== 'upload' || !item.speech) continue
    const status = speechStatus(item.speech)
    if (!status) continue
    if (item.speech.status === 'failed' || item.speech.status === 'capability_unavailable'
        || (item.speech.status === 'ok' && item.speech.captionCount === 0)) failures++
    const label = typeof item.label === 'string' && item.label.trim() || '上传素材'
    items.push({ label, status })
  }
  if (!items.length) return null
  const title = items.length === 1 ? items[0].status : failures ? '有 ' + failures + ' 项未能转写' : '字幕与人声 · ' + items.length + ' 项'
  return { title, warning: failures > 0, items }
}
