/**
 * Skill 通用接入说明（`/api/skills/{id}/integration`）客户端。
 *
 * 只描述「这个技能原来怎么跑、要什么、要做几步」——保存时只写草稿，不改原包；
 * 检查只做静态 / 环境检查，**不代表已试运行**。界面据此显示事实，不据此宣布「可执行」。
 *
 * @see frontend/docs/contracts/ 对应域契约（规划：待后端实现核对）
 */
import { studioHttpApi, type StudioApiClient } from '@/api'
import type { HttpClient } from './http'

export interface TextEngineSelection { harness: string; model?: string; reasoningEffort?: string }

export type SkillIntegrationStatus = 'draft' | 'checked'
export type SkillIntegrationPurpose = 'video' | 'helper' | 'unknown'
export type SkillIntegrationExecution = 'native-page' | 'remotion' | 'tool' | 'unknown'
export type SkillIntegrationInputKind = 'text' | 'audio' | 'video' | 'image' | 'file'
export type SkillIntegrationRequirementKind = 'command' | 'node-package' | 'python-package' | 'file' | 'service' | 'resource-file' | 'resource-dir'
export type SkillIntegrationOutputKind = 'video' | 'audio' | 'captions' | 'report' | 'image' | 'project'
export type SkillIntegrationTrack = 'runtime' | 'declared' | 'none' | 'unknown'
export type SkillIntegrationCheckStatus = 'passed' | 'missing' | 'unverified'
/** 技能在创作里的角色，可多选、不互斥：同一技能可以既是「组件」又是「动画手法」 */
export type SkillIntegrationRole = 'workflow' | 'component' | 'motion' | 'style' | 'audio' | 'analysis'

export interface SkillIntegrationDriverSeek {
  path: string
  timeUnit: 'seconds' | 'milliseconds'
}

export interface SkillIntegrationDriverReady {
  path: string
  kind: 'promise' | 'function'
}

export interface SkillIntegrationDriver {
  schemaVersion: 1
  seek: SkillIntegrationDriverSeek
  ready?: SkillIntegrationDriverReady
}

export interface SkillIntegrationInput {
  id: string
  label: string
  kind: SkillIntegrationInputKind
  required: boolean
}

export interface SkillIntegrationStep {
  id: string
  title: string
  instruction: string
  /** 原文出处，例如 SKILL.md#L12-L30；空串表示用户没写 */
  sourceRef: string
  outputs: string[]
  /** Exact project paths, directory prefixes ending in /, or explicit * for full production. */
  allowedWrites?: string[]
  recommendedBot?: 'director' | 'script' | 'polish' | 'visual' | 'subtitle' | 'review'
}

export interface SkillIntegrationRequirement {
  kind: SkillIntegrationRequirementKind
  name: string
  required: boolean
  /** Required when this source-defined branch is selected; not silently treated as globally optional. */
  when?: string
}

export interface SkillIntegrationReviewCheck {
  id: string
  label: string
  sourceRef: string
}

export interface SkillIntegrationOutput {
  kind: SkillIntegrationOutputKind
  label: string
}

export interface SkillIntegrationSpec {
  schemaVersion: 1
  overview?: string
  questions?: { id: string; label: string; options: string[]; sourceRef: string }[]
  purpose: SkillIntegrationPurpose
  execution: SkillIntegrationExecution
  driver?: SkillIntegrationDriver
  inputs: SkillIntegrationInput[]
  steps: SkillIntegrationStep[]
  requirements: SkillIntegrationRequirement[]
  reviewChecks: SkillIntegrationReviewCheck[]
  outputs: SkillIntegrationOutput[]
  tracks: SkillIntegrationTrack
  /** 可选：旧草稿没有此字段时按 [] 处理（不当作「无角色」以外的任何含义） */
  roles?: SkillIntegrationRole[]
}

export interface SkillIntegrationCheck {
  id: string
  label: string
  status: SkillIntegrationCheckStatus
  message: string
}

export interface SkillIntegrationSource {
  packageId: string
  commitSha: string
  skillPath: string
  contentHash: string
}

export interface SkillIntegration {
  skillId: string
  revision: number
  status: SkillIntegrationStatus
  source: SkillIntegrationSource
  spec: SkillIntegrationSpec
  checks: SkillIntegrationCheck[]
  /** 服务端声明「执行侧已就绪」；前端不自行推断，也不把它当成已试运行 */
  executionReady: boolean
  checkedAt: string | null
}

export function createSkillIntegrationsResource(http: HttpClient) {
  const path = (skillId: string) => `/skills/${encodeURIComponent(skillId)}/integration`
  return {
    get: (skillId: string) => http.get<SkillIntegration>(path(skillId)),
    revision: (skillId: string, revision: number) => http.get<SkillIntegration>(`${path(skillId)}/revisions/${revision}`),
    /** 保存草稿（expectedRevision 不匹配 → 409，调用方重新读取） */
    save: (skillId: string, input: { expectedRevision: number; spec: SkillIntegrationSpec }) =>
      http.put<SkillIntegration>(path(skillId), input),
    /** 静态 / 环境检查；不运行任何脚本，也不代表已试运行 */
    check: (skillId: string, input: { expectedRevision: number }) =>
      http.post<SkillIntegration>(`${path(skillId)}/check`, input),
    generate: (skillId: string, expectedRevision: number, engine?: TextEngineSelection, feedback?: string) =>
      http.post<SkillIntegration>(`${path(skillId)}/generate`, { expectedRevision, ...(engine ? { engine } : {}), ...(feedback ? { feedback } : {}) }, { timeoutMs: 240000 }),
    prepare: (skillId: string, input: { expectedRevision: number; engine?: TextEngineSelection; feedback?: string }) =>
      http.post<SkillIntegration>(`${path(skillId)}/prepare`,input,{timeoutMs:240000}),
  }
}

export type SkillIntegrationsResource = ReturnType<typeof createSkillIntegrationsResource>
export type SkillIntegrationsClient = Pick<StudioApiClient, 'http'>

export const getSkillIntegration = (skillId: string) => createSkillIntegrationsResource(studioHttpApi().http).get(skillId)
export const getSkillIntegrationRevision = (skillId: string, revision: number) => createSkillIntegrationsResource(studioHttpApi().http).revision(skillId,revision)
export const saveSkillIntegration = (skillId: string, input: { expectedRevision: number; spec: SkillIntegrationSpec }) =>
  createSkillIntegrationsResource(studioHttpApi().http).save(skillId, input)
export const checkSkillIntegration = (skillId: string, input: { expectedRevision: number }) =>
  createSkillIntegrationsResource(studioHttpApi().http).check(skillId, input)
export const generateSkillIntegration = (skillId: string, expectedRevision: number, engine?: TextEngineSelection, feedback?: string) =>
  createSkillIntegrationsResource(studioHttpApi().http).generate(skillId, expectedRevision, engine, feedback)
export const prepareSkillIntegration = (skillId: string, input: { expectedRevision: number; engine?: TextEngineSelection; feedback?: string }) =>
  createSkillIntegrationsResource(studioHttpApi().http).prepare(skillId, input)
export interface ProjectSkillIntegration {
  projectId: string
  integration: SkillIntegration | null
  progress?: {integrationRevision:number;stepId:string;state:'working'|'awaiting_user'|'ready';artifacts:string[]} | null
  runtime?: {state:string;stale?:boolean;checks:SkillIntegrationCheck[];qualityVerified:false} | null
  retrievalRecords?: {action:string;kind?:string;id?:string;query?:string;path?:string}[]
  usageRecords?: {kind:string;id:string;file:string;reason:string;verification:string}[]
}
export const getProjectSkillIntegration=(projectId:string)=>studioHttpApi().http.get<ProjectSkillIntegration>(`/projects/${encodeURIComponent(projectId)}/skill-integration`)
export const checkProjectSkillIntegration=(projectId:string)=>studioHttpApi().http.post<NonNullable<ProjectSkillIntegration['runtime']>>(`/projects/${encodeURIComponent(projectId)}/skill-integration/check`,{}, {timeoutMs:180000})

/* ── 标签与空草稿（界面和测试共用，不在这里编造任何默认步骤） ── */

export const PURPOSE_LABEL: Record<SkillIntegrationPurpose, string> = { video: '做视频', helper: '辅助能力', unknown: '还没确定' }
export const EXECUTION_LABEL: Record<SkillIntegrationExecution, string> = { 'native-page': '原生网页', remotion: 'Remotion', tool: '工具 / 脚本', unknown: '还没确定' }
export const INPUT_KIND_LABEL: Record<SkillIntegrationInputKind, string> = { text: '文字', audio: '音频', video: '视频', image: '图片', file: '文件' }
export const REQUIREMENT_KIND_LABEL: Record<SkillIntegrationRequirementKind, string> = { command: '命令', 'node-package': 'npm 包', 'python-package': 'Python 包', file: '包内文件', service: '服务', 'resource-file': '配套文件', 'resource-dir': '配套资源目录' }
export const OUTPUT_KIND_LABEL: Record<SkillIntegrationOutputKind, string> = { video: '视频', audio: '音频', captions: '字幕', report: '报告', image: '图片', project: '工程' }
export const TRACK_LABEL: Record<SkillIntegrationTrack, string> = { runtime: '运行时生成', declared: '原文声明', none: '不需要', unknown: '还没确认' }
export const CHECK_STATUS_LABEL: Record<SkillIntegrationCheckStatus, string> = { passed: '已满足', missing: '缺条件', unverified: '未核实' }
/** 角色用白话，避免「范式 / helper」这类内部词直接上屏 */
export const ROLE_OPTIONS: ReadonlyArray<{ value: SkillIntegrationRole; label: string }> = [
  { value: 'workflow', label: '完整制作流程' },
  { value: 'component', label: '组件' },
  { value: 'motion', label: '动画手法' },
  { value: 'style', label: '视觉风格' },
  { value: 'audio', label: '声音' },
  { value: 'analysis', label: '分析工具' },
]
export const ROLE_LABEL = Object.fromEntries(ROLE_OPTIONS.map((o) => [o.value, o.label])) as Record<SkillIntegrationRole, string>

/** 新草稿：只有契约必填项，步骤 / 输入 / 产物都由用户自己写，不替用户编。 */
export function emptyIntegrationSpec(): SkillIntegrationSpec {
  return {
    schemaVersion: 1,
    purpose: 'unknown',
    execution: 'unknown',
    inputs: [],
    steps: [],
    requirements: [],
    reviewChecks: [],
    outputs: [],
    tracks: 'unknown',
    /** 新草稿显式给空数组；服务端旧数据缺省时前端仍按 [] 处理 */
    roles: [],
  }
}
