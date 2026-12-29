import type { BotRun } from './types'
import type { ProjectBotTask } from './projectTasks'

type Entry = { key: string; time: number } & ({ run: BotRun } | { task: ProjectBotTask })

/** 两种来源使用独立身份。不能按角色、最近时间或同名项目猜测任务的归属。 */
export function dialogueEntries(projectId: string, memberId: string, registryId: string, runs: BotRun[], tasks: ProjectBotTask[]) {
  const entries: Entry[] = []
  for (const run of runs) {
    if (run.projectId === projectId && run.botId === memberId) {
      entries.push({ run, key: 'run:' + run.id, time: Date.parse(run.startedAt) || 0 })
    }
  }
  for (const task of tasks) {
    if (task.projectId === projectId && task.botId === registryId) {
      entries.push({ task, key: 'task:' + task.taskId, time: task.startedAt || Date.parse(task.updatedAt) || 0 })
    }
  }
  return entries.sort((a, b) => a.time - b.time || a.key.localeCompare(b.key))
}

/** 引用始终从当前对话的已完成稿件中解析，整份发送或明确拒绝，不静默截断或换成最新一版。 */
export function prepareMessage(text: string, entries: Entry[], quoteId?: string) {
  const run = quoteId ? entries.find(e => 'run' in e && e.run.id === quoteId) : undefined
  const quote = run && 'run' in run && run.run.state === 'completed' ? run.run.reply?.trim() : undefined
  const message = quote ? text.trim() + '\n\n引用稿件\n' + quote : text
  const error = quoteId && !quote ? '引用的稿件已不可用，请移除后再发送。'
    : message.length > 16000 ? '加上引用超过 16,000 字，请缩短内容或移除引用。' : ''
  return { message, quote, error }
}

/** 不猜时长。只有每一镜都给了明确秒数，才能按稿里的节奏切换文字。 */
export function storyboardTiming(shots: { duration: string }[]) {
  let end = 0
  const spans = []
  for (const { duration } of shots) {
    const seconds = Number(duration.trim().match(/^(\d+(?:\.\d+)?)\s*(?:秒|s)$/i)?.[1])
    if (!Number.isFinite(seconds) || seconds <= 0) return null
    const start = end
    end += seconds
    spans.push({ start, end })
  }
  return spans.length ? { spans, total: end } : null
}
