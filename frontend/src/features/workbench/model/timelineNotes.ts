import type { CreationScope } from '@/api/workflowContext'
import type { FrameCapture, PixelRect } from './frameCapture'
import type { SessionDraft, TargetSnapshot } from '@/features/chat/model/draft/draftTypes'
import { parseTimelineNoteText } from './timelineNoteText'

type TimelineNotes = NonNullable<TargetSnapshot['timelineNotes']>
type Entry = TimelineNotes['entries'][number]

export function timelineNoteKey(ref: Entry) {
  if (ref.capture?.region) {
    const { x, y, width, height } = ref.capture.region
    return JSON.stringify(['region', ref.capture.atMs, x, y, width, height])
  }
  return ref.id.startsWith('clip:') ? ref.id : JSON.stringify([Math.round(ref.timeSeconds * 1000), Math.round(ref.endTimeSeconds * 1000)])
}

export const MAX_NOTE_ENTRIES = 8
export const NOTE_FORMAT_ERROR = '请保留每条批注的 [编号] 和修改要求，每条最多 2000 字。'

/** 首条批注前记录原输入框前缀，以便追加第二条时给首条补上 [1]。 */
export function initialNotePrefix(text: string): string {
  return text.trim() ? text + '\n' : ''
}

/** 复用编号规则：追加第二条时给首条补 [1]，其余按序续写 [N] 并校验完整编号格式。 */
export function appendNumberedNote(
  text: string,
  previousCount: number,
  prefix: string | undefined,
  instruction: string,
): string {
  const body = instruction.trim()
  if (!body) throw new Error('请填写批注的修改要求。')
  const nextCount = previousCount + 1
  if (!Number.isInteger(previousCount) || previousCount < 1 || nextCount > MAX_NOTE_ENTRIES) {
    throw new Error(`每次最多提交 ${MAX_NOTE_ENTRIES} 处批注。`)
  }
  let numbered = text
  if (previousCount === 1) {
    const base = prefix ?? ''
    if (!text.startsWith(base)) {
      throw new Error('原文已变化，无法区分首条批注。请恢复批注前的文字后再追加。')
    }
    numbered = base + '[1] ' + text.slice(base.length).trim()
  }
  const next = numbered + '\n[' + nextCount + '] ' + body
  if (!parseTimelineNoteText(next, nextCount)) throw new Error(NOTE_FORMAT_ERROR)
  return next
}

/** 第一处沿用原文。追加时才编号，后续编辑和发送都读取主输入框里的最新要求。 */
export function prepareTimelineNotes(
  draft: Pick<SessionDraft, 'text' | 'targetSnapshot'>, ref: Entry, version: number | null,
  sourceHash: string | null | undefined, instruction: string, append = false,
): { snapshot: TimelineNotes; text?: string } | undefined {
  const { text, targetSnapshot } = draft
  if (!append) {
    if (!instruction.trim() || !sourceHash || version === null) return
    return { snapshot: { sourceHash, entries: [ref], prefix: initialNotePrefix(text) } }
  }

  const previous = targetSnapshot?.timelineNotes
  const first = previous?.entries[0]
  if (!previous || !first || !sourceHash || previous.sourceHash !== sourceHash || version === null ||
      version !== targetSnapshot?.version || first.source?.projectId !== ref.source?.projectId ||
      first.source?.visualId !== ref.source?.visualId) {
    throw new Error('请在同一版本的成片或工作稿中追加批注。')
  }
  if (previous.entries.some(entry => entry.capture && !targetSnapshot.noteImages?.[entry.id])) {
    throw new Error('原批注的截图已失效，请替换目标并重新选取。')
  }
  if (previous.entries.length >= MAX_NOTE_ENTRIES) throw new Error(`每次最多提交 ${MAX_NOTE_ENTRIES} 处批注。`)
  if (previous.entries.some(entry => timelineNoteKey(entry) === timelineNoteKey(ref))) {
    throw new Error('这处已有批注，请在主输入框中直接修改。')
  }
  const entries = [...previous.entries, ref]
  const next = appendNumberedNote(text, previous.entries.length, previous.prefix, instruction)
  return { snapshot: { sourceHash, entries }, text: next }
}

export interface AnnotationFrame {
  index: number
  image: string
  frameWidth: number
  frameHeight: number
  region: PixelRect
}

/** 拼图只用于展示。坐标、时间与批注序号始终来自单条原始截帧。 */
export function checkedRegionNote(
  entry: Entry, index: number, image: string | undefined, version: number, duration: number, live: boolean,
): { scope: CreationScope; frame: AnnotationFrame } | null {
  const capture = entry.capture as Omit<FrameCapture, 'image'> | undefined
  if (!capture || capture.kind !== 'region' || capture.source !== (live ? 'live' : 'film') ||
      !image || !/^data:image\/(jpeg|png);base64,/.test(image)) return null
  const { frameWidth, frameHeight, region, atMs } = capture
  const durationMs = Math.round(duration * 1000)
  // 旧批注没有单独记录时长，仍依靠整组的版本和指纹校验。
  if (entry.liveDurationMs !== undefined && (!live || entry.liveDurationMs !== durationMs)) return null
  if (!region || ![atMs, durationMs, frameWidth, frameHeight, region.x, region.y, region.width, region.height].every(Number.isSafeInteger) ||
      atMs < 0 || durationMs <= 0 || atMs > durationMs || Math.round(entry.timeSeconds * 1000) !== atMs ||
      frameWidth > 16384 || frameHeight > 16384 || region.x < 0 || region.y < 0 || region.width <= 0 || region.height <= 0 ||
      region.x + region.width > frameWidth || region.y + region.height > frameHeight) return null
  const box = entry.bbox
  if (!box || ![box.x, box.y, box.w, box.h].every(Number.isFinite) ||
      Math.abs(box.x * frameWidth - region.x) > 1 || Math.abs(box.y * frameHeight - region.y) > 1 ||
      Math.abs(box.w * frameWidth - region.width) > 1 || Math.abs(box.h * frameHeight - region.height) > 1) return null
  return {
    frame: { index, image, frameWidth, frameHeight, region },
    scope: { kind: 'region', baseVersion: version, frameWidth, frameHeight, atMs, region,
      ...(live ? { live: { liveDurationMs: durationMs } } : {}) },
  }
}
