/**
 * 接入说明草稿：纯函数，界面与测试共用。
 *
 * 三条事实边界：
 * 1. 只有「服务端返回的 SkillIntegration」算事实；草稿未保存前不算。
 * 2. 脏判定只看 spec，不看 revision / checks / status。
 * 3. 高级区域的 JSON 校验把所有错误都列出来，不吞第一条以后的错误。
 */
import {
  ROLE_LABEL,
  emptyIntegrationSpec,
  type SkillIntegration,
  type SkillIntegrationOutput,
  type SkillIntegrationRequirement,
  type SkillIntegrationReviewCheck,
  type SkillIntegrationRole,
  type SkillIntegrationSpec,
} from '@/api/skillIntegrations'

export function workflowGenerationIssue({ status, executionReady, spec, checks }: SkillIntegration): string | null {
  if (spec.purpose === 'helper') return '这项技能用于辅助制作，可在其他工作流中使用。'
  const supported = spec.execution === 'remotion' || spec.execution === 'native-page'
  if (status === 'checked' && executionReady && supported && spec.purpose === 'video' && spec.steps.length) return null
  return checks.find(check => check.status === 'missing')?.message || '制作条件尚未满足，请打开接入说明查看检查结果。'
}

export type IntegrationJsonSection = 'inputs' | 'requirements' | 'reviewChecks' | 'outputs'

export interface AdvancedSectionDef {
  key: IntegrationJsonSection
  title: string
  hint: string
}

export const ADVANCED_SECTIONS: AdvancedSectionDef[] = [
  { key: 'inputs', title: '输入', hint: '每项 {id,label,kind: text|audio|video|image|file,required}' },
  { key: 'requirements', title: '依赖条件', hint: '每项 {kind: command|node-package|python-package|file|resource-file|resource-dir|service,name,required,when?}；when说明使用该分支时必须满足的条件' },
  { key: 'reviewChecks', title: '自检项', hint: '每项 {id,label,sourceRef}；只是提醒，不是验收结果' },
  { key: 'outputs', title: '产物', hint: '每项 {kind: video|audio|captions|report|image|project,label}' },
]

export interface AdvancedDraft {
  /** 文本框里的原始内容（不格式化、不丢用户输入） */
  text: string
  /** 最近一次解析失败的信息；为空表示当前已通过 */
  error: string | null
}

export type AdvancedDrafts = Record<IntegrationJsonSection, AdvancedDraft>

const serialize = (value: unknown) => JSON.stringify(value, null, 2)

export function initialAdvancedDrafts(spec: SkillIntegrationSpec): AdvancedDrafts {
  return {
    inputs: { text: serialize(spec.inputs), error: null },
    requirements: { text: serialize(spec.requirements), error: null },
    reviewChecks: { text: serialize(spec.reviewChecks), error: null },
    outputs: { text: serialize(spec.outputs), error: null },
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

function checkList(value: unknown, path: string, problems: string[], each: (item: unknown, at: string) => void) {
  if (!Array.isArray(value)) {
    problems.push(`${path} 必须是数组`)
    return
  }
  value.forEach((item, i) => each(item, `${path}[${i}]`))
}

function requireString(obj: Record<string, unknown>, key: string, at: string, problems: string[], allowed?: readonly string[]) {
  const raw = obj[key]
  if (typeof raw !== 'string' || raw.trim() === '') {
    problems.push(`${at}.${key} 必须是非空文字`)
    return
  }
  if (allowed && !allowed.includes(raw)) problems.push(`${at}.${key} 只能是 ${allowed.join(' / ')}`)
}

function requireBoolean(obj: Record<string, unknown>, key: string, at: string, problems: string[]) {
  if (typeof obj[key] !== 'boolean') problems.push(`${at}.${key} 必须是 true 或 false`)
}

/**
 * 解析高级区域并返回条目 + 错误列表。错误全部列出（含哪一项、哪个字段），不抛、不吞。
 */
export function parseAdvancedSection(section: IntegrationJsonSection, text: string): { value: unknown[] | null; problems: string[] } {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (err) {
    return { value: null, problems: [`不是合法 JSON：${err instanceof Error ? err.message : String(err)}`] }
  }
  const problems: string[] = []
  const each = (item: unknown, at: string) => {
    if (!isRecord(item)) {
      problems.push(`${at} 必须是对象`)
      return
    }
    switch (section) {
      case 'inputs':
        requireString(item, 'id', at, problems)
        requireString(item, 'label', at, problems)
        requireString(item, 'kind', at, problems, ['text', 'audio', 'video', 'image', 'file'])
        requireBoolean(item, 'required', at, problems)
        break
      case 'requirements':
        requireString(item, 'kind', at, problems, ['command', 'node-package', 'python-package', 'file', 'service', 'resource-file', 'resource-dir'])
        if (item.when !== undefined) requireString(item, 'when', at, problems)
        requireString(item, 'name', at, problems)
        requireBoolean(item, 'required', at, problems)
        break
      case 'reviewChecks':
        requireString(item, 'id', at, problems)
        requireString(item, 'label', at, problems)
        if (typeof item.sourceRef !== 'string') problems.push(`${at}.sourceRef 必须是文字（没有出处就留空串）`)
        break
      case 'outputs':
        requireString(item, 'kind', at, problems, ['video', 'audio', 'captions', 'report', 'image', 'project'])
        requireString(item, 'label', at, problems)
        break
    }
  }
  checkList(parsed, section, problems, each)
  return { value: problems.length ? null : (parsed as unknown[]), problems }
}

/** 把高级区域解析结果叠加到 spec 上；有任一区域失败时返回 problems，不返回半成品。 */
export function applyAdvancedDrafts(
  spec: SkillIntegrationSpec,
  drafts: AdvancedDrafts,
): { spec: SkillIntegrationSpec; problems: Record<string, string[]> } {
  const next: SkillIntegrationSpec = { ...spec }
  const problems: Record<string, string[]> = {}
  for (const section of ADVANCED_SECTIONS) {
    const result = parseAdvancedSection(section.key, drafts[section.key].text)
    if (result.value === null) {
      problems[section.key] = result.problems
      continue
    }
    if (section.key === 'inputs') next.inputs = result.value as SkillIntegrationSpec['inputs']
    if (section.key === 'requirements') next.requirements = result.value as SkillIntegrationRequirement[]
    if (section.key === 'reviewChecks') next.reviewChecks = result.value as SkillIntegrationReviewCheck[]
    if (section.key === 'outputs') next.outputs = result.value as SkillIntegrationOutput[]
  }
  return { spec: next, problems }
}

/** 只有 spec 决定「未保存」；顺序按 JSON 序列化比较，避免引用比较的假脏。 */
export function isIntegrationDirty(saved: SkillIntegrationSpec | null, draft: SkillIntegrationSpec): boolean {
  if (!saved) return true
  return JSON.stringify(canonicalSpec(saved)) !== JSON.stringify(canonicalSpec(draft))
}

/** 比较用的规范形：roles 缺省等同 []（旧草稿不该因为没这个字段就被判成改动） */
function canonicalSpec(spec: SkillIntegrationSpec) {
  return { ...spec, roles: normalizeRoles(spec.roles) }
}

/**
 * 新草稿：保留服务端已有的（未知技能也是空 spec），不替用户补步骤。
 * 旧草稿没有 roles 时补成 []，不靠它推断「不能用于制作」。
 */
export function draftFrom(integration: SkillIntegration | null): SkillIntegrationSpec {
  if (!integration) return emptyIntegrationSpec()
  const spec = structuredCloneSafe(integration.spec)
  return { ...spec, roles: normalizeRoles(spec.roles) }
}

export function normalizeRoles(roles: unknown): SkillIntegrationRole[] {
  if (!Array.isArray(roles)) return []
  return Array.from(new Set(roles.filter((r): r is SkillIntegrationRole => typeof r === 'string' && r in ROLE_LABEL)))
}

/** 勾选 / 取消一个角色（多选，不互斥）；顺序按选项表，便于比较与展示 */
export function toggleRole(spec: SkillIntegrationSpec, role: SkillIntegrationRole, on: boolean): SkillIntegrationSpec {
  const current = normalizeRoles(spec.roles)
  const next = on ? [...current, role] : current.filter((r) => r !== role)
  const ordered = Object.keys(ROLE_LABEL).filter((r) => next.includes(r as SkillIntegrationRole)) as SkillIntegrationRole[]
  return { ...spec, roles: ordered }
}

/** 角色位置的一句话摘要；没勾选就明说，不宣称它参与制作。 */
export function rolesSummary(roles: unknown): string {
  const list = normalizeRoles(roles)
  if (list.length === 0) return '没标角色；主工作流之外暂时不会被当成可用能力'
  if (list.includes('workflow')) return `可作为${list.map((r) => ROLE_LABEL[r]).join('、')}；有主工作流时仍可取用`
  return `作为${list.map((r) => ROLE_LABEL[r]).join('、')}辅助制作；不单独当完整流程`
}

function structuredCloneSafe<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

/** 用户点「保存」前的本地提示：只拦真正发不出去的，其余交给服务端判定。 */
export function draftWarnings(draft: SkillIntegrationSpec): string[] {
  const warnings: string[] = []
  if (draft.steps.some((s) => s.title.trim() === '')) warnings.push('有步骤标题为空')
  if (draft.steps.some((s) => s.instruction.trim() === '')) warnings.push('有步骤说明为空')
  if (draft.execution === 'native-page' && !draft.driver) {
    warnings.push('选择了网页制作，但还没说明如何控制播放时间；检查时会提示补充')
  }
  return warnings
}

export function newStepId(steps: SkillIntegrationSpec['steps']): string {
  let i = steps.length + 1
  const used = new Set(steps.map((s) => s.id))
  while (used.has(`step-${i}`)) i += 1
  return `step-${i}`
}
