import { useEffect } from 'react'
import { studioHttpApi } from '@/api'
import { readHarnessSelection } from '@/features/harness/hooks/useHarnessSelection'
import { toast } from '@/shared/lib/toast'
import { errorMessage } from '@/shared/lib/errorMessage'
import { getBotStoreSnapshot, installMemberCatalog, parseBot, useBotStore } from '../model/botStore'
import { identity } from '../model/team'
import { trackRoleOf } from '../model/projectTasks'
import { BOT_TEMPLATES } from '../model/templates'
import { newBotFromTemplate } from '../model/botModel'
import { architectPreference } from '../model/memberPreferences'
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
    const role = trackRoleOf(bot) ?? (bot.templateId === 'environment' ? 'environment' : 'architect')
    if ((role === 'architect' || role === 'environment') && id !== role) return []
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
  const feedback = bot && bot.instruction !== architectTemplate.instruction
    ? architectPreference(bot.instruction).trim() : ''
  return { engine: bot?.engine ?? readHarnessSelection(), ...(feedback && { feedback }) }
}

type Profile = ReturnType<typeof memberProfiles>[number] & { recipe?: Omit<Bot, 'threads'> }
type Catalog = { revision: number; members: Profile[] }
const MIGRATED = 'fengmotion:member-migration:v2'
const PENDING = 'fengmotion:member-pending:v2'
const defaultsAt = '2026-12-28T00:00:00.000Z'
const defaultNames = new Set(['小羽', '阿墨', '小字', '白白', '小帧', '析木', '析境'])

function payload(bots: Bot[]) {
  const recipes: Record<string, Omit<Bot, 'threads'>> = {}
  const members = memberProfiles(bots)
  for (const bot of bots) {
    const recipe: Partial<Bot> = { ...bot }
    delete recipe.threads
    recipes[registryId(bot, bots)] = recipe as Omit<Bot, 'threads'>
  }
  return { members, recipes }
}

/** 有完整配方时始终以服务端为准。旧版本仅同步过执行字段，首次读取补齐本机表单和头像。 */
export function readMembers(catalog: Catalog, local: Bot[], migrate: boolean) {
  const previous = new Map(local.map(bot => [registryId(bot, local), bot]))
  const result = catalog.members.map((item, index) => {
    const old = previous.get(item.id)
    previous.delete(item.id)
    if (item.recipe) return parseBot(item.recipe, index)
    const template = BOT_TEMPLATES.find(t => t.id === item.id) ?? null
    if (migrate && old && (identity(old).name === item.name || (defaultNames.has(item.name) && !item.harness && !item.instruction))) return old
    const bot = newBotFromTemplate(template, defaultsAt, old?.id ?? (template ? 'builtin-' + item.id : item.id.replace(/^member-/, '')))
    if (!template && item.role !== 'architect') bot.trackRole = item.role as Bot['trackRole']
    if (item.name !== identity(bot).name) bot.name = item.name
    if (item.instruction && !['architect', 'environment'].includes(item.id)) bot.instruction = item.instruction + '\n' + bot.inputs.map(i => '{{' + i.key + '}}').join('\n')
    if (item.harness) bot.engine = { harness: item.harness, model: item.model ?? undefined, reasoningEffort: item.reasoningEffort ?? undefined }
    return bot
  })
  return migrate ? [...result, ...previous.values()] : result
}

type Payload = ReturnType<typeof payload>
type Changes = { revision?: number; updated: string[]; removed: string[] }
const VERSION = 'fengmotion:member-revision:v2'
let revision: number | undefined
let saved: Payload | undefined
let baseline: Payload | undefined
let queue = Promise.resolve()
let pending: number | undefined
let warned = false
const cache = (key: string) => { try { return localStorage.getItem(key) } catch { return null } }
function mark(key: string, value: string) {
  try { if (value) localStorage.setItem(key, value); else localStorage.removeItem(key) } catch { /* SQLite 仍可用 */ }
}

// 本地只记录待提交的成员标识。线程与运行更新不会把旧名册重新写到 SQLite。
function pendingChanges(): Changes {
  const raw = cache(PENDING)
  if (raw) {
    try {
      const edits = JSON.parse(raw)
      if (Array.isArray(edits?.updated) && Array.isArray(edits?.removed)) return edits
    } catch { /* 忽略损坏的标记 */ }
  }
  return { revision: revision ?? (Number(cache(VERSION)) || undefined), updated: [], removed: [] }
}

function recordChanges(next: Payload) {
  if (baseline) {
    const edits = pendingChanges()
    const updated = new Set(edits.updated)
    const removed = new Set(edits.removed)
    for (const [id, bot] of Object.entries(next.recipes)) {
      if (JSON.stringify(bot) !== JSON.stringify(baseline.recipes[id])) {
        updated.add(id)
        removed.delete(id)
      }
    }
    for (const id of Object.keys(baseline.recipes)) {
      if (!(id in next.recipes)) { updated.delete(id); removed.add(id) }
    }
    if (updated.size || removed.size) mark(PENDING, JSON.stringify({ ...edits, updated: [...updated], removed: [...removed] }))
  }
  baseline = next
}

export function reconcileMembers(catalog: Catalog, local: Bot[], migrate: boolean, edits: Changes) {
  const remote = readMembers(catalog, local, migrate)
  if (!edits.updated.length && !edits.removed.length) return remote
  const next = new Map(remote.map(bot => [registryId(bot, remote), bot]))
  const changed = new Set(edits.updated)
  for (const bot of local) {
    const id = registryId(bot, local)
    if (changed.has(id)) next.set(id, bot)
  }
  for (const id of edits.removed) next.delete(id)
  return [...next.values()]
}

async function synchronize(refresh = false) {
  const api = studioHttpApi().http
  if (revision === undefined || refresh) {
    const catalog = await api.get<Catalog>('/bot-members')
    if (!catalog.revision || !Array.isArray(catalog.members)) throw new Error('成员目录暂不可用')
    const current = getBotStoreSnapshot().bots
    recordChanges(payload(current))
    const edits = pendingChanges()
    const migrate = !cache(MIGRATED)
    const remote = readMembers(catalog, current, false)
    if ((edits.updated.length || edits.removed.length) && edits.revision && edits.revision !== catalog.revision) {
      // 离线期间其他窗口已提交。保留副本，避免把过期的模型或人设静默覆盖回服务端。
      mark(PENDING + ':conflict', JSON.stringify({ edits, recipes: payload(current).recipes }))
      mark(PENDING, '')
      edits.updated = []
      edits.removed = []
      toast('成员配置已在其他窗口更新，已载入服务端版本，本机离线编辑已保留副本。')
    }
    const loaded = reconcileMembers(catalog, current, migrate, edits)
    revision = catalog.revision
    mark(VERSION, String(revision))
    saved = payload(remote)
    baseline = payload(loaded)
    if (JSON.stringify(baseline) !== JSON.stringify(payload(current))) installMemberCatalog(loaded)
  }
  const next = payload(getBotStoreSnapshot().bots)
  if (JSON.stringify(next) !== JSON.stringify(saved)) {
    const ids = new Set(next.members.map(m => m.id))
    const removed = (saved?.members ?? []).map(m => m.id).filter(id => !ids.has(id))
    const response = await api.post<{ revision: number }>('/bot-members/sync', { ...next, removed, revision })
    if (!response.revision) throw new Error('未收到成员修订号')
    revision = response.revision
    mark(VERSION, String(revision))
    saved = next
    const current = payload(getBotStoreSnapshot().bots)
    mark(PENDING, '')
    baseline = next
    recordChanges(current)
  } else mark(PENDING, '')
  mark(MIGRATED, '1')
  warned = false
}

function enqueue(refresh = false) {
  queue = queue.then(() => synchronize(refresh)).catch(cause => {
    if (!warned) toast('成员同步未完成，正在使用本机副本。' + errorMessage(cause, '请检查本机服务'))
    warned = true
    revision = undefined
  })
}

export async function flushMemberProfiles() {
  window.clearTimeout(pending)
  enqueue()
  await queue
  if (warned) throw new Error('成员配置尚未同步，请重试。')
}

export function useMemberSync() {
  const { bots } = useBotStore()
  useEffect(() => {
    recordChanges(payload(bots))
    window.clearTimeout(pending)
    pending = window.setTimeout(() => enqueue(), revision === undefined ? 0 : 220)
  }, [bots])
  useEffect(() => {
    const retry = () => enqueue(true)
    window.addEventListener('online', retry)
    return () => window.removeEventListener('online', retry)
  }, [])
}
