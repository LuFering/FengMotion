import { studioHttpApi } from '@/api'
import type { AgentReference } from '@/api/studioApi'
import {
  activateSkillWorkflow,
  createSkillWorkflowResource,
  getSkillWorkflow,
  getSkillWorkflowCandidate,
  type SkillWorkflowCandidate,
  type SkillWorkflowConfirmInput,
  type SkillWorkflowRunInput,
  type SkillWorkflowState,
  type SkillWorkflowStep,
} from '@/api/skillWorkflow'
import { isOptionalSourceStep } from '@/features/workflow/model/sourceSkillWorkflow'
import { sourceStepTitle } from '@/features/workflow/model/sourceStepPresentation'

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

const APPROVAL_PATTERN = /^(?:满意|确认|可以|通过|没问题|不错|很好|好|行|ok|yes|lgtm|继续|下一步|进入下一步|开始下一步|同意|就这个|按这个做|按这个来|确认进入下一步|满意进入下一步|满意继续|确认继续|可以继续)$/i
const NEGATION_PATTERN = /不满意|不要|别|改|重做|重画|换|调整|太|差|不对|问题|意见|但是|不过|再/

/** 判断用户在确认点发来的短句是否为「直接确认并推进」，而不是修改意见。 */
export function isWorkflowApprovalText(raw: string): boolean {
  const cleaned = raw.trim().replace(/[，,。.!！?？\s~～、]+/g, '')
  if (!cleaned || cleaned.length > 18) return false
  if (NEGATION_PATTERN.test(cleaned)) return false
  return APPROVAL_PATTERN.test(cleaned)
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

export interface DirectorWorkflowDispatchDeps {
  getWorkflow: (projectId: string) => Promise<SkillWorkflowState>
  getCandidate: (projectId: string, skillId?: string | null) => Promise<SkillWorkflowCandidate | null>
  activate: (projectId: string, skillId?: string | null) => Promise<SkillWorkflowState>
  run: (projectId: string, input: SkillWorkflowRunInput) => Promise<SkillWorkflowState>
  confirm: (projectId: string, input: SkillWorkflowConfirmInput) => Promise<SkillWorkflowState>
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
  | { routed: false }
  | {
      routed: true
      kind: 'started' | 'confirmed' | 'confirmed_and_started' | 'already_running'
      state: SkillWorkflowState
      step: SkillWorkflowStep
      stepIndex: number
      activated: boolean
      /** 已启动后台任务时的真实 requestId，调用方应直接接入 pollCreationJob 展示流式进度并等真实 AI 回复 */
      activeRequestId: string | null
      notice: string
    }

function defaultDeps(): DirectorWorkflowDispatchDeps {
  return {
    getWorkflow: (projectId) => getSkillWorkflow(projectId),
    getCandidate: (projectId, skillId) => getSkillWorkflowCandidate(projectId, skillId),
    activate: (projectId, skillId) => activateSkillWorkflow(projectId, skillId),
    run: (projectId, input) => createSkillWorkflowResource(studioHttpApi().http).run(projectId, input),
    confirm: (projectId, input) => createSkillWorkflowResource(studioHttpApi().http).confirm(projectId, input),
  }
}

/**
 * 统一多步工作流分发器（对话页 / 首页自动发送 / 工作台左栏共用）：
 *
 * - 命中已绑定且未完成的多步来源技能工作流，或选用了可执行的多步外部视频技能（如 music-mv）时，
 *   自动激活并把本次消息路由到真实的 SkillWorkflowService 步骤引擎，彻底堵死「单轮自由对话跳过所有确认点直接出整片」的漏洞；
 * - 若有明确局部画面/时间段目标，或工作流全部步骤已确认完成，则返回 `{ routed: false }`，交回正常实时精修链路。
 */
export async function dispatchToMultiStepWorkflow(
  input: DirectorWorkflowDispatchInput,
): Promise<DirectorWorkflowDispatchResult> {
  if (input.hasLocalTarget) return { routed: false }
  const deps = input.deps ?? defaultDeps()
  const explicitSkill = input.skillChoice && input.skillChoice !== 'auto' && input.skillChoice !== 'none'
    ? input.skillChoice
    : null

  let state: SkillWorkflowState | null = null
  let activated = false
  try {
    state = await deps.getWorkflow(input.projectId)
  } catch {
    state = null
  }

  if (!state) {
    try {
      const candidate = await deps.getCandidate(input.projectId, explicitSkill)
      if (!candidate || !candidate.ready || candidate.stepCount < 2) return { routed: false }
      state = await deps.activate(input.projectId, candidate.skillId)
      activated = true
    } catch {
      return { routed: false }
    }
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
      activated,
      activeRequestId: state.activeRequestId ?? step.requestId,
      notice: `当前多步工作流正在执行第 ${index + 1} 步「${title}」，请等待本步完成或先停止后再继续。`,
    }
  }

  const refs = input.references && input.references.length > 0 ? input.references : undefined
  const trimmed = input.text.trim()
  const sessionBind = {
    ...(input.sessionId ? { sessionId: input.sessionId } : {}),
    ...(input.userMessageId ? { userMessageId: input.userMessageId } : {}),
  }

  if (step.status === 'awaiting_confirmation') {
    if (isWorkflowApprovalText(trimmed) && !refs) {
      const confirmed = await deps.confirm(input.projectId, {
        requestId: makeUuid(),
        expectedRevision: state.revision,
        integrationRevision: state.integrationRevision,
        stepId: step.id,
      })
      const next = pickActionableStep(confirmed.steps)
      if (next && next.step.status === 'pending' && !isOptionalSourceStep(next.step)) {
        const nextReqId = makeUuid()
        const started = await deps.run(input.projectId, {
          requestId: nextReqId,
          expectedRevision: confirmed.revision,
          integrationRevision: confirmed.integrationRevision,
          stepId: next.step.id,
          instruction: '按前一步已确认的成果继续执行本步骤，只完成本步并展示真实阶段产物。',
          harness: input.selection?.harness,
          model: input.selection?.model,
          reasoningEffort: input.selection?.reasoningEffort,
          ...sessionBind,
        })
        emitSkillWorkflowUpdated(input.projectId)
        const nextTitle = sourceStepTitle(next.step.title)
        return {
          routed: true,
          kind: 'confirmed_and_started',
          state: started,
          step: next.step,
          stepIndex: next.index,
          activated,
          activeRequestId: started.activeRequestId ?? nextReqId,
          notice: `已确认第 ${index + 1} 步「${title}」，开始执行第 ${next.index + 1} 步「${nextTitle}」。`,
        }
      }
      emitSkillWorkflowUpdated(input.projectId)
      return {
        routed: true,
        kind: 'confirmed',
        state: confirmed,
        step: next?.step ?? step,
        stepIndex: next?.index ?? index,
        activated,
        activeRequestId: null,
        notice: `已确认第 ${index + 1} 步「${title}」。${next ? `下一步是第 ${next.index + 1} 步「${sourceStepTitle(next.step.title)}」，可在工作台运行或跳过。` : '所有步骤均已确认完成。'}`,
      }
    }

    // 有具体修改意见或附带新素材：按意见重做当前确认点步骤
    const redoReqId = makeUuid()
    const rerun = await deps.run(input.projectId, {
      requestId: redoReqId,
      expectedRevision: state.revision,
      integrationRevision: state.integrationRevision,
      stepId: step.id,
      instruction: trimmed || '按当前要求重新完善本步骤产物',
      harness: input.selection?.harness,
      model: input.selection?.model,
      reasoningEffort: input.selection?.reasoningEffort,
      ...(refs ? { references: refs } : {}),
      ...sessionBind,
    })
    emitSkillWorkflowUpdated(input.projectId)
    return {
      routed: true,
      kind: 'started',
      state: rerun,
      step,
      stepIndex: index,
      activated,
      activeRequestId: rerun.activeRequestId ?? redoReqId,
      notice: `已按修改意见重新运行第 ${index + 1} 步「${title}」。`,
    }
  }

  const runReqId = makeUuid()
  const started = await deps.run(input.projectId, {
    requestId: runReqId,
    expectedRevision: state.revision,
    integrationRevision: state.integrationRevision,
    stepId: step.id,
    instruction: trimmed || `执行第 ${index + 1} 步：${title}`,
    harness: input.selection?.harness,
    model: input.selection?.model,
    reasoningEffort: input.selection?.reasoningEffort,
    ...(refs ? { references: refs } : {}),
    ...sessionBind,
  })
  emitSkillWorkflowUpdated(input.projectId)
  return {
    routed: true,
    kind: 'started',
    state: started,
    step,
    stepIndex: index,
    activated,
    activeRequestId: started.activeRequestId ?? runReqId,
    notice: `正在执行第 ${index + 1} 步「${title}」（共 ${started.steps.length} 步）。`,
  }
}
