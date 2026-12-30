import type { Bot, BotAdoption, BotRun, ShotSource } from './types'
import { BOT_TEMPLATES } from './templates'
import { scriptVoiceover, threadOf } from './botModel'

const roles: Record<string, { name: string; role: string; specialty: string }> = {
  environment: { name: '析境', role: '环境勘景员', specialty: '勘查授权环境、记录界面交互与来源' },
  architect: { name: '析木', role: '技能架构师', specialty: '解读技能包、梳理依赖与制作步骤' },
  script: { name: '小羽', role: '创意编导', specialty: '擅长故事构思、分镜与镜头节奏' },
  polish: { name: '阿墨', role: '文案策划', specialty: '擅长润色口播、调整语气与表达节奏' },
  visual: { name: '小帧', role: '视觉导演', specialty: '擅长画面构图、光线与色彩搭配' },
  review: { name: '白白', role: '审片员', specialty: '依据文字资料检查叙事和节奏' },
  subtitle: { name: '小字', role: '字幕编辑', specialty: '擅长字幕断句与阅读节奏' },
}

export function identity(bot: Bot) {
  const template = BOT_TEMPLATES.find((t) => t.id === bot.templateId)
  const role = template && roles[template.id]
  const name = role && bot.name === template.name ? role.name : bot.name.trim() || '未命名 Bot'
  const title = role && name !== role.role ? name + ' · ' + role.role : name
  const specialty = role && bot.description === template.description ? role.specialty : bot.description || bot.deliverable
  // 用户手动更换图标或色标后沿用其选择。
  const portrait = template && bot.icon === template.icon && bot.tone === template.tone ? ['architect', 'environment'].includes(template.id) ? null : template.id : null
  return { name, title, specialty, portrait }
}

export interface ComposerDraft {
  values: Record<string, string>
  text: string
  assigning?: boolean
  intent?: string
  quoteId?: string
  source?: { id: string; label: string; shot?: ShotSource; inserted?: string }
}

export function primaryField(bot: Bot) {
  return bot.inputs.find((input) => input.required) ?? bot.inputs[0]
}

/** 只取明确标记的正文，分段不明确时保留原文供人核对。 */
export function polishedCopy(text: string) {
  const sections = text.trim().match(/^(?:#{1,6}\s*)?(?:\*\*)?润色稿[：:]?(?:\*\*)?[：:]?\s*\n([\s\S]+?)\n+(?:#{1,6}\s*)?(?:\*\*)?主要改动(?:\*\*)?[：:]?\s*\n/)
  return sections?.[1]?.trim() || null
}

/** 交接只读取明确选中的本机采用快照，不能用另一轮结果顶替。 */
export function handoffRun(projectId: string, botId: string, runId: string, runs: BotRun[], adoptions: BotAdoption[]) {
  if (!adoptions.some((a) => a.projectId === projectId && a.botId === botId && a.runId === runId)) return undefined
  return runs.find((r) => r.projectId === projectId && r.botId === botId && r.id === runId && r.state === 'completed' && r.reply?.trim())
}

/** 预览与预填走同一份内容选择规则。 */
export function handoffContent(from: Bot, run: BotRun, to: Bot) {
  if (from.id !== run.botId || from.id === to.id || run.state !== 'completed' || !run.reply?.trim()) return null
  const voice = from.templateId === 'script' && (to.templateId === 'polish' || to.templateId === 'subtitle')
    ? scriptVoiceover(run.reply) : null
  const copy = from.templateId === 'polish' && to.templateId === 'subtitle' ? polishedCopy(run.reply) : null
  return { text: voice || copy || run.reply, excerpt: voice ? '分镜口播' : copy ? '润色稿' : null }
}

/** 只预填草稿，保留已有输入，重复交接保留对方已编辑的内容。 */
export function handoffDraft(projectId: string, from: Bot, run: BotRun, to: Bot, draft: ComposerDraft): ComposerDraft {
  if (run.projectId !== projectId) return draft
  const content = handoffContent(from, run, to)
  if (!content) return draft
  if (draft.source?.id === run.id) return { ...draft, assigning: true }
  const { text, excerpt } = content
  const source = { id: run.id, label: identity(from).name + ' · ' + (excerpt || from.deliverable || '已采用稿件') }
  const append = (before: string | undefined, content: string) =>
    before?.includes(content) ? before : before?.trim() ? before + '\n\n' + content : content
  const field = primaryField(to)
  if (threadOf(to, projectId) || !field) {
    return { ...draft, assigning: true, source, text: append(draft.text, `请根据以下已采用的${source.label}制作${to.deliverable}。\n\n${text}`) }
  }
  return { ...draft, assigning: true, source, values: { ...draft.values, [field.key]: append(draft.values[field.key], text) } }
}

export function nextMember(bot: Bot, members: Bot[]) {
  const next: Record<string, string> = { script: 'polish', polish: 'subtitle', subtitle: 'review', visual: 'review' }
  const templateId = next[bot.templateId ?? '']
  const stage = ({ plan: 'copy', copy: 'post', post: 'review', review: null } as const)[bot.stage]
  return members.find((b) => b.id !== bot.id && b.templateId === templateId)
    ?? members.find((b) => b.id !== bot.id && b.stage === stage)
}
