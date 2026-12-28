import { documentsStatus, persistLocalDocument } from '@/shared/local-documents/localDocuments'
import { workflowUpdatedAt } from '../workflowPresentation'
import { migrateWorkflowDefinition } from '@/features/workflow/services/workflowMigration'
import { buildGraphFromSkillPreset, extractPresetMeta } from '@/features/workflow/services/workflowPresetBinding'
import { buildSourceSkillDefinition } from '@/features/workflow/model/sourceSkillDefinition'
import type { SkillIntegration } from '@/api/skillIntegrations'
import { type WorkflowPreset } from '@/api/skillPresets'
import type { AgentReference } from '@/api/studioApi'
import { WORKFLOW_SCHEMA_VERSION, promptFirstGraph, structuredGraph, type WfEdgeInstance, type WfNodeInstance, type WfPath, type WorkflowLegacyDrafts } from '@/features/workflow/model/workflowTemplates'
import type { WorkflowDef, WorkflowRun } from '@/features/workflow/model/workflowTypes'
import type { AvailableSkill } from '@/api/skills'
import { getProjectWorkflowBinding, putProjectWorkflowBinding, deleteProjectWorkflowBinding } from '@/api/projectWorkflowBindings'

export const WF_KEY = 'fm-workflows-v2'

export const RUN_KEY = 'fm-workflow-runs-v2'

export let uidCounter = 0

export function uid(prefix: string): string {
  uidCounter += 1
  return `${prefix}-${Date.now().toString(36)}${uidCounter.toString(36)}`
}

export function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

export function writeJson(key: string, value: unknown): boolean {
  try { localStorage.setItem(key, JSON.stringify(value)); persistLocalDocument(key, value); return true }
  catch { return false }
}

export function writeWorkflows(list: WorkflowDef[]) {
  const versions=readJson<Array<WorkflowDef & {definitionId:string}>>('fm-workflow-versions-v1',[])
  for(const wf of list) {
    if (wf.definitionKind === 'skill-reference' || !Number.isSafeInteger(wf.revision) || wf.revision < 1) continue
    const id=`${wf.id}@${wf.revision}`
    if(!versions.some(v=>v.id===id))versions.push({...structuredClone(wf),definitionId:wf.id,id})
  }
  if(!writeJson('fm-workflow-versions-v1',versions))throw new Error('工作流版本快照未能保存')
  // 只读技能引用在内存中补齐的显示字段不应被其他画布的保存写回服务端。
  const references = new Map(readJson<WorkflowDef[]>(WF_KEY, []).map(raw => [raw.id, raw]))
  const records = list.map(wf => {
    const raw = references.get(wf.id)
    return raw && wf.definitionKind === 'skill-reference' && raw.revision === wf.revision ? raw : wf
  })
  if (!writeJson(WF_KEY, records)) throw new Error('工作流未能保存。浏览器存储可能已满或被禁用，请释放空间后重试。')
}

const AUTO_SEED_IDS = new Set(['wf-token-pf', 'wf-token-structured'])

function isUnsyncedAutoSeed(item: WorkflowDef): boolean {
  if (!AUTO_SEED_IDS.has(item.id) || (item.revision ?? 1) > 1) return false
  try {
    return localStorage.getItem(`fengmotion:document-sync:workflow:${item.id}`) === null
  } catch {
    return true
  }
}

export function loadRawWorkflows(): WorkflowDef[] {
  const docState = documentsStatus()
  const backendReady = docState.ready && !docState.error

  // An intentionally empty library must stay empty after deleting its last item.
  let raw: string | null = null
  try {
    raw = localStorage.getItem(WF_KEY)
  } catch {
    return []
  }

  if (raw !== null) {
    const existing = readJson<WorkflowDef[]>(WF_KEY, [])
    // 无后端时不展示历史静默种下的未同步演示工作流，仅保留用户真实创建/修改过的数据
    return backendReady ? existing : existing.filter((item) => !isUnsyncedAutoSeed(item))
  }

  return []
}

export function loadWorkflows(): WorkflowDef[] {
  // 读取时仅做纯函数内存迁移，不回写存储；下次保存时再写回。
  return loadRawWorkflows().map((raw) => {
    const wf = migrateWorkflowDefinition(raw)
    const reference = wf.definitionKind === 'skill-reference' ||
      (!!wf.sourceSkillId && !wf.skillPresetId && !wf.nodes.length && (!Array.isArray(raw.nodes) || !raw.revision || !raw.path))
    if (!reference) return wf
    // 旧版绑定只保存技能来源，不能把空节点数组当作可编辑的图。
    return {
      ...wf, definitionKind: 'skill-reference' as const,
      name: wf.name.replace(/工作流(?:工作流)+$/, '工作流'),
      ...(wf.sourceIntegrationRevision ? { sourceGraphMode: 'steps-v1' as const } : {}),
    }
  })
}

export function loadRuns(): WorkflowRun[] {
  return readJson<WorkflowRun[]>(RUN_KEY, [])
}

export function saveRuns(runs: WorkflowRun[]) {
  const recent = [...new Map(runs.map(run => [run.id, run])).values()]
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
    .filter((run, index) => index < 60 || run.status === 'running' || run.status === 'awaiting_info')
  if (!writeJson(RUN_KEY, recent))throw new Error('运行记录未能保存，请释放存储空间后重试。')
}

export const workflowService = {
  getProjectBinding: getProjectWorkflowBinding,
  bindProjectWorkflow: putProjectWorkflowBinding,
  unbindProjectWorkflow: deleteProjectWorkflowBinding,

  listWorkflows(): WorkflowDef[] {
    return loadWorkflows().sort((a, b) => workflowUpdatedAt(b).localeCompare(workflowUpdatedAt(a)))
  },

  getWorkflow(id: string): WorkflowDef | null {
    return loadWorkflows().find((w) => w.id === id) ?? null
  },

  createEmpty(name = '未命名工作流'): WorkflowDef {
    const now = new Date().toISOString()
    const wf: WorkflowDef = { id: uid('wf'), name, description: '', path: 'prompt-first', presetId: 'general', projectId: null, revision: 1, schemaVersion: WORKFLOW_SCHEMA_VERSION, createdAt: now, updatedAt: now, nodes: [], edges: [] }
    const list = loadWorkflows()
    list.push(wf)
    writeWorkflows(list)
    return wf
  },

  createFromPath(
    path: WfPath,
    presetId: string,
    name?: string,
    opts?: { projectId?: string | null; seedPrompt?: string; resourceReferences?: AgentReference[]; production?: Omit<NonNullable<WorkflowDef['production']>, 'members'> },
  ): WorkflowDef {
    const graph = path === 'prompt-first' ? promptFirstGraph(presetId) : structuredGraph()
    /* 创作启动层带入的用户需求：PF 写进提示词节点的 text（主干第一节点），
       同时全文留在 description 里，两条路径都可追溯原始需求。 */
    const seed = opts?.seedPrompt?.trim()
    if (seed && path === 'prompt-first') {
      const promptNode = graph.nodes.find((n) => n.type === 'prompt')
      if (promptNode) promptNode.params = { ...promptNode.params, text: seed }
    }
    const now = new Date().toISOString()
    const wf: WorkflowDef = {
      id: uid('wf'),
      name: name ?? (path === 'prompt-first' ? '未命名创作' : '未命名结构化制作'),
      ...(opts?.production ? { production: { ...opts.production, members: {} } } : {}),
      description: seed ?? '',
      resourceReferences: opts?.resourceReferences ? structuredClone(opts.resourceReferences) : undefined,
      path,
      presetId,
      projectId: opts?.projectId ?? null,
      revision: 1,
      schemaVersion: WORKFLOW_SCHEMA_VERSION,
      createdAt: now,
      updatedAt: now,
      nodes: graph.nodes,
      edges: graph.edges,
    }
    const list = loadWorkflows()
    list.push(wf)
    writeWorkflows(list)
    return wf
  },

  createFromSourceSkill(
    skill: AvailableSkill,
    name?: string,
    opts?: { projectId?: string | null; seedPrompt?: string; resourceReferences?: AgentReference[]; integrationRevision?: number; integration?: SkillIntegration; production?: Omit<NonNullable<WorkflowDef['production']>, 'members'> },
  ): WorkflowDef {
    if (!skill.enabled) throw new Error('这个技能已停用，请先启用后再创建工作流。')
    const integration = opts?.integration
    if (integration && (integration.skillId !== skill.id || integration.source.commitSha !== skill.commitSha
      || integration.source.skillPath !== skill.skillPath)) throw new Error('接入说明与来源技能不一致，请重新读取。')
    const graph = integration ? buildSourceSkillDefinition(integration) : promptFirstGraph('general')
    const seed = opts?.seedPrompt?.trim() ?? ''
    const prompt = graph.nodes.find((node) => node.type === 'prompt')
    if (prompt) prompt.params = { ...prompt.params, text: seed }
    const now = new Date().toISOString()
    const wf: WorkflowDef = {
      id: uid('wf'), name: name?.trim() || `${skill.name}工作流`,
      description: seed || integration?.spec.overview || skill.description || '', path: 'prompt-first', presetId: 'general',
      projectId: opts?.projectId ?? null, sourceSkillId: skill.id,
      sourceSkillMeta: { ...(skill.builtin ? { builtin: true } : {}), name: skill.name, source: skill.source, commitSha: skill.commitSha, skillPath: skill.skillPath, packageId: skill.packageId },
      ...(opts?.production ? { production: { ...opts.production, members: {} } } : {}),
      ...(opts?.integrationRevision ? {sourceIntegrationRevision:opts.integrationRevision} : {}),
      ...(integration ? { sourceIntegrationRevision: integration.revision, sourceGraphMode: 'steps-v1' as const,
        production: { stations: [], ...opts?.production, members: Object.fromEntries(integration.spec.steps.flatMap(step => step.recommendedBot
          ? [['skill-step:' + step.id, { botId: step.recommendedBot, role: step.recommendedBot }]] : [])) },
      } : {}),
      resourceReferences: opts?.resourceReferences ? structuredClone(opts.resourceReferences) : undefined,
      revision: 1, schemaVersion: WORKFLOW_SCHEMA_VERSION, createdAt: now, updatedAt: now,
      nodes: graph.nodes, edges: graph.edges,
    }
    const list = loadWorkflows()
    list.push(wf)
    writeWorkflows(list)
    return wf
  },

  createFromSkillPreset(
    preset: WorkflowPreset,
    name?: string,
    opts?: { projectId?: string | null; seedPrompt?: string; resourceReferences?: AgentReference[] },
  ): WorkflowDef {
    const graph = buildGraphFromSkillPreset(preset)
    /* 只带入用户的原话，不拼接骨架：骨架里没填的项写进 prompt.original.md 就成了「用户原文」。 */
    const seed = opts?.seedPrompt?.trim()
    if (seed) {
      const promptNode = graph.nodes.find((n) => n.type === 'prompt')
      if (promptNode) promptNode.params = { ...promptNode.params, text: seed }
    }
    const meta = extractPresetMeta(preset)
    const now = new Date().toISOString()
    const wf: WorkflowDef = {
      id: uid('wf'),
      name: name?.trim() || `${meta.name}工作流`,
      description: seed ?? (preset.description || preset.mapping.description || ''),
      resourceReferences: opts?.resourceReferences ? structuredClone(opts.resourceReferences) : undefined,
      path: 'prompt-first',
      presetId: meta.slug || preset.id,
      skillPresetId: preset.id,
      skillPresetMeta: meta,
      projectId: opts?.projectId ?? null,
      revision: 1,
      schemaVersion: WORKFLOW_SCHEMA_VERSION,
      createdAt: now,
      updatedAt: now,
      nodes: graph.nodes,
      edges: graph.edges,
    }
    const list = loadWorkflows()
    list.push(wf)
    writeWorkflows(list)
    return wf
  },

  saveWorkflow(
    id: string,
    patch: {
      name?: string
      production?: WorkflowDef['production']
      description?: string
      projectId?: string | null
      nodes: WfNodeInstance[]
      edges: WfEdgeInstance[]
      legacyDrafts?: WorkflowLegacyDrafts | null
      sourceSkillId?: string | null
      sourceSkillMeta?: WorkflowDef['sourceSkillMeta'] | null
      sourceIntegrationRevision?: number | null
      sourceGraphMode?: 'steps-v1' | null
      /** 步骤画布上用户拖出来的位置；只影响显示，不影响执行顺序 */
      sourceStepPositions?: WorkflowDef['sourceStepPositions'] | null
    },
  ): WorkflowDef | null {
    const list = loadWorkflows()
    const at = list.findIndex((w) => w.id === id)
    if (at < 0) return null
    const nextLegacy = patch.legacyDrafts === undefined ? list[at].legacyDrafts : patch.legacyDrafts
    const next: WorkflowDef = {
      ...list[at],
      ...(patch.production ? { production: structuredClone(patch.production) } : {}),
      name: patch.name ?? list[at].name,
      description: patch.description ?? list[at].description,
      projectId: patch.projectId === undefined ? list[at].projectId : patch.projectId,
      nodes: patch.nodes,
      edges: patch.edges,
      schemaVersion: WORKFLOW_SCHEMA_VERSION,
      revision: (list[at].revision || 0) + 1,
      updatedAt: new Date().toISOString(),
    }
    // 旧的技能引用只有身份。首次明确保存画布后才为它建立版本快照。
    if (next.definitionKind === 'skill-reference' && !next.sourceIntegrationRevision && next.nodes.length) {
      delete next.definitionKind
      next.path = 'prompt-first'
      next.presetId = 'general'
    }
    if (patch.sourceSkillId !== undefined) {
      if (patch.sourceSkillId === null) delete next.sourceSkillId
      else next.sourceSkillId = patch.sourceSkillId
    }
    if (patch.sourceSkillMeta !== undefined) {
      if (patch.sourceSkillMeta === null) delete next.sourceSkillMeta
      else next.sourceSkillMeta = patch.sourceSkillMeta
    }
    if(patch.sourceIntegrationRevision!==undefined){if(patch.sourceIntegrationRevision===null)delete next.sourceIntegrationRevision;else next.sourceIntegrationRevision=patch.sourceIntegrationRevision}
    if (patch.sourceGraphMode === null) delete next.sourceGraphMode
    else if (patch.sourceGraphMode) next.sourceGraphMode = patch.sourceGraphMode
    if(patch.sourceStepPositions!==undefined){if(patch.sourceStepPositions===null)delete next.sourceStepPositions;else next.sourceStepPositions=structuredClone(patch.sourceStepPositions)}
    if (nextLegacy && (nextLegacy.lookdev?.trim() || nextLegacy.filmplan?.trim())) {
      next.legacyDrafts = nextLegacy
    } else {
      delete next.legacyDrafts
    }
    list[at] = next
    writeWorkflows(list)
    return next
  },

  duplicateWorkflow(id: string): WorkflowDef | null {
    const src = loadWorkflows().find((w) => w.id === id)
    if (!src) return null
    const now = new Date().toISOString()
    const copy: WorkflowDef = {
      ...structuredClone(src),
      production: {
        ...structuredClone(src.production ?? { members: {} }), templateId: src.production?.templateId ?? src.id,
        stations: (src.production?.stations ?? []).map(item => ({ ...structuredClone(item), confirmation: undefined })),
      },
      projectId: null,
      id: uid('wf'),
      name: `${src.name} · 副本`,
      revision: 1,
      createdAt: now,
      updatedAt: now,
    }
    const list = loadWorkflows()
    list.push(copy)
    writeWorkflows(list)
    return copy
  },

  deleteWorkflow(id: string) {
    writeWorkflows(loadWorkflows().filter((w) => w.id !== id))
  },

  listRuns(workflowId?: string): WorkflowRun[] {
    return loadRuns()
      .filter((r) => !workflowId || r.workflowId === workflowId)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
  },
}
