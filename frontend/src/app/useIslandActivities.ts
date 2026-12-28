import { useCallback, useEffect, useMemo, useState } from 'react'
import { observeRenderJobs } from '@/api/sourceRender'
import { observeCreationJobs } from '@/features/creation/services/creationClient'
import { getBotStoreSnapshot } from '@/features/bots/model/botStore'
import { observeProjectTasks } from '@/features/bots/services/projectTaskStream'
import { identity } from '@/features/bots/model/team'
import { observeBotProgress } from '@/features/chat/services/botProgress'
import { observeSignals } from '@/shared/lib/islandSignals'
import { applyBotProgress, matchingRun, creationActivity, renderActivity, updateActivities, type Activity } from './islandActivity'
import { dismissItem, emptyFeed, mainActivities, receiveSignal, reconcileTasks, replaceItems, signalActivity } from './islandFeed'

export function useIslandActivities(local: Activity[]) {
  const [feed, setFeed] = useState(emptyFeed)
  const [reading, setReading] = useState(false)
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
  const expiry = Math.min(...feed.items.map(item => reading && !item.ambient ? Infinity : item.expires ?? Infinity))
  useEffect(() => {
    if (!Number.isFinite(expiry)) return
    const timer = window.setTimeout(() => {
      const now = Date.now()
      setFeed(prev => replaceItems(prev, prev.items.filter(item => !item.expires || item.expires > now || (reading && !item.ambient)), now))
    }, Math.max(0, expiry - Date.now()))
    return () => window.clearTimeout(timer)
  }, [reading, expiry])
  const dismiss = useCallback((id: string) => {
    const now = Date.now()
    setFeed(prev => dismissItem(prev, id, now))
  }, [])
  const items = useMemo(() => mainActivities(feed.items), [feed.items])
  return { items, all: feed.items, history: feed.history, dismiss, setReading }
}
export type IslandFeed = ReturnType<typeof useIslandActivities>
