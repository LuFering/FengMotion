import { readHarnessSelection } from '@/features/harness/hooks/useHarnessSelection'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { refreshProjectTasks, watchProjectTasks, type TaskSnapshot } from '../services/projectTaskStream'
import { studioHttpApi } from '@/api'
import { trackLinks, type CrewDispatch, type ProjectBotTask, type Roster, type TrackBinding } from '../model/projectTasks'
import { changeProjectTask, projectPath, type TaskAction } from '../services/projectTasks'

/** 每个工作台共用一个连接，重连收到整份快照，不依赖浏览器轮询或本机任务缓存。 */
export function useProjectTasks(projectId: string | null) {
  return useTaskConnection(projectId)
}

export function useTaskConnection(projectId: string | null) {
  const [snapshot, setSnapshot] = useState<TaskSnapshot>()
  const reload = useCallback(() => { if (projectId) refreshProjectTasks(projectId) }, [projectId])
  const submitting = useRef(new Set<string>())
  useEffect(() => projectId ? watchProjectTasks(projectId, setSnapshot) : undefined, [projectId])

  const change = useCallback(async (task: ProjectBotTask, action: TaskAction) => {
    if (!projectId) throw new Error('请先选择项目')
    if (submitting.current.has(task.taskId)) throw new Error('这项操作仍在处理中，请稍候。')
    submitting.current.add(task.taskId)
    try {
      await changeProjectTask(projectId, task, action)
    } finally {
      submitting.current.delete(task.taskId)
    }
  }, [projectId])
  const post = useCallback(async <T,>(route: string, body: object) => {
    if (!projectId) throw new Error('请先选择项目')
    return studioHttpApi().http.post<T>(projectPath(projectId) + route, body)
  }, [projectId])
  const updateRoster = async (route: string, body: object) => {
    const roster = await post<Roster>(route, body)
    // SSE 可能先于 HTTP 响应到达，不能回写较旧的名册。
    setSnapshot(prev => prev && prev.projectId === projectId && prev.roster === snapshot?.roster ? { ...prev, roster } : prev)
    return roster
  }
  const current = snapshot?.projectId === projectId ? snapshot : undefined
  const links = useMemo(() => trackLinks(current?.roster, current?.items ?? []), [current])
  return { links, items: current?.items ?? [], roster: current?.roster, error: current?.error, reload, change,
    dispatch: (input: CrewDispatch, key = crypto.randomUUID()) => {
      const { harness, model, reasoningEffort } = input.harness ? input : readHarnessSelection()
      return post<ProjectBotTask>('', { ...input, harness, model, reasoningEffort, key })
    },
    disconnect: (trackId: string, botId: string | undefined, taskIds: string[], keepBinding = false) =>
      updateRoster('/bindings/disconnect', { trackId, botId, taskIds, ...(keepBinding && { keepBinding }) }),
    unmount: (botId: string, skillId: string, revision: number) => updateRoster('/helpers', { botId, skillId, revision, remove: true }),
    bindFree: (items: TrackBinding[]) => updateRoster('/bindings/free', items),
    bind: (input: TrackBinding) => updateRoster('/bindings', input),
  }
}
