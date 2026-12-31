import { useCallback, useEffect, useMemo, useState } from 'react'
import type { PartnerStage } from '@/features/bots/agents/context'
import { observeRenderJobs } from '@/api/sourceRender'
import { observeCreationJobs } from '@/features/creation/services/creationClient'
import { getBotStoreSnapshot } from '@/features/bots/model/botStore'
import { observeProjectTasks } from '@/features/bots/services/projectTaskStream'
import { identity } from '@/features/bots/model/team'
import { observeBotProgress } from '@/features/chat/services/botProgress'
import { observeSignals } from '@/shared/lib/islandSignals'
import { applyBotProgress, matchingRun, creationActivity, renderActivity, updateActivities, type Activity } from './islandActivity'
import { studioHttpApi } from '@/api'
import type { ApprovalTarget } from '@/api/workflowContext'
import { withApprovals, dismissItem, emptyFeed, mainActivities, receiveSignal, reconcileTasks, replaceItems, signalActivity } from './islandFeed'

export function useIslandActivities(local: Activity[], monitorProject?: string | null) {
  const [feed, setFeed] = useState(emptyFeed)
  const [visibleStage, reportStage] = useState<PartnerStage>()
  const [waiting, setWaiting] = useState<ApprovalTarget[]>([])
  useEffect(() => {
    let stopped = false
    let generation = 0
    let timer = 0
    const refresh = async () => {
      window.clearTimeout(timer)
      const version = ++generation
      try {
        const result = await studioHttpApi().http.get<ApprovalTarget[]>('/creation-approvals')
        if (!stopped && version === generation && Array.isArray(result)) {
          setWaiting(prev => JSON.stringify(prev) === JSON.stringify(result) ? prev : result)
        }
      } catch { /* Keep the last known request across temporary disconnections. */ }
      if (!stopped && version === generation) timer = window.setTimeout(refresh, 2000)
    }
    void refresh()
    window.addEventListener('fm-approvals-changed', refresh)
    return () => {
      stopped = true
      window.clearTimeout(timer)
      window.removeEventListener('fm-approvals-changed', refresh)
    }
  }, [])
  const [reading, setReading] = useState(false)
  const [readingPartners, setReadingPartners] = useState(false)
  useEffect(() => {
    const accept = (item: Activity) => {
      const now = Date.now()
      setFeed(prev => replaceItems(prev, updateActivities(prev.items, item, now), now))
    }
    const offTasks = observeProjectTasks(snapshot => {
      const { bots } = getBotStoreSnapshot()
      const now = Date.now()
      setFeed(prev => reconcileTasks(prev, snapshot, bots, now))
    })
    const offSignals = observeSignals(signal => {
      const next = signalActivity(signal, getBotStoreSnapshot().bots)
      const now = Date.now()
      setFeed(prev => receiveSignal(prev, next, now))
    })
    const offBot = observeBotProgress(event => {
      const { bots } = getBotStoreSnapshot()
      setFeed(prev => ({ ...prev, items: applyBotProgress(prev.items, event, bots) }))
    })
    const offRender = observeRenderJobs(update => accept(renderActivity(update)))
    const offCreation = observeCreationJobs(update => {
      const { runs, bots } = getBotStoreSnapshot()
      const run = matchingRun(update, runs)
      const bot = run && bots.find(b => b.id === run.botId)
      const item = creationActivity({ ...update, mode: run?.outputMode ?? update.mode })
      if (!bot) { accept(item); return }
      const { name, portrait } = identity(bot)
      accept({ ...item, botId: bot.id, botName: name, face: { icon: bot.icon, tone: bot.tone, portrait } })
    })
    return () => { offRender(); offCreation(); offBot(); offTasks(); offSignals() }
  }, [])
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const now = Date.now()
      setFeed(prev => {
        const live = new Set(local.map(item => item.id))
        const keep = prev.items.filter(item => (item.source !== 'task' && item.source !== 'chat') || live.has(item.id))
        return replaceItems(prev, local.reduce((list, item) => updateActivities(list, item, now),
          keep.length === prev.items.length ? prev.items : keep), now)
      })
    })
    return () => cancelAnimationFrame(frame)
  }, [local])
  const hold = useCallback((item: Activity) => (reading && !item.ambient)
    || (readingPartners && !!(item.botId || item.registryId || item.source === 'skill')), [reading, readingPartners])
  const expiry = Math.min(...feed.items.map(item => hold(item) ? Infinity : item.expires ?? Infinity))
  useEffect(() => {
    if (!Number.isFinite(expiry)) return
    const timer = window.setTimeout(() => {
      const now = Date.now()
      setFeed(prev => replaceItems(prev, prev.items.filter(item => !item.expires || item.expires > now || hold(item)), now))
    }, Math.max(0, expiry - Date.now()))
    return () => window.clearTimeout(timer)
  }, [hold, expiry])
  const dismiss = useCallback((id: string) => {
    const now = Date.now()
    setFeed(prev => dismissItem(prev, id, now))
  }, [])
  const all = useMemo(() => {
    // 灵动岛也会单独展示环境消息，当前工作台接管的重连提示须在分流前去重。
    const active = monitorProject ? feed.items.filter(item => !item.monitorRetry || item.projectId !== monitorProject) : feed.items
    const items = withApprovals(active, waiting)
    // 只同步正在阅读的 Bot 回合的短状态。审批、排队、停止和终态仍由原任务流决定。
    if (!visibleStage) return items
    return items.map(item => item.source === 'creation' && item.botId && item.executing &&
      item.projectId === visibleStage.projectId && item.sessionId === visibleStage.sessionId &&
      item.requestId === visibleStage.requestId ? { ...item, stage: visibleStage.stage } : item)
  }, [feed.items, waiting, visibleStage, monitorProject])
  const items = useMemo(() => mainActivities(all), [all])
  return { items, all, reportStage, history: feed.history, dismiss, setReading, setReadingPartners }
}
export type IslandFeed = ReturnType<typeof useIslandActivities>
