import { useLayoutEffect, useMemo, useState } from 'react'
import type { AssetLibraryQuery } from '@/api/contracts'
import type { NodeId } from '../model/assetTree'
import type { SortKey } from '../model/assetDisplay'
import type { MediaType } from '../model/myAssets'

interface Navigation {
  node: NodeId
  typeFilter: MediaType | 'all'
  search: string
  sortKey: SortKey
  viewMode: 'grid' | 'list'
  pages: [string, number][]
}

function initialNavigation(key: string, projectId: string | null): Navigation {
  const defaults: Navigation = { node: projectId ? ('proj:' + projectId) as NodeId : 'all',
    typeFilter: 'all', search: '', sortKey: 'recent', viewMode: 'grid', pages: [] }
  try {
    const state = JSON.parse(sessionStorage.getItem(key) ?? 'null') as Navigation | null
    if (!state || typeof state.search !== 'string' || typeof state.node !== 'string' ||
        !/^(all|favorites|recent|unassigned|imported|generated|builtin|review:pending|review:needs_review|license:unknown|license:restricted|refs:none|(tag|type|proj|folder):.+)$/.test(state.node) ||
        !['grid', 'list'].includes(state.viewMode) || !['recent', 'name', 'size', 'used', 'duration'].includes(state.sortKey) ||
        !['all', 'image', 'audio', 'doc', 'font', 'video'].includes(state.typeFilter)) return defaults
    const pages = state.pages.filter(([id, page]) => typeof id === 'string' && Number.isSafeInteger(page) && page > 0 && page <= 2147483647)
    return { ...state, pages: pages.slice(-16) }
  } catch { return defaults }
}

/** 每个入口单独记住列表，关闭窗口即丢弃。不把筛选词、项目 ID 写入偏好同步。 */
export function useAssetNavigation(projectId: string | null) {
  const key = 'fm:assets:browse:1:' + JSON.stringify(projectId)
  const [initial] = useState(() => initialNavigation(key, projectId))
  const [node, setNode] = useState(initial.node)
  const [typeFilter, setTypeFilter] = useState(initial.typeFilter)
  const [search, setSearch] = useState(initial.search)
  const [sortKey, setSortKey] = useState(initial.sortKey)
  const [viewMode, setViewMode] = useState(initial.viewMode)
  const [pages, setPages] = useState(initial.pages)
  const term = search.trim()
  const filterKey = JSON.stringify([node, term, sortKey, typeFilter])
  const page = pages.find(([id]) => id === filterKey)?.[1] ?? 1
  const goToPage = (number: number) => {
    setPages(previous => [...previous.filter(([id]) => id !== filterKey).slice(-15), [filterKey, number]])
  }
  const query = useMemo<AssetLibraryQuery>(() => ({ scope: node, term, type: typeFilter, order: sortKey, page }),
    [node, term, typeFilter, sortKey, page])
  useLayoutEffect(() => {
    try { sessionStorage.setItem(key, JSON.stringify({ node, typeFilter, search, sortKey, viewMode, pages })) }
    catch { /* 禁止存储时，仍可在当前视图浏览。 */ }
  }, [key, node, typeFilter, search, sortKey, viewMode, pages])
  return { node, setNode, typeFilter, setTypeFilter, search, setSearch, sortKey, setSortKey,
    viewMode, setViewMode, query, goToPage, storageKey: key }
}

/** 只保留最近浏览位置，不缓存素材或文件内容。每次实际换页后再恢复，等待中不碰滚动条。 */
export function useAssetScroll(scroll: React.RefObject<HTMLElement | null>, storageKey: string, position: string, ready: boolean) {
  useLayoutEffect(() => {
    const el = scroll.current
    if (!el || !ready) return
    const key = storageKey + ':scroll'
    let saved = new Map<string, number>()
    try { saved = new Map(JSON.parse(sessionStorage.getItem(key) ?? '[]')) }
    catch { /* 旧格式或存储不可用。 */ }
    const top = saved.get(position) ?? 0
    if (Number.isFinite(top)) el.scrollTo({ top, behavior: "instant" })
    let last = el.scrollTop
    const remember = () => { last = el.scrollTop }
    const save = () => {
      saved.delete(position)
      saved.set(position, last)
      try { sessionStorage.setItem(key, JSON.stringify([...saved].slice(-20))) }
      catch { /* 禁用会话存储不影响翻页。 */ }
    }
    el.addEventListener('scroll', remember, { passive: true })
    window.addEventListener('pagehide', save)
    return () => {
      save()
      el.removeEventListener('scroll', remember)
      window.removeEventListener('pagehide', save)
    }
  }, [scroll, storageKey, position, ready])
}
