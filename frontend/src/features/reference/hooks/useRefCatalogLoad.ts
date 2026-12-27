import type * as React from 'react'
import { useEffect, useState, useCallback, useEffectEvent } from 'react'
import { listReferenceVideos, listSegments, loadPreferences, listCollections, type LocalSegment, type ServerVideo } from '@/features/reference/services/referenceApiService'
import type { StoredLibrary } from '@/features/reference/model/refLibraryStore'

export interface UseRefCatalogLoadArgs {
  setCatalogError: React.Dispatch<React.SetStateAction<string | null>>
  setCatalogLoading: React.Dispatch<React.SetStateAction<boolean>>
  setCollId: React.Dispatch<React.SetStateAction<string>>
  /** 集合名单只来自服务端；为空时「参考集合」页签不出现 */
  setCollections: React.Dispatch<React.SetStateAction<Array<{ id: string; name: string; note: string; segmentIds: string[] }>>>
  setFilmId: React.Dispatch<React.SetStateAction<string>>
  setSegmentId: React.Dispatch<React.SetStateAction<string>>
  setSegments: React.Dispatch<React.SetStateAction<LocalSegment[]>>
  setStored: React.Dispatch<React.SetStateAction<StoredLibrary>>
  setVideos: React.Dispatch<React.SetStateAction<ServerVideo[]>>
}

export type RefCollectionItem = { id: string; name: string; note: string; segmentIds: string[] }

export function normalizeRefCatalogPayload(
  vs: unknown,
  segs: unknown,
  prefs: { favorites?: unknown; recent?: unknown } | null | undefined,
  colls: unknown,
): {
  videos: ServerVideo[]
  segments: LocalSegment[]
  collections: RefCollectionItem[]
  stored: StoredLibrary
} {
  const safeVs = Array.isArray(vs) ? (vs as ServerVideo[]) : []
  const safeSegs = Array.isArray(segs) ? (segs as LocalSegment[]) : []
  const safeColls: RefCollectionItem[] = Array.isArray(colls)
    ? (colls as Array<{ id: string; name: string; note: string; segmentIds?: unknown }>).map((c) => ({
        ...c,
        segmentIds: Array.isArray(c?.segmentIds) ? [...c.segmentIds] : [],
      }))
    : []
  const safeFavs = Array.isArray(prefs?.favorites) ? (prefs.favorites as string[]) : []
  const safeRecent = Array.isArray(prefs?.recent) ? (prefs.recent as string[]) : []
  return {
    videos: safeVs,
    segments: safeSegs,
    collections: safeColls,
    stored: {
      favorites: safeFavs,
      recent: safeRecent,
      memberships: Object.fromEntries(safeColls.map((c) => [c.id, [...c.segmentIds]])),
    },
  }
}

/** 附属数据单独结算、单独重试，不重置已选的影片、片段和筛选。 */
function useCatalogPart<T>(label: string, read: () => Promise<T>, accept: (value: T) => void) {
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [attempt, setAttempt] = useState(0)
  const commit = useEffectEvent(accept)
  useEffect(() => {
    let alive = true
    void read().then(value => {
      if (!alive) return
      commit(value)
      setState('ready')
    }).catch(() => { if (alive) setState('failed') })
    return () => { alive = false }
  }, [read, attempt])
  return { label, state, retry: () => { setState('loading'); setAttempt(n => n + 1) } }
}

export function useRefCatalogLoad({ setCatalogError, setCatalogLoading, setCollId, setCollections, setFilmId, setSegments, setStored, setVideos }: UseRefCatalogLoadArgs) {
  const [attempt, setAttempt] = useState(0)
  const reload = useCallback(() => { setCatalogLoading(true); setCatalogError(null); setAttempt(n => n + 1) }, [setCatalogLoading, setCatalogError])
  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const vs = await listReferenceVideos()
        if (!alive) return
        const videos = Array.isArray(vs) ? vs : []
        setVideos(videos)
        setFilmId(prev => videos.some(v => v.id === prev) ? prev : videos[0]?.id ?? '')
        setCatalogError(null)
      } catch (error) {
        if (alive) setCatalogError(error instanceof Error && error.message ? error.message : '读取参考片库失败')
      } finally {
        if (alive) setCatalogLoading(false)
      }
    })()
    return () => { alive = false }
  }, [attempt, setCatalogError, setCatalogLoading, setFilmId, setVideos])

  const segments = useCatalogPart('片段', listSegments, list => {
    setSegments(Array.isArray(list) ? list : [])
  })
  const preferences = useCatalogPart('收藏和最近浏览', loadPreferences, prefs => {
    const { favorites, recent } = normalizeRefCatalogPayload(null, null, prefs, null).stored
    setStored(prev => ({ ...prev, favorites, recent }))
  })
  const collections = useCatalogPart('参考集合', listCollections, list => {
    const { collections, stored } = normalizeRefCatalogPayload(null, null, null, list)
    setCollections(collections)
    setStored(prev => ({ ...prev, memberships: stored.memberships }))
    setCollId(prev => collections.some(c => c.id === prev) ? prev : collections[0]?.id ?? '')
  })
  const parts = [segments, preferences, collections]
  const failed = parts.filter(p => p.state === 'failed')
  return {
    reload, segmentsReady: segments.state === 'ready', preferencesReady: preferences.state === 'ready',
    pending: parts.filter(p => p.state === 'loading').map(p => p.label).join('、'),
    warning: failed.map(p => p.label).join('、'),
    retry: () => failed.forEach(p => p.retry()),
  }
}
