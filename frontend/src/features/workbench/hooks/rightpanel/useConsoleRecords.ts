import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { studioHttpApi } from '@/api'
import { creationSnapshot, refreshCreation, watchCreation } from '@/features/chat/services/creationTurnsStore'
import {
  buildRecords, parseCorrections, producedVersions,
  type CorrectionEntry, type CreationJobRow, type RenderJobRow, type ReviewRow,
} from '@/features/workbench/components/console/consoleRecords'

/** 读项目目录里的文本文件（prompt.original.md、corrections.md）；不存在返回 null。只读 GET。 */
export async function readProjectText(projectId: string, path: string): Promise<string | null> {
  const res = await fetch(studioHttpApi().artifacts.contentUrl(projectId, path), { cache: 'no-store' })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`读取 ${path} 失败（${res.status}）`)
  return res.text()
}

interface SideData { key: string; renders: RenderJobRow[]; corrections: CorrectionEntry[]; reviews: ReviewRow[]; error: string | null }

/**
 * 控制台「记录」：创作任务复用对话页同一份共享轮询（creationTurnsStore），
 * 出片任务、corrections.md 与版本审阅在创作任务有变化时重读一次。
 */
export function useConsoleRecords(projectId: string) {
  const subscribe = useCallback((cb: () => void) => watchCreation(projectId, null, cb), [projectId])
  const snap = useSyncExternalStore(subscribe, () => creationSnapshot(projectId))
  const [side, setSide] = useState<SideData | null>(null)
  const [attempt, setAttempt] = useState(0)
  const retry = () => {
    refreshCreation(projectId)
    setAttempt((n) => n + 1)
  }
  const jobsKey = snap.jobs.map((j) => `${j.requestId}:${j.state}`).join('|')
  useEffect(() => {
    let alive = true
    const http = studioHttpApi().http
    const pid = encodeURIComponent(projectId)
    void (async () => {
      try {
        const [listed, md] = await Promise.all([
          http.get<RenderJobRow[]>(`/projects/${pid}/render-jobs`),
          readProjectText(projectId, 'corrections.md').catch(() => null),
        ])
        const renders = Array.isArray(listed) ? listed : []
        const creation = creationSnapshot(projectId).jobs as unknown as CreationJobRow[]
        const reviews = (await Promise.all(producedVersions(creation, renders).map((v) =>
          http.get<ReviewRow>(`/projects/${pid}/scene/versions/${v}/reviews`).catch(() => null))))
          .filter((r): r is ReviewRow => Boolean(r))
        if (alive) setSide({ key: projectId, renders, corrections: md ? parseCorrections(md) : [], reviews, error: null })
      } catch {
        if (alive) setSide((prev) => ({
          ...(prev?.key === projectId ? prev : { key: projectId, renders: [], corrections: [], reviews: [] }),
          error: '暂时无法读取出片任务。',
        }))
      }
    })()
    return () => { alive = false }
  }, [projectId, jobsKey, attempt])
  const mine = side?.key === projectId ? side : null
  const items = useMemo(
    () => buildRecords(snap.jobs as unknown as CreationJobRow[], mine?.renders ?? [], mine?.corrections ?? [], mine?.reviews ?? []),
    [snap.jobs, mine],
  )
  const error = snap.loadFailed
    ? (mine?.error ? '暂时无法读取创作和出片任务。' : '暂时无法读取创作任务。')
    : mine?.error ?? null
  return { items, loaded: snap.loaded && mine !== null, error, retry }
}

/** 创作要求抽屉：打开时读项目真实的原始需求与纠正记录。 */
export function useProjectBrief(projectId: string, open: boolean) {
  const [state, setState] = useState<{ key: string; original: string | null; corrections: CorrectionEntry[]; error: string | null } | null>(null)
  useEffect(() => {
    if (!open) return
    let alive = true
    void (async () => {
      try {
        const [original, md] = await Promise.all([
          readProjectText(projectId, 'prompt.original.md'),
          readProjectText(projectId, 'corrections.md'),
        ])
        if (alive) setState({ key: projectId, original, corrections: md ? parseCorrections(md) : [], error: null })
      } catch (e) {
        if (alive) setState({ key: projectId, original: null, corrections: [], error: e instanceof Error ? e.message : '读取创作要求失败' })
      }
    })()
    return () => { alive = false }
  }, [projectId, open])
  const mine = state?.key === projectId ? state : null
  return { loaded: mine !== null, original: mine?.original ?? null, corrections: mine?.corrections ?? [], error: mine?.error ?? null }
}
