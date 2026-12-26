import type { WorkflowDef, WorkflowRun } from './workflowService'

/** 旧绑定文档可能只有项目、名称和来源。没有时间的排在最后，不补写当前时间。 */
export function workflowUpdatedAt(workflow: WorkflowDef): string {
  return typeof workflow.updatedAt === 'string' ? workflow.updatedAt : ''
}

export function workflowBrief(workflow: WorkflowDef) {
  const prompt = workflow.nodes.find((n) => n.type === 'prompt')?.params.text
  const fallback = typeof workflow.description === 'string' ? workflow.description : ''
  return (typeof prompt === 'string' && prompt.trim() ? prompt : fallback).trim().replace(/阶段泳道/g, '阶段').replace(/Gate\s*检查点/g, '检查点').replace(/Gate/g, '检查点').replace(/Prompt-first/g, '自由创作').replace(/quality-bar/g, '质量要求').replace(/\s+/g, ' ')
}

/** Historical outputs only project onto the exact definition that produced them. */
export function runMatchesDefinition(run: WorkflowRun | null, workflow: WorkflowDef | null, dirty: boolean) {
  return Boolean(run && workflow && !dirty && run.workflowId === workflow.id
    && run.revision === workflow.revision && run.projectId !== undefined && run.projectId === workflow.projectId)
}

export function workflowRunLabel(run: WorkflowRun) {
  switch (run.executionMode) {
    case 'project': return '项目运行'
    case 'evaluation': return '状态评估'
    case 'single-demo': return '单节点演示'
    case 'demo': return '演示运行'
    // Old records don't prove execution mode: a failed real run can have no video.
    default: return run.artifacts.some((a) => !a.demo) ? '运行记录 · 含真实产物' : '运行记录 · 类型未记录'
  }
}

export function workflowProjectLabel(projectId: string | null, projects: Array<{ id: string; name: string }>, loading = false, failed = false) {
  if (!projectId) return '未关联项目 · 可编辑与演示'
  const project = projects.find((p) => p.id === projectId)
  if (project) return project.name
  return loading ? '正在读取关联项目…' : failed ? '关联项目读取失败' : '关联项目不在当前列表'
}

export function displayWorkflowName(name: string): string {
  return name.trim() || '未命名工作流'
}

/**
 * 删除工作流的确认文案：绑定项目或来源技能步骤流程时，必须明确说明删除后会解除哪些关联，
 * 而不是只给一句通用删除提示（#23）。
 */
export function workflowDeleteWarning(
  workflow: Pick<WorkflowDef, 'name' | 'projectId' | 'sourceSkillId' | 'sourceGraphMode'>,
  projectLabel: string,
): string {
  const name = displayWorkflowName(workflow.name)
  const isSkill = workflow.sourceGraphMode === 'steps-v1' || !!workflow.sourceSkillId
  if (workflow.projectId) {
    const project = projectLabel.trim() || workflow.projectId
    const impact = isSkill
      ? `该工作流已关联项目「${project}」。若该来源技能步骤流程仍是项目默认，将先解除项目关联与技能工作流绑定。`
      : `该工作流已关联项目「${project}」，删除后将解除项目关联。`
    return `删除「${name}」？${impact}此操作不可撤销。`
  }
  if (isSkill) return `删除「${name}」？该流程未关联项目，删除不会解除技能工作流绑定。此操作不可撤销。`
  return `删除「${name}」？此操作不可撤销。`
}
