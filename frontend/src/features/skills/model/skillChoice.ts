import { useEffect, useSyncExternalStore } from 'react'
import { getProjectSkillChoice, listSkills, type AvailableSkill, type ProjectSkillChoice } from '@/api/skills'

/**
 * 输入框里的技能选择（契约 skills.md §3）。
 *
 * - `inherit`（默认，没做过选择）：请求里不带 skill —— 后端沿用项目已选用的技能，没有就自动匹配；
 *   控件显示「沿用：xxx」（项目沿用的技能，见 {@link useProjectSkillChoice}），没有沿用时显示「自动」；
 * - `auto`：用户显式选了「自动」—— 请求带 `skill: 'auto'`，后端重新按需求匹配、不沿用旧技能；
 * - `none`：本轮不用技能；
 * - 技能 id：本轮强制按它做。
 *
 * 选择按会话记（首页还没有会话，用 {@link HOME_KEY}，建好会话时由 {@link moveSkillChoice} 转过去）。
 * 只存在内存里：刷新后回到「沿用」—— 控件照项目实际沿用的技能显示，与回复上的标注一致（第九轮 F1）。
 */
export type SkillChoice = 'inherit' | 'auto' | 'none' | string

export const HOME_KEY = '__home__'

const choices = new Map<string, SkillChoice>()
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

export function getSkillChoice(key: string | null | undefined): SkillChoice {
  return (key && choices.get(key)) || 'inherit'
}

export function setSkillChoice(key: string | null | undefined, choice: SkillChoice) {
  if (!key) return
  if (choice === 'inherit') choices.delete(key)
  else choices.set(key, choice)
  emit()
}

/** 首页选好的技能交给刚建好的会话。 */
export function moveSkillChoice(from: string, to: string) {
  const choice = choices.get(from)
  choices.delete(from)
  if (choice) choices.set(to, choice)
  emit()
}

/** 创作请求里的 skill 字段：沿用不带（undefined，后端沿用项目技能），其余（含显式「自动」）原样。 */
export function skillRequestField(choice: SkillChoice): { skill?: string } {
  return choice === 'inherit' ? {} : { skill: choice }
}

export interface SkillPickerModel {
  value: string
  options: { value: string; label: string; group?: string; title?: string }[]
}

/** 悬停说明：取技能描述的第一句（去掉「FengMotion 内置。」前缀），太长截断；没有描述时为空。 */
export function skillHint(description: string | null | undefined): string | undefined {
  const text = (description ?? '').replace(/^\s*FengMotion\s*内置[。.]?\s*/, '').trim()
  if (!text) return undefined
  const first = text.split(/(?<=[。！？!?])/)[0]?.trim() ?? text
  return first.length > 80 ? `${first.slice(0, 80)}…` : first
}

const AUTO_HINT = '按这次的需求和附件，自动挑最合适的工作流或技能；都不合适就不用'

/**
 * 控件显示什么、有哪些选项（纯函数，便于单测）。
 *
 * - 项目沿用某技能：首项「沿用：名称」（默认选中），其后「自动」、各技能、「不用技能」；
 * - 项目沿用「不用」：首项「沿用：不用技能」；
 * - 没有沿用：没有「沿用」项，默认显示「自动」（与不带字段时后端的行为一致）。
 * 选了的技能后来被停用 / 删除：回到默认（后端同样不认）。
 */
export function skillPickerModel(choice: SkillChoice, skills: AvailableSkill[], kept: ProjectSkillChoice | null): SkillPickerModel {
  const keptSkill = kept?.skillId && kept.skillId !== 'none' ? skills.find((s) => s.id === kept.skillId) ?? null : null
  const keptLabel = keptSkill ? `沿用：${keptSkill.name}` : kept?.skillId === 'none' ? '沿用：不用技能' : null
  /* 内置工作流在前、导入的技能在后，各成一组；旧后端没有 builtin 字段时都算导入，不分组（与原样一致）。 */
  const builtin = skills.filter((s) => s.builtin)
  const imported = skills.filter((s) => !s.builtin)
  const grouped = builtin.length > 0
  const options = [
    ...(keptLabel ? [{ value: 'inherit', label: keptLabel, title: '继续按本项目上次用的技能做' }] : []),
    { value: 'auto', label: '自动', title: AUTO_HINT },
    ...builtin.map((s) => ({ value: s.id, label: s.name, group: '内置制作技能', title: skillHint(s.description) })),
    ...imported.map((s) => ({
      value: s.id, label: s.name, group: grouped ? '导入的技能' : undefined,
      title: [skillHint(s.description), s.source ? `来源：${s.source}` : ''].filter(Boolean).join(' · ') || undefined,
    })),
    { value: 'none', label: '不用技能', title: '这一轮不按任何工作流或技能做' },
  ]
  const fallback = keptLabel ? 'inherit' : 'auto'
  const known = choice === 'auto' || choice === 'none' || skills.some((s) => s.id === choice)
  return { value: choice === 'inherit' || !known ? fallback : choice, options }
}

export function useSkillChoice(key: string | null | undefined): [SkillChoice, (c: SkillChoice) => void] {
  const value = useSyncExternalStore(
    (l) => { listeners.add(l); return () => listeners.delete(l) },
    () => getSkillChoice(key),
  )
  return [value, (c) => setSkillChoice(key, c)]
}

/* ── 技能清单：整页共用一份，导入 / 启停后调 refreshSkills() ─────────── */

let skills: AvailableSkill[] | null = null
let loading: Promise<void> | null = null
const skillListeners = new Set<() => void>()

export function refreshSkills(): Promise<void> {
  loading = listSkills()
    .then((list) => { skills = Array.isArray(list) ? list : [] })
    /* 读不到清单（旧后端没有这个接口、离线）按「没有技能」处理：输入框不显示选择控件，创作照常。 */
    .catch(() => { skills = [] })
    .finally(() => { loading = null; skillListeners.forEach((l) => l()) })
  return loading
}

/** 已启用的技能；还没读到时为 null。 */
export function useEnabledSkills(): AvailableSkill[] | null {
  const list = useSyncExternalStore(
    (l) => { skillListeners.add(l); return () => skillListeners.delete(l) },
    () => skills,
  )
  useEffect(() => { if (skills === null && !loading) void refreshSkills() }, [])
  return list === null ? null : list.filter((s) => s.enabled)
}

/* ── 项目当前沿用的技能：按项目缓存，项目切换与每轮结束（控件重新可用）时重读 ─────────── */

const kept = new Map<string, ProjectSkillChoice | null>()
const keptListeners = new Set<() => void>()

export function refreshProjectSkill(projectId: string): Promise<void> {
  return getProjectSkillChoice(projectId)
    .then((choice) => { kept.set(projectId, choice && typeof choice === 'object' ? choice : null) })
    /* 读不到（旧后端没有这个接口、离线）按「没有沿用」显示：控件回到「自动」，创作照常（后端照旧沿用）。 */
    .catch(() => { kept.set(projectId, null) })
    .finally(() => keptListeners.forEach((l) => l()))
}

/**
 * 项目当前沿用的技能；没有项目、还没读到或没有沿用时为 null。
 *
 * @param refreshKey 变化时重读（传「控件是否可用」：一轮创作结束、控件重新可用时，沿用的技能可能变了）
 */
export function useProjectSkillChoice(projectId: string | null | undefined, refreshKey?: unknown): ProjectSkillChoice | null {
  const value = useSyncExternalStore(
    (l) => { keptListeners.add(l); return () => keptListeners.delete(l) },
    () => (projectId ? kept.get(projectId) ?? null : null),
  )
  useEffect(() => { if (projectId) void refreshProjectSkill(projectId) }, [projectId, refreshKey])
  return value
}

/** 测试用：清空缓存。 */
export function resetSkillState() {
  choices.clear()
  kept.clear()
  skills = null
  loading = null
}
