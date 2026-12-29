/** 顶栏机器人闲时演出的纯逻辑状态机与编排表。零 DOM 依赖，便于直接单测。 */

export const ROBOT_IDLE_ACTS = [
  'piano', 'hum', 'groove', 'doze', 'curious', 'slate', 'plane', 'catch', 'camera', 'popcorn', 'film', 'sip',
] as const
export type RobotIdleAct = typeof ROBOT_IDLE_ACTS[number]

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
  | 'starry'
  | 'bashful'
  | 'skeptical'
  | 'delighted'
  | 'hearts'
  | 'dizzy'
  | 'peek'
  | 'squint'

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

export const IDLE_START_DELAY_MS = 9000
export const IDLE_GAP_MIN_MS = 8500
export const IDLE_GAP_MAX_MS = 13500
export const WAKE_REACTION_MS = 420
export const POINTER_WAKE_DISTANCE_PX = 36

const OPENING_POOL: readonly RobotIdleAct[] = ['piano', 'hum']

// 眼睛先看向落点，随后才是点头、合板、接球等肢体反应。结尾留一拍归中。
const beat = (atMs: number, expression: RobotExpression, x = 0, y = 0): IdleBeat =>
  ({ atMs, expression, gaze: { x, y } })

export const IDLE_ACT_SPECS: Record<RobotIdleAct, IdleActSpec> = {
  piano: {
    id: 'piano', label: '弹琴', durationMs: 6800,
    beats: [
      beat(0, 'curious', -.25, .23), beat(410, 'focused', .18, .22),
      beat(1350, 'happy', -.14, .1), beat(2100, 'focused', .25, .23),
      beat(2800, 'focused', -.33, .2), beat(3590, 'delighted', .12, .08),
      beat(4360, 'happy', -.1, .04), beat(5150, 'focused', .21, .22),
      beat(6000, 'wink', 0, -.12), beat(6480, 'happy'),
    ],
  },
  hum: {
    id: 'hum', label: '哼曲', durationMs: 7600,
    beats: [
      beat(0, 'happy', -.18, -.06), beat(1390, 'sleepy', .2, -.14),
      beat(2510, 'happy', -.12, -.06), beat(3100, 'wink', .1, -.08),
      beat(3530, 'delighted', .16, -.06), beat(4560, 'happy', -.24, -.1),
      beat(6150, 'sleepy', .08, -.08), beat(7060, 'happy'),
    ],
  },
  groove: {
    id: 'groove', label: '打节拍', durationMs: 6400,
    beats: [
      beat(0, 'skeptical', -.23, .14), beat(610, 'wink', .12, -.08),
      beat(1120, 'happy', .19, -.04), beat(2350, 'focused', -.2, .09),
      beat(3150, 'delighted', .2, -.05), beat(4600, 'wink', -.14, -.06),
      beat(5090, 'happy', .14), beat(6050, 'bashful'),
    ],
  },
  doze: {
    id: 'doze', label: '打盹', durationMs: 9200,
    beats: [
      beat(0, 'focused', -.1, .14), beat(880, 'sleepy', -.12, .23),
      beat(2120, 'focused', -.15, .32), beat(2440, 'sleepy', .03, .16),
      beat(4250, 'sleepy', .14, .32), beat(5860, 'sleepy', .12, .21),
      beat(7570, 'sleepy', -.09, .34), beat(8080, 'wake', 0, -.16),
      beat(8570, 'bashful'),
    ],
  },
  curious: {
    id: 'curious', label: '张望', durationMs: 5200,
    beats: [
      beat(0, 'skeptical', -.47, -.16), beat(860, 'curious', .51, -.26),
      beat(1940, 'curious', -.5, -.25), beat(2750, 'starry', .46, -.25),
      beat(3830, 'happy', .18, -.06), beat(4710, 'wink'),
    ],
  },
  slate: {
    id: 'slate', label: '打板', durationMs: 4400,
    beats: [
      beat(0, 'curious', .36, .26), beat(550, 'focused', .52, .08),
      beat(1200, 'skeptical', .45, -.18), beat(1730, 'squeezed', .14, .08),
      beat(2010, 'wake', .36, .14), beat(2610, 'wink', .09),
      beat(3000, 'delighted'), beat(3860, 'happy'),
    ],
  },
  plane: {
    id: 'plane', label: '追纸飞机', durationMs: 5000,
    beats: [
      beat(0, 'skeptical', -.5, .18), beat(800, 'curious', -.56, -.04),
      beat(1390, 'curious', -.38, -.32), beat(1850, 'wake', -.12, -.44),
      beat(2190, 'curious', .47, -.24), beat(2760, 'happy', .55, .08),
      beat(3190, 'skeptical', .56, .18), beat(3620, 'squeezed', 0, .18),
      beat(3970, 'wake', -.5, -.04), beat(4500, 'bashful'),
    ],
  },
  catch: {
    id: 'catch', label: '接星星', durationMs: 4800,
    beats: [
      beat(0, 'focused', -.47, .18), beat(650, 'curious', -.45, -.18),
      beat(1140, 'starry', -.16, -.34), beat(1500, 'wake', .42, -.26),
      beat(1860, 'focused', .55, .19), beat(2330, 'skeptical', .54, .19),
      beat(2650, 'curious', .35, -.28), beat(3020, 'starry', -.05, -.28),
      beat(3340, 'wake', -.5, -.1), beat(3650, 'delighted', -.21, .07),
      beat(4260, 'happy'),
    ],
  },
  camera: {
    id: 'camera', label: '拍立得', durationMs: 5600,
    beats: [
      beat(0, 'curious', .38, .22), beat(690, 'focused', .29, .04),
      beat(1220, 'squint', .12, -.05), beat(1660, 'wink', .06, -.07),
      beat(2240, 'wake', .16, -.04), beat(2640, 'peek', .45, .12),
      beat(3220, 'curious', .54, -.16), beat(3910, 'hearts', .38, -.12),
      beat(4640, 'bashful', .2, .06), beat(5110, 'happy'),
    ],
  },
  popcorn: {
    id: 'popcorn', label: '接爆米花', durationMs: 5200,
    beats: [
      beat(0, 'curious', -.46, .22), beat(780, 'skeptical', -.52, .14),
      beat(1210, 'peek', -.53, -.05), beat(1530, 'wake', -.56, -.22),
      beat(1990, 'curious', -.42, -.34), beat(2480, 'dizzy', 0, -.26),
      beat(2960, 'wake', .35, -.24), beat(3370, 'focused', .55, .07),
      beat(3730, 'delighted', .4, .17), beat(4160, 'hearts', .37, -.03),
      beat(4760, 'happy'),
    ],
  },
  film: {
    id: 'film', label: '检视胶片', durationMs: 4800,
    beats: [
      beat(0, 'curious', .46, .08), beat(710, 'focused', .42, .29),
      beat(1380, 'squint', .05, .3), beat(1950, 'focused', .34, .26),
      beat(2530, 'skeptical', .48, .12), beat(2800, 'squeezed', 0, -.04),
      beat(3210, 'peek', .44, .02), beat(3900, 'bashful', .16, .04), beat(4480, 'wink'),
    ],
  },
  sip: {
    id: 'sip', label: '喝热饮', durationMs: 5600,
    beats: [
      beat(0, 'curious', -.43, .18), beat(810, 'happy', -.28, .08),
      beat(1530, 'focused', -.2, .18), beat(1990, 'sleepy', -.16, .03),
      beat(3040, 'delighted', -.12, -.12), beat(3690, 'happy', .04, -.26),
      beat(4410, 'bashful', -.19, .11), beat(5090, 'happy'),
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
