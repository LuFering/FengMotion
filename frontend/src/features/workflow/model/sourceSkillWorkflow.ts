/**
 * 技能工作流「步骤态」的纯模型：把两份事实合成一个可显示的视图。
 *
 * 事实来源是**两份**，不能互相冒充：
 * 1. 固定接入说明 `integration.spec.steps` —— 这一步要做什么、原文出处、应交什么；
 * 2. 后端状态 `GET /projects/{pid}/skill-workflow` —— 这一步现在跑到哪、已经有哪个真实文件、给你留了什么话。
 *
 * 所以「步骤数」永远以接入说明为准（10 / 11 / 15 步就是 10 / 11 / 15 步），
 * 后端状态只按 `stepId` 对齐；后端没有这份状态时，每一步都是「未开始」，而不是失败，
 * 更不是把旧的四节点运行当成「这些步骤完成了」。
 *
 * 这里只放纯函数：不请求、不读写存储、不碰 React。动作身份（持久化 requestId）在 sourceSkillRequests.ts。
 */
import { statusOf } from '@/shared/lib/status'
import type { SkillIntegration, SkillIntegrationStep } from '@/api/skillIntegrations'
import type { SkillWorkflowState, SkillWorkflowStep, SkillWorkflowStepStatus } from '@/api/skillWorkflow'

export type SourceStepViewStatus = SkillWorkflowStepStatus | 'not_started'

export interface SourceStepView {
  index: number
  id: string
  title: string
  instruction: string
  sourceRef: string
  outputs: string[]
  status: SourceStepViewStatus
  requestId: string | null
  artifacts: SkillWorkflowStep['artifacts']
  message: string | null
  skippedReason: string | null
}

export interface SourceStepStateView {
  steps: SourceStepView[]
  /** 与后端 / 工作流对齐的身份；对不上就是 false（切对象首帧不能拿旧状态顶替） */
  identity: { projectId: string; workflowId: string; skillId: string; integrationRevision: number } | null
  /** 后端确实给了这个工作流的状态（含 integrationRevision 一致） */
  connected: boolean
  /** 为什么还没有状态：没绑项目 / 读取中 / 读失败 */
  reason: 'no-project' | 'loading' | 'error' | null
  error: string
  revision: number
  canRender: boolean
  renderReadyReason: string | null
  /** 正在跑的步骤（running 且有 requestId）；没有就是 null */
  runningStepId: string | null
  activeRequestId: string | null
  /** 已完成步骤数 / 总步骤数 */
  completedCount: number
}

export function stepViewStatus(status: SourceStepViewStatus): { label: string; s: 'done' | 'running' | 'waiting' | 'failed' | 'idle' } {
  switch (status) {
    case 'completed': return { label: '已完成', s: 'done' }
    case 'running': return { label: '进行中', s: 'running' }
    case 'needs_input': return { label: '等你补充', s: 'waiting' }
    case 'failed': return { label: '没做成', s: 'failed' }
    case 'cancelled': return { label: '已停止', s: 'failed' }
    case 'stale': return { label: '需要重做', s: 'failed' }
    default: return statusOf('idle')
  }
}

/** 把接入说明的步骤与后端状态对齐。`state` 为空表示后端还没有记录。 */
export function buildSourceStepView(input: {
  steps: SkillIntegrationStep[]
  state: SkillWorkflowState | null
  /** 期望的身份：状态必须同时对上项目、工作流、技能与接入说明版本，否则当「没有记录」 */
  expect?: { projectId: string | null; workflowId: string; skillId: string; integrationRevision: number } | null
  expectedIntegrationRevision?: number | null
  reason?: 'no-project' | 'loading' | 'error' | null
  error?: string
}): SourceStepStateView {
  const { steps, state, expect, expectedIntegrationRevision, reason = null, error = '' } = input
  const wantRevision = expect?.integrationRevision ?? expectedIntegrationRevision ?? null
  const mismatch = !!state && (
    (wantRevision != null && state.integrationRevision !== wantRevision)
    || (!!expect && (state.projectId !== expect.projectId || state.workflowId !== expect.workflowId || state.skillId !== expect.skillId))
  )
  const usable = state && !mismatch ? state : null
  const byId = new Map<string, SkillWorkflowStep>()
  usable?.steps.forEach((step) => byId.set(step.id, step))
  const view: SourceStepView[] = steps.map((step, index) => {
    const live = byId.get(step.id)
    return {
      index,
      id: step.id,
      title: step.title,
      instruction: step.instruction,
      sourceRef: step.sourceRef,
      outputs: step.outputs,
      status: live ? live.status : 'not_started',
      requestId: live?.requestId ?? null,
      artifacts: live?.artifacts ?? [],
      message: live?.message ?? null,
      skippedReason: live?.skippedReason ?? null,
    }
  })
  const completedCount = view.filter((step) => step.status === 'completed').length
  const running = view.find((step) => step.status === 'running') ?? null
  return {
    steps: view,
    identity: usable ? { projectId: usable.projectId, workflowId: usable.workflowId, skillId: usable.skillId, integrationRevision: usable.integrationRevision } : null,
    connected: !!usable,
    reason: state ? (mismatch ? 'error' : null) : reason,
    error: state && mismatch ? mismatchText(state, expect, wantRevision) : error,
    revision: usable?.revision ?? 0,
    canRender: !!usable?.canRender,
    renderReadyReason: usable?.renderReadyReason ?? null,
    runningStepId: running?.id ?? null,
    activeRequestId: usable?.activeRequestId ?? null,
    completedCount,
  }
}

function mismatchText(state: SkillWorkflowState, expect: NonNullable<Parameters<typeof buildSourceStepView>[0]['expect']> | null | undefined, wantRevision: number | null): string {
  if (expect && state.workflowId !== expect.workflowId) return '后端记录的步骤属于另一份工作流。请刷新或确认项目当前使用的工作流。'
  if (expect && state.projectId !== expect.projectId) return '后端记录的步骤属于另一个项目。'
  if (expect && state.skillId !== expect.skillId) return '后端记录的步骤来自另一个来源技能。'
  return `后端记录的步骤属于接入说明 v${state.integrationRevision}，与这个工作流固定的 v${wantRevision} 不一致。请刷新接入说明后再继续。`
}

/* ── 顺序与可用动作 ─────────────────────────────────────────────
   后端会严检顺序；界面提前把不该点的动作关掉，并把原因说清楚，避免用户白点一次再看到 409。 */

/** 只有接入说明、还没有后端状态时的视图：每一步都是「未开始」（旧的四节点运行不算完成）。 */
export function placeholderStepViews(steps: SkillIntegrationStep[]): SourceStepView[] {
  return buildSourceStepView({ steps, state: null }).steps
}

/* ── 顺序与可用动作 ─────────────────────────────────────────────
   后端会严检顺序；界面提前把不该点的动作关掉，并把原因说清楚，避免用户白点一次再看到 409。 */

export type SourceStepAction =
  | { kind: 'start' }
  | { kind: 'continue' }
  | { kind: 'retry' }
  | { kind: 'rerun'; invalidatesFollowing: number }
  | { kind: 'wait'; reason: string }

export interface RerunImpactStep {
  id: string
  index: number
  title: string
  status: SourceStepViewStatus
  artifacts: string[]
}

/** 真正已有运行记录的步骤（后端只在重做时让非 pending 的后续步骤失效）。 */
function hasStepProgress(step: Pick<SourceStepView, 'status'>): boolean {
  return step.status !== 'not_started' && step.status !== 'pending'
}

/**
 * 重做这一步会让哪些后续步骤失效：与后端一致，只算已有记录/成果的后续步骤。
 * 界面据此在确认前列出会失效的步骤与成果，而不是只给一句笼统提示。
 */
export function rerunImpactSteps(
  view: Pick<SourceStepStateView, 'steps'>,
  stepIndex: number,
): RerunImpactStep[] {
  if (stepIndex < 0) return []
  return view.steps.slice(stepIndex + 1)
    .filter(hasStepProgress)
    .map((step) => ({
      id: step.id,
      index: step.index,
      title: step.title,
      status: step.status,
      artifacts: step.artifacts.map((artifact) => artifact.path),
    }))
}

/** 前一步是否都已完成（`completed`） */
export function previousStepsCompleted(steps: SourceStepView[], index: number): boolean {
  return steps.slice(0, index).every((step) => step.status === 'completed')
}

/** 当前真正在进行的那一步（第一次没完成的）；全部完成时是 null。 */
export function currentStepIndex(steps: SourceStepView[]): number | null {
  const at = steps.findIndex((step) => step.status !== 'completed')
  return at < 0 ? null : at
}

/**
 * 这一步可做的动作。
 *
 * - `runningStepId` 有值时，只有那一步显示「运行中」，其它步骤一律等待；
 * - 前置没完成 → 等待，不允许跳步（后端同样会拒绝）；
 * - `completed` 重做必须明确提示后续步骤会失效（`invalidatesFollowing`）。
 */
export function sourceStepAction(step: SourceStepView, view: Pick<SourceStepStateView, 'steps' | 'runningStepId'>): SourceStepAction {
  if (view.runningStepId && view.runningStepId !== step.id) return { kind: 'wait', reason: '另一个步骤正在进行，等它结束再继续。' }
  if (!previousStepsCompleted(view.steps, step.index)) return { kind: 'wait', reason: '前一步还没完成，按顺序来。' }
  const laterIncomplete = rerunImpactSteps(view, step.index).length
  switch (step.status) {
    case 'running': return { kind: 'wait', reason: '这一步正在进行。' }
    case 'not_started':
    case 'pending': return { kind: 'start' }
    case 'needs_input': return { kind: 'continue' }
    case 'failed':
    case 'cancelled':
    case 'stale': return { kind: 'retry' }
    case 'completed': return { kind: 'rerun', invalidatesFollowing: laterIncomplete }
    default: return { kind: 'wait', reason: '暂时不能操作这一步。' }
  }
}

/** 本轮意见（brief / 短意见）按步骤存：切换步骤不串味，切项目整份丢弃由调用方负责。 */
export function nextInstructionAfterRun(action: SourceStepAction, text: string): string {
  if (action.kind === 'start' || action.kind === 'retry' || action.kind === 'rerun') return text
  return ''
}

/** 只有固定了接入说明且有步骤时，才由步骤画布承接；否则仍走原来的通用编辑器。 */
export function isSourceStepWorkflow(workflow: { sourceSkillId?: string; sourceIntegrationRevision?: number } | null | undefined): boolean {
  return !!workflow?.sourceSkillId && typeof workflow.sourceIntegrationRevision === 'number'
}

/** 画布卡片标题只用一行摘要；长标题交给右侧完整显示，不把技术 ID 塞进卡片。 */
export function stepCardSummary(view: SourceStepView): { heading: string; sub: string } {
  return { heading: view.title, sub: view.outputs.length ? `应交：${view.outputs.join('、')}` : '' }
}

/** 媒体类型判断：只认这些扩展名直接预览，其余一律走「查看 / 下载」，绝不执行 HTML。 */
export function artifactPreviewKind(path: string): 'image' | 'video' | 'audio' | 'file' {
  const ext = (path.split('.').pop() ?? '').toLowerCase()
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif'].includes(ext)) return 'image'
  if (['mp4', 'webm', 'mov', 'm4v'].includes(ext)) return 'video'
  if (['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac'].includes(ext)) return 'audio'
  return 'file'
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function sourceSkillSteps(integration: SkillIntegration | null | undefined): SkillIntegrationStep[] {
  return integration?.spec?.steps ?? []
}

/**
 * 右栏第一眼看的短摘要：只取原文第一句、压到 `max` 字，超长加省略号。
 * 原文完整保留在「查看原文」（`<details>`）里，摘要只负责让人一眼知道这一步在做什么。
 * 按句子边界优先（。！？；\n），其次才硬截。
 */
export function briefInstruction(text: string, max = 120): { brief: string; full: string; clipped: boolean } {
  const full = (text ?? '').trim()
  if (!full) return { brief: '', full: '', clipped: false }
  const firstSentence = full.split(/(?<=[。！？；\n])/)[0]?.trim() || full
  const limit = Math.max(20, max)
  if (firstSentence.length > limit) return { brief: `${firstSentence.slice(0, limit)}…`, full, clipped: true }
  return { brief: firstSentence, full, clipped: full.length > firstSentence.length }
}

/** 手动跳过的步骤没有制作请求，不能把下一步的默认指令当成项目原始需求。 */
export function isFirstSourceRun(steps: SourceStepView[], index: number): boolean {
  return steps.slice(0, index).every((step) => step.status === 'completed' && !!step.skippedReason && !step.requestId)
}

/** 没写原话时下一步用的指令（首步之后不必每步手写） */
export function defaultNextInstruction(index: number): string {
  return index === 0 ? '' : '继续下一步'
}

/**
 * 判断该步骤是否为可选/条件步骤（如「仅在给了 reference.mp4 时」「可选」「如发布」）。
 * 非首末步中，标题或原文明确带条件词时高亮提供「跳过此步」入口。
 */
export function isOptionalSourceStep(step: Pick<SourceStepView, 'title' | 'instruction'>): boolean {
  const text = `${step.title} ${step.instruction}`
  return /仅在|可选|不适用时|没有.*时.*跳过|如不需要|无参考/.test(text)
}
