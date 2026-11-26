import { useEffect, useSyncExternalStore } from 'react'
import { listSkills, type AvailableSkill } from '@/api/skills'

/**
 * 输入框里的技能选择（契约 skills.md §3）。
 *
 * - `auto`（默认）：请求里不带 skill —— 后端沿用项目已选用的技能，没有就把清单交给 Agent 自己判断；
 * - `none`：本轮不用技能；
 * - 技能 id：本轮强制按它做。
 *
 * 选择按会话记（首页还没有会话，用 {@link HOME_KEY}，建好会话时由 {@link moveSkillChoice} 转过去）。
 * 只存在内存里：刷新后回到「自动」，而「自动」在后端会沿用项目已选用的技能 —— 不会丢掉流程。
 */
export type SkillChoice = 'auto' | 'none' | string

export const HOME_KEY = '__home__'

const choices = new Map<string, SkillChoice>()
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

export function getSkillChoice(key: string | null | undefined): SkillChoice {
  return (key && choices.get(key)) || 'auto'
}

export function setSkillChoice(key: string | null | undefined, choice: SkillChoice) {
  if (!key) return
  if (choice === 'auto') choices.delete(key)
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

/** 创作请求里的 skill 字段：自动不带（undefined），其余原样。 */
export function skillRequestField(choice: SkillChoice): { skill?: string } {
  return choice === 'auto' ? {} : { skill: choice }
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

/** 测试用：清空缓存。 */
export function resetSkillState() {
  choices.clear()
  skills = null
  loading = null
}
