import { clearDraftImages, deleteDraftImages, readDraftImages, writeDraftImages } from './draftImageDb'
import type { TargetSnapshot } from './draftTypes'
import { draftKey, getSessionDraft, setSessionDraft } from './draftStore'

const INLINE_LIMIT = 8192
/** 一行记录里留给目标截图（previewImage）的键：批注图按批注 id 存，截图不与它们混在一起。 */
const PREVIEW_KEY = '__preview__'
type Images = NonNullable<TargetSnapshot['noteImages']>
type Slot = { token: string; binding: string; images?: Images; pending?: Promise<void> }
const slots = new Map<string, Slot>()
/** 正在读取的截图记录：换会话键迁移草稿前要等它完成，避免把还没回填的图当成没有。 */
const inflight = new Map<string, Promise<void>>()
/** 已确认在图片库里没有记录的草稿键：不必每次写文字都去删一遍。 */
const cleanedKeys = new Set<string>()

function hasImageDb() {
  try {
    return !!globalThis.indexedDB
  } catch {
    // 禁用站点存储时，读取 indexedDB 属性本身也可能抛出 SecurityError。
    return false
  }
}

/** 只绑定截图所依赖的数据。编辑文字、素材、发送意图不会导致整组图片重复写盘。 */
function bindingFor(key: string, snapshot: TargetSnapshot | null) {
  const notes = snapshot?.timelineNotes
  if (!snapshot || !notes?.sourceHash || !Array.isArray(notes.entries) || notes.entries.length > 8) return
  const regions = notes.entries.filter(entry => entry?.capture?.kind === 'region')
  if (!regions.length) return
  return JSON.stringify([key, snapshot.version, notes.sourceHash, regions.map(entry => [
    entry.id, entry.source?.projectId, entry.source?.visualId, entry.source?.revision,
    entry.timeSeconds, entry.bbox, entry.capture,
  ])])
}

/** 单帧目标或主批注不是截图时，previewImage 是唯一一张图：同样只绑定目标身份，不随文字重写。
    只依赖会被持久化的字段 —— 读回时截图本身还不存在，绑定仍要算得一致。 */
function previewBindingFor(key: string, snapshot: TargetSnapshot | null) {
  if (!snapshot) return
  const target = Array.isArray(snapshot.references)
    ? snapshot.references.find((ref) => ref?.role === 'target')?.id
    : undefined
  return JSON.stringify([key, snapshot.version, snapshot.versionSeries ?? null, snapshot.scope,
    snapshot.timelineNotes?.sourceHash ?? snapshot.liveFrame ?? null, snapshot.label ?? null, snapshot.bbox ?? null, target ?? null])
}

/** 超出内联上限、必须单独保存的截图；小截图仍随文字一起存。 */
function externalPreview(snapshot: TargetSnapshot | null) {
  const preview = snapshot?.previewImage
  return typeof preview === 'string' && preview.length > INLINE_LIMIT && /^data:image\/(jpeg|png);base64,/.test(preview)
    ? preview
    : undefined
}

function regionImages(snapshot: TargetSnapshot, images: Images) {
  const result: Images = {}
  for (const entry of snapshot.timelineNotes!.entries) {
    if (entry?.capture?.kind !== 'region') continue
    const image = images[entry.id]
    if (typeof image === 'string' && /^data:image\/(jpeg|png);base64,/.test(image)) result[entry.id] = image
  }
  return result
}

function sameImages(a: Images | undefined, b: Images | undefined) {
  const left = a ?? {}, right = b ?? {}
  const keys = Object.keys(left)
  return keys.length === Object.keys(right).length && keys.every((key) => left[key] === right[key])
}

/** 草稿键 → 草稿身份。会话 id 不含冒号，项目名可以含（与草稿库的键规则一致），再按同一规则反算一次确认。 */
function draftIdentity(key: string): { projectId: string; sessionId: string | null } | null {
  const i = key.lastIndexOf(':')
  if (i <= 0 || i === key.length - 1) return null
  const projectId = key.slice(0, i)
  const session = key.slice(i + 1)
  const sessionId = session === '__draft__' ? null : session
  return draftKey(projectId, sessionId) === key ? { projectId, sessionId } : null
}

/** 目标已不再需要外存图片：把这一键在图片库里的旧记录删掉（每个键只排一次删除，写入新记录后重新计数）。 */
function scheduleClean(key: string) {
  /* 先清掉内存槽位：防止目标被清空后再次选回同一帧时误命旧槽位、跳过写盘 */
  slots.delete(key)
  if (cleanedKeys.has(key) || !hasImageDb()) return
  cleanedKeys.add(key)
  void deleteDraftImages(key).catch(() => cleanedKeys.delete(key))
}

export function isRestoringDraftImages(key: string) {
  return slots.has(key) && !slots.get(key)?.images
}

/** 等这一键正在进行的截图读取结束；没有读取时立即完成。 */
export function whenDraftImagesRestored(key: string): Promise<void> {
  return inflight.get(key) ?? Promise.resolve()
}

export function forgetDraftImages(key: string) {
  slots.delete(key)
  cleanedKeys.delete(key)
  if (hasImageDb()) {
    void deleteDraftImages(key).catch(() => console.warn('[DraftStore] 无法清理本机批注截图'))
  }
}

export async function forgetCachedDraftImages(matches?: (key: string) => boolean) {
  if (matches) {
    for (const key of slots.keys()) if (matches(key)) slots.delete(key)
  } else slots.clear()
  // 项目级清理必须报告权限错误，不能把不可读的图片库当作已清空。
  let available = false
  try { available = !!globalThis.indexedDB } catch { throw new Error('无法访问本机批注截图数据库') }
  if (matches && !available) throw new Error('无法访问本机批注截图数据库')
  if (available) await clearDraftImages(matches)
}

/** localStorage 先落文字和随机标记。它写入成功后才能替换同一会话的旧图。 */
export function prepareDraftImages(key: string, snapshot: TargetSnapshot | null) {
  const images = snapshot?.noteImages
  const db = hasImageDb() && !!globalThis.crypto?.randomUUID
  const inline = images && Object.values(images).reduce((sum, image) => sum + image.length, 0) <= INLINE_LIMIT
    ? images : undefined
  const regionBinding = bindingFor(key, snapshot)
  /* 区域批注的大图只能外存；没有图片库时只能不保存，刷新后需重新框选。 */
  const regionExternal = Boolean(regionBinding && images && !inline && db)
  const regions = regionExternal && snapshot && images ? regionImages(snapshot, images) : undefined
  /* 截图若能从批注图里原样取回就不重复保存（记录里只有批注图）；其余大截图单独占一个键。 */
  const preview = externalPreview(snapshot)
  const previewExternal = Boolean(db && preview && !(regions && Object.values(regions).includes(preview)))
  if (!regionExternal && !previewExternal) {
    /* 截图还在从图片库读回时，内存快照里暂时没有它：只要当前目标身份与读回中的槽位一致，
       就必须保留既有 token 且不删库记录，否则改字落盘会抹掉 imageToken 导致刷新丢图。
       若用户已清空或换了别的目标，则作废旧槽位并正常清理图片库。 */
    const restoring = slots.get(key)
    const currentBinding = regionBinding ?? previewBindingFor(key, snapshot)
    const pendingRestore = Boolean(restoring && !restoring.images && currentBinding && restoring.binding === currentBinding)
    if (restoring && !restoring.images && !pendingRestore) slots.delete(key)
    return {
      token: pendingRestore ? restoring!.token : undefined,
      inline,
      commit: db && !pendingRestore ? () => scheduleClean(key) : undefined,
    }
  }

  const binding = regionExternal ? regionBinding! : previewBindingFor(key, snapshot)!
  const record: Images = { ...(regions ?? {}), ...(previewExternal ? { [PREVIEW_KEY]: preview } : {}) }
  const current = slots.get(key)
  if (current && current.binding === binding && sameImages(current.images, record)) {
    return { token: current.token, inline: undefined }
  }
  // 目标已经换掉。即使稍后 localStorage 写满，旧读取也不能填进新的内存草稿。
  if (current && !current.images) slots.delete(key)
  const slot: Slot = { token: crypto.randomUUID(), binding, images: record }
  return {
    token: slot.token,
    commit() {
      slots.set(key, slot)
      // 新记录入队后，这一键不再是「已清理」状态，之后目标再变化时会重新安排删除。
      cleanedKeys.delete(key)
      void writeDraftImages(key, { token: slot.token + binding, images: record }).catch(() => {
        if (slots.get(key) === slot) forgetDraftImages(key)
        console.warn('[DraftStore] 批注截图未能写入本机，重新加载后需重新框选')
      })
    },
  }
}

/** 读回只补图。清空、重选、同一位置重新截帧均会作废旧读取，不能覆盖新选择。 */
export async function restoreDraftImages(
  key: string, snapshot: TargetSnapshot, token: string, apply: (images: Images) => void,
) {
  const images = snapshot.noteImages
  /* 与写入时同一判定：批注图缺失（读回时还没填回来）或超出内联上限即为外存。 */
  const inline = Boolean(images && Object.values(images).reduce((sum, image) => sum + image.length, 0) <= INLINE_LIMIT)
  const regionBinding = bindingFor(key, snapshot)
  const regionExternal = Boolean(regionBinding && !inline)
  const binding = regionExternal ? regionBinding : previewBindingFor(key, snapshot)
  if (!binding || !hasImageDb()) return
  const previewBinding = regionExternal ? undefined : binding
  const slot: Slot = { token, binding }
  slots.set(key, slot)
  const run = async () => {
    try {
      const record = await readDraftImages(key)
      if (slots.get(key) !== slot || record?.token !== token + binding || !record.images) return
      const regions = regionExternal ? regionImages(snapshot, record.images) : undefined
      const identity = draftIdentity(key)
      const live = identity ? getSessionDraft(identity.projectId, identity.sessionId).targetSnapshot : snapshot
      if (regions && Object.keys(regions).length) {
        /* 读取期间目标已被改选（来源或位置变了）：旧批注图不能贴到新位置上。 */
        if (bindingFor(key, live) !== regionBinding) return
        slot.images = regions
        apply(regions)
      }
      const preview = record.images[PREVIEW_KEY]
      if (typeof preview === 'string' && previewBinding) {
        slot.images = { ...(slot.images ?? {}), [PREVIEW_KEY]: preview }
        /* 截图不是批注图，草稿库的补图回调取不到它：这里按目标身份核对后直接写回草稿。
           读取期间目标已被替换（身份对不上）时放弃，不把旧截图贴到新目标上。 */
        const target = live
        if (identity && target
          && previewBindingFor(key, target) === previewBinding
          && target.previewImage !== preview) {
          setSessionDraft(identity.projectId, identity.sessionId, {
            targetSnapshot: { ...target, previewImage: preview },
          })
        }
      }
    } catch {
      console.warn('[DraftStore] 批注截图读取失败，已保留文字与目标')
    } finally {
      if (slot.pending && inflight.get(key) === slot.pending) inflight.delete(key)
      if (!slot.images && slots.get(key) === slot) slots.delete(key)
    }
  }
  slot.pending = run()
  inflight.set(key, slot.pending)
  return slot.pending
}
