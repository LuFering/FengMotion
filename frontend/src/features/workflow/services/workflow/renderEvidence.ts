import { studioHttpApi } from '@/api'
import type { WfArtifact, WorkflowDef, WorkflowRun } from '../../model/workflowTypes'
import { stableStringify } from '@/features/chat/model/sendFingerprint'

export interface RenderEvidence {
  state: 'rendered'
  version: number
  artifactPath: string
  runId: string
}

export function hasRenderEvidence(value: unknown): value is RenderEvidence {
  const r = value as Partial<RenderEvidence> | null
  return r?.state === 'rendered' && Number.isSafeInteger(r.version) && Number(r.version) > 0
    && typeof r.artifactPath === 'string' && !!r.artifactPath.trim()
    && typeof r.runId === 'string' && !!r.runId.trim()
}

// 服务重启后端口可能改变。旧版真实产物只记录 real、版本和相对路径，不能复用 file 地址。
export function workflowArtifactMedia(
  artifact: Pick<WfArtifact, 'demo' | 'content'> | null | undefined,
  run: Pick<WorkflowRun, 'demo' | 'id' | 'projectId'> | null | undefined,
): string | null {
  if (!artifact || artifact.demo || !run?.projectId || run.demo) return null
  try {
    const value = JSON.parse(artifact.content)
    const render = value?.real === true && value.state === undefined && value.runId === undefined
      ? { ...value, state: 'rendered', runId: run.id } : value
    if (!hasRenderEvidence(render) || render.runId !== run.id) return null
    return studioHttpApi().artifacts.contentUrl(run.projectId, render.artifactPath)
  } catch { return null }
}

export function approvedRender(render: RenderEvidence | null, params?: Record<string, unknown>) {
  return !!render && params?.reviewedVersion === render.version &&
    params.reviewedArtifactPath === render.artifactPath && params.reviewedRunId === render.runId
}

/** 只比较制作输入。审片、交付备注与卡片位置不改变制作结果。 */
export function productionSignature(wf: WorkflowDef) {
  return stableStringify({
    id: wf.id, project: wf.projectId, path: wf.path, source: wf.sourceSkillId,
    pin: wf.sourceIntegrationRevision, members: wf.production?.members, preset: wf.skillPresetId, references: wf.resourceReferences,
    nodes: wf.nodes.map(({ id, type, params }) => ({
      id, type, params: type === 'review' || type === 'delivery' ? undefined : params,
    })),
    edges: wf.edges.map(({ source, sourcePort, target, targetPort }) => [source, sourcePort, target, targetPort]),
  })
}

export function sameProduction(run: WorkflowRun, current: WorkflowDef) {
  return !run.demo && run.executionMode === 'project' && !!run.projectId && !!run.definition
    && run.workflowId === current.id && run.projectId === current.projectId
    && productionSignature(run.definition) === productionSignature(current)
}

export function connectedRender(run: WorkflowRun, current: WorkflowDef, nodeId: string) {
  if (!sameProduction(run, current)) return null
  const sources = current.edges.filter(edge => edge.target === nodeId && edge.targetPort === 'render' && edge.sourcePort === 'render')
  if (sources.length !== 1 || !current.nodes.some(n => n.id === sources[0].source && n.type === 'create')) return null
  const io = run.nodeIO?.[sources[0].source]
  const render = io?.outputs.render
  return !io?.error && hasRenderEvidence(render) && render.runId === run.id ? render : null
}

/** 已随本轮提交的修改意见属于上一版。只重置显示的结论，保留历史输入和用户新作的决定。 */
export function reviewParamsForRender(run: WorkflowRun, nodeId: string, params: Record<string, unknown>) {
  const checks = params.checks as Record<string, unknown> | undefined
  if (!checks?.rework || !run.definition || !run.submittedReworkSignature) return params
  const submitted = run.definition.nodes.find(node => node.type === 'review' && node.id === nodeId)?.params
  if (!(submitted?.checks as Record<string, unknown> | undefined)?.rework ||
    submitted?.decidedAt !== params.decidedAt || submitted?.issues !== params.issues ||
    !connectedRender(run, run.definition, nodeId)) return params
  return { ...params, checks: { ...checks, done: false, rework: false } }
}

// 跟随等待交付节点的实际连线。只有这份成片的审片结论可以用于交付。
export function deliveryAction(run: WorkflowRun, current: WorkflowDef) {
  if (run.status !== 'awaiting_info' || !sameProduction(run, current)) return null
  const delivery = current.nodes.find(n => n.type === 'delivery' && run.nodeIO?.[n.id]?.outputs.status === 'awaiting_review')
  if (!delivery) return null
  const source = current.edges.find(e => e.target === delivery.id && e.targetPort === 'notes' && e.sourcePort === 'notes')?.source
  const review = current.nodes.find(n => n.type === 'review' && n.id === source)
  if (!review) return null
  const checks = review.params.checks as Record<string, unknown> | undefined
  const approved = checks?.done === true && checks.rework !== true
    && approvedRender(connectedRender(run, current, review.id), review.params)
    && approvedRender(connectedRender(run, current, delivery.id), review.params)
  return { reviewId: review.id, approved }
}

/** 只读首字节，按项目重新解析文件地址，忽略历史记录中的外部 URL。 */
export async function readableRender(projectId: string, render: RenderEvidence, signal?: AbortSignal) {
  try {
    const response = await fetch(studioHttpApi().artifacts.contentUrl(projectId, render.artifactPath),
      { signal, cache: 'no-store', headers: { Range: 'bytes=0-0' } })
    const reader = response.body?.getReader()
    if (!reader) return false
    try {
      return response.ok && response.headers.get('content-type')?.startsWith('video/') === true
        && !!(await reader.read()).value?.length
    } finally { await reader.cancel() }
  } catch { return false }
}
