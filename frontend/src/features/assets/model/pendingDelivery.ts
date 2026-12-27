import type { MyAsset } from './myAssets'
import type { PendingAsset, DeliverableAsset } from '../hooks/usePendingAssets'

/**
 * 待发送条目 → 投递条目。
 *
 * 三种来源的字段差异很大，必须分开构造：
 *   - 素材：有 assetId 与媒体类型；
 *   - 参考片段：没有文件，但带视频、时间范围与想借鉴的内容；
 *   - 特效：没有文件，但带技法 ID 与版本。
 */
export type RefDeliverable = DeliverableAsset & { refAvoid?: string }

export function toDeliverable(r: Resolved): RefDeliverable {
  if (r.kind === 'ref' && r.ref) {
    /* 「不要借鉴」的内容（选段时填写）随条目带过去；条目卡上没有这个字段时容忍缺省。 */
    const refAvoid = (r as { refAvoid?: string }).refAvoid ?? (r.ref as { avoid?: string }).avoid
    return {
      assetId: r.assetId,
      name: r.ref.title,
      kind: 'video',
      purpose: r.purpose,
      note: r.note,
      source: 'ref',
      refVideoId: r.ref.videoId,
      refStart: r.ref.start,
      refEnd: r.ref.end,
      refWants: r.ref.brief,
      ...(refAvoid ? { refAvoid } : {}),
    }
  }
  if (r.kind === 'fx' && r.fx) {
    return {
      assetId: r.assetId,
      name: r.fx.name,
      kind: 'technique',
      purpose: r.purpose,
      note: r.note,
      source: 'fx',
      fxId: r.fx.fxId,
      // PendingFxCard 目前没有 version 字段（契约有，前端未带），
      // 不编一个版本号出来 —— 留空表示「版本未记录」。
      fxVersion: undefined,
    }
  }
  // 素材：此时 r.asset 一定存在（不可用项在选择前已过滤）。
  return {
    assetId: r.assetId,
    name: r.asset?.name ?? r.assetId,
    kind: r.asset?.mediaType === 'image' ? 'image'
      : r.asset?.mediaType === 'video' ? 'video' : 'file',
    purpose: r.purpose,
    note: r.note,
    source: 'asset',
  }
}

/** 抽屉里一条素材需要的展示信息：从素材服务按 ID 重新解析，
 *  不缓存 blob: URL（刷新后失效），只在本次会话里留着给缩略图用。 */
export interface Resolved extends PendingAsset {
  asset: MyAsset | null
  thumb: string | null
  missing: boolean
  blocked?: string | null
}

/** 秒 → "00:12 – 00:19"；参考片段靠它表达"带过去的是哪一段" */
export function fmtRange(startSec: number, endSec: number): string {
  const f = (t: number) => {
    const ms = Math.round(t * 1000)
    const minutes = Math.floor(ms / 60000)
    const seconds = Math.floor(ms % 60000 / 1000)
    const fraction = String(ms % 1000).padStart(3, '0').replace(/0+$/, '')
    return String(minutes).padStart(2, '0') + ':' + String(seconds).padStart(2, '0') + (fraction ? '.' + fraction : '')
  }
  return `${f(startSec)} – ${f(endSec)}`
}

/** 抽屉关闭时归还焦点：目标已断开或位于 inert 区域时不抢焦点。 */
export function restorePendingFocus(target: HTMLElement | null): boolean {
  if (!target || !target.isConnected) return false
  if (typeof target.closest === 'function' && target.closest('[inert]')) return false
  target.focus()
  return true
}

/** 仅投递到会话草稿时有附件上限。工作台直接引用不计入上传附件。 */
export interface PendingCapacity {
  limit: number
  existing: (string | undefined)[]
}

export interface PendingDestination {
  project: string
  session?: string
  /** 工作台中直接添加引用，无需经由会话草稿。 */
  draft?: PendingCapacity & { onOpen: () => void }
}

export function pendingBatch(resolved: Resolved[], selected: Set<string> | null, capacity?: PendingCapacity) {
  const available = resolved.filter((entry) => !entry.missing && !entry.blocked)
  const chosen = selected ? available.filter((item) => selected.has(item.assetId)) : available
  if (!capacity) return { available, chosen, fitting: available, overLimit: false, free: null, newCount: chosen.length }
  const seen = new Set(capacity.existing)
  const free = Math.max(0, capacity.limit - capacity.existing.length)
  const newCount = chosen.filter((entry) => !seen.has(entry.assetId)).length
  let remaining = free
  // 超量时只缩减当前勾选，避免把用户明确取消的素材重新选回来。
  const overLimit = newCount > free
  const fitting = (overLimit ? chosen : available).filter((entry) => {
    if (seen.has(entry.assetId)) return true
    if (!remaining) return false
    remaining--
    return true
  })
  return { available, chosen, fitting, overLimit, free, newCount }
}
