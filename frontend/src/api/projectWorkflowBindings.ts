import { studioHttpApi } from '@/api'
import type { HttpClient } from './http'

/** 项目明确选用的工作流与源技能快照；与本机工作流最近保存时间无关。 */
export interface ProjectWorkflowBinding {
  workflowId: string
  workflowName: string
  skillId: string
  name: string
  source: string
  commitSha: string
  skillPath: string
  packageId: string
  boundAt: string
  available?: boolean
  unavailableReason?: string
  integrationRevision?: number | null
}

export interface ProjectWorkflowBindingInput {
  workflowId: string
  workflowName: string
  skillId: string
}

const listeners = new Set<(projectId: string, binding: ProjectWorkflowBinding | null) => void>()
export const subscribeProjectWorkflowBindingChanges = (listener: (projectId: string, binding: ProjectWorkflowBinding | null) => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function createProjectWorkflowBindingsResource(http: HttpClient) {
  const path = (projectId: string) => `/projects/${encodeURIComponent(projectId)}/workflow-binding`
  const guarded = (projectId: string, expected?: string) =>
    path(projectId) + (expected === undefined ? '' : '?expectedWorkflowId=' + encodeURIComponent(expected))
  return {
    get: (projectId: string) => http.get<ProjectWorkflowBinding | null>(path(projectId)),
    async put(projectId: string, input: ProjectWorkflowBindingInput, expected?: string): Promise<ProjectWorkflowBinding> {
      const binding = await http.put<ProjectWorkflowBinding>(guarded(projectId, expected), input)
      listeners.forEach((listener) => listener(projectId, binding))
      return binding
    },
    async remove(projectId: string, expected?: string): Promise<void> {
      await http.del(guarded(projectId, expected))
      listeners.forEach((listener) => listener(projectId, null))
    },
    async syncBySkill(projectId: string, skillId: string | null, expected?: string): Promise<ProjectWorkflowBinding | null> {
      const suffix = expected === undefined ? '' : '?expectedWorkflowId=' + encodeURIComponent(expected)
      const binding = await http.post<ProjectWorkflowBinding | null>(`${path(projectId)}/by-skill${suffix}`, { skillId })
      listeners.forEach((listener) => listener(projectId, binding ?? null))
      return binding ?? null
    },
  }
}

export const getProjectWorkflowBinding = (projectId: string) => createProjectWorkflowBindingsResource(studioHttpApi().http).get(projectId)
export const putProjectWorkflowBinding = (projectId: string, input: ProjectWorkflowBindingInput, expected?: string) => createProjectWorkflowBindingsResource(studioHttpApi().http).put(projectId, input, expected)
export const deleteProjectWorkflowBinding = (projectId: string, expected?: string) => createProjectWorkflowBindingsResource(studioHttpApi().http).remove(projectId, expected)
export const syncProjectWorkflowBySkill = (projectId: string, skillId: string | null, expected?: string) => createProjectWorkflowBindingsResource(studioHttpApi().http).syncBySkill(projectId, skillId, expected)
