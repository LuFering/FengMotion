/**
 * 顶栏机器人「出逃 / 穿梭离岗 / 回到工位」纯逻辑状态机与轻订阅 Store。
 * 零 DOM 依赖，可直接被 node --test 单测，也便于未来全局 Bot 页面直接订阅。
 */
import type { GazePoint, RobotExpression } from './robotIdle'

export type RobotPresencePhase = 'present' | 'escaping' | 'escaped' | 'returning'

export interface RobotPresenceSnapshot {
  phase: RobotPresencePhase
  /** 机器人穿梭前往的目标界面标识（如 `global-bot`）。 */
  target: string | null
}

export interface RobotPresenceBeat {
  atMs: number
  expression: RobotExpression
  gaze: GazePoint
}

export const ESCAPE_DURATION_MS = 960
export const RETURN_DURATION_MS = 680

export const ROBOT_PRESENCE_PHASES: readonly RobotPresencePhase[] = [
  'present',
  'escaping',
  'escaped',
  'returning',
] as const

/** 出逃期间的惊慌快速环视节拍（先愣住向右瞥，再猛回头向左躲，最后被吸入收束）。 */
export const ESCAPE_PANIC_BEATS: readonly RobotPresenceBeat[] = [
  { atMs: 0, expression: 'panic', gaze: { x: 0.24, y: -0.06 } },
  { atMs: 130, expression: 'panic', gaze: { x: -0.32, y: -0.08 } },
  { atMs: 260, expression: 'panic', gaze: { x: 0.34, y: 0.04 } },
  { atMs: 410, expression: 'panic', gaze: { x: 0, y: -0.04 } },
] as const

/** 预留：机器人抵达新界面（如全局 Bot 页）后的环顾四周节拍，演完自动恢复 neutral。 */
export const ROBOT_ARRIVAL_SURVEY_BEATS: readonly RobotPresenceBeat[] = [
  { atMs: 0, expression: 'wake', gaze: { x: 0, y: 0 } },
  { atMs: 420, expression: 'curious', gaze: { x: -0.52, y: -0.08 } },
  { atMs: 1120, expression: 'curious', gaze: { x: 0.56, y: -0.18 } },
  { atMs: 1850, expression: 'curious', gaze: { x: -0.32, y: 0.22 } },
  { atMs: 2480, expression: 'happy', gaze: { x: 0, y: -0.04 } },
] as const

export const ROBOT_ARRIVAL_TOTAL_MS = 3200

export function isValidPresencePhase(value: string | null | undefined): value is RobotPresencePhase {
  if (!value) return false
  return (ROBOT_PRESENCE_PHASES as readonly string[]).includes(value)
}

export function canStartEscape(phase: RobotPresencePhase): boolean {
  return phase === 'present'
}

export function canStartRecall(phase: RobotPresencePhase): boolean {
  return phase === 'escaped' || phase === 'escaping'
}

export function readPreviewPresence(search: string): RobotPresencePhase | null {
  if (!search) return null
  const params = new URLSearchParams(search.startsWith('?') ? search : `?${search}`)
  const raw = params.get('robotPresence')
  return isValidPresencePhase(raw) ? raw : null
}

export function readPreviewPresenceFreeze(search: string): boolean {
  if (!search) return false
  const params = new URLSearchParams(search.startsWith('?') ? search : `?${search}`)
  return params.get('robotPresenceFreeze') === '1'
}

// ── 全局轻订阅 Store（供顶栏岛与未来全局 Bot 页面共享）──

const INITIAL_SNAPSHOT: RobotPresenceSnapshot = {
  phase: 'present',
  target: null,
}

let snapshot: RobotPresenceSnapshot = INITIAL_SNAPSHOT
const listeners = new Set<() => void>()

function emit(next: RobotPresenceSnapshot) {
  if (snapshot.phase === next.phase && snapshot.target === next.target) return
  snapshot = next
  for (const listener of listeners) listener()
}

export function getRobotPresence(): RobotPresenceSnapshot {
  return snapshot
}

export function subscribeRobotPresence(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function escapeRobot(target = 'global-bot'): boolean {
  if (!canStartEscape(snapshot.phase)) return false
  emit({ phase: 'escaping', target })
  return true
}

export function recallRobot(): boolean {
  if (!canStartRecall(snapshot.phase)) return false
  emit({ phase: 'returning', target: null })
  return true
}

export function setRobotPresence(phase: RobotPresencePhase, target: string | null = null): void {
  if (!isValidPresencePhase(phase)) return
  const resolvedTarget = phase === 'escaping' || phase === 'escaped' ? (target ?? 'global-bot') : null
  emit({ phase, target: resolvedTarget })
}

export function resetRobotPresence(): void {
  emit(INITIAL_SNAPSHOT)
}
