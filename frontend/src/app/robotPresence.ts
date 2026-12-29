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

export const ESCAPE_DURATION_MS = 1520
export const RETURN_DURATION_MS = 780

export const ROBOT_PRESENCE_PHASES: readonly RobotPresencePhase[] = [
  'present',
  'escaping',
  'escaped',
  'returning',
] as const

/**
 * 出逃四幕连贯演技节拍：
 * 1) furrow（0–380ms）：察觉异样，紧皱眉头左右斜瞥；
 * 2) panic（380–860ms）：极度慌乱，不对称惊恐圆眼 + 瞳孔乱转；
 * 3) squeezed（860–1420ms）：彻底吓到紧闭双眼 `> <`，连同背景圆一起螺旋吸附缩无；
 * 4) 1420–1520ms 彻底留白，随后原位从无长出逃生图标与其背景圆。
 */
export const ESCAPE_PANIC_BEATS: readonly RobotPresenceBeat[] = [
  { atMs: 0, expression: 'furrow', gaze: { x: 0.28, y: -0.06 } },
  { atMs: 190, expression: 'furrow', gaze: { x: -0.34, y: -0.04 } },
  { atMs: 380, expression: 'panic', gaze: { x: 0.22, y: -0.1 } },
  { atMs: 540, expression: 'panic', gaze: { x: -0.26, y: 0.08 } },
  { atMs: 700, expression: 'panic', gaze: { x: 0.14, y: -0.12 } },
  { atMs: 860, expression: 'squeezed', gaze: { x: 0, y: 0 } },
] as const

/** 回到工位节拍：逃生图标先缩无，机器人圆从无长回后先惊讶眨醒再开心微笑。 */
export const RETURN_BEATS: readonly RobotPresenceBeat[] = [
  { atMs: 0, expression: 'wake', gaze: { x: 0, y: 0 } },
  { atMs: 520, expression: 'happy', gaze: { x: 0, y: -0.04 } },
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
