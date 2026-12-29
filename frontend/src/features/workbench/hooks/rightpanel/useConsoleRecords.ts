import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { ChatMessage } from '@/features/chat/hooks/useChat'
import { ApiError, studioHttpApi } from '@/api'
import { cancelWorktreeRender } from '@/api/sourceRender'
import type { OriginalIntegrity } from '@/api/workflowContext'
import { cancelCreationTurn, creationSnapshot, refreshCreation, watchCreation } from '@/features/chat/services/creationTurnsStore'
import {
  buildRecords, parseCorrections,
  type CorrectionEntry, type CreationJobRow, type RecordItem, type RenderJobRow,
} from '@/features/workbench/components/console/consoleRecords'

/** 读项目目录里的文本文件（prompt.original.md、corrections.md）；不存在返回 null。只读 GET。
 *  注意：HttpClient.get 会强制把非空 2xx 响应按 JSON 解析并在 text/markdown 时抛 malformed，
 *  因此文本文件继续走 fetch 并透传 HttpClient 的 credentials 配置。 */
export async function readProjectText(projectId: string, path: string): Promise<string | null> {
  const api = studioHttpApi()
  const credentials = api.http?.config?.credentials
  const res = await fetch(api.artifacts.contentUrl(projectId, path), {
    cache: 'no-store',
    ...(credentials ? { credentials } : {}),
    headers: { Accept: 'text/plain, text/markdown;q=0.9, */*;q=0.8' },
  })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`读取 ${path} 失败（${res.status}）`)
  return res.text()
}

function isDecisionsUnavailable(error: unknown): boolean {
  if (error instanceof ApiError) {
    if (error.httpStatus === 404 || error.code === 'not_found') return true
    if (error.httpStatus === 400 && error.details?.rawCode === 'workflow_not_initialized') return true
  }
  return false
}

async function readProjectDecisions(projectId: string): Promise<string | null> {
  try {
    const draft = await studioHttpApi().workflowContext.getDraft(projectId, 'decisions')
    if (!draft?.exists || draft.template === true) return null
    const content = draft.content?.trim()
    return content ? content : null
  } catch (error) {
    if (isDecisionsUnavailable(error)) return null
    throw error
  }
}

/** 按任务类型调用真实停止接口：创作任务走 cancelCreationTurn，出片任务优先按当前记录的 requestId 直接取消，避免误停本地记住的另一条出片任务。 */
export async function stopConsoleRecord(
  projectId: string,
  item: Pick<RecordItem, 'kind' | 'requestId'>,
): Promise<void> {
  if (item.kind === 'creation') {
    await cancelCreationTurn(projectId, item.requestId)
    return
  }
  const http = studioHttpApi().http
  if (item.requestId) {
    await http.post(`/projects/${encodeURIComponent(projectId)}/render-jobs/${encodeURIComponent(item.requestId)}/cancel`)
    return
  }
  await cancelWorktreeRender(http, projectId)
}

interface SideData { key: string; renders: RenderJobRow[]; corrections: CorrectionEntry[]; error: string | null }

/**
 * 版本页的执行日志与版本归属共用制作记录。创作任务复用对话页同一份共享轮询（creationTurnsStore），
 * 出片任务与 corrections.md 在创作任务有变化时重读一次。
 */
export function useConsoleRecords(
  projectId: string,
  messages?: readonly ChatMessage[],
  activeSessionId?: string | null,
  onNotice?: (message: string) => void,
  renderBusy = false,
) {
  const subscribe = useCallback((cb: () => void) => watchCreation(projectId, null, cb), [projectId])
  const snap = useSyncExternalStore(subscribe, () => creationSnapshot(projectId), () => creationSnapshot(null))
  const [side, setSide] = useState<SideData | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [stoppingIds, setStoppingIds] = useState<Record<string, true>>({})
  const stoppingRef = useRef<Set<string>>(new Set())
  const retry = useCallback(() => {
    refreshCreation(projectId)
    setAttempt((n) => n + 1)
  }, [projectId])
  const cancelRecord = useCallback(async (item: RecordItem) => {
    if (stoppingRef.current.has(item.id)) return
    stoppingRef.current.add(item.id)
    setStoppingIds((prev) => ({ ...prev, [item.id]: true }))
    try {
      await stopConsoleRecord(projectId, item)
      retry()
    } catch (cause) {
      const reason = cause instanceof Error && cause.message.trim() ? cause.message.trim() : '停止请求未能送达，请重试。'
      onNotice?.(item.kind === 'render' ? `未能停止出片任务：${reason}` : `未能停止创作任务：${reason}`)
    } finally {
      stoppingRef.current.delete(item.id)
      setStoppingIds((prev) => {
        if (!prev[item.id]) return prev
        const next = { ...prev }
        delete next[item.id]
        return next
      })
    }
  }, [projectId, retry, onNotice])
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
        if (alive) setSide({ key: projectId, renders, corrections: md ? parseCorrections(md) : [], error: null })
      } catch {
        if (alive) setSide((prev) => ({
          ...(prev?.key === projectId ? prev : { key: projectId, renders: [], corrections: [] }),
          error: '暂时无法读取出片任务。',
        }))
      }
    })()
    return () => { alive = false }
  }, [projectId, jobsKey, attempt, renderBusy])
  const mine = side?.key === projectId ? side : null
  // 用户可能先打开记录再点出片。任务刚提交时，第一次读列表还不一定能看到它。
  const renderPending = renderBusy || Boolean(mine?.renders.some((r) => !['rendered', 'failed', 'interrupted', 'cancelled'].includes(r.state)))
  useEffect(() => {
    if (!renderPending) return
    const t = window.setTimeout(() => setAttempt((n) => n + 1), 3000)
    return () => window.clearTimeout(t)
  }, [renderPending, side])
  const items = useMemo(
    () => buildRecords(
      snap.jobs as unknown as CreationJobRow[],
      mine?.renders ?? [],
      mine?.corrections ?? [],
      messages,
      activeSessionId,
    ),
    [snap.jobs, mine, messages, activeSessionId],
  )
  const error = snap.loadFailed
    ? (mine?.error ? '暂时无法读取创作和出片任务。' : '暂时无法读取创作任务。')
    : mine?.error ?? null
  return { items, loaded: snap.loaded && mine !== null, error, retry, cancelRecord, stoppingIds }
}

/** 创作要求抽屉：打开时读项目真实的原始需求、纠正记录、已采用决定与原文完整性状态。 */
export function useProjectBrief(projectId: string, open: boolean, refreshKey = '') {
  const [state, setState] = useState<{
    key: string
    original: string | null
    corrections: CorrectionEntry[]
    decisions: string | null
    originalIntegrity: OriginalIntegrity | null
    originalIntegrityReasons: string[]
    error: string | null
  } | null>(null)
  useEffect(() => {
    if (!open) return
    let alive = true
    void (async () => {
      try {
        const [original, md, decisions, ctxState] = await Promise.all([
          readProjectText(projectId, 'prompt.original.md'),
          readProjectText(projectId, 'corrections.md'),
          readProjectDecisions(projectId).catch(() => null),
          studioHttpApi().workflowContext.state(projectId).catch(() => null),
        ])
        if (alive) setState({
          key: projectId,
          original,
          corrections: md ? parseCorrections(md) : [],
          decisions,
          originalIntegrity: ctxState?.originalIntegrity ?? null,
          originalIntegrityReasons: Array.isArray(ctxState?.originalIntegrityReasons)
            ? ctxState.originalIntegrityReasons.filter((reason): reason is string => typeof reason === 'string' && reason.trim() !== '')
            : [],
          error: null,
        })
      } catch (e) {
        if (alive) setState({
          key: projectId,
          original: null,
          corrections: [],
          decisions: null,
          originalIntegrity: null,
          originalIntegrityReasons: [],
          error: e instanceof Error ? e.message : '读取创作要求失败',
        })
      }
    })()
    return () => { alive = false }
  }, [projectId, open, refreshKey])
  const mine = state?.key === projectId ? state : null
  return {
    loaded: mine !== null,
    original: mine?.original ?? null,
    corrections: mine?.corrections ?? [],
    decisions: mine?.decisions ?? null,
    originalIntegrity: mine?.originalIntegrity ?? null,
    originalIntegrityReasons: mine?.originalIntegrityReasons ?? [],
    error: mine?.error ?? null,
  }
}
