import type { AgentReference } from '@/api/studioApi'
import {
  getProjectWorkflowBinding,
  syncProjectWorkflowBySkill,
  type ProjectWorkflowBinding,
} from '@/api/projectWorkflowBindings'
import {
  getSkillWorkflowCandidate,
  type SkillWorkflowCandidate,
} from '@/api/skillWorkflow'
import { refreshProjectSkill } from '@/features/skills/model/skillChoice'

export const SKILL_WORKFLOW_UPDATED_EVENT = 'fm:skill-workflow-updated'

export function emitSkillWorkflowUpdated(projectId: string): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent(SKILL_WORKFLOW_UPDATED_EVENT, { detail: { projectId } }))
}

function makeUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16)
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
  })
}

export interface CreationWorkflowRef {
  id: string
  revision: number
  nodeId: string
  runId: string
}

export interface DirectorWorkflowDispatchDeps {
  getBinding: (projectId: string) => Promise<ProjectWorkflowBinding | null>
  syncBySkill: (projectId: string, skillId: string | null) => Promise<ProjectWorkflowBinding | null>
  getCandidate: (projectId: string, skillId?: string | null) => Promise<SkillWorkflowCandidate | null>
  refreshSkill?: (projectId: string) => Promise<void>
}

export interface DirectorWorkflowDispatchInput {
  projectId: string
  text: string
  references?: AgentReference[]
  skillChoice?: string | null
  selection?: { harness?: string; model?: string; reasoningEffort?: string }
  hasLocalTarget?: boolean
  sessionId?: string
  userMessageId?: string
  deps?: DirectorWorkflowDispatchDeps
}

export interface DirectorWorkflowDispatchResult {
  routed: false
  /** 仅在项目确实绑定了技能工作流时携带引用，未选技能时不再构造假「通用创作工作流」文档 */
  workflow?: CreationWorkflowRef
}

function defaultDeps(): DirectorWorkflowDispatchDeps {
  return {
    getBinding: (projectId) => getProjectWorkflowBinding(projectId),
    syncBySkill: (projectId, skillId) => syncProjectWorkflowBySkill(projectId, skillId),
    getCandidate: (projectId, skillId) => getSkillWorkflowCandidate(projectId, skillId),
    refreshSkill: (projectId) => refreshProjectSkill(projectId),
  }
}

/**
 * 同步项目技能工作流绑定（对标 T3 Code：自然持久会话 + Agent 自主驱动 Skill，不劫持聊天、不造假工作流文档）：
 *
 * 1. 显式选择「自动 / 不用技能」→ 仅在存在旧技能绑定时解绑，直接返回 `{ routed: false }`；
 * 2. 显式选择某个技能 → 同步绑定该技能工作流并透传引用，由持久 Agent 会话自主响应；
 * 3. 未改下拉（inherit）→ 沿用项目已有绑定（或候选多步技能）；无技能绑定时直接放行，不再自动建假文档并整库 flush。
 */
export async function dispatchToMultiStepWorkflow(
  input: DirectorWorkflowDispatchInput,
): Promise<DirectorWorkflowDispatchResult> {
  if (input.hasLocalTarget) return { routed: false }
  const deps = input.deps ?? defaultDeps()
  const rawChoice = input.skillChoice?.trim() || 'inherit'

  // 1. 显式切回「自动 / 不用技能」：仅在存在旧技能绑定时解绑
  if (rawChoice === 'auto' || rawChoice === 'none') {
    let existing: ProjectWorkflowBinding | null = null
    try { existing = await deps.getBinding(input.projectId) } catch { existing = null }
    if (existing) {
      try {
        await deps.syncBySkill(input.projectId, null)
        emitSkillWorkflowUpdated(input.projectId)
        if (deps.refreshSkill) void deps.refreshSkill(input.projectId)
      } catch { /* 解绑失败不阻断通用执行 */ }
    }
    return { routed: false }
  }

  let binding: ProjectWorkflowBinding | null = null

  // 2. 显式选中了某个具体技能：若已绑定同一可用技能直接复用，否则同步绑定/切换
  if (rawChoice !== 'inherit') {
    let existing: ProjectWorkflowBinding | null = null
    try { existing = await deps.getBinding(input.projectId) } catch { existing = null }
    if (existing && existing.skillId === rawChoice && existing.available !== false) {
      binding = existing
    } else {
      binding = await deps.syncBySkill(input.projectId, rawChoice)
      emitSkillWorkflowUpdated(input.projectId)
      if (deps.refreshSkill) void deps.refreshSkill(input.projectId)
    }
  } else {
    // 3. inherit（未改下拉）：先读已有绑定；若未绑定，看项目 .fengmotion/skill-choice.json 是否已有就绪多步技能
    try {
      binding = await deps.getBinding(input.projectId)
    } catch {
      binding = null
    }
    if (!binding) {
      try {
        const candidate = await deps.getCandidate(input.projectId, null)
        if (candidate && candidate.ready && candidate.stepCount >= 2) {
          binding = await deps.syncBySkill(input.projectId, candidate.skillId)
          emitSkillWorkflowUpdated(input.projectId)
          if (deps.refreshSkill) void deps.refreshSkill(input.projectId)
        }
      } catch {
        binding = null
      }
    }
  }

  // 未选中任何技能 → 直接交由持久 Agent 会话执行，不再伪造 1 节点「通用创作工作流」并刷盘
  if (!binding) {
    return { routed: false }
  }

  return {
    routed: false,
    workflow: {
      id: binding.workflowId,
      revision: binding.integrationRevision ?? 1,
      nodeId: 'skill',
      runId: makeUuid(),
    },
  }
}
