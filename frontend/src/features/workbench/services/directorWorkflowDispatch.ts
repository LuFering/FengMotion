import { studioHttpApi } from '@/api'
import type { AgentReference } from '@/api/studioApi'
import {
  getProjectWorkflowBinding,
  syncProjectWorkflowBySkill,
  type ProjectWorkflowBinding,
} from '@/api/projectWorkflowBindings'
import {
  createSkillWorkflowResource,
  getSkillWorkflow,
  getSkillWorkflowCandidate,
  type SkillWorkflowCandidate,
  type SkillWorkflowRunInput,
  type SkillWorkflowState,
  type SkillWorkflowStep,
} from '@/api/skillWorkflow'
import { refreshProjectSkill } from '@/features/skills/model/skillChoice'
import { workflowService } from '@/features/workflow/services/workflow/store'
import { flushLocalDocuments } from '@/shared/local-documents/localDocuments'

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

/**
 * 为未选特定技能的项目绑定「通用创作工作流」（Prompt-First `general`）：
 * 复用该项目已有的通用工作流，不存在时自动建一份并同步到本机文档库。
 */
export async function ensureProjectGenericWorkflow(projectId: string): Promise<CreationWorkflowRef | undefined> {
  try {
    const existing = workflowService.listWorkflows().find((w) => w.projectId === projectId && !w.sourceSkillId)
    const wf = existing ?? workflowService.createFromPath('prompt-first', 'general', '通用创作工作流', { projectId })
    try { await flushLocalDocuments() } catch { /* 本机同步失败不阻断本次执行 */ }
    return {
      id: wf.id,
      revision: wf.revision ?? 1,
      nodeId: wf.nodes[0]?.id ?? 'prompt',
      runId: makeUuid(),
    }
  } catch {
    return undefined
  }
}

export interface DirectorWorkflowDispatchDeps {
  getBinding: (projectId: string) => Promise<ProjectWorkflowBinding | null>
  syncBySkill: (projectId: string, skillId: string | null) => Promise<ProjectWorkflowBinding | null>
  getWorkflow: (projectId: string) => Promise<SkillWorkflowState>
  getCandidate: (projectId: string, skillId?: string | null) => Promise<SkillWorkflowCandidate | null>
  run: (projectId: string, input: SkillWorkflowRunInput) => Promise<SkillWorkflowState>
  ensureGenericWorkflow: (projectId: string) => Promise<CreationWorkflowRef | undefined>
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

export type DirectorWorkflowDispatchResult =
  | {
      routed: false
      /** 已绑定的通用工作流或单步/内置技能工作流上下文，供 submitCreation 透传给后端 AI 执行 */
      workflow?: CreationWorkflowRef
    }
  | {
      routed: true
      kind: 'started' | 'already_running'
      state: SkillWorkflowState
      step: SkillWorkflowStep
      stepIndex: number
      /** 已启动后台任务时的真实 requestId，调用方直接接入 pollCreationJob 展示真实流式进度与 AI 回复 */
      activeRequestId: string | null
      notice: string
    }

function defaultDeps(): DirectorWorkflowDispatchDeps {
  return {
    getBinding: (projectId) => getProjectWorkflowBinding(projectId),
    syncBySkill: (projectId, skillId) => syncProjectWorkflowBySkill(projectId, skillId),
    getWorkflow: (projectId) => getSkillWorkflow(projectId),
    getCandidate: (projectId, skillId) => getSkillWorkflowCandidate(projectId, skillId),
    run: (projectId, input) => createSkillWorkflowResource(studioHttpApi().http).run(projectId, input),
    ensureGenericWorkflow: (projectId) => ensureProjectGenericWorkflow(projectId),
    refreshSkill: (projectId) => refreshProjectSkill(projectId),
  }
}

/**
 * 统一工作流绑定与会话协同（对标 T3 Code：自然持久会话 + Agent 自主驱动 Skill，不劫持聊天）：
 *
 * 1. 显式选择「自动 / 不用技能」→ 解绑特定技能工作流，绑定项目通用创作工作流交由持久 Agent 会话执行；
 * 2. 显式选择某个技能（外部多步或内置技能）→ 同步绑定该技能对应工作流，随后统一走自然会话创作流（submitCreation），
 *    由原生 resume 的持久 Agent 按 SKILL.md 自身步骤与停点自主响应用户原话（「继续 / 按推荐做 / 改画风 / 你看着办」）；
 * 3. 未改下拉（inherit）→ 沿用项目当前绑定（未绑定任何技能则绑定通用创作工作流）；
 * 4. 不再在聊天入口用外部硬状态机强行拦截转发至单步 POST /skill-workflow/run（工作流画布与导演审看面板的显式单步操作仍各自独立保留）。
 */
export async function dispatchToMultiStepWorkflow(
  input: DirectorWorkflowDispatchInput,
): Promise<DirectorWorkflowDispatchResult> {
  if (input.hasLocalTarget) return { routed: false }
  const deps = input.deps ?? defaultDeps()
  const rawChoice = input.skillChoice?.trim() || 'inherit'

  // 1. 显式切回「自动 / 不用技能」：仅在存在旧技能绑定时解绑，并绑定通用创作工作流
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
    const genericWorkflow = await deps.ensureGenericWorkflow(input.projectId)
    return { routed: false, workflow: genericWorkflow }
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

  // 未选中任何技能 → 绑定通用创作工作流，交由持久 Agent 会话执行
  if (!binding) {
    const genericWorkflow = await deps.ensureGenericWorkflow(input.projectId)
    return { routed: false, workflow: genericWorkflow }
  }

  // 无论内置技能还是外部多步技能，聊天入口统一走自然持久会话（submitCreation），
  // 附带当前绑定工作流标识供追踪，绝不再用硬状态机劫持聊天消息。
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
