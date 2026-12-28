import type { ProjectWorkflowBinding } from '@/api/projectWorkflowBindings'
import type { SkillWorkflowState } from '@/api/skillWorkflow'
import { stepViewStatus } from '@/features/workflow/model/sourceSkillWorkflow'
import type { WorkflowDef } from '@/features/workflow/model/workflowTypes'
import type { StatusStyle } from '@/shared/lib/status'

/** 关联画布只用于导航。仅在默认绑定可核对时才能带入创作依据和素材。 */
export function boundWorkflow(projectId: string, binding: ProjectWorkflowBinding | null, workflows: WorkflowDef[]) {
  if (!binding || binding.available === false) return null
  return workflows.find(w => w.projectId === projectId && w.id === binding.workflowId) ?? null
}

/** 工作台只读服务端按固定接入说明生成的台账，不能把旧项目或另一份技能的成果挂到当前项目。 */
export function matchesLedger(projectId: string, binding: ProjectWorkflowBinding | null, state: SkillWorkflowState | null): state is SkillWorkflowState {
  if (!binding || binding.available === false || binding.integrationRevision == null || !state
    || state.projectId !== projectId || state.workflowId !== binding.workflowId || state.skillId !== binding.skillId
    || state.integrationRevision !== binding.integrationRevision || !Array.isArray(state.steps) || !state.steps.length) return false
  const ids = new Set<string>()
  for (const step of state.steps) {
    if (!step?.id || ids.has(step.id) || !Array.isArray(step.artifacts)) return false
    if (step.artifacts.some(file => !file?.path || typeof file.path !== 'string' || typeof file.sha256 !== 'string'
      || !Number.isSafeInteger(file.sizeBytes) || file.sizeBytes < 0)) return false
    ids.add(step.id)
  }
  return true
}

/** 唯一的步骤摘要，供对话提示与创作单共用。outputs 是要求，只有已登记且未失效的 artifacts 才是成果。 */
export function stepSummary(state: SkillWorkflowState) {
  const current = state.steps.find(step => step.status === 'running')
    ?? state.steps.find(step => step.status !== 'completed') ?? null
  const completed = state.steps.filter(step => step.status === 'completed')
  const produced = completed.filter(step => step.skippedReason == null)
  const skipped = completed.length - produced.length
  const progress = skipped ? `共 ${state.steps.length} 步 · 完成 ${produced.length} · 跳过 ${skipped}`
    : `已完成 ${completed.length} / ${state.steps.length} 步`
  const artifacts = produced.flatMap(step => step.artifacts.map(artifact => ({ step, artifact })))
  const status: StatusStyle = current
    ? stepViewStatus(current.status)
    : !state.canRender ? { label: '暂不能出片', s: 'waiting' }
    : { label: skipped ? '步骤已结束' : '步骤已完成', s: 'done' }
  return { current, completed: completed.length, progress, artifacts, status }
}

export interface CreatorWorkflow {
  binding: ProjectWorkflowBinding | null
  ledger: SkillWorkflowState | null
  loading: boolean
  error: string | null
  refresh: () => void
}
