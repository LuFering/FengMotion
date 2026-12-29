import type { MyAsset } from './myAssets'

/** 读取本页已有字段。授权、审核、标签互相独立，收藏标记不当作内容标签。 */
export function assetReview(items: MyAsset[]) {
  const hashes = new Map<string, number>()
  for (const { contentHash } of items) {
    if (contentHash?.trim()) hashes.set(contentHash, (hashes.get(contentHash) ?? 0) + 1)
  }
  return [
    { reason: '内容指纹重复', matches: items.filter(item => item.contentHash && (hashes.get(item.contentHash) ?? 0) > 1) },
    { reason: '授权未知', matches: items.filter(item => item.licenseStatus === 'unknown') },
    { reason: '限制使用', matches: items.filter(item => item.licenseStatus === 'restricted') },
    { reason: '需署名', matches: items.filter(item => item.licenseStatus === 'attribution_required') },
    { reason: '待审核或需复核', matches: items.filter(item => ['pending', 'needs_review'].includes(item.reviewStatus)) },
    { reason: '审核未通过', matches: items.filter(item => item.reviewStatus === 'rejected') },
    { reason: '没有标签', matches: items.filter(item => !item.tags.some(tag => tag.trim() && tag !== '★')) },
  ].filter(group => group.matches.length > 0)
}

/** 本次只收窄可见选择，不能把翻页前的选择静默清空。 */
export function selectReviewed(visible: MyAsset[], selected: Set<string>, matches: MyAsset[]) {
  const next = new Set(selected)
  for (const item of visible) next.delete(item.id)
  for (const item of matches) next.add(item.id)
  return next
}
