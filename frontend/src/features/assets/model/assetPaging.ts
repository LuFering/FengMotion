import type { AssetLibraryQuery, AssetOrganization } from '@/api/contracts'
import type { MyAsset } from './myAssets'

export const LIBRARY_PAGE_SIZE = 80
export interface LibraryPage {
  items: MyAsset[]
  page: number
  total: number
  libraryTotal: number
  mediaCounts: Record<MyAsset['mediaType'], number>
  /** 只在连接不支持按页浏览的旧服务时维护。 */
  legacy?: MyAsset[]
}

const natural = new Intl.Collator('zh-CN', { numeric: true })

/** 兼容老版本，只在服务没有返回按页信息时本地复用原筛选语义。 */
export function legacyPage(assets: MyAsset[], query: AssetLibraryQuery): LibraryPage {
  const { scope: node, term: search, type: typeFilter, order: sortKey } = query
  const q = search.trim().toLowerCase()
  let list = assets.filter((a) => {
    if (node === 'favorites') return a.tags.includes('★')
    if (node === 'recent') return (a.lastUsedAt ?? 0) > 0
    if (node === 'unassigned') return !a.projectId
    if (node === 'imported') return a.sourceType === 'imported'
    if (node === 'generated') return a.sourceType === 'generated'
    if (node === 'builtin') return a.sourceType === 'builtin'
    if (node === 'review:pending') return a.reviewStatus === 'pending'
    if (node === 'review:needs_review') return a.reviewStatus === 'needs_review'
    if (node === 'license:unknown') return a.licenseStatus === 'unknown'
    if (node === 'license:restricted') return a.licenseStatus === 'restricted'
    if (node === 'refs:none') return a.refs.length === 0
    // 按归属项目 ID，不按名称匹配：项目改名后仍对得上
    if (node.startsWith('proj:')) return a.projectId === node.slice(5)
    if (node.startsWith('type:')) return a.mediaType === node.slice(5)
    if (node.startsWith('folder:')) return a.folderId === node.slice(7)
    if (node.startsWith('tag:')) return a.tags.includes(node.slice(4))
    return true
  })
  if (q) {
    list = list.filter((a) =>
      a.name.toLowerCase().includes(q) ||
      a.tags.some((t) => t.toLowerCase().includes(q)) ||
      (a.licenseDetails ?? '').toLowerCase().includes(q))
  }
  const scoped = list
  const mediaCounts = { image: 0, video: 0, audio: 0, font: 0, doc: 0 }
  for (const item of scoped) mediaCounts[item.mediaType]++
  const filtered = typeFilter === 'all' ? scoped : scoped.filter(a => a.mediaType === typeFilter)
  const sorted = filtered.sort((a, b) => {
    switch (sortKey) {
      case 'name': return natural.compare(a.name, b.name)
      case 'size': return b.sizeBytes - a.sizeBytes
      case 'duration': return (b.duration ?? 0) - (a.duration ?? 0)
      case 'used': return (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0)
      default: return b.createdAt - a.createdAt
    }
  })
  const total = filtered.length
  const page = Math.min(query.page, Math.max(1, Math.ceil(total / LIBRARY_PAGE_SIZE)))
  return { items: sorted.slice((page - 1) * LIBRARY_PAGE_SIZE, page * LIBRARY_PAGE_SIZE), total,
    page, libraryTotal: assets.length, mediaCounts, legacy: assets }
}

export function legacyOrganization(assets: MyAsset[]): AssetOrganization {
  const counts = {
    all: assets.length,
    favorites: assets.filter((a) => a.tags.includes('★')).length,
    recent: assets.filter((a) => (a.lastUsedAt ?? 0) > 0).length,
    imported: assets.filter((a) => a.sourceType === 'imported').length,
    generated: assets.filter((a) => a.sourceType === 'generated').length,
    builtin: assets.filter((a) => a.sourceType === 'builtin').length,
    unassigned: assets.filter((a) => !a.projectId).length,
    pending: assets.filter((a) => a.reviewStatus === 'pending').length,
    needsReview: assets.filter((a) => a.reviewStatus === 'needs_review').length,
    licenseUnknown: assets.filter((a) => a.licenseStatus === 'unknown').length,
    restricted: assets.filter((a) => a.licenseStatus === 'restricted').length,
    refsNone: assets.filter((a) => a.refs.length === 0).length,
    totalBytes: assets.reduce((s, a) => s + a.sizeBytes, 0),
  }
  const folders = new Map<string, number>()
  const projects = new Map<string, number>()
  const tags = new Map<string, number>()
  for (const item of assets) {
    if (item.folderId) folders.set(item.folderId, (folders.get(item.folderId) ?? 0) + 1)
    if (item.projectId) projects.set(item.projectId, (projects.get(item.projectId) ?? 0) + 1)
    for (const tag of new Set(item.tags)) if (tag !== '★') tags.set(tag, (tags.get(tag) ?? 0) + 1)
  }
  return { counts, folders: Object.fromEntries(folders), projects: Object.fromEntries(projects),
    tags: [...tags].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([name, count]) => ({ name, count })) }
}
