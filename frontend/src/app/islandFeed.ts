import type { Bot } from '@/features/bots/model/types'
import type { PartnerSignal } from '@/features/bots/model/partnerActivity'
import { canApplyTask, projectTaskState, projectTaskTitle, type ProjectBotTask } from '@/features/bots/model/projectTasks'
import type { TaskSnapshot } from '@/features/bots/services/projectTaskStream'
import type { IslandSignal } from '@/shared/lib/islandSignals'
import { activityPriority, registryFace, type Activity } from './islandActivity'

export type RecentActivity = Activity & { at: number }
interface Feed {
  items: Activity[]
  history: RecentActivity[]
  snapshots: Map<string, Map<string, string>>
}
export const emptyFeed: Feed = { items: [], history: [], snapshots: new Map() }

export function replaceItems(feed: Feed, items: Activity[], now: number): Feed {
  if (feed.items === items) return feed
  let history = feed.history
  for (const item of feed.items) {
    if (item.status === 'running' || item.source === 'health' || items.some(i => i.id === item.id)) continue
    // 仅留导航与展示字段，不在历史里保存草稿、报告、操作或图片。
    const { id, source, stage, status, projectId, sessionId, messageId, botId, botName, face, registryId,
      taskId, trackId, workflowId, destination, mock } = item
    history = [{ id, source, stage, status, projectId, sessionId, messageId, botId, botName, face, registryId,
      taskId, trackId, workflowId, destination, mock, at: now }, ...history.filter(h => h.id !== id)].slice(0, 10)
  }
  return { ...feed, items, history }
}

export const dismissItem = (feed: Feed, id: string, now: number) =>
  replaceItems(feed, feed.items.filter(i => i.id !== id), now)

// 结构化事件有稳定身份，不能像旧对话快照一样按会话覆盖其他并行任务。
function upsert(items: Activity[], next: Activity, now: number) {
  const prev = items.find(i => i.id === next.id)
  if (next.status === 'cancelled') return prev ? items.filter(i => i !== prev) : items
  const item = { ...next, expires: next.status === 'done' || (next.ambient && next.status === 'failed') ? prev?.expires ?? now + (next.ambient ? 2500 : 5500) : undefined }
  if (prev?.status === item.status) return items.map(i => i === prev ? item : i)
  return [item, ...items.filter(i => i !== prev)].sort((a, b) => activityPriority(a) - activityPriority(b))
}

export function signalActivity(signal: IslandSignal, bots: Bot[]): Activity {
  const { source, status, progress } = signal
  const architect = source === 'skill' ? registryFace('architect', bots) : undefined
  return { ...signal, id: JSON.stringify([source, signal.projectId ?? null, signal.id]), projectId: signal.projectId ?? null,
    progress: progress != null && Number.isFinite(progress) ? Math.max(0, Math.min(1, progress)) : undefined,
    botName: architect?.name, face: architect?.face,
    ambient: source === 'proxy' && signal.id.startsWith('preview-render:')
      || signal.destination !== 'update' && status !== 'waiting' && status !== 'failed' && ['proxy','media','health','system'].includes(source) }
}
export function receiveSignal(feed: Feed, item: Activity, now: number) {
  return replaceItems(feed, upsert(feed.items, item, now), now)
}

function memberActivity(task: ProjectBotTask, bots: Bot[]): Activity {
  const { projectId, sessionId, requestId, taskId, botId, trackId, startedAt } = task
  const { name, face } = registryFace(botId, bots)
  const { s, label } = projectTaskState(task)
  const executing = task.state === 'running'
  return { id: JSON.stringify(['bot', projectId, taskId]), source: 'bot', projectId, sessionId, requestId, taskId, trackId,
    registryId: botId, botName: task.botName || name || '项目成员', face, task, executing,
    status: s === 'idle' ? 'cancelled' : s, startedAt: executing ? startedAt : null,
    stage: executing ? task.phase || projectTaskTitle(task) : label }
}

export function reconcileTasks(feed: Feed, snapshot: TaskSnapshot, bots: Bot[], now: number): Feed {
  const { projectId } = snapshot
  const previous = feed.snapshots.get(projectId)
  const known = new Map<string, string>()
  const hidden = new Set(snapshot.roster?.detached)
  let items = feed.items
  for (const task of snapshot.items) {
    if (hidden.has(task.taskId) || task.projectId !== projectId) continue
    const key = JSON.stringify([task.state, task.answered, task.phase, task.updatedAt, task.botName, task.sourceHash])
    known.set(task.taskId, key)
    if (previous?.get(task.taskId) === key) continue
    const item = memberActivity(task, bots)
    const present = items.some(i => i.id === item.id)
    if (!present && previous?.get(task.taskId) && item.status !== 'running') continue
    if (!previous && item.status !== 'running' && item.status !== 'waiting') continue
    items = upsert(items, item, now)
  }
  const visible = items.filter(i => i.source !== 'bot' || i.projectId !== projectId || known.has(i.taskId!))
  const snapshots = new Map(feed.snapshots)
  snapshots.set(projectId, known)
  return { ...replaceItems(feed, visible.length === items.length ? items : visible, now), snapshots }
}

export function withApprovals(items: Activity[], waiting: import('@/api/workflowContext').ApprovalTarget[]): Activity[] {
  if (!waiting.length) return items
  const approvals = waiting.map(target => ({
    ...target, id: 'approval:' + target.approvalId, status: 'waiting' as const, source: 'creation' as const, stage: '等待审批',
    approvalMemberId: items.find(i => i.source === 'creation' && i.botId && i.projectId === target.projectId
      && i.sessionId === target.sessionId && i.requestId === target.requestId)?.botId,
  }))
  // 旧工作流没有会话标识，仍按项目和请求替换。独立委托保留自己的操作入口。
  return [...approvals, ...items.filter(item => item.source === 'bot' || !waiting.some(target =>
    target.projectId === item.projectId && target.requestId === item.requestId
    && (item.sessionId == null || target.sessionId === item.sessionId)))]
}

// 岛上只读文件名，完整对象仍保留在可访问名称、任务明细与审批里。
export const islandTrack = (task?: ProjectBotTask) => task?.track?.split('/').at(-1) || task?.track
export const islandDelivery = (task?: ProjectBotTask) => task?.state === 'delivered'
  ? canApplyTask(task) ? '待应用' : '已交付'
  : undefined

/** 旁路读取完整实况。主岛内与父回合合并的委托仍有独立身份，父回执不重复计入。 */
export function partnerSignals(all: Activity[]): PartnerSignal[] {
  const signals: PartnerSignal[] = []
  for (const item of all) {
    const { id, projectId, status, task } = item
    if (item.mock || status === 'cancelled') continue
    const registryId = item.source === 'skill' ? 'architect' : item.source === 'bot' ? item.registryId : undefined
    const memberId = item.source === 'creation' ? item.approvalMemberId ?? item.botId : undefined
    if ((!registryId && !memberId) || (!projectId && item.source !== 'skill')) continue
    const mark = item.approvalId ? 'approval' : task?.state === 'delivered' ? 'review'
      : status === 'waiting' ? 'question' : status === 'running' ? item.executing ? 'working' : 'queued' : status
    const label = islandDelivery(task) ?? (task ? projectTaskState(task).label : item.stage)
    signals.push({ id, projectId, registryId, memberId, mark, label, taskId: task?.taskId })
  }
  return signals
}

export function mainActivities(items: Activity[]) {
  return items.filter(item => {
    if (item.ambient) return false
    if (item.source === 'creation' && item.workflowId) return !items.some(i => i.source === 'workflow'
      && i.projectId === item.projectId && i.workflowId === item.workflowId && i.requestId === item.requestId)
    if (item.source !== 'bot' || item.status !== 'running') return true
    return !items.some(parent => parent.source === 'creation' && parent.status === 'running'
      && parent.projectId === item.projectId && parent.sessionId === item.sessionId && parent.delegate?.taskId === item.taskId)
  })
}
