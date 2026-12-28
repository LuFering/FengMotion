import { useCallback, useEffect, useEffectEvent, useMemo, useState, type Dispatch, type SetStateAction } from 'react'
import type { AssetLibraryQuery } from '@/api/contracts'
import { initLibrary, listFolders, readLibraryPage, type FolderRow } from '../services/assetApiService'
import { hasLegacyData } from '../services/assetIndexedDb'
import { readAssetMigrationReport, type MigrationReport } from '../services/assetMigration'
import type { MyAsset } from '../model/myAssets'
import { legacyPage, type LibraryPage } from '../model/assetPaging'

interface Snapshot {
  query: AssetLibraryQuery
  version: number
  data: LibraryPage
}
interface Request { query: AssetLibraryQuery; version: number }

/** 当前页、已选项和正在查看的详情是三个独立集合。换页时只保留后两者，禁止把旧页加入新结果。 */
export function mergeAssetPage(items: MyAsset[], previous: MyAsset[], selected: Set<string>, detailId: string | null) {
  if (!selected.size && !detailId) return items
  const page = new Set(items.map(item => item.id))
  return items.concat(previous.filter(item => !page.has(item.id) && (selected.has(item.id) || item.id === detailId)))
}

export function useAssetLoad(query: AssetLibraryQuery, selected: Set<string>, detailId: string | null) {
  const [assets, replaceAssets] = useState<MyAsset[]>([])
  const [folders, setFolders] = useState<FolderRow[]>([])
  const [legacyPending, setLegacyPending] = useState(false)
  const [migration, setMigration] = useState<MigrationReport | null>(null)
  const [loadVersion, setLoadVersion] = useState(0)
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const [failed, setFailed] = useState<Request>()
  const [folderFailure, setFolderFailure] = useState(false)
  const [folderVersion, setFolderVersion] = useState(0)
  const retryFolders = () => setFolderVersion(value => value + 1)
  useEffect(() => {
    const refresh = () => setLoadVersion(version => version + 1)
    window.addEventListener('fm-assets-imported', refresh)
    return () => window.removeEventListener('fm-assets-imported', refresh)
  }, [])

  // 仅服务端确认过的写操作走这里。保留即时反馈，再核对当前页与全库计数。
  const setAssets = useCallback<Dispatch<SetStateAction<MyAsset[]>>>(action => {
    replaceAssets(action)
    setLoadVersion(value => value + 1)
  }, [])

  const readPrevious = useEffectEvent(() => snapshot)
  const accept = useEffectEvent((result: Snapshot) => {
    replaceAssets(prev => mergeAssetPage(result.data.items, prev, selected, detailId))
    setSnapshot(result)
    setFailed(undefined)
  })
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const last = readPrevious()
    const load = async () => {
      try {
        await initLibrary()
        if (signal.aborted) return
        const data = last?.version === loadVersion && last.data.legacy
          ? legacyPage(last.data.legacy, query) : await readLibraryPage(query, signal)
        if (!signal.aborted) accept({ data, query, version: loadVersion })
      } catch {
        if (!signal.aborted) setFailed({ query, version: loadVersion })
      }
    }
    // 只合并连续键入。翻页、切换分类与重试都立即执行。
    const delay = last && last.query.term !== query.term && query.term ? 160 : 0
    const timer = window.setTimeout(() => void load(), delay)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [query, loadVersion])

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    void listFolders(signal).then(list => {
      if (!signal.aborted) { setFolders(list); setFolderFailure(false) }
    }).catch(() => { if (!signal.aborted) setFolderFailure(true) })
    return () => controller.abort()
  }, [folderVersion])

  useEffect(() => {
    let live = true
    void Promise.all([hasLegacyData(), readAssetMigrationReport()]).then(([legacy, report]) => {
      if (!live) return
      setMigration(report)
      setLegacyPending(legacy && report?.phase !== 'migrated')
    }).catch(() => { /* 旧 IndexedDB 受限不影响新素材库。 */ })
    return () => { live = false }
  }, [])

  const loadError = failed?.query === query && failed.version === loadVersion
  const ready = snapshot?.query === query && snapshot.version === loadVersion
  const busy = !ready && !loadError
  // 换范围时不把上次的卡片当作新结果。相同条件下写入后的后台校正可继续操作。
  const changingQuery = !!snapshot && snapshot.query !== query
  const visible = useMemo(() => {
    if (!snapshot || changingQuery) return []
    const ids = new Set(snapshot.data.items.map(item => item.id))
    return assets.filter(a => ids.has(a.id))
  }, [assets, snapshot, changingQuery])
  return { assets, setAssets, folders, setFolders, folderFailure, retryFolders, legacyPending, setLegacyPending,
    migration, setMigration, setLoadVersion, loadVersion, snapshot, busy, changingQuery, loadError, loading: !snapshot && busy, visible }
}
