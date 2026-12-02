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
import { sourceStepTitle } from '@/features/workflow/model/sourceStepPresentation'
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

function pickActionableStep(steps: SkillWorkflowStep[]): { step: SkillWorkflowStep; index: number } | null {
  if (!steps.length) return null
  const priority = ['running', 'awaiting_confirmation', 'needs_input', 'failed', 'cancelled', 'stale', 'pending'] as const
  for (const status of priority) {
    const index = steps.findIndex((s) => s.status === status)
    if (index >= 0) return { step: steps[index], index }
  }
  return null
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
 * 统一工作流绑定与分发（零硬编码规则、零正则猜意图、零假 AI 回复）：
 *
 * 1. 显式选择「自动 / 不用技能」→ 解绑特定技能工作流，绑定项目通用创作工作流交由 AI 执行；
 * 2. 显式选择某个技能（外部多步或内置技能）→ 同步绑定该技能对应工作流，有步骤台账则按当前步骤原样把用户原话交由 AI 执行，否则按该技能工作流执行；
 * 3. 未改下拉（inherit）→ 沿用项目当前绑定（若已选多步技能则按步骤执行；若未选任何技能则绑定通用创作工作流执行）；
 * 4. 确认卡点只通过工作台显式点击「满意，进入下一步」触发，绝不在前端用正则硬猜用户话或代写 AI 回复。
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

  // 未选中任何技能 → 绑定通用创作工作流，交由 AI 执行
  if (!binding) {
    const genericWorkflow = await deps.ensureGenericWorkflow(input.projectId)
    return { routed: false, workflow: genericWorkflow }
  }

  // 绑定的是内置技能或无步骤接入说明的技能 → 带该绑定工作流上下文交由 AI 直接流式执行
  if (binding.integrationRevision == null) {
    return {
      routed: false,
      workflow: {
        id: binding.workflowId,
        revision: 1,
        nodeId: 'skill',
        runId: makeUuid(),
      },
    }
  }

  // 绑定的是多步外部技能工作流 → 读真实步骤台账，按当前步骤原样把用户原话交给 AI 执行
  let state: SkillWorkflowState
  try {
    state = await deps.getWorkflow(input.projectId)
  } catch {
    return { routed: false }
  }

  if (!state.steps.length || state.steps.every((s) => s.status === 'completed')) {
    return { routed: false }
  }

  const picked = pickActionableStep(state.steps)
  if (!picked) return { routed: false }
  const { step, index } = picked
  const title = sourceStepTitle(step.title)

  if (step.status === 'running' || state.activeRequestId) {
    emitSkillWorkflowUpdated(input.projectId)
    return {
      routed: true,
      kind: 'already_running',
      state,
      step,
      stepIndex: index,
      activeRequestId: state.activeRequestId ?? step.requestId,
      notice: `当前工作流正在执行第 ${index + 1} 步「${title}」，请等待本步完成或先停止后再继续。`,
    }
  }

  const refs = input.references && input.references.length > 0 ? input.references : undefined
  const runReqId = makeUuid()
  const started = await deps.run(input.projectId, {
    requestId: runReqId,
    expectedRevision: state.revision,
    integrationRevision: state.integrationRevision,
    stepId: step.id,
    instruction: input.text.trim(),
    harness: input.selection?.harness,
    model: input.selection?.model,
    reasoningEffort: input.selection?.reasoningEffort,
    ...(refs ? { references: refs } : {}),
    ...(input.sessionId ? { sessionId: input.sessionId } : {}),
    ...(input.userMessageId ? { userMessageId: input.userMessageId } : {}),
  })
  emitSkillWorkflowUpdated(input.projectId)
  return {
    routed: true,
    kind: 'started',
    state: started,
    step,
    stepIndex: index,
    activeRequestId: started.activeRequestId ?? runReqId,
    notice: '',
  }
}
