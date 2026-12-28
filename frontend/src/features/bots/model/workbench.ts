import { isTerminal, scriptShots, scriptVoiceover, threadOf } from './botModel'
import { handoffRun, identity } from './team'
import type { Bot, BotAdoption, BotLaunch, BotRun, BotRunState } from './types'

/** 不靠角色名、镜号或项目上最近的会话猜搭档。两边都要仍在对应对话中。 */
export function pairSource(projectId: string, bot: Bot, run: BotRun, bots: Bot[], runs: BotRun[]) {
  const shot = run.shot
  if (!shot || run.projectId !== projectId || run.botId !== bot.id || run.sessionId !== threadOf(bot, projectId)
    || shot.botId === bot.id) return
  const partner = bots.find((b) => b.id === shot.botId && b.templateId === 'script')
  const source = partner && runs.find((r) => r.id === shot.runId && r.projectId === projectId
    && r.botId === partner.id && r.sessionId === threadOf(partner, projectId) && r.state === 'completed')
  const row = source?.reply && scriptShots(source.reply)?.[shot.index]
  if (row && row.scene === shot.scene && (row.number || String(shot.index + 1)) === shot.number) return shot
}

export function resolveBotLaunch(launch: BotLaunch | undefined, bots: Bot[], runs: BotRun[]) {
  if (!launch || launch.view === 'members' || launch.view === 'presets') return
  if (launch.view === 'crew') {
    const target = bots.find(b => launch.registryId === (b.templateId && !b.copyOfTemplate ? b.templateId : 'member-' + b.id))
    return target && { botId: target.id, panel: launch.configure ? { view: 'edit' as const, focus: null }
      : launch.taskId ? { view: 'dispatch' as const, taskId: launch.taskId } : undefined }
  }
  if (launch.view === 'template') {
    const preview = bots.find(b => b.templateId === launch.templateId)
    return preview && { botId: preview.id }
  }
  const { projectId, botId } = launch
  const bot = bots.find((b) => b.id === botId)
  if (!bot) return
  if (launch.view === 'chat') return { botId }
  const run = runs.find((r) => r.projectId === projectId && r.botId === botId && r.id === launch.runId)
  if (!run || run.sessionId !== threadOf(bot, projectId) || launch.view === 'history') {
    return { botId, panel: { view: 'overview' as const } }
  }
  if (launch.view === 'flow') return { botId, panel: { view: 'flow' as const, sessionId: run.sessionId } }
  const jump = pairSource(projectId, bot, run, bots, runs)
  return { botId, jump, pair: jump ? { project: projectId, ids: [jump.botId, botId] } : null }
}

export interface MemberDraftStatus { assigning?: boolean; sending?: boolean; error?: string | null; text?: string }

/** 每位成员只列最近一轮。已重开对话的旧作业可从角色记录回看，不覆盖新对话。 */
export function projectBotTasks(projectId: string, bots: Bot[], runs: BotRun[], adoptions: BotAdoption[],
  draftOf: (id: string) => MemberDraftStatus = () => ({})) {
  const latest = new Map<string, BotRun>()
  for (const run of runs) {
    if (run.projectId !== projectId) continue
    const prior = latest.get(run.botId)
    if (!prior || Date.parse(run.startedAt) > Date.parse(prior.startedAt)) latest.set(run.botId, run)
  }
  return bots.flatMap((bot) => {
    const run = latest.get(bot.id)
    const draft = draftOf(bot.id)
    const active = run && !isTerminal(run.state)
    const pending = !active && (draft.sending || draft.error || draft.assigning)
    if (!run && !pending) return []
    const current = run && run.sessionId === threadOf(bot, projectId)
    const history = !pending && !current
    const adopted = run?.state === 'completed' && adoptions.some((a) => a.projectId === projectId && a.botId === bot.id && a.runId === run.id)
    const state: BotRunState | 'adopted' | 'pending' = pending ? draft.sending ? 'submitting' : draft.error ? 'failed' : 'pending'
      : adopted ? 'adopted' : run?.state ?? 'pending'
    const priority = active || draft.sending ? 0 : history ? 4
      : ['failed', 'unknown', 'awaiting_info', 'pending'].includes(state) ? 1
      : state === 'completed' ? 2 : 3
    return [{ bot, state, priority, history, run: pending ? undefined : run, draft,
      source: !pending && run ? pairSource(projectId, bot, run, bots, runs) : undefined }]
  }).sort((a, b) => a.priority - b.priority || (Date.parse(b.run?.startedAt ?? '') || 0) - (Date.parse(a.run?.startedAt ?? '') || 0))
}

/** 只引用所选版本的本机原文。标题保留当时的交付物和镜号，避免多次采用后混淆。 */
export function adoptedReference(projectId: string, entry: BotAdoption, bots: Bot[], runs: BotRun[], adoptions: BotAdoption[]) {
  if (entry.projectId !== projectId) return
  const bot = bots.find((b) => b.id === entry.botId)
  const run = handoffRun(projectId, entry.botId, entry.runId, runs, adoptions)
  if (!bot || !run?.reply) return
  const name = identity(bot).name
  const title = entry.heading.replace(/^#+\s*/, '').trim() || [name, bot.deliverable].filter(Boolean).join(' · ')
  return { bot, title, text: run.reply, voice: bot.templateId === 'script' ? scriptVoiceover(run.reply) : null }
}
