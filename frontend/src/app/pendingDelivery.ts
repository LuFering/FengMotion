import type { DeliverableAsset } from '@/features/assets/hooks/usePendingAssets'
import type { DraftAttachment } from '@/features/chat/model/draft/draftTypes'

/** 整批投递原子化：超过输入框上限时保留整个清单，不静默丢弃后面的资源。 */
export function mergePendingDelivery(existing: DraftAttachment[], incoming: DeliverableAsset[]):
  { ok: true; attachments: DraftAttachment[]; added: number } | { ok: false; reason: string } {
  const seen = new Set(existing.map((item) => item.assetId).filter(Boolean))
  const additions: DraftAttachment[] = []
  for (const item of incoming) {
    if (seen.has(item.assetId)) continue
    seen.add(item.assetId)
    additions.push({ ...item, size: 0, source: item.source ?? 'asset' })
  }
  if (existing.length + additions.length > 6) {
    return { ok: false, reason: `输入框已有 ${existing.length} 个附件，最多容纳 6 个。请减少本次选择，清单已保留。` }
  }
  return { ok: true, attachments: [...existing, ...additions], added: additions.length }
}
