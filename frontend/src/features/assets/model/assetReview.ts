import type { MyAsset } from './myAssets'

/** 读取本页已有字段。授权、审核、标签互相独立，收藏标记不当作内容标签。 */
export function assetReview(items: MyAsset[]) {
  const hashes = new Map<string, MyAsset[]>()
  for (const item of items) {
    const hash = item.contentHash
    if (!hash?.trim()) continue
    const matches = hashes.get(hash)
    if (matches) matches.push(item)
    else hashes.set(hash, [item])
  }
  const duplicates = [...hashes.values()].filter(matches => matches.length > 1)
  return [
    ...duplicates.map((matches, i) => ({ reason: duplicates.length > 1 ? '内容指纹重复 · 第 ' + (i + 1) + ' 组' : '内容指纹重复', matches })),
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
