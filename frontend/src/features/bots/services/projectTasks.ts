import { studioHttpApi } from '@/api'
import { canApplyTask, canCancelTask, knownProjectTask, markAnsweredTasks, type ProjectBotTask } from '../model/projectTasks'

export const projectPath = (projectId: string) => '/projects/' + encodeURIComponent(projectId) + '/bot-tasks'

export async function readProjectTasks(projectId: string, signal: AbortSignal) {
  const data = await studioHttpApi().http.get<{ items: ProjectBotTask[] }>(projectPath(projectId), { signal })
  if (!Array.isArray(data?.items)) throw new Error('工作台任务列表格式异常')
  return markAnsweredTasks(data.items.filter((task) => task?.projectId === projectId && task.taskId && task.sessionId
    && task.requestId && knownProjectTask(task)))
}

export type TaskAction = 'apply' | 'cancel'

export async function changeProjectTask(projectId: string, task: ProjectBotTask, action: TaskAction) {
  if (!projectId || task.projectId !== projectId || !task.taskId) throw new Error('这项任务不属于当前项目')
  if (!knownProjectTask(task) || (action === 'apply' ? !canApplyTask(task) : !canCancelTask(task))) throw new Error('任务状态有变化，请刷新后再试')
  const path = projectPath(projectId) + '/' + encodeURIComponent(task.taskId) + '/' + action
  const result = await studioHttpApi().http.post<ProjectBotTask>(path, action === 'apply' ? { sourceHash: task.sourceHash } : {})
  if (result.projectId !== projectId || result.taskId !== task.taskId || result.sessionId !== task.sessionId || result.botId !== task.botId || result.requestId !== task.requestId || result.capability !== task.capability) {
    throw new Error('工作台返回了其他任务的状态，请重新读取')
  }
  return result
}
