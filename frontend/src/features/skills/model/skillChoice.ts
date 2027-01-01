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
 * 选择按会话记在 sessionStorage（首页按项目隔离，用 {@link HOME_KEY}，建好会话时由 {@link moveSkillChoice} 转过去）。
 * 刷新后恢复本次显式选择；未选择时按项目绑定显示「沿用」，与回复上的标注一致（第九轮 F1）。
 */
export type SkillChoice = 'inherit' | 'auto' | 'none' | string

export const HOME_KEY = '__home__'
const SKILL_CHOICE_STORAGE_PREFIX = 'fm-skill-choice-v1:'

const choices = new Map<string, SkillChoice>()
const loadedChoices = new Set<string>()
const choiceErrors = new Map<string, string>()
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())
let activeHomeChoiceKey = HOME_KEY

export function homeSkillChoiceKey(projectId: string | null | undefined): string {
  return projectId ? `${HOME_KEY}:project:${projectId}` : HOME_KEY
}

export function workbenchProjectSkillKey(projectId: string | null | undefined): string | null {
  return projectId ? `__workbench__:project:${projectId}` : null
}

export function setActiveHomeChoiceKey(key: string) {
  if (key === HOME_KEY || key.startsWith(`${HOME_KEY}:`)) activeHomeChoiceKey = key
}

function storedChoice(key: string): SkillChoice | null {
  if (loadedChoices.has(key)) return choices.get(key) ?? null
  loadedChoices.add(key)
  if (typeof window === 'undefined') return null
  try {
    const value = window.sessionStorage.getItem(`${SKILL_CHOICE_STORAGE_PREFIX}${encodeURIComponent(key)}`)
    if (value && value !== 'inherit') choices.set(key, value)
    choiceErrors.delete(key)
    return value && value !== 'inherit' ? value : null
  } catch {
    choiceErrors.set(key, '上次的技能选择无法读取；本轮会按项目设置处理。')
    return null
  }
}

export function getSkillChoice(key: string | null | undefined): SkillChoice {
  if (!key) return 'inherit'
  return storedChoice(key) ?? 'inherit'
}

export function getSkillChoiceStorageError(key: string | null | undefined): string | null {
  if (!key) return null
  storedChoice(key)
  return choiceErrors.get(key) ?? null
}

export function setSkillChoice(key: string | null | undefined, choice: SkillChoice) {
  if (!key) return
  loadedChoices.add(key)
  if (key === HOME_KEY || key.startsWith(`${HOME_KEY}:`)) activeHomeChoiceKey = key
  if (choice === 'inherit') choices.delete(key)
  else choices.set(key, choice)
  choiceErrors.delete(key)
  if (typeof window !== 'undefined') {
    try {
      const storageKey = `${SKILL_CHOICE_STORAGE_PREFIX}${encodeURIComponent(key)}`
      if (choice === 'inherit') window.sessionStorage.removeItem(storageKey)
      else window.sessionStorage.setItem(storageKey, choice)
    } catch {
      choiceErrors.set(key, '技能选择仅保留在当前窗口，刷新后可能无法恢复。')
    }
  }
  emit()
}

/** 首页选好的技能交给刚建好的会话。 */
export function moveSkillChoice(from: string, to: string) {
  const source = from === HOME_KEY ? activeHomeChoiceKey : from
  const choice = getSkillChoice(source)
  const error = choiceErrors.get(source)
  if (choice !== 'inherit') setSkillChoice(to, choice)
  else if (error) choiceErrors.set(to, error)
  choices.delete(source)
  loadedChoices.add(source)
  if (typeof window !== 'undefined') {
    try { window.sessionStorage.removeItem(`${SKILL_CHOICE_STORAGE_PREFIX}${encodeURIComponent(source)}`) }
    catch { choiceErrors.set(source, '首页技能选择没有清理成功。') }
  }
  activeHomeChoiceKey = HOME_KEY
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

const AUTO_HINT = '按这次的需求和附件，自动选择合适的制作技能；都不合适就不用'

/**
 * 控件显示什么、有哪些选项（纯函数，便于单测）。
 *
 * - 项目沿用某技能：首项「沿用：名称」（默认选中），其后「自动」、各技能、「不用技能」；
 * - 项目沿用「不用」：首项「沿用：不用技能」；
 * - 没有沿用：没有「沿用」项，默认显示「自动」（与不带字段时后端的行为一致）。
 * 选了的技能后来被停用 / 删除：回到默认（后端同样不认）。
 */
export function skillPickerModel(choice: SkillChoice, skills: AvailableSkill[], kept: ProjectSkillChoice | null, skillsReadError = false): SkillPickerModel {
  const choiceAvailable = choice === 'inherit' || choice === 'auto' || choice === 'none' || skills.some((skill) => skill.id === choice)
  const unavailableChoice = !choiceAvailable && choice !== 'inherit' && !skillsReadError
  const uncertainChoice = !choiceAvailable && choice !== 'inherit' && skillsReadError
  const keptSkill = kept?.skillId && kept.skillId !== 'none' ? skills.find((s) => s.id === kept.skillId) ?? null : null
  const keptLabel = kept?.readError ? '项目技能状态读取失败' : kept?.loading ? '正在读取项目技能…'
    : kept?.available === false ? `${kept.name || keptSkill?.name || '项目技能'}`
      : keptSkill ? `沿用：${keptSkill.name}`
        : kept?.skillId && kept.skillId !== 'none' ? `${kept.name || '已停用技能'}`
          : kept?.skillId === 'none' ? '沿用：不用技能' : null
  const keptTitle = kept?.readError || kept?.unavailableReason || (kept?.boundWorkflowId ? '本项目已绑定工作流' : undefined)
  const defaultWorkflow = skills.find((s) => s.builtin && s.slug === 'fm-prompt-first') ?? null
  /* 内置制作技能在前、导入的技能在后，各成一组；旧后端没有 builtin 字段时都算导入，不分组（与原样一致）。 */
  const builtin = skills.filter((s) => s.builtin)
  const imported = skills.filter((s) => !s.builtin)
  const grouped = builtin.length > 0
  const options = [
    ...(keptLabel ? [{ value: 'inherit', label: keptLabel, title: keptTitle ?? '继续按本项目上次用的技能做' }]
      : defaultWorkflow ? [{
        value: 'inherit',
        label: `默认：${defaultWorkflow.name}`,
        title: '未选用其他技能时默认采用内置通用工作流（workflow v0.1.2）；选择其他技能或「不用技能」将立即覆盖',
      }] : []),
    ...(unavailableChoice ? [{ value: choice, label: '所选技能不可用', disabled: true, title: '该技能已停用或已移除；本轮仍会提交原选择，后端会按不可用状态拒绝。请改选技能或重新导入。' }] : []),
    ...(uncertainChoice ? [{ value: choice, label: '无法确认所选技能', disabled: true, title: '技能清单读取失败；本轮仍提交原选择，后端会校验其是否可用。' }] : []),
    { value: 'auto', label: '自动', title: AUTO_HINT },
    ...builtin.map((s) => ({ value: s.id, label: s.name, group: '内置制作技能', title: skillHint(s.description) })),
    ...imported.map((s) => ({
      value: s.id, label: s.name, group: grouped ? '导入的技能' : undefined,
      title: [skillHint(s.description), s.source ? `来源：${s.source}` : ''].filter(Boolean).join(' · ') || undefined,
    })),
    { value: 'none', label: '不用技能', title: '这一轮不使用制作技能' },
  ]
  const fallback = keptLabel || defaultWorkflow ? 'inherit' : 'none'
  return { value: choice === 'inherit' ? fallback : choice, options }
}

export function useSkillChoice(key: string | null | undefined): [SkillChoice, (c: SkillChoice) => void, string | null] {
  const value = useSyncExternalStore(
    (l) => { listeners.add(l); return () => listeners.delete(l) },
    () => getSkillChoice(key),
  )
  const error = useSyncExternalStore(
    (l) => { listeners.add(l); return () => listeners.delete(l) },
    () => getSkillChoiceStorageError(key),
  )
  return [value, (c) => setSkillChoice(key, c), error]
}

/* ── 技能清单：整页共用一份，导入 / 启停后调 refreshSkills() ─────────── */

let skills: AvailableSkill[] | null = null
let skillsError: string | null = null
let loading: Promise<void> | null = null
const skillListeners = new Set<() => void>()

export function refreshSkills(): Promise<void> {
  loading = listSkills()
    .then((list) => { skills = Array.isArray(list) ? list : []; skillsError = null })
    /* 失败不等于空清单；控件显示读取错误，不伪装成没有技能。 */
    .catch((error: unknown) => { skills = []; skillsError = error instanceof Error && error.message.trim() ? error.message : '技能清单读取失败，请重试。' })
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

export function useSkillsLoadError(): string | null {
  return useSyncExternalStore(
    (listener) => { skillListeners.add(listener); return () => skillListeners.delete(listener) },
    () => skillsError,
  )
}

/* ── 项目当前沿用的技能：按项目缓存，项目切换与每轮结束（控件重新可用）时重读 ─────────── */

const kept = new Map<string, ProjectSkillChoice | null>()
const keptListeners = new Set<() => void>()
const loadingProjectSkill: ProjectSkillChoice = { skillId: null, name: null, loading: true }

export function refreshProjectSkill(projectId: string): Promise<void> {
  return getProjectSkillChoice(projectId)
    .then((choice) => { kept.set(projectId, choice && typeof choice === 'object' ? choice : null) })
    /* 读失败不能伪装成「没有绑定」或「自动」；保留明确错误供选择器和发送端拦截。 */
    .catch((error: unknown) => { kept.set(projectId, { skillId: null, name: null, available: false, readError: error instanceof Error && error.message.trim() ? error.message : '项目技能状态读取失败，请重试。' }) })
    .finally(() => keptListeners.forEach((l) => l()))
}

/**
 * 项目当前沿用的技能；没有项目或明确未绑定时为 null，首次读取以 loading 标记占位。
 *
 * @param refreshKey 变化时重读（传「控件是否可用」：一轮创作结束、控件重新可用时，沿用的技能可能变了）
 */
export function useProjectSkillChoice(projectId: string | null | undefined, refreshKey?: unknown): ProjectSkillChoice | null {
  const value = useSyncExternalStore(
    (l) => { keptListeners.add(l); return () => keptListeners.delete(l) },
    () => (projectId ? kept.has(projectId) ? kept.get(projectId) ?? null : loadingProjectSkill : null),
  )
  useEffect(() => { if (projectId) void refreshProjectSkill(projectId) }, [projectId, refreshKey])
  return value
}

/** 测试用：清空缓存。 */
export function resetSkillState() {
  choices.clear()
  kept.clear()
  skills = null
  skillsError = null
  loading = null
  loadedChoices.clear()
  choiceErrors.clear()
  activeHomeChoiceKey = HOME_KEY
}
