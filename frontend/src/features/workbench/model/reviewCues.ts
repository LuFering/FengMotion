import type { SequenceEntry } from './sequenceManifest'
import type { AgentReference } from '@/api/studioApi'
import type { ChatMessage } from '@/features/chat/hooks/useChat'
import { firstPreviewRange } from '@/features/chat/model/timecodeTokens'

export type ReviewCue = { time: number; end?: number; boundary?: boolean; reply?: boolean; round: number; messageId: string; text: string }

export type TimelineReview = { cues: ReviewCue[]; onReveal: (messageId: string) => void }

/** 已指定另一份预览的回合不能把文字区间解释为当前成片。 */
export function appliesToFilm(message: ChatMessage | undefined, projectId: string, revision: number) {
  return !!message && (!message.projectId || message.projectId === projectId) && (message.references ?? []).every(reference => {
    const ref = reference as AgentReference
    return ref.kind !== 'preview' || (ref.source?.projectId === projectId && ref.source.origin === 'scene' && ref.source.revision === revision)
  })
}

/** 显式引用按版本筛选。无版本的文字时间段只读取当前会话最后一条已结束的回复。 */
export function reviewCues(messages: ChatMessage[], projectId: string, revision: number, duration: number): ReviewCue[] {
  if (!Number.isFinite(duration) || duration <= 0) return []
  const cues = new Map<number, ReviewCue>()
  let round = 0
  let question: ChatMessage | undefined
  const add = (time?: number, end?: number, boundary = false, reply = false) => {
    if (!question || time == null || !Number.isFinite(time) || time < 0 || time > duration) return
    if (boundary && cues.has(time) && !cues.get(time)?.boundary) return
    cues.set(time, { time, end, boundary, reply, round, messageId: question.id, text: question.text.slice(0, 96) })
  }
  for (const message of messages) {
    if (message.role === 'user') {
      question = message
      round++
      if (message.projectId && message.projectId !== projectId) continue
      for (const ref of message.references ?? []) {
        // 老会话保留了工作台的 preview 引用，通用聊天契约不含该成员。
        const frame = ref as AgentReference
        if (frame.kind !== 'preview' || frame.source?.projectId !== projectId ||
          frame.source.origin !== 'scene' || frame.source.revision !== revision) continue
        const { timeSeconds: time, endTimeSeconds: end } = frame
        if (end != null && (time == null || end <= time || end > duration || !Number.isFinite(end))) continue
        add(time, end)
        if (time != null && time >= 0 && Number.isFinite(time)) add(end, undefined, true)
      }
    } else if (message === messages.at(-1) && appliesToFilm(question, projectId, revision) && !message.streaming && !message.stopped && !message.failed && !message.render) {
      const range = firstPreviewRange(message.text, duration)
      if (range) { add(range.start, range.end, false, true); add(range.end, undefined, true) }
    }
  }
  return [...cues.values()].sort((a, b) => a.time - b.time)
}

/** 取与画面相交的意见。标尺的结束标签不单独作为一条意见。 */
export function commentsInView(cues: ReviewCue[], start: number, end: number) {
  return cues.filter(cue => !cue.boundary && cue.time < end && (cue.end != null ? cue.end > start : cue.time >= start))
}

/** 只在本页显示一次。范围的右端点开区间，恰在切点结束不计入下一镜。 */
export function pageComments(cues: ReviewCue[], clips: SequenceEntry[], offset: number) {
  const number = (index: number) => String(offset + index + 1).padStart(2, '0')
  const last = clips.at(-1)
  if (!last) return []
  return commentsInView(cues, clips[0].start, last.start + last.duration).flatMap(cue => {
    const from = clips.findIndex(clip => cue.time < clip.start + clip.duration)
    if (from === -1) return []
    const end = cue.end
    const to = end == null ? from : clips.findLastIndex(clip => clip.start < end)
    const label = from === to ? number(from) : `${number(from)}–${number(to)}`
    return [{ cue, label, time: Math.max(clips[from].start, cue.time) }]
  })
}

/** 意见占用独立一行。区间在视窗内裁剪，点标记保留可点击宽度，重叠时最新一轮优先。 */
export function visibleCues(cues: ReviewCue[], width: number, pct: (time: number) => number) {
  const result: (ReviewCue & { left: number; width: number })[] = []
  const target = 24
  if (width < target) return result
  for (const cue of [...cues].sort((a, b) => b.round - a.round || Number(!!b.reply) - Number(!!a.reply))) {
    if (cue.boundary) continue
    const start = pct(cue.time)
    const end = cue.end == null ? start : pct(cue.end)
    if (start > 100 || end < 0 || (cue.end != null && (end === 0 || start === 100))) continue
    const x = Math.max(0, start) * width / 100
    const length = Math.max(target, Math.min(100, end) * width / 100 - x)
    const left = Math.min(width - length, Math.max(0, cue.end == null ? x - target / 2 : x))
    if (result.some(item => left < item.left + item.width && left + length > item.left)) continue
    result.push({ ...cue, left, width: length })
  }
  return result.sort((a, b) => a.time - b.time)
}
