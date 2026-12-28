import { errorMessage } from '@/shared/lib/errorMessage'
import { useEffect, useSyncExternalStore } from 'react'
import { getProjectWorkflowBinding, subscribeProjectWorkflowBindingChanges, type ProjectWorkflowBinding } from '@/api/projectWorkflowBindings'

interface BindingSnapshot {
  binding: ProjectWorkflowBinding | null
  loading: boolean
  error: string | null
}
export interface ProjectWorkflowBindingState extends BindingSnapshot {
  refresh: () => Promise<void>
}

const empty: BindingSnapshot = { binding: null, loading: false, error: null }
const initial: BindingSnapshot = { binding: null, loading: true, error: null }
const states = new Map<string, BindingSnapshot>()
const pending = new Map<string, Promise<void>>()
const revisions = new Map<string, number>()
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((listener) => listener())

/** 读取失败保留旧绑定并暴露错误；调用方应阻止以「没有绑定」继续制作。 */
export function refreshProjectWorkflowBinding(projectId: string): Promise<void> {
  const existing = pending.get(projectId)
  if (existing) return existing
  const revision = revisions.get(projectId) ?? 0
  states.set(projectId, { ...(states.get(projectId) ?? empty), loading: true, error: null })
  emit()
  const request = getProjectWorkflowBinding(projectId)
    .then((binding) => { if ((revisions.get(projectId) ?? 0) === revision) states.set(projectId, { binding: binding ?? null, loading: false, error: null }) })
    .catch((error: unknown) => {
      if ((revisions.get(projectId) ?? 0) === revision) states.set(projectId, { binding: states.get(projectId)?.binding ?? null, loading: false, error: errorMessage(error, '项目工作流读取失败，请重试。') })
    })
    .finally(() => { pending.delete(projectId); emit() })
  pending.set(projectId, request)
  return request
}

subscribeProjectWorkflowBindingChanges((projectId, binding) => {
  revisions.set(projectId, (revisions.get(projectId) ?? 0) + 1)
  states.set(projectId, { binding, loading: false, error: null })
  emit()
})

export function useProjectWorkflowBinding(projectId: string | null | undefined): ProjectWorkflowBindingState {
  const state = useSyncExternalStore(
    (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    () => projectId ? states.get(projectId) ?? initial : empty,
    () => empty,
  )
  useEffect(() => { if (projectId) void refreshProjectWorkflowBinding(projectId) }, [projectId])
  return { ...state, refresh: () => projectId ? refreshProjectWorkflowBinding(projectId) : Promise.resolve() }
}
