import type * as React from 'react'
import { useEffect, useState, useCallback } from 'react'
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

/** 进入参考片库时从服务端载入目录数据并设定默认选中项，同时维护加载中与读取失败状态。 */
export function useRefCatalogLoad({ setCatalogError, setCatalogLoading, setCollId, setCollections, setFilmId, setSegmentId, setSegments, setStored, setVideos }: UseRefCatalogLoadArgs) {
  const [attempt, setAttempt] = useState(0)
  const reload = useCallback(() => { setCatalogLoading(true); setCatalogError(null); setAttempt(n => n + 1) }, [setCatalogLoading, setCatalogError])
  /* 首次加载：视频、片段、偏好、集合全部从服务端读。
     旧版收藏与最近浏览在 localStorage 里，这里不再迁移 —— 参考片片段是
     服务端生成的 ID，旧演示片段的 ID 在新库里不存在，硬迁移只会产生一堆
     「收藏了但查不到」的孤儿记录。 */
  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const [vs, segs, prefs, colls] = await Promise.all([
          listReferenceVideos(),
          listSegments(),
          loadPreferences(),
          listCollections(),
        ])
        if (!alive) return
        const { videos: safeVs, segments: safeSegs, collections: safeColls, stored } = normalizeRefCatalogPayload(vs, segs, prefs, colls)
        setVideos(safeVs)
        setSegments(safeSegs)
        setCollections(safeColls)
        setStored(stored)
        // 默认选中第一条视频与它的第一个片段
        const firstVideo = safeVs[0]
        if (firstVideo) {
          setFilmId(firstVideo.id)
          const firstSeg = safeSegs.find((sg) => sg.videoId === firstVideo.id)
          if (firstSeg) setSegmentId(firstSeg.id)
        }
        if (safeColls[0]) setCollId(safeColls[0].id)
        setCatalogError(null)
      } catch (error) {
        if (!alive) return
        // 重试/刷新失败时保留已加载的目录数据，仅上报错误，不清空旧列表
        setCatalogError(error instanceof Error && error.message ? error.message : '读取参考片库失败')
      } finally {
        if (alive) setCatalogLoading(false)
      }
    })()
    return () => {
      alive = false
    }
  }, [attempt, setCatalogError, setCatalogLoading, setCollId, setCollections, setFilmId, setSegmentId, setSegments, setStored, setVideos])
  return { reload }
}
