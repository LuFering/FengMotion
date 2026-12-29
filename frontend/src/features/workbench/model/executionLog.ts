import type { RecordItem } from '../components/console/consoleRecords'
import type { Bot, BotLaunch, BotRun } from '@/features/bots/model/types'
import { projectTaskState, projectTaskTitle, type ProjectBotTask } from '@/features/bots/model/projectTasks'
import { identity } from '@/features/bots/model/team'
import { runStateView } from '@/features/bots/components/botFormat'
import { workflowRunStatus } from '@/features/workflow/model/editorNodes'
import type { WorkflowRun } from '@/features/workflow/model/workflowTypes'
import type { StatusStyle } from '@/shared/lib/status'

export const logFilters = ['全部', '创作与出片', 'Bot', '工作流'] as const
export type LogFilter = typeof logFilters[number]
type LinkedRecord = {
  id: string; at: string; title: string; detail?: string; status: StatusStyle
} & ({ kind: 'bot'; target: BotLaunch } | { kind: 'workflow'; workflowId: string })

export function mergeExecutionLog(projectId: string, records: RecordItem[], crew: ProjectBotTask[], bots: Bot[],
  local: BotRun[], workflows: WorkflowRun[], filter: LogFilter): (RecordItem | LinkedRecord)[] {
  const rows: (RecordItem | LinkedRecord)[] = []
  const botRequests = new Set<string>()
  for (const task of crew) {
    if (task.projectId !== projectId) continue
    if (task.requestId) botRequests.add(task.requestId)
    const at = task.startedAt && Number.isFinite(new Date(task.startedAt).getTime())
      ? new Date(task.startedAt).toISOString() : task.updatedAt
    rows.push({ kind: 'bot', id: 'crew:' + task.taskId, at, status: projectTaskState(task),
      title: task.botName || projectTaskTitle(task), detail: task.question || task.summary || task.error || undefined,
      target: { projectId, view: 'crew', registryId: task.botId, taskId: task.taskId, sessionId: task.sessionId } })
  }
  for (const run of local) {
    if (run.projectId !== projectId || botRequests.has(run.id)) continue
    botRequests.add(run.id)
    const bot = bots.find(b => b.id === run.botId)
    rows.push({ kind: 'bot', id: 'local:' + run.id, at: run.startedAt, status: runStateView(run.state),
      title: bot ? identity(bot).name : '本机 Bot', detail: run.userText,
      target: bot ? { projectId, view: 'flow', botId: bot.id, runId: run.id } : { projectId, view: 'members' } })
  }
  for (const run of workflows) {
    if (run.projectId !== projectId || run.demo !== false || run.executionMode !== 'project') continue
    const s = run.status === 'completed' ? 'done' : run.status === 'failed' ? 'failed'
      : run.status === 'awaiting_info' ? 'waiting' : run.status === 'cancelled' ? 'idle' : 'running'
    rows.push({ kind: 'workflow', id: 'workflow:' + run.id, at: run.startedAt, workflowId: run.workflowId,
      title: run.workflowName, status: { s, label: workflowRunStatus(run) } })
  }
  // Bot 的本机运行也可能出现在 creation-jobs，只保留能跳到对应成员的记录。
  rows.push(...records.filter(it => it.kind !== 'creation' || !botRequests.has(it.requestId)))
  return rows.filter(it => filter === '全部' || filter === (it.kind === 'bot' ? 'Bot' : it.kind === 'workflow' ? '工作流' : '创作与出片'))
    .sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0))
}
