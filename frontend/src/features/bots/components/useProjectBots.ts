import { useMemo } from 'react'
import { taskKey, useBotDrafts } from '../model/botDrafts'
import { useBotStore } from '../model/botStore'
import { projectTaskState } from '../model/projectTasks'
import { projectBotTasks } from '../model/workbench'
import { runStateView, TASK_STATE_VIEW } from './botFormat'
import { useCrew } from './crewContext'

export function taskStatus(task: ReturnType<typeof projectBotTasks>[number], stopping: boolean) {
  if (stopping) return { s: 'running', label: '正在停止' }
  if (task.state === 'adopted') return TASK_STATE_VIEW.adopted
  if (task.state === 'pending') return { s: 'waiting', label: '待确认' }
  if (task.state === 'completed' && task.run?.reply?.trim()) return TASK_STATE_VIEW.review
  if (task.state === 'awaiting_info') return { s: 'waiting', label: '待补充' }
  return runStateView(task.state)
}

export function useProjectBots(projectId: string) {
  const { bots, runs, adoptions, saveError } = useBotStore()
  const { drafts, sending, sendErrors } = useBotDrafts()
  const tasks = useMemo(() => projectBotTasks(projectId, bots, runs, adoptions, (id) => {
    const key = taskKey(projectId, id)
    return { assigning: drafts[key]?.assigning, sending: sending[key], error: sendErrors[key], text: drafts[key]?.text }
  }), [projectId, bots, runs, adoptions, drafts, sending, sendErrors])
  const adopted = useMemo(() => adoptions.filter((a) => a.projectId === projectId)
    .sort((a, b) => Date.parse(b.adoptedAt) - Date.parse(a.adoptedAt)), [projectId, adoptions])
  return { bots, runs, adoptions, saveError, tasks, adopted }
}

export function usePendingBotResults(projectId: string) {
  const crew = useCrew()
  const { tasks } = useProjectBots(projectId)
  const local = tasks.filter(t => !t.history && t.state === 'completed' && t.run?.reply?.trim())
  const server = crew?.items.filter(t => t.projectId === projectId && projectTaskState(t).s === 'waiting')
  return local.length + (server?.length ?? 0)
}
