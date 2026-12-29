import { isTerminal, newBotFromTemplate, threadOf } from './botModel'
import { getBotDrafts, setDrafts, taskKey } from './botDrafts'
import { createBot, getBotStoreSnapshot } from './botStore'
import { primaryField, type ComposerDraft } from './team'
import { BOT_TEMPLATES } from './templates'
import type { Bot, BotLaunch, BotRun, BotsPageProps } from './types'

export const newPreviews = () => BOT_TEMPLATES.map(t => newBotFromTemplate(t, new Date().toISOString(), crypto.randomUUID()))

/** 顶栏和成员页共用顺序、同模板替换规则。预览 id 仅在所属组件内有效。 */
export function availableMembers(bots: Bot[], previews: Bot[]) {
  const missing = previews.filter(p => !bots.some(b => b.templateId === p.templateId && !b.copyOfTemplate))
  const order = ['script', 'polish', 'visual', 'review', 'subtitle', 'architect', 'environment']
  const rank = (bot: Bot) => bot.templateId ? order.indexOf(bot.templateId) : order.length
  return [...bots, ...missing].sort((a, b) => rank(a) - rank(b))
}

export type MemberTarget = Extract<BotLaunch, { view: 'chat' | 'template' }>
type Project = BotsPageProps['projects'][number]
export function initialDraft(member: Bot, project: Project): ComposerDraft {
  const values: Record<string, string> = {}
  if (member.templateId === 'script' && member.inputs.some(i => i.key === 'duration') && project.targetDuration && project.targetDuration > 0) {
    values.duration = project.targetDuration + ' 秒'
  }
  return { values, text: '' }
}

// 成员栏的预检和准备草稿使用同一判断，旧对话中未结束的任务也要拦截。
export function memberBusy(projectId: string, botId: string, runs: BotRun[], sending: Record<string, boolean>) {
  return !!sending[taskKey(projectId, botId)] || runs.some(r => r.projectId === projectId && r.botId === botId && !isTerminal(r.state))
}

export const maxExcerpt = 20000
export function appendExcerpt(bot: Bot, projectId: string, draft: ComposerDraft, excerpt: string): ComposerDraft {
  const append = (value = '') => value === excerpt || value.endsWith('\n\n' + excerpt) ? value : value.trim() ? value + '\n\n' + excerpt : excerpt
  const field = primaryField(bot)
  if (!field || threadOf(bot, projectId)) return { ...draft, assigning: true, text: append(draft.text) }
  return { ...draft, assigning: true, values: { ...draft.values, [field.key]: append(draft.values[field.key]) } }
}

/** 仅在导航守卫放行后执行。浏览模板不建成员，显式预填沿用分配卡和窗口内草稿。 */
export function prepareMember(target: MemberTarget, project: Project, excerpt?: string): MemberTarget | string {
  const { projectId } = target
  if (project.id !== projectId) return '项目已切换，请重新选择'
  if (excerpt !== undefined && (!excerpt.trim() || excerpt.length > maxExcerpt)) return '请选择 1 到 20,000 字的文稿'
  const { bots, runs } = getBotStoreSnapshot()
  let member: Bot | undefined
  if (target.view === 'template') {
    const template = BOT_TEMPLATES.find(t => t.id === target.templateId)
    if (!template || bots.some(b => b.templateId === target.templateId && !b.copyOfTemplate)) return '成员已变化，请重新选择'
    if (!excerpt) return target
    member = createBot(template)
  } else member = bots.find(b => b.id === target.botId)
  if (!member) return '成员已移除，请重新选择'
  const { id: botId } = member
  if (excerpt) {
    const key = taskKey(projectId, botId)
    const { drafts, sending } = getBotDrafts()
    if (memberBusy(projectId, botId, runs, sending)) {
      return '成员正在处理上一条消息，请稍后再投递'
    }
    const current = drafts[key] ?? initialDraft(member, project)
    const draft = appendExcerpt(member, projectId, current, excerpt)
    setDrafts(prev => ({ ...prev, [key]: draft }))
  }
  return { view: 'chat', projectId, botId }
}
