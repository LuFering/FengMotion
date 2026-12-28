import type { AgentReference } from '@/api/studioApi'
import type { SkillWorkflowState } from '@/api/skillWorkflow'
import {
  getProjectWorkflowBinding,
  syncProjectWorkflowBySkill,
  type ProjectWorkflowBinding,
} from '@/api/projectWorkflowBindings'
import { refreshProjectSkill } from '@/features/skills/model/skillChoice'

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

export interface DirectorWorkflowDispatchDeps {
  getBinding: (projectId: string) => Promise<ProjectWorkflowBinding | null>
  syncBySkill: (projectId: string, skillId: string | null) => Promise<ProjectWorkflowBinding | null>
  refreshSkill?: (projectId: string) => Promise<void>
}

export interface DirectorWorkflowDispatchInput {
  projectId: string
  text: string
  references?: AgentReference[]
  skillChoice?: string | null
  selection?: { harness?: string; model?: string; reasoningEffort?: string }
  sessionId?: string
  userMessageId?: string
  deps?: DirectorWorkflowDispatchDeps
}

export interface DirectorWorkflowDispatchResult {
  routed: false
  /** 仅在项目确实绑定了技能工作流时携带引用，未选技能时不再构造假「通用创作工作流」文档 */
  workflow?: CreationWorkflowRef
  /** 显式选了技能但项目绑定没同步成功：提交照常继续（创作请求体本身带着技能），只留个记录 */
  bindingSyncFailed?: boolean
}

/**
 * 技能工作流还没走到可以出片的那一步时，给出后端说明的原因。
 * 状态必须与项目当前绑定的是同一份工作流、同一版接入说明，否则不采信（可能是切换前留下的旧状态）。
 */
export function skillRenderBlockReason(state: SkillWorkflowState | null, binding: ProjectWorkflowBinding | null): string | null {
  if (!state || !binding || state.canRender) return null
  if (state.workflowId !== binding.workflowId || state.skillId !== binding.skillId || binding.integrationRevision == null
    || state.integrationRevision !== binding.integrationRevision) return null
  return state.renderReadyReason?.trim() || '当前工作流步骤尚未全部完成，暂不能直接出片'
}

function defaultDeps(): DirectorWorkflowDispatchDeps {
  return {
    getBinding: (projectId) => getProjectWorkflowBinding(projectId),
    syncBySkill: (projectId, skillId) => syncProjectWorkflowBySkill(projectId, skillId),
    refreshSkill: (projectId) => refreshProjectSkill(projectId),
  }
}

/**
 * 同步项目技能工作流绑定（对标 T3 Code：自然持久会话 + Agent 自主驱动 Skill，不劫持聊天、不造假工作流文档）：
 *
 * 1. 显式选择「自动 / 不用技能」→ 仅在存在旧技能绑定时解绑，直接返回 `{ routed: false }`；
 * 2. 显式选择某个技能 → 同步绑定该技能工作流并透传引用，由持久 Agent 会话自主响应；
 * 3. 未改下拉（inherit）→ 沿用项目已有绑定；无技能绑定时直接放行，不再自动建假文档并整库 flush。
 *
 * <p>整片修改与局部修改（截帧、时间段、元素批注）走同一套同步：局部修改跳过同步的话，
 * 用户在会话里选的技能落不到项目绑定上，下一次又会弹回旧技能。</p>
 *
 * <p>同步本身失败不阻断提交（例如后端正忙时返回 409 `project_busy`）：
 * 创作请求体自带技能，后端按请求体执行；这里只在结果里标记 `bindingSyncFailed`。</p>
 */
export async function dispatchToMultiStepWorkflow(
  input: DirectorWorkflowDispatchInput,
): Promise<DirectorWorkflowDispatchResult> {
  const deps = input.deps ?? defaultDeps()
  const rawChoice = input.skillChoice?.trim() || 'inherit'

  // 1. 显式切回「自动 / 不用技能」：仅在存在旧技能绑定时解绑
  if (rawChoice === 'auto' || rawChoice === 'none') {
    let existing: ProjectWorkflowBinding | null = null
    try { existing = await deps.getBinding(input.projectId) } catch { existing = null }
    if (existing) {
      try {
        await deps.syncBySkill(input.projectId, null)
        if (deps.refreshSkill) void deps.refreshSkill(input.projectId)
      } catch { /* 解绑失败不阻断通用执行 */ }
    }
    return { routed: false }
  }

  let binding: ProjectWorkflowBinding | null = null
  let bindingSyncFailed = false

  // 2. 显式选中了某个具体技能：若已绑定同一可用技能直接复用，否则同步绑定/切换
  if (rawChoice !== 'inherit') {
    let existing: ProjectWorkflowBinding | null = null
    try { existing = await deps.getBinding(input.projectId) } catch { existing = null }
    if (existing && existing.skillId === rawChoice && existing.available !== false) {
      binding = existing
    } else {
      try {
        binding = await deps.syncBySkill(input.projectId, rawChoice)
        if (deps.refreshSkill) void deps.refreshSkill(input.projectId)
      } catch {
        /* 同步失败（如 409 project_busy）不阻断提交：创作请求体本身携带技能，由后端按请求体执行 */
        binding = null
        bindingSyncFailed = true
      }
    }
  } else {
    // 3. inherit（未改下拉）：先读已有绑定
    try {
      binding = await deps.getBinding(input.projectId)
    } catch {
      binding = null
    }
  }

  // 未选中任何技能 → 直接交由持久 Agent 会话执行，不再伪造 1 节点「通用创作工作流」并刷盘
  if (!binding) {
    return bindingSyncFailed ? { routed: false, bindingSyncFailed: true } : { routed: false }
  }

  return {
    routed: false,
    workflow: {
      id: binding.workflowId,
      revision: binding.integrationRevision ?? 1,
      nodeId: 'skill',
      runId: makeUuid(),
    },
  }
}
