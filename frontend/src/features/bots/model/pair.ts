import { scriptShots, threadOf } from './botModel'
import { identity, primaryField, type ComposerDraft } from './team'
import type { Bot, BotRun, ShotSource } from './types'

export function partnerFor(bot: Bot, members: Bot[]) {
  const preferred = bot.templateId === 'script' ? 'visual' : 'script'
  return members.find((b) => b.id !== bot.id && b.templateId === preferred)
    ?? members.find((b) => b.id !== bot.id)
}

export function readShotSource(value: unknown): ShotSource | undefined {
  if (!value || typeof value !== 'object') return
  const { botId, runId, index, number, name, scene } = value as Partial<ShotSource>
  if (typeof botId !== 'string' || !botId || typeof runId !== 'string' || !runId
    || typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0
    || typeof number !== 'string' || typeof name !== 'string' || typeof scene !== 'string') return
  return { botId, runId, index, number, name, scene }
}

/** 一次只交接一镜。换镜时只替换上次原样插入的部分，不能覆盖用户修改。 */
export function prepareShot(projectId: string, from: Bot, run: BotRun, index: number, to: Bot, draft: ComposerDraft): ComposerDraft | null {
  if (run.projectId !== projectId || from.templateId !== 'script' || run.botId !== from.id
    || from.id === to.id || run.state !== 'completed' || !run.reply || !Number.isSafeInteger(index)) return null
  const shot = scriptShots(run.reply)?.[index]
  if (!shot) return null
  const field = threadOf(to, projectId) ? undefined : primaryField(to)
  const before = (field ? draft.values[field.key] : draft.text) ?? ''
  const previous = draft.source
  const id = shotKey(run.id, index)
  if (previous?.id === id && before.trim()) return { ...draft, assigning: true }
  if (previous?.shot && before.trim() && (!previous.inserted || !before.includes(previous.inserted))) return null

  const name = identity(from).name
  const number = shot.number || String(index + 1)
  const source: ShotSource = { botId: from.id, runId: run.id, index, number, name, scene: shot.scene }
  const request = to.templateId === 'visual'
    ? '请只为这一镜设计构图、光线和运镜，给出 3 至 5 个 #RRGGBB 色值。'
    : '请只根据这一镜完成' + (to.deliverable || '本次任务') + '。'
  const inserted = [request, ['镜头 ' + number, shot.duration].filter(Boolean).join(' · '),
    '画面：' + shot.scene, '口播：' + shot.voice].join('\n')
  const content = previous?.inserted && before.includes(previous.inserted)
    ? before.replace(previous.inserted, () => inserted)
    : [before, inserted].filter(Boolean).join('\n\n')
  return {
    ...draft, assigning: true, source: { id, label: name + ' · 镜头 ' + number, shot: source, inserted },
    ...(field ? { values: { ...draft.values, [field.key]: content } } : { text: content }),
  }
}

export function replyColors(reply: string) {
  return [...new Set(reply.toUpperCase().match(/#[A-F0-9]{6}\b/g))].slice(0, 5)
}

/** 同一镜可以有多版，只定位搭档当前会话的最新成稿，采用标记独立保留。 */
export function pairedResults(projectId: string, partner: Bot, runs: BotRun[], adopted: ReadonlySet<string>) {
  const thread = threadOf(partner, projectId)
  const results = new Map<string, { run: BotRun; adopted: boolean }>()
  for (const run of runs) {
    if (!thread || run.projectId !== projectId || run.sessionId !== thread || run.botId !== partner.id
      || !run.shot || run.state !== 'completed' || !run.reply?.trim()) continue
    const key = shotKey(run.shot.runId, run.shot.index)
    const prior = results.get(key)
    results.set(key, {
      run: prior && Date.parse(prior.run.startedAt) > Date.parse(run.startedAt) ? prior.run : run,
      adopted: adopted.has(run.id) || !!prior?.adopted,
    })
  }
  return results
}

export const shotKey = (runId: string, index: number) => JSON.stringify([runId, index])
