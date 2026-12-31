import { projectNotFound } from '@/api/errors'
import { useCallback, useEffect, useRef, useState } from 'react'
import { readWorktreeState, type WorktreeState } from '@/features/workbench/services/worktreeClient'
import { creationSnapshot } from '@/features/chat/services/creationTurnsStore'
import { isRunningState } from '@/features/chat/model/creationTurn'

/** 有事在做（创作任务在跑 / 工作稿操作中）时 5 秒读一次，空闲 20 秒；页面隐藏时不读（N-FE-B） */
const BUSY_MS = 5000
const IDLE_MS = 20000
export const WORKTREE_FAILURE_THRESHOLD = 2

export function nextWorktreeReadFailure(failureCount: number, error: unknown): { failureCount: number; clear: boolean } {
  const failure = error as { httpStatus?: number; code?: unknown; details?: { rawCode?: unknown } | null } | null
  const code = failure?.details?.rawCode ?? failure?.code
  const notFound = failure?.httpStatus === 404 && code === 'not_found'
  const next = failureCount + 1
  return { failureCount: next, clear: notFound || next >= WORKTREE_FAILURE_THRESHOLD }
}

export function worktreeFailureView(state: WorktreeState | null, failureCount: number, error: unknown) {
  const failure = nextWorktreeReadFailure(failureCount, error)
  return { state: failure.clear ? null : state, failed: failure.clear, failureCount: failure.failureCount }
}

export function useWorktreeState(projectId: string, enabled: boolean) {
  const [saved, setSaved] = useState<{ key: string; state: WorktreeState | null } | null>(null)
  // 写回和热刷新期间保留工作稿信息供 UI 展示，播放源须等最新读取成功。
  const [verified, setVerified] = useState(false)
  const latest = useRef(0)
  const failureRef = useRef({ key: projectId, count: 0 })
  const lastSuccess = useRef<{ key: string; state: WorktreeState | null }>({ key: projectId, state: null })
  const [scopeKey, setScopeKey] = useState(`${projectId}:${enabled ? 1 : 0}`)
  const currentScopeKey = `${projectId}:${enabled ? 1 : 0}`
  if (scopeKey !== currentScopeKey) {
    setScopeKey(currentScopeKey)
    setVerified(false)
    setSaved(null)
  }
  useEffect(() => {
    latest.current += 1
    failureRef.current = { key: projectId, count: 0 }
    lastSuccess.current = { key: projectId, state: null }
    return () => {
      latest.current += 1
      failureRef.current = { key: projectId, count: 0 }
      lastSuccess.current = { key: projectId, state: null }
    }
  }, [projectId, enabled])
  const refresh = useCallback(async () => {
    if (!enabled) return
    const ticket = ++latest.current
    try {
      const state = await readWorktreeState(projectId)
      if (state.projectId !== projectId) throw new Error('工作稿状态不属于当前项目')
      if (ticket === latest.current) {
        failureRef.current = { key: projectId, count: 0 }
        lastSuccess.current = { key: projectId, state }
        setVerified(true)
        setSaved(old => old?.key === projectId && JSON.stringify(old.state) === JSON.stringify(state)
          ? old : { key: projectId, state })
      }
      return state
    } catch (error) {
      if (ticket === latest.current) {
        setVerified(false)
        const view = worktreeFailureView(lastSuccess.current.key === projectId ? lastSuccess.current.state : null,
          failureRef.current.key === projectId ? failureRef.current.count : 0, error)
        failureRef.current = { key: projectId, count: view.failureCount }
        if (view.failed) setSaved({ key: projectId, state: view.state })
      }
      throw error
    }
  }, [projectId, enabled])
  useEffect(() => {
    if (!enabled) return
    let active = true
    let inFlight = false
    let timer: number | null = null
    let last: WorktreeState | null = null
    const busy = () => Boolean(last?.operationBusy) || creationSnapshot(projectId).jobs.some((j) => isRunningState(j.state))
    const schedule = () => {
      if (timer !== null) window.clearTimeout(timer)
      timer = active ? window.setTimeout(update, busy() ? BUSY_MS : IDLE_MS) : null
    }
    function update() {
      if (!active || inFlight) return
      /* 隐藏时不读，也不排下一次：回到前台由 visibilitychange / focus 立刻读 */
      if (document.hidden) { timer = null; return }
      inFlight = true
      void refresh().then(state => { last = state ?? null }).catch(error => { if (projectNotFound(error)) active = false }).finally(() => {
        inFlight = false
        schedule()
      })
    }
    const wake = () => { if (!document.hidden) update() }
    update()
    window.addEventListener('focus', wake)
    document.addEventListener('visibilitychange', wake)
    return () => {
      active = false
      if (timer !== null) window.clearTimeout(timer)
      window.removeEventListener('focus', wake)
      document.removeEventListener('visibilitychange', wake)
    }
  }, [projectId, enabled, refresh])
  const revalidate = useCallback(() => {
    setVerified(false)
    return refresh()
  }, [refresh])
  const current = enabled && saved?.key === projectId ? saved : null
  return { state: current?.state ?? null, failed: current?.state === null, verified, refresh: revalidate }
}
