import { projectNotFound } from '@/api/errors'
import { flushSync } from 'react-dom'
import { studioHttpApi } from '@/api'
import { readSseMessages } from '@/api/sse'
import { errorMessage } from '@/shared/lib/errorMessage'
import { jobUpdates } from '@/shared/lib/jobUpdates'
import { knownProjectTask, markAnsweredTasks, projectTaskActive, type ProjectBotTask, type Roster } from '../model/projectTasks'
import { projectPath, readProjectTasks } from './projectTasks'

export interface TaskSnapshot {
  projectId: string
  items: ProjectBotTask[]
  roster?: Roster
  error?: string
}

const updates = jobUpdates<TaskSnapshot>()
export const observeProjectTasks = updates.subscribe
const streams = new Map<string, ReturnType<typeof createStream>>()
type Listener = (snapshot: TaskSnapshot) => void

// 工作台、剧组、工作流和顶栏共用同一个项目连接。最后一个页面离开后，跟踪到正在执行的派单结算。
function createStream(projectId: string) {
  const listeners = new Set<Listener>()
  let last: TaskSnapshot | undefined
  let release: number | undefined
  let stop: (() => void) | undefined
  function scheduleRelease() {
    window.clearTimeout(release)
    if (listeners.size || last?.items.some(projectTaskActive)) return
    release = window.setTimeout(() => {
      stop?.()
      streams.delete(projectId)
    }, 1500)
  }
  function publishSnapshot(snapshot: TaskSnapshot, partial = false) {
    last = snapshot
    listeners.forEach(listener => listener(snapshot))
    if (!partial) updates.publish(snapshot)
    scheduleRelease()
  }
  function reload() {
    stop?.()
    const abort = new AbortController()
    const { signal } = abort
    let timer: number | undefined
    let delay = 1000
    function missing() {
      abort.abort()
      publishSnapshot({ projectId, items: [], error: '项目不存在或已删除' })
    }
    async function connect(id: string) {
      try {
        const api = studioHttpApi()
        const response = await api.http.openEventStream(projectPath(id) + '/stream', { signal })
        let known: Set<string> | undefined
        for await (const message of readSseMessages(response, { signal, idleTimeoutMs: api.config.streamIdleTimeoutMs })) {
          if (signal.aborted) return
          if (message.event === 'not_found') return missing()
          if (!message.data.trim()) continue
          if (message.event === 'bot_task.preview') {
            const preview = JSON.parse(message.data) as { taskId: string; text: string }
            if (last) publishSnapshot({ ...last, items: last.items.map(task =>
              task.taskId === preview.taskId && task.state === 'running' ? { ...task, partial: preview.text } : task) }, true)
            continue
          }
          const { items, roster } = JSON.parse(message.data) as TaskSnapshot
          if (!Array.isArray(items) || !Array.isArray(roster?.members) || !Array.isArray(roster?.bindings)) throw new Error('任务列表格式异常')
          const visible = markAnsweredTasks(items.filter(t => t?.projectId === id && t.taskId && t.sessionId && t.requestId && knownProjectTask(t)))
          const publish = () => publishSnapshot({ projectId: id, items: visible, roster })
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
        if (projectNotFound(error)) return missing()
        const items = await readProjectTasks(id, signal).catch(failure => {
          if (!signal.aborted && projectNotFound(failure)) missing()
          return undefined
        })
        if (signal.aborted) return
        publishSnapshot({ projectId: id, items: items ?? last?.items ?? [],
          roster: last?.roster, error: errorMessage(error, '暂时读不到工作台任务') }, !items)
        if (signal.aborted) return
        timer = window.setTimeout(() => void connect(id), delay)
        delay = Math.min(delay * 2, 30000)
      }
    }
    stop = () => { abort.abort(); window.clearTimeout(timer) }
    void connect(projectId)
  }
  return {
    reload,
    subscribe(listener: Listener) {
      window.clearTimeout(release)
      listeners.add(listener)
      if (last) listener(last)
      if (!stop) reload()
      return () => { listeners.delete(listener); scheduleRelease() }
    },
  }
}

export function watchProjectTasks(id: string, listener: Listener = () => {}) {
  let stream = streams.get(id)
  if (!stream) {
    stream = createStream(id)
    streams.set(id, stream)
  }
  return stream.subscribe(listener)
}
export const refreshProjectTasks = (id: string) => streams.get(id)?.reload()
