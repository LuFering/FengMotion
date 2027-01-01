import { studioHttpApi } from '@/api'

/**
 * 可用技能清单（契约 skills.md）：导入的 skill 包里每个 SKILL.md 都是一个技能，导入即可用，不需要先跑映射。
 * 创作时选用技能走创作请求的 `skill` 字段（见 features/creation/services/creationClient.ts）。
 */
export interface AvailableSkill {
  id: string
  packageId: string
  /** 来源 owner/repo */
  source: string
  commitSha: string
  name: string
  /** frontmatter 的一句话描述；缺失时为空串 */
  description: string
  /** SKILL.md 在包内的路径 */
  skillPath: string
  slug: string
  enabled: boolean
  fileCount: number
  /** 随应用自带的内置工作流（契约 skills.md §9.1）；旧后端没有这个字段 */
  builtin?: boolean
}

/** 本轮实际按哪个技能做（创作结果 `result.skill`、会话消息 `render.skill`）。 */
export interface UsedSkill {
  id: string
  name: string
  /** forced 用户指定 / kept 项目沿用 / default 内置默认工作流 / auto Agent 自己选的 */
  mode: 'forced' | 'kept' | 'default' | 'auto'
}

export const listSkills = () => studioHttpApi().http.get<AvailableSkill[]>('/skills')

export const setSkillEnabled = (id: string, enabled: boolean) =>
  studioHttpApi().http.put<AvailableSkill>(`/skills/${encodeURIComponent(id)}/enabled`, { enabled })

/**
 * 项目当前沿用的技能（契约 skills.md §3.1）：`skillId` 为技能 id、`none`（此前选了不用）或 null（没有沿用）。
 * 输入框据此显示「沿用：xxx」。
 */
export interface ProjectSkillChoice {
  skillId: string | null
  name: string | null
  available?: boolean
  unavailableReason?: string
  boundWorkflowId?: string | null
  /** 前端状态：区分项目技能查询失败与项目没有技能绑定。 */
  readError?: string
  loading?: boolean
}

export const getProjectSkillChoice = (projectId: string) =>
  studioHttpApi().http.get<ProjectSkillChoice>(`/projects/${encodeURIComponent(projectId)}/skill-choice`)
