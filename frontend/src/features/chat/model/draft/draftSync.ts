import type { SessionDraft } from './draftTypes'

/**
 * 草稿与附件的「归属对齐」规则（纯函数，供 useSessionDraft 与对话输入框共用，可单测）。
 *
 * <p>切换会话时，草稿键在渲染期就已经是新会话的，而 React 状态里的草稿、附件
 * 还停在上一会话，要等 effect 才更新。只看「键变了」就拿状态里的值去恢复或回写，
 * 会把上一会话的内容灌进新会话，再把新会话的空值写回旧会话。
 * 这里只有一条规则：<strong>值必须带着它所属的键</strong>，读和写都按值自己的键来。</p>
 */

/** 带归属键的草稿。 */
export interface KeyedDraft {
  key: string
  draft: SessionDraft
}

/** 键对得上就用持有的草稿；对不上（键先变、草稿还没到）就按新键当场同步读取。 */
export function draftForKey(held: KeyedDraft, key: string, read: () => SessionDraft): SessionDraft {
  return held.key === key ? held.draft : read()
}

/** 附件列表连同它所属的草稿身份。回写时只写回这里记录的那份草稿。 */
export interface AttachmentBox<T> {
  key: string
  projectId?: string | null
  sessionId?: string | null
  list: T[]
}

export type AttachmentTarget = Omit<AttachmentBox<never>, 'list'>

const GLOBAL_PROJECT = '__global__'
const DRAFT_SESSION = '__draft__'

function splitDraftKey(key: string): { project: string; session: string } | null {
  const i = key.lastIndexOf(':')
  if (i <= 0 || i === key.length - 1) return null
  return { project: key.slice(0, i), session: key.slice(i + 1) }
}

/**
 * 同一会话的项目刚解析出来（`__global__:s` → `p:s`）：不是换会话，
 * 只是同一份草稿换上了正式的键（会话列表加载完成前 projectId 为空）。
 */
export function isProjectResolution(from: string, to: string): boolean {
  const a = splitDraftKey(from)
  const b = splitDraftKey(to)
  if (!a || !b) return false
  return a.project === GLOBAL_PROJECT && b.project !== GLOBAL_PROJECT
    && a.session === b.session && a.session !== DRAFT_SESSION
}

/** 附件的归属方是否就是当前这份草稿。 */
export function sameAttachmentOwner(owner: string, current: string): boolean {
  return owner === current || isProjectResolution(owner, current)
}

/**
 * 当前草稿键变化后，附件该显示什么。
 *
 * <p>同键（含 StrictMode 重挂载重跑）原样保留，不用存储覆盖 —— 首页交接进来的附件
 * 是一次性的，冲掉就补不回来。换了键就按新键从存储同步读取，绝不沿用上一会话的列表；
 * 唯一例外是「项目刚解析出来」，同一会话的附件跟到正式键上（存储里那份为空时）。</p>
 */
export function resolveAttachmentBox<T>(
  held: AttachmentBox<T>,
  target: AttachmentTarget,
  readStored: () => T[],
): AttachmentBox<T> {
  if (held.key === target.key) return held
  const stored = readStored()
  if (stored.length === 0 && held.list.length > 0 && isProjectResolution(held.key, target.key)) {
    return { ...target, list: held.list }
  }
  return { ...target, list: stored }
}

export type ListUpdate<T> = T[] | ((prev: T[]) => T[])

/** 与 React setState 相同的「值或更新函数」写法。 */
export function applyListUpdate<T>(update: ListUpdate<T>, prev: T[]): T[] {
  return typeof update === 'function' ? update(prev) : update
}
