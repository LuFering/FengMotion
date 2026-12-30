/**
 * 顶栏机器人「出逃 / 穿梭离岗 / 回到工位」纯逻辑状态机与轻订阅 Store。
 * 零 DOM 依赖，可直接被 node --test 单测，由顶栏与全局 Bot 共用。
 */
import type { GazePoint, RobotExpression } from './robotIdle'

export type RobotDestination = 'welcome' | 'reply'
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

export const FLIGHT_START_MS = 1050
export const ESCAPE_DURATION_MS = FLIGHT_START_MS + 410
export const RETURN_DURATION_MS = 780

export const ROBOT_PRESENCE_PHASES: readonly RobotPresencePhase[] = [
  'present',
  'escaping',
  'escaped',
  'returning',
] as const

/** 先低头确认吸力，向左逃，右手滑脱，最后闭眼卷进漩涡。 */
export const ESCAPE_PANIC_BEATS: readonly RobotPresenceBeat[] = [
  { atMs: 0, expression: 'skeptical', gaze: { x: 0.46, y: 0.52 } },
  { atMs: 155, expression: 'furrow', gaze: { x: -0.48, y: 0.16 } },
  { atMs: 335, expression: 'panic', gaze: { x: -0.52, y: -0.24 } },
  { atMs: 505, expression: 'panic', gaze: { x: 0.58, y: 0.12 } },
  { atMs: 665, expression: 'squeezed', gaze: { x: 0, y: 0 } },
] as const

/** 回到工位节拍：逃生图标先缩无，机器人圆从无长回后先惊讶眨醒再开心微笑。 */
export const RETURN_BEATS: readonly RobotPresenceBeat[] = [
  { atMs: 0, expression: 'wake', gaze: { x: 0, y: 0 } },
  { atMs: 520, expression: 'happy', gaze: { x: 0, y: -0.04 } },
] as const

/** 落稳后从顶栏望向四周，再看向输入框。 */
export const ROBOT_ARRIVAL_SURVEY_BEATS: readonly RobotPresenceBeat[] = [
  { atMs: 0, expression: 'wake', gaze: { x: -0.24, y: -0.41 } },
  { atMs: 360, expression: 'curious', gaze: { x: -0.52, y: -0.08 } },
  { atMs: 780, expression: 'curious', gaze: { x: 0.56, y: -0.18 } },
  { atMs: 1200, expression: 'curious', gaze: { x: 0.04, y: 0.39 } },
  { atMs: 1550, expression: 'delighted', gaze: { x: 0, y: -0.04 } },
] as const

export const ROBOT_ARRIVAL_TOTAL_MS = 2190

export function isValidPresencePhase(value: string | null | undefined): value is RobotPresencePhase {
  if (!value) return false
  return (ROBOT_PRESENCE_PHASES as readonly string[]).includes(value)
}

/** 只在落点变化时决策。回看历史、途中提交与快速折返都不重放上一段。 */
export function phaseForDestination(
  phase: RobotPresencePhase, destination: RobotDestination | null, animate: boolean,
): RobotPresencePhase {
  if (!destination) return animate && phase === 'escaped' ? 'returning' : 'present'
  return animate && destination === 'welcome' && phase === 'present' ? 'escaping' : 'escaped'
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

// ── 全局轻订阅 Store（供顶栏岛与全局 Bot 页面共享）──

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
