import type { SessionDraft, TargetSnapshot } from '@/features/chat/model/draft/draftTypes'
import type { AnnotationSource } from './annotation'
import { checkSourceFiles, hasValidSourceLocation, sourceLocationOnly } from './sourceNotes'
import { changeNoteItemText, readNoteItems } from './timelineNoteText'
import { timelineNoteKey } from './timelineNotes'

type Draft = Pick<SessionDraft, 'text' | 'targetSnapshot'>
type Entry = NonNullable<TargetSnapshot['timelineNotes']>['entries'][number]
export type Replacement = { source: AnnotationSource } | {
  entry: Entry
  version: number | null
  sourceHash?: string | null
  image?: string
}

export function noteInstructions({ text, targetSnapshot }: Draft) {
  const group = targetSnapshot?.sourceNotes ?? targetSnapshot?.timelineNotes
  if (!group) throw new Error('批注已变化，请重新打开详情。')
  return readNoteItems(text, group.entries.length, group.prefix).instructions
}

/** 修改一条的文字和定位必须一起成功。编号与引用顺序一致，最后一条仍是主引用。 */
export function changeAnnotationItem(
  draft: Draft, index: number, instruction: string | null, replacement?: Replacement,
): Draft {
  const snapshot = draft.targetSnapshot
  const sources = snapshot?.sourceNotes
  const timeline = snapshot?.timelineNotes
  const group = sources ?? timeline
  if (!snapshot || !group || (sources && timeline) || (replacement && instruction === null)) {
    throw new Error('批注已变化，请重新打开详情。')
  }
  if (instruction === null && group.entries.length === 1) {
    if (!Number.isInteger(index) || index !== 0) {
      changeNoteItemText(draft.text, 1, group.prefix, index, null)
    }
    try {
      const { text } = changeNoteItemText(draft.text, 1, group.prefix, index, null)
      return { text, targetSnapshot: null }
    } catch {
      return { text: draft.text, targetSnapshot: null }
    }
  }
  const { text, prefix } = changeNoteItemText(draft.text, group.entries.length, group.prefix, index, instruction)
  if (!replacement && instruction !== null) return { text, targetSnapshot: snapshot }

  const context = snapshot.references?.filter(ref => ref.role !== 'target') ?? []
  if (sources) {
    const entries = sources.entries.map(sourceLocationOnly)
    if (replacement) {
      if (!('source' in replacement)) throw new Error('请在实时预览中点选源码元素。')
      const { source } = replacement
      if (!hasValidSourceLocation(source) || snapshot.version !== source.baseVersion ||
          entries.some(e => e.projectId !== source.projectId || e.baseVersion !== source.baseVersion ||
            e.sourceHash !== source.sourceHash)) throw new Error('请在原工作稿版本中重新点选元素。')
      if (entries.some((e, i) => i !== index && e.src === source.src)) throw new Error('这个元素已有其他批注。')
      checkSourceFiles(entries.map((e, i) => (i === index ? source : e)))
      entries[index] = sourceLocationOnly(source)
    } else entries.splice(index, 1)
    const source = entries.at(-1)!
    const label = entries.length > 1 ? `${entries.length} 处元素批注` : source.description || '源码元素'
    return { text, targetSnapshot: {
      ...snapshot, label, annotation: { label, source }, references: context, sourceNotes: { entries, prefix },
    } }
  }

  if (!timeline) throw new Error('请重新选择批注。')
  const entries = [...timeline.entries]
  if (replacement) {
    if (!('entry' in replacement)) throw new Error('请框选画面区域或选择轨道片段、时间段。')
    const { entry, sourceHash, version, image } = replacement
    if (!sourceHash || sourceHash !== timeline.sourceHash || version === null || version !== snapshot.version ||
        !entry.source?.projectId || !entry.source.visualId || entry.source.revision !== version ||
        entries.some(e => e.source?.projectId !== entry.source.projectId || e.source?.visualId !== entry.source.visualId)) {
      throw new Error('请在原成片或工作稿版本中重新选择。')
    }
    if (entries.some((e, i) => i !== index && timelineNoteKey(e) === timelineNoteKey(entry))) {
      throw new Error('这处已有其他批注。')
    }
    if (entry.capture && !image) throw new Error('没有取得新截图，请重新框选。')
    entries[index] = entry
  } else entries.splice(index, 1)

  // 仅保留仍被引用的截图。允许逐条补回缺图的区域，发送时仍逐项检查。
  const images: Record<string, string> = {}
  for (const entry of entries) {
    if (!entry.capture) continue
    const image = replacement && 'entry' in replacement && entry === replacement.entry
      ? replacement.image : snapshot.noteImages?.[entry.id]
    if (image) images[entry.id] = image
  }
  const ref = entries.at(-1)!
  const box = ref.bbox
  const live = ref.source?.visualId === 'worktree:' + ref.source?.projectId
  return { text, targetSnapshot: {
    ...snapshot, label: ref.label, references: [ref, ...context],
    timelineNotes: { entries, sourceHash: timeline.sourceHash, prefix },
    noteImages: Object.keys(images).length ? images : undefined,
    annotation: ref.capture ? { label: ref.label || '框选区域' } : undefined,
    bbox: box ? [box.x, box.y, box.w, box.h] : null,
    previewImage: images[ref.id] ?? null,
    rangeSpan: ref.capture ? null : { start: ref.timeSeconds, end: ref.endTimeSeconds },
    liveRangeHash: live && !ref.capture && !ref.clipIdentity ? timeline.sourceHash : undefined,
  } }
}
