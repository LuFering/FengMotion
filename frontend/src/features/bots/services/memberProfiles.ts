import { useEffect } from 'react'
import { studioHttpApi } from '@/api'
import { readHarnessSelection } from '@/features/harness/hooks/useHarnessSelection'
import { toast } from '@/shared/lib/toast'
import { errorMessage } from '@/shared/lib/errorMessage'
import { getBotStoreSnapshot, useBotStore } from '../model/botStore'
import { identity } from '../model/team'
import { trackRoleOf } from '../model/projectTasks'
import { BOT_TEMPLATES } from '../model/templates'
import type { Bot } from '../model/types'

export const architectTemplate = BOT_TEMPLATES.find(t => t.id === 'architect')!
export function primaryProfile(bots: Bot[], template: string) {
  return bots.filter(b => b.templateId === template && !b.copyOfTemplate)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0]
}

export function registryId(bot: Bot, bots: Bot[]) {
  const primary = bot.templateId && primaryProfile(bots, bot.templateId)
  return bot.templateId && (!primary || primary.id === bot.id) && !bot.copyOfTemplate
    ? bot.templateId : 'member-' + bot.id
}

export function memberProfiles(bots: Bot[]) {
  return bots.flatMap(bot => {
    const id = registryId(bot, bots)
    const role = trackRoleOf(bot) ?? 'architect'
    if (role === 'architect' && id !== role) return []
    const { harness, model, reasoningEffort } = bot.engine ?? {}
    const template = BOT_TEMPLATES.find(t => t.id === bot.templateId)
    // 不把普通会话的默认提问模板当成字幕断行或审片要求。
    const instruction = [bot.description !== template?.description && bot.description,
      bot.instruction !== template?.instruction && bot.instruction.replace(/\{\{[\w-]+\}\}/g, '')].filter(Boolean).join('\n').trim()
    return [{ id, name: identity(bot).name, role, instruction, harness, model, reasoningEffort }]
  })
}

export function architectOptions() {
  const bot = primaryProfile(getBotStoreSnapshot().bots, 'architect')
  const feedback = bot?.instruction !== architectTemplate.instruction
    ? bot?.instruction.replaceAll('{{guide}}', '').trim() : ''
  return { engine: bot?.engine ?? readHarnessSelection(), ...(feedback && { feedback }) }
}

// 保存上一次成功同步的成员 ID。仅撤销本机明确删除的成员，保留其他来源的定义。
const IDS = 'fengmotion:registered-bot-ids:v1'
let queue = Promise.resolve()
let lastSaved: string | undefined
async function synchronize() {
  const { bots, saveError } = getBotStoreSnapshot()
  if (saveError) return
  const members = memberProfiles(bots)
  const body = JSON.stringify(members)
  if (lastSaved === body) return
  const ids = new Set(members.map(m => m.id))
  const previous: string[] = JSON.parse(localStorage.getItem(IDS) ?? '[]')
  const removed = previous.filter(id => !ids.has(id))
  if (members.length || removed.length) {
    await studioHttpApi().http.post('/bot-members/sync', { members, removed })
    localStorage.setItem(IDS, JSON.stringify([...ids]))
  }
  lastSaved = body
}

/** 编辑时合并连续按键，切页仍提交最后一笔；串行提交避免迟到的请求覆盖新偏好。 */
let pending: number | undefined
export function useMemberSync() {
  const { bots, saveError } = useBotStore()
  useEffect(() => {
    window.clearTimeout(pending)
    pending = window.setTimeout(() => {
      queue = queue.then(synchronize).catch(cause => {
        lastSaved = undefined
        toast('Bot 成员尚未同步，重新打开成员页可重试。' + errorMessage(cause, '请检查本机服务'))
      })
    }, 250)
  }, [bots, saveError])
}
