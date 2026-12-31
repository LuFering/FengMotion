import type { IslandSignal } from '@/shared/lib/islandSignals'
import type { ProjectBotTask } from '@/features/bots/model/projectTasks'
import { identity } from '@/features/bots/model/team'
import { newBotFromTemplate } from '@/features/bots/model/botModel'
import { BOT_TEMPLATES } from '@/features/bots/model/templates'
import type { RenderUpdate } from '@/api/sourceRender'
import type { CreationUpdate } from '@/features/creation/services/creationClient'
import type { TaskRecord } from '@/features/creation/hooks/useAgentTasks'
import type { ChatMessage } from '@/features/chat/hooks/useChat'
import { creationPhaseLabel, creationTimerStart, isRunningState } from '@/features/chat/model/creationTurn'
import { botReplyState } from '@/features/bots/model/botModel'
import type { Bot, BotRun } from '@/features/bots/model/types'
import { isSubtitleRunning, type BotProgress } from '@/features/chat/services/botProgress'
import { TASK_STATUS_LABEL, type StatusKey } from '@/shared/lib/status'

export interface IslandTarget {
  version?: number
  approvalId?: string
  projectId: string | null
  sessionId?: string | null
  messageId?: string | null
  botId?: string
  workflowId?: string
  requestId?: string
  taskId?: string
  registryId?: string
  trackId?: string
  repository?: string
  destination?: IslandSignal['destination']
}
export interface Activity extends IslandTarget {
  id: string
  /** 审批仍回到发起的工作台会话，成员身份只用于角标。 */
  approvalMemberId?: string
  status: Exclude<StatusKey, 'idle'> | 'cancelled' | 'unknown'
  stage: string
  /** running 也包含排队、已受理和停止请求，只有实际执行阶段显示流光。 */
  executing?: boolean
  source: 'creation' | 'render' | 'task' | 'chat' | 'bot' | IslandSignal['source']
  progress?: number
  frameTag?: string
  thumb?: string
  monitorRetry?: boolean
  ambient?: boolean
  task?: ProjectBotTask
  stop?: () => void
  delegate?: { name?: string; face?: Activity['face']; executing: boolean; taskId: string }
  startedAt?: number | null
  botName?: string
  face?: Pick<Bot, 'icon' | 'tone'> & { portrait: string | null }
  canDelegate?: boolean
  delegation?: string
  mock?: boolean
  expires?: number
}
const time = (value?: string | null) => value && Number.isFinite(Date.parse(value)) ? Date.parse(value) : null

export function creationActivity(update: CreationUpdate): Activity {
  const { projectId, requestId, workflowId, mode, job } = update
  const base = { id: JSON.stringify(['creation', projectId, requestId]), source: 'creation' as const,
    projectId, requestId, workflowId, sessionId: job?.sessionId, messageId: job?.userMessageId }
  const unknown = { ...base, status: 'unknown' as const, stage: '制作结果待确认' }
  if (!job) return unknown
  const { state, phase, result } = job
  if (isRunningState(state)) {
    const queued = state !== 'cancelling' && (state === 'queued' || job.queued === true)
    const accepted = state === 'accepted' && !queued && !job.startedAt
    const ahead = job.queueAhead
    const stage = state === 'cancelling' ? '正在停止' : queued ? (ahead != null && ahead > 0 ? '排队中 · 前方 ' + ahead + ' 项' : '排队中')
      : accepted ? '已受理' : phase === 'working' ? (mode === 'ask' ? '正在回复' : '正在制作') : creationPhaseLabel(phase)
    const startedAt = accepted ? null : creationTimerStart({ queued, phase, phaseStartedAt: time(job.phaseStartedAt), runStartedAt: time(job.startedAt) ?? time(job.createdAt) })
    const executing = !queued && !accepted && state !== 'cancelling'
    const canDelegate = executing && phase !== 'rendering' && !workflowId
    return { ...base, status: 'running', stage, startedAt, executing, canDelegate, frameTag: job.progressFrame?.etag }
  }
  if (state === 'cancelled') return { ...base, status: 'cancelled', stage: '已停止' }
  if (state === 'failed' || state === 'interrupted' || result?.state === 'failed') {
    return { ...base, status: 'failed', stage: state === 'interrupted' ? '制作中断' : '制作失败' }
  }
  if (!result) return unknown
  if (state === 'awaiting_info') {
    const answered = mode === 'ask' && !result.sketches?.length && botReplyState('awaiting_info', mode, result.reply) === 'completed'
    return answered ? { ...base, status: 'done', stage: '已答复' } : { ...base, status: 'waiting', stage: '等你补充' }
  }
  if (state === 'edited') return { ...base, status: 'done', stage: '工作稿已更新' }
  if (state === 'rendered' && result.artifactPath) return { ...base, status: 'done', stage: '已出片' }
  return unknown
}

export function isStageExecuting(item: Activity) {
  return item.status === 'running' && (item.delegation ? item.delegate?.executing ?? isSubtitleRunning(item.delegation) : !!item.executing)
}

export function matchingRun(update: CreationUpdate, runs: BotRun[]) {
  const { job } = update
  return runs.find(r => r.projectId === update.projectId && r.id === update.requestId
    && (!job?.sessionId || r.sessionId === job.sessionId) && (!job?.userMessageId || r.userMessageId === job.userMessageId))
}

export function registryFace(id: string | undefined, bots: Bot[]) {
  const template = BOT_TEMPLATES.find(t => t.id === id)
  const bot = id?.startsWith('member-') ? bots.find(b => 'member-' + b.id === id)
    : template && (bots.filter(b => b.templateId === id && !b.copyOfTemplate).sort((a,b) => a.createdAt.localeCompare(b.createdAt))[0]
      ?? newBotFromTemplate(template, '', template.id))
  if (!bot) return {}
  const { name, portrait } = identity(bot)
  return { name, face: { icon: bot.icon, tone: bot.tone, portrait } }
}

export function applyBotProgress(items: Activity[], progress: BotProgress, bots: Bot[] = []) {
  const parent = items.find(item => item.source === 'creation' && item.status === 'running' && item.canDelegate && !item.botId
    && item.projectId === progress.projectId && item.sessionId === progress.sessionId && item.requestId === progress.requestId)
  if (!parent || (parent.delegation === progress.label && parent.delegate?.taskId === progress.taskId)) return items
  const delegate = { ...registryFace(progress.botId, bots), taskId: progress.taskId, executing: progress.executing }
  return items.map(item => item === parent ? { ...item, delegation: progress.label, delegate } : item)
}

export function renderActivity({ projectId, requestId, state, startedAt }: RenderUpdate): Activity {
  const stage = {
    accepted: '出片已受理', running: '正在渲染视频', rendered: '已出片', settled: '出片记录已更新',
    cancelled: '已停止', failed: '出片失败', unknown: '出片结果待确认',
  }[state]
  return { id: JSON.stringify(['render', projectId, requestId]), projectId, requestId, source: 'render', stage,
    status: state === 'rendered' || state === 'settled' ? 'done' : state === 'accepted' ? 'running' : state,
    executing: state === 'running', startedAt: time(startedAt) }
}

/** 旧任务列表会混入整页历史。只对已经上岛的活动计算终态，切换会话丢失的消息不猜结果。 */
export function localActivities(messages: ChatMessage[], records: TaskRecord[], openProject: string | null, cancel?: (id: string) => void): Activity[] {
  const items: Activity[] = []
  const taskIds = new Set(records.map(record => record.task.id))
  for (const { task, request, projectId } of records) {
    const state = task.status
    items.push({ id: 'task:' + task.id, source: 'task', projectId: projectId ?? request?.projectId ?? null,
      status: state === 'awaiting_info' ? 'waiting' : state === 'completed' ? 'done' : state === 'failed' || state === 'cancelled' ? state : 'running',
      executing: state === 'running' || state === 'building',
      stop: cancel && (() => cancel(task.id)), stage: TASK_STATUS_LABEL[state], startedAt: state === 'queued' ? null : time(task.createdAt), mock: task.mock })
  }
  for (const msg of messages) {
    if (msg.role !== 'ai' || (msg.taskId && taskIds.has(msg.taskId))) continue
    const status = msg.streaming ? 'running' : msg.stopped ? 'cancelled' : msg.failed ? 'failed' : 'done'
    items.push({ id: 'chat:' + msg.id, source: 'chat', projectId: msg.projectId ?? openProject, sessionId: msg.sessionId,
      status, executing: status === 'running', stage: status === 'running' ? '正在回复' : status === 'failed' ? '回复失败' : '已答复', startedAt: msg.at, mock: msg.demo })
  }
  return items
}

const rank = { waiting: 0, failed: 1, unknown: 1, running: 2, done: 3, cancelled: 4 }
export const activityPriority = (item: Activity) => item.approvalId ? -1 : item.status === 'waiting' && item.source === 'system' ? 2.5
  : item.task?.state === 'delivered' ? .5 : rank[item.status]
export function updateActivities(items: Activity[], next: Activity, now: number): Activity[] {
  const prev = items.find(item => item.id === next.id)
  if (next.status !== 'running' && prev?.status !== 'running' && prev?.status !== 'unknown') return items
  // 同一任务换阶段或队列前移时原位更新，避免打断用户正在看的另一项。
  if (prev && prev.status === next.status) {
    const sameOwner = prev.botId === next.botId && prev.sessionId === next.sessionId && prev.messageId === next.messageId
    if (sameOwner && next.canDelegate && prev.delegation) next = { ...next, delegation: prev.delegation, delegate: prev.delegate }
    if (next.status === 'unknown' || (sameOwner && prev.frameTag === next.frameTag && prev.stage === next.stage && prev.startedAt === next.startedAt && prev.canDelegate === next.canDelegate)) return items
    return items.map(item => item.id === next.id ? next : item)
  }
  const rest = items.filter(item => item.id !== next.id && !(next.status === 'running' && item.status !== 'running'
    && next.projectId && item.projectId === next.projectId && item.source === next.source && item.sessionId === next.sessionId))
  if (next.status === 'cancelled') return rest
  const item = next.status === 'unknown' && prev ? { ...prev, status: next.status, stage: next.stage, delegation: undefined, delegate: undefined } : next
  return [{ ...item, expires: item.status === 'done' ? now + 5500 : undefined }, ...rest].sort((a, b) => activityPriority(a) - activityPriority(b))
}
