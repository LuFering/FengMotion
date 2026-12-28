import { useEffect, useMemo, useState } from 'react'
import { studioHttpApi } from '@/api'
import type { AssetOrganization } from '@/api/contracts'
import type { ProjectOption } from '../model/assetTree'
import { legacyOrganization, type LibraryPage } from '../model/assetPaging'

const blank = legacyOrganization([])

/** 范围面板只在展开时计算组织信息。分类数始终代表整库，类型计数只随范围和搜索改变。 */
export function useAssetCollections(open: boolean, projects: ProjectOption[], page: LibraryPage | undefined, version: number) {
  const [attempt, setAttempt] = useState(0)
  const request = useMemo(() => open && page ? { legacy: page.legacy, version, attempt } : null,
    [open, page, version, attempt])
  const [state, setState] = useState<{ request: typeof request; data?: AssetOrganization }>()
  useEffect(() => {
    if (!request) return
    const controller = new AbortController()
    const { signal } = controller
    const read = async () => request.legacy ? legacyOrganization(request.legacy) : studioHttpApi().assets.organization(signal)
    void read().then(data => { if (!signal.aborted) setState({ request, data }) })
      .catch(() => { if (!signal.aborted) setState({ request }) })
    return () => controller.abort()
  }, [request])
  const source = state?.data ?? blank
  const countsState = !request || state?.request !== request ? 'loading' : state.data ? 'ready' : 'unknown'
  const counts = { ...source.counts, folder: (id: string) => source.folders[id] ?? 0 }
  const projectList = projects.map(p => ({ id: p.id, label: p.name, count: source.projects[p.id] ?? 0 }))
  const tagList: [string, number][] = source.tags.map(tag => [tag.name, tag.count])
  const media = page?.mediaCounts ?? { image: 0, video: 0, audio: 0, font: 0, doc: 0 }
  const typeCounts = { ...media, all: Object.values(media).reduce((sum, n) => sum + n, 0) }
  return { counts, countsState, typeCounts, projectList, tagList, retry: () => setAttempt(i => i + 1) } as const
}
