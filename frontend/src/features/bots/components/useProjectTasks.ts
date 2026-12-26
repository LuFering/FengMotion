import { useCallback, useEffect, useRef, useState } from 'react'
import { errorMessage } from '@/shared/lib/errorMessage'
import { projectTaskActive, type ProjectBotTask } from '../model/projectTasks'
import { changeProjectTask, readProjectTasks, type TaskAction } from '../services/projectTasks'

interface TaskSnapshot {
  projectId: string
  items: ProjectBotTask[]
  error?: string
}

/** 整页共享一次读取。隐藏或切换项目立即释放轮询，关闭详情不取消服务端任务。 */
export function useProjectTasks(projectId: string | null) {
  const [snapshot, setSnapshot] = useState<TaskSnapshot>()
  const [refresh, setRefresh] = useState(0)
  const reload = useCallback(() => setRefresh((value) => value + 1), [])
  const revision = useRef(0)
  const submitting = useRef(new Set<string>())
  useEffect(() => {
    if (!projectId) return
    let controller: AbortController | undefined
    let timer: number | undefined
    const stop = () => {
      controller?.abort()
      window.clearTimeout(timer)
    }
    const read = async () => {
      stop()
      if (document.hidden) return
      controller = new AbortController()
      const { signal } = controller
      const version = revision.current
      let delay = 10000
      try {
        const items = await readProjectTasks(projectId, signal)
        if (signal.aborted || version !== revision.current) return
        if (items.some(projectTaskActive)) delay = 1500
        setSnapshot({ projectId, items })
      } catch (error) {
        if (signal.aborted || version !== revision.current) return
        setSnapshot((prev) => ({ projectId, items: prev?.projectId === projectId ? prev.items : [],
          error: errorMessage(error, '暂时读不到工作台任务') }))
      } finally {
        if (!signal.aborted) timer = window.setTimeout(read, delay)
      }
    }
    void read()
    document.addEventListener('visibilitychange', read)
    return () => {
      stop()
      document.removeEventListener('visibilitychange', read)
    }
  }, [projectId, refresh])

  const change = useCallback(async (task: ProjectBotTask, action: TaskAction) => {
    if (!projectId) throw new Error('请先选择项目')
    if (submitting.current.has(task.taskId)) throw new Error('这项操作仍在处理中，请稍候。')
    submitting.current.add(task.taskId)
    try {
      const result = await changeProjectTask(projectId, task, action)
      // 在途的旧列表不能把已应用或已停止覆盖回运行中。
      revision.current++
      setSnapshot((prev) => prev?.projectId === projectId
        ? { projectId, items: [result, ...prev.items.filter((item) => item.taskId !== task.taskId)] } : prev)
    } finally {
      submitting.current.delete(task.taskId)
      reload()
    }
  }, [projectId, reload])
  const current = snapshot?.projectId === projectId ? snapshot : undefined
  return { items: current?.items ?? [], error: current?.error, reload, change }
}
