import { statusOf } from '@/shared/lib/status'
import { DOMAINS, type Domain } from '../agents/catalog'
import type { AgentContextValue } from '../agents/context'
import { registryId } from '../services/memberProfiles'
import { identity } from './team'
import type { Bot } from './types'

// 角标只接收来源标识与状态文案。任务正文、操作与权限始终归原实况持有。
const marks = {
  approval: statusOf('waiting'), question: statusOf('waiting'), review: statusOf('waiting'),
  failed: statusOf('failed'), unknown: statusOf('waiting'), working: statusOf('running'),
  queued: statusOf('running'), done: statusOf('done'),
}
export type PartnerMark = keyof typeof marks
export interface PartnerSignal {
  id: string
  projectId?: string | null
  memberId?: string
  registryId?: string
  taskId?: string
  label: string
  mark: PartnerMark
}
type PartnerIdentity = { bot: Bot; domain?: Domain } | { bot?: undefined; domain: Domain }
export type PartnerLive = PartnerSignal & PartnerIdentity & {
  owner: string
  name: string
  local: boolean
  s: (typeof marks)[PartnerMark]['s']
}
const priority = Object.keys(marks) as PartnerMark[]

/** 每位搭档占一个位置，取最需处理的消息。其他委托仍可在主岛逐项查看。 */
export function partnerActivity(members: Bot[], projectId: string | undefined, signals: PartnerSignal[],
  active?: AgentContextValue['active']) {
  const current = new Map<string, PartnerLive>()
  const byRegistry = new Map(members.map(bot => [registryId(bot, members), bot]))
  const accept = (item: PartnerSignal, domain?: Domain) => {
    if (item.projectId != null && item.projectId !== projectId) return
    const bot = item.memberId ? members.find(m => m.id === item.memberId)
      : item.registryId ? byRegistry.get(item.registryId) : undefined
    const partner = bot ? { bot, owner: registryId(bot, members), name: identity(bot).name }
      : domain && !item.memberId && !item.registryId ? { domain, owner: domain, name: DOMAINS[domain].name } : null
    if (!partner) return
    const prev = current.get(partner.owner)
    if (prev && priority.indexOf(prev.mark) <= priority.indexOf(item.mark)) return
    current.set(partner.owner, { ...item, ...partner, local: !!domain, s: marks[item.mark].s })
  }
  if (active?.domain) {
    const { id, projectId, memberId, registryId, phase, step } = active
    accept({ id, projectId, memberId, registryId, label: step, mark: phase === 'approval' ? 'approval' : 'working' }, active.domain)
  }
  for (const signal of signals) accept(signal)
  const rank = (item: PartnerLive) => item.bot ? members.indexOf(item.bot) : -1
  return [...current.values()].sort((a, b) => priority.indexOf(a.mark) - priority.indexOf(b.mark) || rank(a) - rank(b))
}
