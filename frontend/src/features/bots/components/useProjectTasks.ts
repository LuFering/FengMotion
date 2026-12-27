import { readHarnessSelection } from '@/features/harness/hooks/useHarnessSelection'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { studioHttpApi } from '@/api'
import { readSseMessages } from '@/api/sse'
import { errorMessage } from '@/shared/lib/errorMessage'
import { knownProjectTask, markAnsweredTasks, trackLinks, type CrewDispatch, type ProjectBotTask, type Roster, type TrackBinding } from '../model/projectTasks'
import { changeProjectTask, projectPath, readProjectTasks, type TaskAction } from '../services/projectTasks'
import { useMemberSync } from '../services/memberProfiles'

interface TaskSnapshot {
  projectId: string
  items: ProjectBotTask[]
  roster?: Roster
  error?: string
}

/** 每个工作台共用一个连接，重连收到整份快照，不依赖浏览器轮询或本机任务缓存。 */
export function useProjectTasks(projectId: string | null) {
  useMemberSync()
  const [snapshot, setSnapshot] = useState<TaskSnapshot>()
  const [refresh, setRefresh] = useState(0)
  const reload = useCallback(() => setRefresh((value) => value + 1), [])
  const submitting = useRef(new Set<string>())
  useEffect(() => {
    if (!projectId) return
    const abort = new AbortController()
    const { signal } = abort
    let timer: number | undefined
    let delay = 1000
    async function connect(id: string) {
      try {
        const api = studioHttpApi()
        const response = await api.http.openEventStream(projectPath(id) + '/stream', { signal })
        let known: Set<string> | undefined
        for await (const message of readSseMessages(response, { signal, idleTimeoutMs: api.config.streamIdleTimeoutMs })) {
          if (signal.aborted) return
          if (!message.data.trim()) continue
          const { items, roster } = JSON.parse(message.data) as TaskSnapshot
          if (!Array.isArray(items) || !Array.isArray(roster?.members) || !Array.isArray(roster?.bindings)) throw new Error('任务列表格式异常')
          const visible = markAnsweredTasks(items.filter(t => t?.projectId === id && t.taskId && t.sessionId && t.requestId && knownProjectTask(t)))
          const publish = () => setSnapshot({ projectId: id, items: visible, roster })
          // 新派单先提交到工作台，避免紧随其后的进度事件反复打断首张卡的渲染。
          // 首次载入历史、重连和同一任务的后续进度仍走 React 批处理。
          if (known && visible.some(t => !known?.has(t.taskId))) flushSync(publish)
          else publish()
          known = new Set(visible.map(t => t.taskId))
          delay = 1000
        }
        if (!signal.aborted) throw new Error('委托连接已断开')
      } catch (error) {
        if (signal.aborted) return
        const items = await readProjectTasks(id, signal).catch(() => undefined)
        if (signal.aborted) return
        setSnapshot(prev => ({ projectId: id, items: items ?? (prev?.projectId === id ? prev.items : []),
          roster: prev?.projectId === id ? prev.roster : undefined, error: errorMessage(error, '暂时读不到工作台任务') }))
        timer = window.setTimeout(() => void connect(id), delay)
        delay = Math.min(delay * 2, 30000)
      }
    }
    void connect(projectId)
    return () => { abort.abort(); window.clearTimeout(timer) }
  }, [projectId, refresh])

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
      const { harness, model } = input.harness ? input : readHarnessSelection()
      return post<ProjectBotTask>('', { ...input, harness, model, key })
    },
    disconnect: (trackId: string, botId: string | undefined, taskIds: string[], keepBinding = false) =>
      updateRoster('/bindings/disconnect', { trackId, botId, taskIds, ...(keepBinding && { keepBinding }) }),
    bind: (input: TrackBinding) => updateRoster('/bindings', input),
  }
}
