import type { SkillWorkflowState, SkillWorkflowStep } from '@/api/skillWorkflow'
import { sourceStepTitle } from '@/features/workflow/model/sourceStepPresentation'

export interface PendingStepConfirmation {
  step: SkillWorkflowStep
  stepIndex: number
  totalSteps: number
  nextStep: SkillWorkflowStep | null
  nextStepIndex: number | null
}

/** 从工作流台账中提取当前待用户确认的步骤与紧随其后的下一步（纯函数，无副作用）。 */
export function resolvePendingConfirmation(
  state: SkillWorkflowState | null | undefined,
): PendingStepConfirmation | null {
  if (!state || state.activeRequestId || !Array.isArray(state.steps) || state.steps.length === 0) {
    return null
  }
  const stepIndex = state.steps.findIndex((s) => s.status === 'awaiting_confirmation')
  if (stepIndex < 0) return null
  const step = state.steps[stepIndex]
  const nextOffset = state.steps.slice(stepIndex + 1).findIndex((s) => s.status !== 'completed')
  const nextStepIndex = nextOffset >= 0 ? stepIndex + 1 + nextOffset : null
  const nextStep = nextStepIndex !== null ? state.steps[nextStepIndex] : null
  return {
    step,
    stepIndex,
    totalSteps: state.steps.length,
    nextStep,
    nextStepIndex,
  }
}

/** 确认当前步后自动发起下一步时写入对话的明确用户指令；若已是最后一步返回 null。 */
export function buildAdvanceInstruction(info: PendingStepConfirmation): string | null {
  if (!info.nextStep || info.nextStepIndex === null) return null
  const curTitle = sourceStepTitle(info.step.title)
  const nextTitle = sourceStepTitle(info.nextStep.title)
  return `已确认第 ${info.stepIndex + 1} 步「${curTitle}」，请开始第 ${info.nextStepIndex + 1} 步「${nextTitle}」。`
}
