import { studioHttpApi } from '@/api'
import type { WorkflowDef, WorkflowRun } from '../../model/workflowTypes'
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

export function approvedRender(render: RenderEvidence | null, params?: Record<string, unknown>) {
  return !!render && params?.reviewedVersion === render.version &&
    params.reviewedArtifactPath === render.artifactPath && params.reviewedRunId === render.runId
}

/** 只比较制作输入。审片、交付备注与卡片位置不改变制作结果。 */
export function productionSignature(wf: WorkflowDef) {
  return stableStringify({
    id: wf.id, project: wf.projectId, path: wf.path, source: wf.sourceSkillId,
    pin: wf.sourceIntegrationRevision, preset: wf.skillPresetId, references: wf.resourceReferences,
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
