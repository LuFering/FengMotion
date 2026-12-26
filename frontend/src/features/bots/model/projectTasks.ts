import type { StatusStyle } from '@/shared/lib/status'
import type { Bot } from './types'

/** 工作台派遣由后端持有，不能拿本机稿件的采用状态替代。 */
export interface ProjectBotTask {
  taskId: string
  projectId: string
  sessionId: string
  requestId: string
  botId: 'subtitle' | 'visual' | 'review'
  capability: string
  state: 'queued' | 'running' | 'cancelling' | 'cancelled' | 'failed' | 'interrupted' | 'awaiting_info' | 'delivered' | 'applied' | 'unchanged'
  summary: string
  updatedAt: string
  changedFiles?: string[] | null
  track?: string | null
  maxChars?: number | null
  replacement?: string | null
  match?: 'replacement' | 'expectedSha256' | null
  sha256?: string | null
  question?: string | null
  choices?: string[] | null
  error?: string | null
  frames?: number[] | null
  sourceHash?: string | null
  candidateHash?: string | null
  afterHash?: string | null
  previousTaskId?: string | null
  /** 当前项目的同源后续任务已经带回答案，由列表关系推导，服务端原状态不变。 */
  answered?: boolean
}

const states: Record<ProjectBotTask['state'], StatusStyle> = {
  queued: { s: 'running', label: '排队中' },
  running: { s: 'running', label: '执行中' },
  cancelling: { s: 'running', label: '正在停止' },
  cancelled: { s: 'idle', label: '已停止' },
  failed: { s: 'failed', label: '执行失败' },
  interrupted: { s: 'failed', label: '执行中断' },
  awaiting_info: { s: 'waiting', label: '等你确认' },
  delivered: { s: 'waiting', label: '已交付 · 待应用' },
  applied: { s: 'done', label: '已应用到工作稿' },
  unchanged: { s: 'done', label: '已检查 · 无改动' },
}

export const projectTaskState = (task: ProjectBotTask): StatusStyle => task.answered && task.state === 'awaiting_info'
  ? { s: 'done', label: '已回答' } : states[task.state] ?? { s: 'waiting', label: '状态未知' }
export const projectTaskActive = (task: ProjectBotTask) => projectTaskState(task).s === 'running'
export const canCancelTask = (task: ProjectBotTask) => task.state === 'queued' || task.state === 'running'
export const canApplyTask = (task: ProjectBotTask) => task.state === 'delivered' && !!task.sourceHash?.trim()
const capabilities = {
  subtitle: { id: 'subtitle.reflow.v1', title: '字幕语义断行', description: '调整视频中带时间码的字幕断点，保留原文和时间。' },
  visual: { id: 'asset.repair.v1', title: '素材缺件修复', description: '查找缺失的图片。找不到原件时，先和你确认替代素材。' },
  review: { id: 'render.repair.v1', title: '试渲与入口修复', description: '试渲工程并修复失效的入口或合成。多个合成可用时，先和你确认。' },
} as const
export const projectTaskAbility = (bot: Bot) => bot.templateId && Object.hasOwn(capabilities, bot.templateId)
  ? capabilities[bot.templateId as keyof typeof capabilities] : null
export const knownProjectTask = (task: ProjectBotTask) => Object.hasOwn(capabilities, task.botId)
  && capabilities[task.botId].id === task.capability
export const projectTaskTitle = (task: ProjectBotTask) => capabilities[task.botId]?.title || '工作台任务'

/** 仅缩写后端为本任务生成的字幕副本。原始相对路径保留在文件详情。 */
export function projectFileLabel(task: ProjectBotTask, file: string) {
  if (task.botId === 'subtitle') {
    const name = 'public/captions/reflow-' + task.taskId
    if (file === name + '.json') return '新版字幕轨 · JSON'
    if (file === name + '.srt') return '外挂字幕 · SRT'
  }
  return file
}

export function markAnsweredTasks(items: ProjectBotTask[]) {
  const byId = new Map(items.map((item) => [item.taskId, item]))
  const answered = new Set<string>()
  for (const item of items) {
    const prior = item.previousTaskId && byId.get(item.previousTaskId)
    if (prior && prior.state === 'awaiting_info' && prior.sessionId === item.sessionId && prior.capability === item.capability
        && prior.projectId === item.projectId && prior.taskId !== item.taskId) answered.add(prior.taskId)
  }
  return items.map((item) => answered.has(item.taskId) ? { ...item, answered: true } : item)
}

/** 只从已按更新时间降序排列的同项目任务里挑选。执行和未答优先于历史成果。 */
export const featuredTask = (items: ProjectBotTask[]) => items.find(projectTaskActive)
  ?? items.find((item) => item.state === 'awaiting_info' && !item.answered) ?? items[0]

/** 工作台按内置角色派遣。用户复制成员后，任务仍只挂在最先创建的那位成员名下。 */
export function tasksByMember(projectId: string | null, members: Bot[], tasks: ProjectBotTask[]) {
  const owners = new Map<string, Bot>()
  for (const member of members) {
    if (!member.templateId) continue
    const previous = owners.get(member.templateId)
    if (!previous || member.createdAt < previous.createdAt) owners.set(member.templateId, member)
  }
  const results = new Map<string, ProjectBotTask[]>()
  for (const task of tasks) {
    const member = owners.get(task.botId)
    if (task.projectId !== projectId || !member || !knownProjectTask(task)) continue
    const group = results.get(member.id) ?? []
    group.push(task)
    results.set(member.id, group)
  }
  return results
}
