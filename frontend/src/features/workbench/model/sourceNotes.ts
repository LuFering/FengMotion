import type { SessionDraft, TargetSnapshot } from '@/features/chat/model/draft/draftTypes'
import type { AnnotationSource } from './annotation'
import { appendNumberedNote, initialNotePrefix, MAX_NOTE_ENTRIES } from './timelineNotes'

type SourceNotes = NonNullable<TargetSnapshot['sourceNotes']>

/** 从 `file:line:column`（或 `file:line`）定位串提取源码文件路径，用于核对同文件指纹一致。 */
function sourceFileOf(src: string): string | null {
  const match = /^(.+):\d+:\d+$/.exec(src) ?? /^([^:]+):\d+$/.exec(src)
  return match ? match[1] : null
}

/** 仅保留源码定位字段，绝不把 JSX 源码文本持久化进草稿。 */
export function sourceLocationOnly(source: AnnotationSource): AnnotationSource {
  return {
    projectId: source.projectId,
    baseVersion: source.baseVersion,
    sourceHash: source.sourceHash,
    src: source.src,
    fileHash: source.fileHash,
    description: typeof source.description === 'string' ? source.description : '',
  }
}

export function hasValidSourceLocation(source: AnnotationSource | null | undefined): source is AnnotationSource {
  return Boolean(
    source &&
    typeof source.projectId === 'string' && source.projectId.trim() &&
    Number.isSafeInteger(source.baseVersion) && source.baseVersion >= 0 &&
    typeof source.sourceHash === 'string' && source.sourceHash.trim() &&
    typeof source.src === 'string' && source.src.trim() &&
    typeof source.fileHash === 'string' && source.fileHash.trim(),
  )
}

/**
 * 准备精确源码元素的多条批注草稿。
 *
 * 首条无正文时返回 `undefined`；首条只记录原草稿前缀与定位信息，不改写主输入框正文。
 * 追加时限定同一项目、同一版本和同一工作稿 sourceHash，拒绝重复 src、同一文件的文件指纹不一致、
 * 空要求及超过 8 条批注，并复用编号与解析校验。
 */
export function prepareSourceNotes(
  draft: Pick<SessionDraft, 'text' | 'targetSnapshot'>,
  source: AnnotationSource,
  instruction: string,
  append = false,
): { snapshot: SourceNotes; text?: string } | undefined {
  const { text, targetSnapshot } = draft
  if (!append) {
    if (!instruction.trim() || !hasValidSourceLocation(source)) return
    return {
      snapshot: {
        entries: [sourceLocationOnly(source)],
        prefix: initialNotePrefix(text),
      },
    }
  }

  if (!instruction.trim()) throw new Error('请填写批注的修改要求。')

  const previous = targetSnapshot?.sourceNotes
  const first = previous?.entries[0]
  if (!targetSnapshot || !previous || !first || !hasValidSourceLocation(source) ||
      !previous.entries.every(entry =>
        hasValidSourceLocation(entry) &&
        entry.projectId === source.projectId &&
        entry.baseVersion === source.baseVersion &&
        entry.sourceHash === source.sourceHash,
      ) ||
      (targetSnapshot.version !== undefined && targetSnapshot.version !== source.baseVersion)) {
    throw new Error('请在同一项目、同一版本的工作稿中追加批注。')
  }

  if (previous.entries.length >= MAX_NOTE_ENTRIES) {
    throw new Error(`每次最多提交 ${MAX_NOTE_ENTRIES} 处批注。`)
  }

  const nextEntry = sourceLocationOnly(source)
  const sanitizedPrevious = previous.entries.map(sourceLocationOnly)
  if (sanitizedPrevious.some(entry => entry.src === nextEntry.src)) {
    throw new Error('这个元素已有批注，请在主输入框中直接修改。')
  }

  checkSourceFiles([...sanitizedPrevious, nextEntry])

  const nextText = appendNumberedNote(text, sanitizedPrevious.length, previous.prefix, instruction)
  return {
    snapshot: { entries: [...sanitizedPrevious, nextEntry] },
    text: nextText,
  }
}

export function checkSourceFiles(entries: AnnotationSource[]) {
  const fileHashes = new Map<string, string>()
  for (const entry of entries) {
    const file = sourceFileOf(entry.src)
    if (!file) continue
    const known = fileHashes.get(file)
    if (known && known !== entry.fileHash) {
      throw new Error('同一源码文件已变化，请重新点选元素。')
    }
    fileHashes.set(file, entry.fileHash)
  }
}
