import { useEffect, useState } from 'react'
import { observeRenderJobs } from '@/api/sourceRender'
import { observeCreationJobs } from '@/features/creation/services/creationClient'
import { getBotStoreSnapshot } from '@/features/bots/model/botStore'
import { identity } from '@/features/bots/model/team'
import { observeBotProgress } from '@/features/chat/services/botProgress'
import { applyBotProgress, matchingRun, creationActivity, renderActivity, updateActivities, type Activity } from './islandActivity'

export function useIslandActivities(local: Activity[], reading: boolean) {
  const [items, setItems] = useState<Activity[]>([])
  useEffect(() => {
    const accept = (item: Activity) => {
      const now = Date.now()
      setItems(prev => updateActivities(prev, item, now))
    }
    const offBot = observeBotProgress(event => setItems(prev => applyBotProgress(prev, event)))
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
    return () => { offRender(); offCreation(); offBot() }
  }, [])
  useEffect(() => {
    // 流式文字更新可能比屏幕刷新更快，合并同一帧内的本地快照。
    const frame = requestAnimationFrame(() => {
      const now = Date.now()
      setItems(prev => {
        const live = new Set(local.map(item => item.id))
        const keep = prev.filter(item => (item.source !== 'task' && item.source !== 'chat') || live.has(item.id))
        return local.reduce((list, item) => updateActivities(list, item, now), keep.length === prev.length ? prev : keep)
      })
    })
    return () => cancelAnimationFrame(frame)
  }, [local])
  useEffect(() => {
    const expiry = Math.min(...items.map(item => item.expires ?? Infinity))
    if (reading || !Number.isFinite(expiry)) return
    const timer = window.setTimeout(() => {
      const now = Date.now()
      setItems(prev => prev.filter(item => !item.expires || item.expires > now))
    }, Math.max(0, expiry - Date.now()))
    return () => window.clearTimeout(timer)
  }, [reading, items])
  return { items, dismiss: (id: string) => setItems(prev => prev.filter(item => item.id !== id)) }
}
