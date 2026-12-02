/**
 * 项目技能工作流域客户端：`/api/projects/{pid}/skill-workflow`。
 *
 * 这是「按来源技能固定下来的步骤」真正跑起来的接口：
 * - `GET` 只读当前状态（显示 / 刷新后接回），**不会**自动发起运行；
 * - `run` 带着 `requestId` 与 `expectedRevision` / `integrationRevision`，后端按步骤顺序严检；
 * - `confirm` 确认 `awaiting_confirmation` 的步骤；确认后的下一步由调用方另行 `run`。
 *
 * 身份约定：
 * - `requestId` 是一次运行的唯一身份（UUID）。丢回执时**只重新 `GET`**，绝不换新 UUID 重发；
 * - `expectedRevision` 是上次读到的状态 `revision`；不一致时后端 409，界面应提示刷新而不是覆盖；
 * - `integrationRevision` 必须是工作流固定的那一版接入说明，绝不使用「当前最新」悄悄替换。
 *
 * @see frontend/docs/contracts/skill-workflow.md
 */
import { studioHttpApi } from '@/api'
import type { HttpClient } from './http'
import type { AgentReference } from './studioApi'

export type SkillWorkflowStepStatus =
  | 'pending'
  | 'running'
  | 'needs_input'
  | 'awaiting_confirmation'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'stale'

export interface SkillWorkflowArtifact {
  path: string
  sha256: string
  sizeBytes: number
}

export interface SkillWorkflowStep {
  id: string
  title: string
  instruction: string
  /** 原文出处，例如 SKILL.md#L12-L30 */
  sourceRef: string
  /** 这一步结束后要人停下确认 */
  checkpoint: boolean
  /** 应交产物（技能原文里要求的），不是已有文件 */
  outputs: string[]
  status: SkillWorkflowStepStatus
  requestId: string | null
  /** 已真实产出并核验过的文件 */
  artifacts: SkillWorkflowArtifact[]
  message: string | null
  skippedReason?: string | null
}

export interface SkillWorkflowState {
  projectId: string
  workflowId: string
  skillId: string
  integrationRevision: number
  revision: number
  activeRequestId: string | null
  steps: SkillWorkflowStep[]
  canRender: boolean
  renderReadyReason?: string | null
}

export interface SkillWorkflowRunInput {
  requestId: string
  expectedRevision: number
  integrationRevision: number
  stepId: string
  /** 本轮用户原话（brief / 意见）；后端按原样记录 */
  instruction: string
  harness?: string
  model?: string
  reasoningEffort?: string
  /** 本轮上传或引用的音频 / 视频 / 图片素材 */
  references?: AgentReference[]
  /** 绑定回对话流，让前端直接展示实时 AI 叙述与真实回复 */
  sessionId?: string
  userMessageId?: string
}

export interface SkillWorkflowConfirmInput {
  requestId: string
  expectedRevision: number
  integrationRevision: number
  stepId: string
}

export interface SkillWorkflowSkipInput {
  requestId: string
  expectedRevision: number
  integrationRevision: number
  stepId: string
  reason?: string
}

export interface SkillWorkflowSummaryPreview {
  stepId: string
  path: string
  kind: 'image' | 'video'
}

export interface SkillWorkflowSummaryStepDigest {
  id: string
  status: SkillWorkflowStepStatus
  checkpoint: boolean
}

export type SkillWorkflowOverallStatus =
  | 'idle'
  | 'running'
  | 'awaiting_confirmation'
  | 'needs_input'
  | 'failed'
  | 'cancelled'
  | 'completed'

export interface SkillWorkflowSummary {
  projectId: string
  workflowId: string
  skillId: string
  integrationRevision: number | null
  revision: number
  stepsTotal: number
  completedCount: number
  checkpointCount: number
  overallStatus: SkillWorkflowOverallStatus
  currentStepId: string | null
  currentStepIndex: number | null
  currentStepTitle: string | null
  currentStepStatus: SkillWorkflowStepStatus | null
  canRender: boolean
  latestPreviewArtifact: SkillWorkflowSummaryPreview | null
  steps: SkillWorkflowSummaryStepDigest[]
}

export interface SkillWorkflowSummariesResponse {
  items: SkillWorkflowSummary[]
}

export interface SkillWorkflowCandidate {
  skillId: string
  skillName: string
  stepCount: number
  integrationRevision: number
  ready: boolean
  reason?: string | null
}

const base = (projectId: string) => `/projects/${encodeURIComponent(projectId)}/skill-workflow`

export function createSkillWorkflowResource(http: HttpClient) {
  return {
    get: (projectId: string, options: { signal?: AbortSignal } = {}) =>
      http.get<SkillWorkflowState>(base(projectId), { signal: options.signal }),
    candidate: (projectId: string, skillId?: string | null, options: { signal?: AbortSignal } = {}) =>
      http.get<SkillWorkflowCandidate | null>(`${base(projectId)}/candidate`, {
        query: skillId ? { skillId } : undefined,
        signal: options.signal,
      }),
    activate: (projectId: string, skillId?: string | null, options: { signal?: AbortSignal } = {}) =>
      http.post<SkillWorkflowState>(`${base(projectId)}/activate`, skillId ? { skillId } : {}, { signal: options.signal }),
    summaries: (projectIds: string[], options: { signal?: AbortSignal } = {}) => {
      const unique = Array.from(new Set(projectIds.map((id) => id.trim()).filter(Boolean)))
      if (!unique.length) return Promise.resolve<SkillWorkflowSummariesResponse>({ items: [] })
      return http.get<SkillWorkflowSummariesResponse>('/skill-workflows/summaries', {
        query: { projectIds: unique.join(',') },
        signal: options.signal,
      })
    },
    run: (projectId: string, input: SkillWorkflowRunInput, options: { signal?: AbortSignal } = {}) =>
      http.post<SkillWorkflowState>(`${base(projectId)}/run`, input, {
        signal: options.signal,
        // 幂等键就是 requestId 本身：同一次运行重发不会产生第二条
        idempotencyKey: input.requestId,
      }),
    confirm: (projectId: string, input: SkillWorkflowConfirmInput, options: { signal?: AbortSignal } = {}) =>
      http.post<SkillWorkflowState>(`${base(projectId)}/confirm`, input, { signal: options.signal }),
    skip: (projectId: string, input: SkillWorkflowSkipInput, options: { signal?: AbortSignal } = {}) =>
      http.post<SkillWorkflowState>(`${base(projectId)}/skip`, input, {
        signal: options.signal,
        idempotencyKey: input.requestId,
      }),
    /**
     * 受控成果地址：只允许读这一步登记过的产物（可能是 `.fengmotion` 下的受控归档）。
     *
     * 浏览器对 HTML / SVG 等返回 `application/octet-stream` + `nosniff` + `CSP: sandbox`，
     * 界面仍只对图片 / 音频 / 视频 / 纯文本做安全预览，其余一律 Blob 下载。
     * 地址用当前 baseUrl 拼，不写死后端端口。
     */
    artifactUrl: (projectId: string, stepId: string, path: string) =>
      http.url(`${base(projectId)}/artifacts`, { stepId, path }),
  }
}

export type SkillWorkflowResource = ReturnType<typeof createSkillWorkflowResource>

export const getSkillWorkflow = (projectId: string, options?: { signal?: AbortSignal }) =>
  createSkillWorkflowResource(studioHttpApi().http).get(projectId, options)

export const getSkillWorkflowCandidate = (projectId: string, skillId?: string | null, options?: { signal?: AbortSignal }) =>
  createSkillWorkflowResource(studioHttpApi().http).candidate(projectId, skillId, options)

export const activateSkillWorkflow = (projectId: string, skillId?: string | null, options?: { signal?: AbortSignal }) =>
  createSkillWorkflowResource(studioHttpApi().http).activate(projectId, skillId, options)

export const listSkillWorkflowSummaries = (projectIds: string[], options?: { signal?: AbortSignal }) =>
  createSkillWorkflowResource(studioHttpApi().http).summaries(projectIds, options)

/** 受控成果地址（供步骤画布的图片 / 音频 / 视频 / 纯文本预览与 Blob 下载）。 */
export const skillWorkflowArtifactUrl = (projectId: string, stepId: string, path: string) =>
  createSkillWorkflowResource(studioHttpApi().http).artifactUrl(projectId, stepId, path)
