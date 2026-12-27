import { studioHttpApi } from '@/api'
import { listSkills } from '@/api/skills'
import { flushLocalDocuments, documentsStatus } from '@/shared/local-documents/localDocuments'
import type { WorkflowDef } from '@/features/workflow/model/workflowTypes'
import { buildSourceSkillDefinition } from '@/features/workflow/model/sourceSkillDefinition'
import { getSkillIntegration, getSkillIntegrationRevision } from '@/api/skillIntegrations'
import { workflowService } from '@/features/workflow/services/workflow/store'
import type { ProjectWorkflowBinding } from '@/api/projectWorkflowBindings'
import { isPresetNotActiveError } from '@/api/skillPresets'
import { formatApplyPresetSummary } from '@/features/workflow/services/workflowPresetBinding'
import { toast } from '@/shared/lib/toast'

export type WorkflowProjectApplyOutcome = 'not-applied' | 'binding-unconfirmed' | 'preset-incomplete'

export class WorkflowProjectApplyError extends Error {
  readonly outcome: WorkflowProjectApplyOutcome
  constructor(outcome: WorkflowProjectApplyOutcome, message: string) {
    super(message)
    this.outcome = outcome
    this.name = 'WorkflowProjectApplyError'
  }
}

/** 应用在途期间工作流被编辑或保存了更新版本：拒绝写回旧版本。 */
export const WORKFLOW_APPLY_STALE_MESSAGE = '工作流在应用期间已有更新，未应用旧版本，以免覆盖新修改。请重新应用当前版本。'
const STALE_ROLLBACK_MESSAGE = '工作流在应用期间已有更新，未回滚本机关联，以免覆盖新修改。请核对后重试。'

/**
 * 工作流可编辑内容的指纹。
 *
 * <p>版本号 / updatedAt 只覆盖已保存的修订；用户在应用在途期间的未保存编辑要靠内容指纹发现。
 * 这里不包含 projectId / revision / updatedAt / source 字段：应用成功本身会更新这些字段，
 * 而回滚判断需要区分“用户改了内容”与“应用自己改了关联”。</p>
 */
export function workflowEditSignature(workflow: WorkflowDef): string {
  const drafts = workflow.legacyDrafts
  const normalizedDrafts = drafts && (drafts.lookdev?.trim() || drafts.filmplan?.trim()) ? drafts : null
  return JSON.stringify([
    workflow.id,
    workflow.name,
    workflow.description,
    workflow.nodes,
    workflow.edges,
    normalizedDrafts,
    workflow.sourceStepPositions ?? null,
    workflow.production ?? null,
  ])
}

export interface ApplyWorkflowToProjectOptions {
  /**
   * 读取编辑器中的最新工作流快照（含未保存修改）；用于发现应用期间的新编辑。
   * 不提供时按调用开始时的 snapshot 为准。
   */
  expectedWorkflowId?: string
  currentSnapshot?: () => WorkflowDef | null
}

function sameBinding(a: ProjectWorkflowBinding | null, b: ProjectWorkflowBinding | null): boolean {
  if (a === null || b === null) return a === b
  return a.workflowId === b.workflowId && a.workflowName === b.workflowName && a.skillId === b.skillId && a.integrationRevision === b.integrationRevision
}

async function restoreLocalAssociation(snapshot: WorkflowDef, onSaved: (saved: WorkflowDef, applied?: WorkflowDef) => void): Promise<void> {
  const restored = workflowService.saveWorkflow(snapshot.id, {
    name: snapshot.name, production: snapshot.production, description: snapshot.description, projectId: snapshot.projectId,
    nodes: snapshot.nodes, edges: snapshot.edges, legacyDrafts: snapshot.legacyDrafts ?? null,
    sourceSkillId: snapshot.sourceSkillId ?? null, sourceSkillMeta: snapshot.sourceSkillMeta ?? null,
    sourceIntegrationRevision: snapshot.sourceIntegrationRevision ?? null,
    sourceGraphMode: snapshot.sourceGraphMode ?? null,
  })
  if (!restored) throw new Error('本机工作流关联未能恢复。')
  onSaved(restored, snapshot)
  await flushLocalDocuments()
}

/** 运行已有源技能工作流时只读校验；不会把一次运行偷偷变为项目默认。 */
export async function assertWorkflowProjectBinding(workflow: WorkflowDef, projectId: string): Promise<void> {
  if (!workflow.sourceSkillId && !workflow.skillPresetId) return
  const binding = await workflowService.getProjectBinding(projectId)
  if (binding?.available === false) throw new Error(`项目工作流不可用：${binding.unavailableReason || '源技能已删除或停用'}。请重新导入或启用后重试。`)
  if (!binding || binding.workflowId !== workflow.id || binding.skillId !== workflow.sourceSkillId) throw new Error('此工作流尚未应用到当前项目，请先应用或替换项目工作流。')
  const skills = await listSkills()
  if (!skills.some((skill) => skill.id === workflow.sourceSkillId && skill.enabled)) throw new Error('源技能已删除或停用，请重新导入或启用后重试。')
}

/** 保存到本机并同步后再绑定；选择项目、普通保存与运行都不会调用此入口。 */
export async function applyWorkflowToProject(
  snapshot: WorkflowDef,
  projectId: string,
  onSaved: (saved: WorkflowDef, applied?: WorkflowDef) => void,
  options: ApplyWorkflowToProjectOptions = {},
): Promise<{ workflow: WorkflowDef; binding: ProjectWorkflowBinding | null; presetSummary?: string }> {
  if (documentsStatus().error) throw new Error('本机记录存在保存冲突，请先处理后再应用到项目。')
  if (!projectId) throw new Error('请先选择项目。')
  /* 在任何异步技能查询 / 项目绑定前捕获修订、更新时间与编辑指纹。 */
  const baseRevision = snapshot.revision
  const baseUpdatedAt = snapshot.updatedAt
  const baseEditSignature = workflowEditSignature(snapshot)
  const readCurrentSnapshot = options.currentSnapshot ?? (() => snapshot)
  const storedAtStart = workflowService.getWorkflow(snapshot.id)
  const storedVersionChanged = (stored: WorkflowDef | null) =>
    !stored || stored.revision !== baseRevision || stored.updatedAt !== baseUpdatedAt
  const editorChanged = () => {
    const current = readCurrentSnapshot()
    return !current || current.id !== snapshot.id || workflowEditSignature(current) !== baseEditSignature
  }
  const assertApplyStillCurrent = () => {
    if (storedAtStart && storedVersionChanged(workflowService.getWorkflow(snapshot.id))) throw new Error(WORKFLOW_APPLY_STALE_MESSAGE)
    if (editorChanged()) throw new Error(WORKFLOW_APPLY_STALE_MESSAGE)
  }
  assertApplyStillCurrent()
  let sourceSkillId = snapshot.sourceSkillId
  let sourceSkillMeta = snapshot.sourceSkillMeta
  let sourceIntegrationRevision = snapshot.skillPresetId ? null : snapshot.sourceIntegrationRevision
  let sourceGraph = { nodes: snapshot.nodes, edges: snapshot.edges }
  let sourceGraphMode = snapshot.sourceGraphMode
  if (sourceSkillId || snapshot.skillPresetId) {
    const skills = await listSkills()
    const skill = sourceSkillId
      ? skills.find((item) => item.id === sourceSkillId)
      : skills.find((item) => item.source === snapshot.skillPresetMeta?.sourceRepo && item.commitSha === snapshot.skillPresetMeta?.commitSha && item.skillPath === snapshot.skillPresetMeta?.skillPath)
    if (!skill?.enabled) throw new Error('源技能已删除或停用，未应用到项目。请重新导入或启用技能后重试。')
    sourceSkillId = skill.id
    sourceSkillMeta = { ...(skill.builtin ? { builtin: true } : {}), name: skill.name, source: skill.source, commitSha: skill.commitSha, skillPath: skill.skillPath, packageId: skill.packageId }
    if(!skill.builtin){
      const integration = sourceIntegrationRevision ? await getSkillIntegrationRevision(skill.id, sourceIntegrationRevision) : await getSkillIntegration(skill.id)
      if(integration.revision>0){
        if(!integration.executionReady||integration.status!=='checked')throw new Error('接入说明已保存但尚未通过检查，请打开接入说明处理缺项。')
        if(integration.spec.purpose!=='video')throw new Error('这项技能属于辅助能力，可在制作中检索使用，不作为独立出片流程。')
        if (sourceIntegrationRevision && sourceIntegrationRevision !== integration.revision) throw new Error('技能说明已更新，请先核对新修订并从技能中心加入新流程。')
        if (!snapshot.skillPresetId) sourceIntegrationRevision=integration.revision
        if (!snapshot.skillPresetId) {
          sourceGraph = buildSourceSkillDefinition(integration, snapshot.sourceStepPositions)
          sourceGraphMode = 'steps-v1'
        }
      }
    }
  }
  if (sourceSkillId && snapshot.projectId && snapshot.projectId !== projectId) {
    throw new Error('请先在工作流库复制一份，再将副本设为其他项目的默认技能。')
  }
  const previousBinding = sourceSkillId ? await workflowService.getProjectBinding(projectId) : null
  if (sourceSkillId && options.expectedWorkflowId !== undefined && options.expectedWorkflowId !== (previousBinding?.workflowId ?? '')) {
    throw new Error('项目默认技能已变更，请核对后再设置。')
  }
  /* 异步查询结束后、写本机前再核对一次：期间已有 B 保存或编辑就作废这次应用。 */
  assertApplyStillCurrent()
  const saved = workflowService.saveWorkflow(snapshot.id, {
    name: snapshot.name, production: snapshot.production, description: snapshot.description, projectId,
    nodes: sourceGraph.nodes, edges: sourceGraph.edges, legacyDrafts: snapshot.legacyDrafts ?? null,
    sourceSkillId, sourceSkillMeta, sourceIntegrationRevision, sourceGraphMode,
  })
  if (!saved) throw new Error('工作流已不存在，未应用到项目。')
  onSaved(saved, snapshot)
  const savedRevision = saved.revision
  const savedUpdatedAt = saved.updatedAt
  const canRollback = () => {
    const stored = workflowService.getWorkflow(snapshot.id)
    if (!stored || stored.revision !== savedRevision || stored.updatedAt !== savedUpdatedAt) return false
    return !editorChanged()
  }
  const assertRollbackSafe = (context: string) => {
    if (canRollback()) return
    throw new WorkflowProjectApplyError('not-applied', `${context}；${STALE_ROLLBACK_MESSAGE}`)
  }
  try {
    await flushLocalDocuments()
  } catch (error) {
    assertRollbackSafe(`本机保存失败：${error instanceof Error ? error.message : '请重试'}`)
    try { await restoreLocalAssociation(snapshot, onSaved) }
    catch { throw new WorkflowProjectApplyError('not-applied', `本机保存失败；工作流关联未能恢复：${error instanceof Error ? error.message : '请重试'}`) }
    throw new WorkflowProjectApplyError('not-applied', `本机保存失败，未应用到项目：${error instanceof Error ? error.message : '请重试'}`)
  }

  let binding: ProjectWorkflowBinding | null = null
  if (sourceSkillId) {
    const request = { workflowId: saved.id, workflowName: saved.name, skillId: sourceSkillId }
    try {
      binding = await workflowService.bindProjectWorkflow(projectId, request, previousBinding?.workflowId ?? '')
    } catch (putError) {
      let current: ProjectWorkflowBinding | null
      try { current = await workflowService.getProjectBinding(projectId) }
      catch {
        throw new WorkflowProjectApplyError('binding-unconfirmed', `工作流已保存，项目绑定结果待核对。重读项目绑定后可继续重试。${putError instanceof Error ? ` ${putError.message}` : ''}`)
      }
      const isTarget = current?.workflowId === request.workflowId && current.workflowName === request.workflowName && current.skillId === request.skillId
        && (current.integrationRevision ?? undefined) === saved.sourceIntegrationRevision
      if (isTarget) {
        binding = current
      } else if (sameBinding(current, previousBinding)) {
        assertRollbackSafe(`项目绑定失败${putError instanceof Error ? `：${putError.message}` : ''}`)
        try { await restoreLocalAssociation(snapshot, onSaved) }
        catch { throw new WorkflowProjectApplyError('not-applied', '项目绑定没有变更；本机工作流关联恢复失败，请刷新后核对。') }
        throw new WorkflowProjectApplyError('not-applied', `项目绑定失败，未应用到项目：${putError instanceof Error ? putError.message : '请重试'}`)
      } else {
        throw new WorkflowProjectApplyError('binding-unconfirmed', '工作流已保存，项目绑定已发生变化，结果待核对。重读项目绑定后可继续重试。')
      }
    }
  }

  let presetSummary: string | undefined
  if (saved.skillPresetId) {
    try {
      const applied = await studioHttpApi().skillPresets.applyPresetToProject(projectId, saved.skillPresetId)
      presetSummary = formatApplyPresetSummary(saved.skillPresetMeta?.name || saved.name, applied)
      if (applied.supportFilesCopied > 0) presetSummary += '；连同依赖文件复制 ' + applied.supportFilesCopied + ' 个'
      toast(presetSummary)
    }
    catch (error) {
      const message = isPresetNotActiveError(error)
        ? '预设已归档，请重新启用或选择其他预设'
        : error instanceof Error ? error.message : '预设资料应用失败，请重试。'
      throw new WorkflowProjectApplyError('preset-incomplete', message)
    }
  }
  return { workflow: saved, binding, presetSummary }
}
