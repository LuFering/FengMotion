import { promptFirstGraph } from './workflowTemplates'
import type { SourceState } from '@/api/sourceRender'
import type { SkillWorkflowState } from '@/api/skillWorkflow'
import { projectTaskState, type CrewRole, type ProjectBotTask } from '@/features/bots/model/projectTasks'
import type { ProductionMember, ProductionPlan, ProductionRole, ProductionStation, WorkflowDef } from './workflowTypes'

export const PRODUCTION_NAMES: Record<ProductionRole, string> = {
  director: '主导演', script: '小羽', polish: '阿墨', visual: '小帧', subtitle: '小字', review: '白白',
}

export function productionMember(plan: ProductionPlan | undefined, id: string, type: string): ProductionMember | undefined {
  if (!['create', 'review', 'skill-step'].includes(type)) return undefined
  const role = type === 'review' ? 'review' : 'director'
  return plan?.members[id] ?? { botId: role, role }
}

export interface ProductionFacts {
  source: SourceState
  turn?: { requestId: string; state: string; workflowId?: string; nodeId?: string; updatedAt: string } | null
  hasDraft: boolean
  reviewed: boolean
}
export interface Recipe { brief: string; slots: string[]; roles: CrewRole[]; skillId?: string; integrationRevision?: number }
export type Progress = 'idle' | 'running' | 'done' | 'waiting' | 'failed'
export type ReviewPin = NonNullable<ProjectBotTask['pins']>[number]
export const pinText = (pins: ReviewPin[]) => pins.map(p => {
  const format = (s: number) => Math.floor(s / 60).toString().padStart(2, '0') + ':' + (s % 60).toFixed(1).padStart(4, '0')
  return format(p.time) + '–' + format(p.end) + ' ' + p.label
}).join('\n')
export function taskForNode(workflow: WorkflowDef, id: string, member: ProductionMember, tasks: ProjectBotTask[]) {
  const available = tasks.filter(t => t.projectId === workflow.projectId && t.botId === member.botId && !t.answered)
  const sameMember = workflow.production?.stations.filter(s => s.member?.botId === member.botId) ?? []
  return available.find(t => t.selection?.nodeId ? t.selection.nodeId === id && t.selection.workflowId === workflow.id
    : !t.selection?.workflowId && (sameMember.length === 1 && sameMember[0].id === id || !sameMember.length && member.role === 'review'))
}
export function taskIsCurrent(task: ProjectBotTask, source?: SourceState) {
  return !!source && task.projectId === source.projectId && source.version === task.baseVersion && !!source.sourceHash &&
    source.sourceHash === (task.afterHash ?? task.sourceHash)
}
/** 从当前指纹回溯服务端已经合入的任务，列表按更新时间降序。审片和人工签字仍须逐版核对。 */
export function appliedInCurrentDraft(task: ProjectBotTask, tasks: ProjectBotTask[], source?: SourceState) {
  if (taskIsCurrent(task, source)) return true
  if (!source || task.projectId !== source.projectId || task.baseVersion !== source.version || !source.sourceHash || task.state !== 'applied' || !task.afterHash) return false
  let hash = source.sourceHash
  for (const next of tasks) {
    if (next.taskId === task.taskId) break
    if (next.projectId !== task.projectId || next.baseVersion !== source.version || next.state !== 'applied' || next.afterHash !== hash || !next.appliedFromHash) continue
    hash = next.appliedFromHash
    if (hash === task.afterHash) return true
  }
  return false
}
export function stationProgress(wf: WorkflowDef, station: ProductionStation, tasks: ProjectBotTask[], source?: SourceState): Progress {
  if (!station.member) {
    const ok = station.confirmation
    return ok && source?.sourceHash && source.projectId === wf.projectId && ok.projectId === wf.projectId && ok.version === source.version && ok.sourceHash === source.sourceHash ? 'done' : 'waiting'
  }
  const task = taskForNode(wf, station.id, station.member, tasks)
  if (!task) return 'idle'
  const status = projectTaskState(task).s
  if (status === 'running') return 'running'
  if (station.member.role === 'review' ? !taskIsCurrent(task, source) : !appliedInCurrentDraft(task, tasks, source)) return 'idle'
  if (status === 'done' && station.member.role === 'review' && (task.pins?.length || !task.frames?.length)) return 'waiting'
  return status === 'done' || status === 'failed' || status === 'waiting' ? status : 'idle'
}
export function productionProgress(wf: WorkflowDef, facts: ProductionFacts | undefined, tasks: ProjectBotTask[], ledger?: SkillWorkflowState | null) {
  const states: Record<string, Progress> = {}
  if (!wf.projectId || facts?.source.projectId !== wf.projectId) return states
  const { source, turn, hasDraft, reviewed } = facts
  const delivered = source.version > 0 && !!source.artifactPath && source.dirty !== true
  const related = !turn?.workflowId || turn.workflowId === wf.id
  for (const n of wf.nodes) {
    if (n.type === 'prompt' && ((related && turn) || hasDraft || delivered)) states[n.id] = 'done'
    if (n.type === 'create' && related && (!turn?.nodeId || turn.nodeId === n.id)) {
      if (turn && ['running','accepted','queued'].includes(turn.state)) states[n.id] = 'running'
      else if (turn?.state === 'awaiting_info') states[n.id] = 'waiting'
      else if (turn && ['failed','interrupted'].includes(turn.state)) states[n.id] = 'failed'
      else if (hasDraft || delivered || source.status === 'dirty') states[n.id] = 'done'
    }
    if (n.type === 'review') {
      const task = taskForNode(wf, n.id, wf.production?.members[n.id] ?? { botId: 'review', role: 'review' }, tasks)
      if (task && taskIsCurrent(task, source)) states[n.id] = task.pins?.length ? 'waiting' : projectTaskState(task).s as Progress
      else if (reviewed) states[n.id] = 'done'
    }
    if (n.type === 'delivery') states[n.id] = delivered ? 'done' : 'idle'
  }
  if (ledger && ledger.skillId === wf.sourceSkillId && ledger.projectId === wf.projectId && ledger.workflowId === wf.id && ledger.integrationRevision === wf.sourceIntegrationRevision) {
    for (const step of ledger.steps) states['skill-step:' + step.id] = step.status === 'completed' ? 'done' : step.status === 'needs_input' ? 'waiting'
      : step.status === 'running' ? 'running' : ['failed','stale'].includes(step.status) ? 'failed' : 'idle'
  }
  for (const station of wf.production?.stations ?? []) states[station.id] = stationProgress(wf, station, tasks, source)
  return states
}
export function canvasDefinition(wf: WorkflowDef): WorkflowDef {
  if (wf.definitionKind !== 'skill-reference' || wf.sourceIntegrationRevision || wf.nodes.length) return wf
  const graph = promptFirstGraph('general')
  return { ...wf, ...graph, path: 'prompt-first', presetId: 'general', description: wf.description || '' }
}
export function afterProductionBlock(wf: WorkflowDef | undefined, tasks: ProjectBotTask[], source?: SourceState) {
  const after = wf?.production?.stations.filter(s => s.side === 'after')
  if (!wf || !after?.length) return null
  if (source?.projectId !== wf.projectId || !source?.sourceHash) return '正在核对制片线的工作稿'
  const next = after.find(s => stationProgress(wf, s, tasks, source) !== 'done')
  if (!next) return null
  return next.member ? '请先完成制片线中' + (next.member.name || PRODUCTION_NAMES[next.member.role]) + '的任务' : '请先在制片线确认当前工作稿'
}
export function resolveProduction(workflows: WorkflowDef[], project: string, binding?: string, chosen?: string) {
  const eligible = workflows.filter(w => w.projectId === project && w.path !== 'structured' && (!w.sourceSkillId || w.id === binding))
  const match = eligible.find(w => w.id === chosen) ?? eligible.find(w => w.id === binding) ?? (eligible.length === 1 && !binding ? eligible[0] : undefined)
  return match && canvasDefinition(match)
}
