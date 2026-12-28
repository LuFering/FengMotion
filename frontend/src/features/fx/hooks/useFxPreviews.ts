import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  cancelPreviewBatch, clearPreviewCache, fetchPreviewSnapshot, pausePreviewBatch, previewKey, requestPreview,
  resumePreviewBatch, startPreviewBatch,
  type FxPreviewItem, type FxPreviewRef, type FxPreviewSnapshot,
} from '@/features/fx/services/fxPreviewService'

const BUSY_POLL_MS = 1500
const IDLE_POLL_MS = 15000

export const isFxPreviewBusy = (s: Partial<FxPreviewSnapshot> | null | undefined): boolean =>
  Boolean(s && (s.current || (s.queued ?? 0) > 0 || s.batch?.active))

export function normalizeFxPreviewItems(snapshot: Partial<FxPreviewSnapshot> | null | undefined): FxPreviewItem[] {
  return Array.isArray(snapshot?.items) ? snapshot.items : []
}

export function reconcileOptimisticPreviews(
  prev: Record<string, FxPreviewItem>,
  nextItems: FxPreviewItem[],
  requested: ReadonlySet<string>,
): Record<string, FxPreviewItem> {
  const keys = new Set(nextItems.map((item) => previewKey(item.project, item.path)))
  const kept = Object.fromEntries(Object.entries(prev).filter(([key]) => !keys.has(key) && requested.has(key)))
  return Object.keys(kept).length === Object.keys(prev).length ? prev : kept
}

/**
 * 预览视频的渲染状态：轮询后端快照，按 project|path 查每张卡片的状态。
 *
 * <p>有渲染在进行（当前条、排队、批量）时 1.5 秒一次，空闲时 15 秒一次，页面隐藏时不拉。
 * 悬停请求先在本地记为排队，卡片立刻显示加载信息，不用等下一次轮询。</p>
 */
export function useFxPreviews() {
  const [snapshot, setSnapshot] = useState<FxPreviewSnapshot | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [optimistic, setOptimistic] = useState<Record<string, FxPreviewItem>>({})
  const inflight = useRef<AbortController | null>(null)
  const requested = useRef(new Set<string>())
  /** 立刻拉一次并转入快速轮询（操作或插队之后调用）；由轮询 effect 填入 */
  const kick = useRef<() => void>(() => {})

  const refresh = useCallback(async () => {
    inflight.current?.abort()
    const abort = new AbortController()
    inflight.current = abort
    try {
      const next = await fetchPreviewSnapshot(abort.signal)
      if (abort.signal.aborted) return null
      if (!next || typeof next !== 'object') {
        setError('读取预览状态失败')
        return null
      }
      const safeItems = normalizeFxPreviewItems(next)
      const normalized: FxPreviewSnapshot = { ...next, items: safeItems }
      setSnapshot(normalized)
      setError(normalized.available ? null : normalized.unavailableReason || '预览渲染未接入')
      /* 后端已经有了这条的状态（或已完成），本地的乐观标记就不再需要 */
      setOptimistic((prev) => reconcileOptimisticPreviews(prev, safeItems, requested.current))
      return normalized
    } catch (failure) {
      if (!abort.signal.aborted) setError(failure instanceof Error ? failure.message : '读取预览状态失败')
      return null
    }
  }, [])

  useEffect(() => {
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const tick = async () => {
      if (stopped) return
      const next = document.hidden ? null : await refresh()
      if (stopped) return
      timer = setTimeout(tick, isFxPreviewBusy(next) ? BUSY_POLL_MS : IDLE_POLL_MS)
    }
    const restart = (delay: number) => { clearTimeout(timer); timer = setTimeout(tick, delay) }
    kick.current = () => restart(0)
    restart(0)
    const onVisible = () => { if (!document.hidden) restart(0) }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      stopped = true
      clearTimeout(timer)
      kick.current = () => {}
      document.removeEventListener('visibilitychange', onVisible)
      inflight.current?.abort()
    }
  }, [refresh])

  const items = useMemo(() => {
    const map = new Map<string, FxPreviewItem>()
    for (const item of normalizeFxPreviewItems(snapshot)) map.set(previewKey(item.project, item.path), item)
    for (const [key, item] of Object.entries(optimistic)) if (!map.has(key)) map.set(key, item)
    return map
  }, [snapshot, optimistic])

  const itemFor = useCallback((project?: string, path?: string) =>
    project && path ? items.get(previewKey(project, path)) ?? null : null, [items])

  /** 悬停或详情页「生成预览」。已有当前版本时什么都不做。 */
  const request = useCallback(async (ref: FxPreviewRef) => {
    const key = previewKey(ref.project, ref.path)
    const known = items.get(key)
    if (known && (known.state === 'ready' || known.state === 'rendering')) return known
    requested.current.add(key)
    setOptimistic((prev) => ({ ...prev, [key]: { ...ref, state: 'queued', file: known?.file ?? null, percent: null, position: 1, error: null } }))
    try {
      const item = await requestPreview(ref)
      setOptimistic((prev) => ({ ...prev, [key]: item }))
      kick.current()
      return item
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : '无法加入渲染队列'
      setOptimistic((prev) => ({ ...prev, [key]: { ...ref, state: 'failed', file: known?.file ?? null, percent: null, position: null, error: message } }))
      return null
    }
  }, [items])

  const act = useCallback(async (run: () => Promise<unknown>) => {
    try { await run(); setError(null) } catch (failure) { setError(failure instanceof Error ? failure.message : '操作失败') }
    kick.current()
  }, [])

  return {
    snapshot, error, itemFor, request,
    startBatch: (refs?: FxPreviewRef[]) => act(() => startPreviewBatch(refs)),
    pause: () => act(pausePreviewBatch),
    resume: () => act(resumePreviewBatch),
    cancel: () => act(cancelPreviewBatch),
    clearCache: () => act(async () => { requested.current.clear(); setOptimistic({}); await clearPreviewCache() }),
  }
}

export type FxPreviews = ReturnType<typeof useFxPreviews>
