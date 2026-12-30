import { useEffect, useEffectEvent, useRef, useState } from 'react'
import {
  IDLE_ACT_SPECS,
  IDLE_START_DELAY_MS,
  POINTER_WAKE_DISTANCE_PX,
  ROBOT_IDLE_ACTS,
  WAKE_REACTION_MS,
  canRunIdlePerformance,
  isValidIdleAct,
  nextIdleGapMs,
  pickNextIdleAct,
  readPreviewIdleAct,
  type GazePoint,
  type RobotExpression,
  type RobotIdleAct,
} from './robotIdle'

export interface RobotIdleOptions {
  scope?: 'island' | 'bot' | 'home'
  eligible: boolean
  reduced: boolean
  hovering: boolean
  focused: boolean
}

export interface RobotIdleState {
  act: RobotIdleAct | null
  expression: RobotExpression
  gazeTarget: GazePoint | null
  waking: boolean
}

interface RobotIdleDebugApi {
  list: () => readonly RobotIdleAct[]
  play: (act: RobotIdleAct) => boolean
  next: () => RobotIdleAct
  stop: () => void
  current: () => RobotIdleAct | null
}

declare global {
  interface Window {
    __fmRobotIdle?: RobotIdleDebugApi
  }
}

const NEUTRAL_STATE: RobotIdleState = {
  act: null,
  expression: 'neutral',
  gazeTarget: null,
  waking: false,
}

const BOT_IDLE_START_MS = 5000
type Scope = NonNullable<RobotIdleOptions['scope']>
type Playing = { act: RobotIdleAct; scope: Scope }

/** 顶栏、首页与 Bot 欢迎页共用一次演出。离开场地、进入业务状态或隐藏窗口都会作废当前节拍。 */
export function useRobotIdle({ eligible, reduced, hovering, focused, scope = 'island' }: RobotIdleOptions): RobotIdleState {
  const [visible, setVisible] = useState(() => typeof document === 'undefined' || document.visibilityState === 'visible')
  const [preview, setPreview] = useState(() => typeof window === 'undefined' ? null : readPreviewIdleAct(window.location.search))
  const [playing, setPlaying] = useState<Playing | null>(null)
  const [beat, setBeat] = useState(0)
  const [wake, setWake] = useState<Scope | null>(null)
  const history = useRef<RobotIdleAct[]>([])
  const gap = useRef<number | null>(null)
  const pointer = useRef<GazePoint | null>(null)
  const enabled = eligible && !reduced && visible
  const allowed = eligible && canRunIdlePerformance({ eligible, reduced, visible, hovering, focused, forcedAct: preview })

  // 换场时在本帧撤下道具，不能等旧定时器跑完，或在恢复后重播旧动作。
  if (playing && (!allowed || playing.scope !== scope)) {
    setPlaying(null)
    if (playing.act === 'doze' && enabled && playing.scope === scope) setWake(scope)
  }
  if (wake && (!enabled || wake !== scope)) setWake(null)

  const pick = useEffectEvent(() => {
    const next = pickNextIdleAct(history.current)
    if (history.current.length === ROBOT_IDLE_ACTS.length) history.current = []
    history.current.push(next)
    return next
  })
  const play = useEffectEvent((act: RobotIdleAct) => {
    if (!allowed || !isValidIdleAct(act)) return false
    setBeat(0)
    setWake(null)
    setPlaying({ act, scope })
    return true
  })
  const current = useEffectEvent(() => playing?.act ?? null)

  // 保持同一个调试对象，顶栏还会为它补上穿梭与召回命令。
  useEffect(() => {
    const api: RobotIdleDebugApi = {
      list: () => ROBOT_IDLE_ACTS,
      play: act => {
        if (!play(act)) return false
        setPreview(null)
        return true
      },
      next: () => {
        const next = pick()
        api.play(next)
        return next
      },
      stop: () => {
        setPreview(null)
        setPlaying(null)
        setWake(null)
      },
      current: () => current(),
    }
    const onVisibility = () => setVisible(document.visibilityState === 'visible')
    window.__fmRobotIdle = api
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      if (window.__fmRobotIdle === api) delete window.__fmRobotIdle
    }
  }, [])

  useEffect(() => {
    if (!wake) return
    const timer = window.setTimeout(() => setWake(null), WAKE_REACTION_MS)
    return () => window.clearTimeout(timer)
  }, [wake])

  useEffect(() => {
    if (!playing) return
    const spec = IDLE_ACT_SPECS[playing.act]
    const timers = spec.beats.slice(1).map((step, i) => window.setTimeout(() => setBeat(i + 1), step.atMs))
    timers.push(window.setTimeout(() => {
      if (preview) play(preview)
      else {
        gap.current = nextIdleGapMs()
        setPlaying(null)
      }
    }, spec.durationMs))
    return () => timers.forEach(id => window.clearTimeout(id))
  }, [playing, preview])

  useEffect(() => {
    if (!allowed) {
      gap.current = null
      pointer.current = null
      return
    }
    const delay = scope === 'island' ? IDLE_START_DELAY_MS : BOT_IDLE_START_MS
    let timer: number
    const schedule = (ms: number) => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => play(preview ?? pick()), ms)
    }
    // 只有自然演完才随机休息。被打断、换场和恢复可见时，重新计算该场地的首轮等待。
    if (!playing) {
      schedule(preview ? 0 : gap.current ?? delay)
      gap.current = null
    }

    const onInput = () => {
      if (preview) return
      if (playing) {
        if (playing.act === 'doze') setWake(scope)
        setPlaying(null)
      } else schedule(delay)
    }
    let distance = 0
    const onMove = (event: PointerEvent) => {
      if (preview) return
      const { clientX: x, clientY: y } = event
      const last = pointer.current
      distance += last ? Math.hypot(x - last.x, y - last.y) : Math.hypot(event.movementX ?? 0, event.movementY ?? 0)
      pointer.current = { x, y }
      // 累计整段移动，触控板或高刷新率鼠标单帧也许只移动一两个像素。
      if (distance >= POINTER_WAKE_DISTANCE_PX) {
        distance = 0
        onInput()
      }
    }
    // 在编辑器快捷键、轨道缩放等局部交互截断事件前记录活动。
    const options = { capture: true, passive: true }
    window.addEventListener('pointermove', onMove, options)
    window.addEventListener('pointerdown', onInput, options)
    window.addEventListener('keydown', onInput, options)
    window.addEventListener('wheel', onInput, options)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('pointermove', onMove, options)
      window.removeEventListener('pointerdown', onInput, options)
      window.removeEventListener('keydown', onInput, options)
      window.removeEventListener('wheel', onInput, options)
    }
  }, [allowed, playing, preview, scope])

  if (wake) return { ...NEUTRAL_STATE, expression: 'wake', waking: true }
  if (!playing) return NEUTRAL_STATE
  const step = IDLE_ACT_SPECS[playing.act].beats[beat]
  return { act: playing.act, expression: step.expression, gazeTarget: step.gaze, waking: false }
}
