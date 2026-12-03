import { useCallback, useEffect, useState } from 'react'
import { readWorktreeState, type WorktreeState } from '@/features/workbench/services/worktreeClient'
import { creationSnapshot } from '@/features/chat/services/creationTurnsStore'
import { isRunningState } from '@/features/chat/model/creationTurn'

/** 有事在做（创作任务在跑 / 工作稿操作中）时 5 秒读一次，空闲 20 秒；页面隐藏时不读（N-FE-B） */
const BUSY_MS = 5000
const IDLE_MS = 20000

export function useWorktreeState(projectId: string, enabled: boolean) {
  const [saved, setSaved] = useState<{ key: string; state: WorktreeState } | null>(null)
  const refresh = useCallback(async () => {
    if (!enabled) return
    const state = await readWorktreeState(projectId)
    if (state.projectId === projectId) setSaved({ key: projectId, state })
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
      void readWorktreeState(projectId).then(state => {
        if (!active || state.projectId !== projectId) return
        last = state
        setSaved({ key: projectId, state })
      }).catch(() => undefined).finally(() => {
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
  }, [projectId, enabled])
  return { state: enabled && saved?.key === projectId ? saved.state : null, refresh }
}
