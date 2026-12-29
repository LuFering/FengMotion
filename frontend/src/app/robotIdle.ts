/** 顶栏机器人闲时演出的纯逻辑状态机与编排表。零 DOM 依赖，便于直接单测。 */

export type RobotIdleAct = 'piano' | 'hum' | 'groove' | 'doze' | 'curious'

export type RobotExpression =
  | 'neutral'
  | 'happy'
  | 'sleepy'
  | 'wink'
  | 'curious'
  | 'focused'
  | 'wake'
  | 'furrow'
  | 'panic'
  | 'squeezed'

export interface GazePoint {
  x: number
  y: number
}

export interface IdleBeat {
  /** 从当前动作开始计时的偏移（毫秒）。 */
  atMs: number
  expression: RobotExpression
  gaze: GazePoint
}

export interface IdleActSpec {
  id: RobotIdleAct
  label: string
  durationMs: number
  beats: readonly IdleBeat[]
}

export const ROBOT_IDLE_ACTS: readonly RobotIdleAct[] = [
  'piano',
  'hum',
  'groove',
  'doze',
  'curious',
] as const

export const IDLE_START_DELAY_MS = 9000
export const IDLE_GAP_MIN_MS = 8500
export const IDLE_GAP_MAX_MS = 13500
export const WAKE_REACTION_MS = 420
export const POINTER_WAKE_DISTANCE_PX = 36

const OPENING_POOL: readonly RobotIdleAct[] = ['piano', 'hum']

export const IDLE_ACT_SPECS: Record<RobotIdleAct, IdleActSpec> = {
  piano: {
    id: 'piano',
    label: '弹琴',
    durationMs: 8600,
    beats: [
      { atMs: 0, expression: 'focused', gaze: { x: -0.26, y: 0.04 } },
      { atMs: 1150, expression: 'focused', gaze: { x: 0.22, y: 0.08 } },
      { atMs: 2350, expression: 'happy', gaze: { x: -0.12, y: -0.02 } },
      { atMs: 3600, expression: 'focused', gaze: { x: 0.3, y: 0.06 } },
      { atMs: 4850, expression: 'focused', gaze: { x: -0.28, y: 0.06 } },
      { atMs: 6150, expression: 'happy', gaze: { x: 0.14, y: -0.02 } },
      { atMs: 7450, expression: 'happy', gaze: { x: 0, y: -0.04 } },
    ],
  },
  hum: {
    id: 'hum',
    label: '哼曲',
    durationMs: 7600,
    beats: [
      { atMs: 0, expression: 'happy', gaze: { x: -0.18, y: -0.06 } },
      { atMs: 1500, expression: 'happy', gaze: { x: 0.22, y: -0.14 } },
      { atMs: 3100, expression: 'wink', gaze: { x: 0.1, y: -0.08 } },
      { atMs: 4600, expression: 'happy', gaze: { x: -0.22, y: -0.12 } },
      { atMs: 6200, expression: 'happy', gaze: { x: 0.06, y: -0.04 } },
    ],
  },
  groove: {
    id: 'groove',
    label: '打节拍',
    durationMs: 7800,
    beats: [
      { atMs: 0, expression: 'wink', gaze: { x: -0.12, y: -0.04 } },
      { atMs: 1450, expression: 'happy', gaze: { x: 0.2, y: -0.08 } },
      { atMs: 2950, expression: 'focused', gaze: { x: -0.2, y: 0.06 } },
      { atMs: 4450, expression: 'wink', gaze: { x: 0.14, y: -0.06 } },
      { atMs: 6000, expression: 'happy', gaze: { x: 0, y: -0.02 } },
    ],
  },
  doze: {
    id: 'doze',
    label: '打盹',
    durationMs: 9200,
    beats: [
      { atMs: 0, expression: 'focused', gaze: { x: 0, y: 0.18 } },
      { atMs: 900, expression: 'sleepy', gaze: { x: 0.04, y: 0.34 } },
      { atMs: 3800, expression: 'sleepy', gaze: { x: -0.05, y: 0.38 } },
      { atMs: 6600, expression: 'sleepy', gaze: { x: 0.06, y: 0.32 } },
    ],
  },
  curious: {
    id: 'curious',
    label: '张望',
    durationMs: 6400,
    beats: [
      { atMs: 0, expression: 'curious', gaze: { x: -0.46, y: 0.06 } },
      { atMs: 1550, expression: 'curious', gaze: { x: 0.48, y: -0.16 } },
      { atMs: 3250, expression: 'neutral', gaze: { x: -0.36, y: -0.06 } },
      { atMs: 4850, expression: 'happy', gaze: { x: 0.06, y: -0.04 } },
    ],
  },
}

export interface IdlePerformanceGate {
  eligible: boolean
  reduced: boolean
  visible: boolean
  hovering: boolean
  focused: boolean
  forcedAct: RobotIdleAct | null
}

export function isValidIdleAct(value: string | null | undefined): value is RobotIdleAct {
  if (!value) return false
  return (ROBOT_IDLE_ACTS as readonly string[]).includes(value)
}

/**
 * 挑选下一个闲时演出动作：
 * - 首次优先从 `['piano', 'hum']` 抽取，让招牌动作最先亮相；
 * - 永不连续重复上一个动作；
 * - 当前一轮全部演完后重新洗牌，避免长期只播某几个动作。
 */
export function pickNextIdleAct(
  history: readonly RobotIdleAct[],
  rng: () => number = Math.random,
): RobotIdleAct {
  const sampleIndex = (len: number) => Math.min(len - 1, Math.max(0, Math.floor(rng() * len)))

  if (history.length === 0) {
    return OPENING_POOL[sampleIndex(OPENING_POOL.length)]
  }

  const last = history[history.length - 1]
  const cycleLength = ROBOT_IDLE_ACTS.length
  const cycleStart = Math.floor(history.length / cycleLength) * cycleLength
  const usedInCycle = new Set(history.slice(cycleStart))

  let candidates = ROBOT_IDLE_ACTS.filter((act) => !usedInCycle.has(act) && act !== last)
  if (candidates.length === 0) {
    candidates = ROBOT_IDLE_ACTS.filter((act) => act !== last)
  }
  return candidates[sampleIndex(candidates.length)]
}

/** 判断当前状态下是否允许展示闲时演出。 */
export function canRunIdlePerformance(gate: IdlePerformanceGate): boolean {
  if (gate.reduced || !gate.visible) return false
  if (gate.forcedAct) return true
  return gate.eligible && !gate.hovering && !gate.focused
}

/** 解析 URL 查询参数 `?robotIdle=<act>`，供本地预览与验收脚本即时切换动作。 */
export function readPreviewIdleAct(search: string): RobotIdleAct | null {
  if (!search) return null
  const params = new URLSearchParams(search.startsWith('?') ? search : `?${search}`)
  const raw = params.get('robotIdle')
  return isValidIdleAct(raw) ? raw : null
}

/** 计算两次闲时演出之间的随机冷静间隔。 */
export function nextIdleGapMs(rng: () => number = Math.random): number {
  const clamped = Math.min(1, Math.max(0, rng()))
  return Math.round(IDLE_GAP_MIN_MS + (IDLE_GAP_MAX_MS - IDLE_GAP_MIN_MS) * clamped)
}
