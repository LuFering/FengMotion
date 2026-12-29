import { useEffect, useRef, useState } from 'react'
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

/**
 * 顶栏机器人闲时微表情与动作调度 Hook。
 * - 仅在真正空闲且页面可见、未开启减弱动效时触发；
 * - 全程基于 setTimeout 节拍推进，无常驻 requestAnimationFrame；
 * - 遵循 react(set-state-in-effect) 规范：所有 setState 只在事件或定时器回调中调用。
 */
export function useRobotIdle({ eligible, reduced, hovering, focused }: RobotIdleOptions): RobotIdleState {
  const [visible, setVisible] = useState(() =>
    typeof document === 'undefined' ? true : document.visibilityState === 'visible',
  )
  const [forcedAct, setForcedAct] = useState<RobotIdleAct | null>(() =>
    typeof window === 'undefined' ? null : readPreviewIdleAct(window.location.search),
  )
  const [activeAct, setActiveAct] = useState<RobotIdleAct | null>(() =>
    typeof window === 'undefined' ? null : readPreviewIdleAct(window.location.search),
  )
  const [beatIndex, setBeatIndex] = useState(0)
  const [cycle, setCycle] = useState(0)
  const [waking, setWaking] = useState(false)

  const historyRef = useRef<RobotIdleAct[]>([])
  const lastPointerRef = useRef<{ x: number; y: number } | null>(null)
  const idleTimerRef = useRef<number | null>(null)
  const beatTimersRef = useRef<number[]>([])
  const wakeTimerRef = useRef<number | null>(null)
  const activeActRef = useRef<RobotIdleAct | null>(activeAct)
  const forcedActRef = useRef<RobotIdleAct | null>(forcedAct)
  const wasInterruptedRef = useRef(false)

  const allowed = canRunIdlePerformance({
    eligible,
    reduced,
    visible,
    hovering,
    focused,
    forcedAct,
  })

  const allowedRef = useRef(allowed)
  const reducedRef = useRef(reduced)

  useEffect(() => {
    activeActRef.current = activeAct
    forcedActRef.current = forcedAct
    allowedRef.current = allowed
    reducedRef.current = reduced
  }, [activeAct, forcedAct, allowed, reduced])

  const clearScheduled = () => {
    if (idleTimerRef.current !== null) {
      window.clearTimeout(idleTimerRef.current)
      idleTimerRef.current = null
    }
    for (const timer of beatTimersRef.current) window.clearTimeout(timer)
    beatTimersRef.current = []
  }

  const triggerWakeIfDozing = () => {
    if (activeActRef.current !== 'doze' || reducedRef.current) return
    if (wakeTimerRef.current !== null) window.clearTimeout(wakeTimerRef.current)
    setWaking(true)
    wakeTimerRef.current = window.setTimeout(() => {
      wakeTimerRef.current = null
      setWaking(false)
    }, WAKE_REACTION_MS)
  }

  // 当悬停、聚焦、业务状态切换导致不可再演出时，仅在 doze 被打断的瞬间安排惊醒定时器。
  useEffect(() => {
    const interrupted = !allowed && wasInterruptedRef.current
    wasInterruptedRef.current = allowed && activeAct !== null
    if (!interrupted) return
    if (activeAct === 'doze' && !reduced && visible) {
      if (wakeTimerRef.current !== null) window.clearTimeout(wakeTimerRef.current)
      wakeTimerRef.current = window.setTimeout(() => {
        setWaking(true)
        wakeTimerRef.current = window.setTimeout(() => {
          wakeTimerRef.current = null
          setWaking(false)
        }, WAKE_REACTION_MS)
      }, 0)
    }
  }, [allowed, activeAct, reduced, visible])

  // 监听页面可见性变化。
  useEffect(() => {
    if (typeof document === 'undefined') return
    const handleVisibility = () => {
      const isVisible = document.visibilityState === 'visible'
      setVisible(isVisible)
      if (!isVisible) {
        clearScheduled()
        if (!forcedActRef.current) {
          setActiveAct(null)
          setBeatIndex(0)
        }
        setWaking(false)
      }
    }
    document.addEventListener('visibilitychange', handleVisibility)
    return () => document.removeEventListener('visibilitychange', handleVisibility)
  }, [])

  // 挂载轻量运行时调试接口 `window.__fmRobotIdle`，便于预览与验收脚本即时切换。
  useEffect(() => {
    if (typeof window === 'undefined') return
    const api: RobotIdleDebugApi = {
      list: () => ROBOT_IDLE_ACTS,
      play: (act) => {
        if (!isValidIdleAct(act)) return false
        clearScheduled()
        if (wakeTimerRef.current !== null) {
          window.clearTimeout(wakeTimerRef.current)
          wakeTimerRef.current = null
        }
        setWaking(false)
        setForcedAct(act)
        setActiveAct(act)
        setBeatIndex(0)
        return true
      },
      next: () => {
        const next = pickNextIdleAct(historyRef.current)
        historyRef.current = [...historyRef.current, next]
        clearScheduled()
        setWaking(false)
        setForcedAct(next)
        setActiveAct(next)
        setBeatIndex(0)
        return next
      },
      stop: () => {
        clearScheduled()
        setForcedAct(null)
        setActiveAct(null)
        setBeatIndex(0)
        setWaking(false)
      },
      current: () => activeActRef.current ?? forcedActRef.current,
    }
    window.__fmRobotIdle = api
    return () => {
      if (window.__fmRobotIdle === api) delete window.__fmRobotIdle
    }
  }, [])

  // 调度空闲倒计时与用户交互唤醒。
  useEffect(() => {
    if (typeof window === 'undefined') return
    clearScheduled()

    if (!allowed) {
      return () => clearScheduled()
    }

    const scheduleIdleStart = (delayMs: number) => {
      if (idleTimerRef.current !== null) window.clearTimeout(idleTimerRef.current)
      idleTimerRef.current = window.setTimeout(() => {
        idleTimerRef.current = null
        if (!allowedRef.current || forcedActRef.current) return
        const next = pickNextIdleAct(historyRef.current)
        historyRef.current = [...historyRef.current, next]
        setActiveAct(next)
        setBeatIndex(0)
      }, delayMs)
    }

    if (!forcedAct && activeAct === null) {
      scheduleIdleStart(historyRef.current.length === 0 ? IDLE_START_DELAY_MS : nextIdleGapMs())
    }

    const handleUserActivity = () => {
      if (forcedActRef.current) return
      if (activeActRef.current !== null) {
        triggerWakeIfDozing()
        setActiveAct(null)
        setBeatIndex(0)
      }
      scheduleIdleStart(IDLE_START_DELAY_MS)
    }

    const handlePointerMove = (e: PointerEvent) => {
      if (forcedActRef.current) return
      const prev = lastPointerRef.current
      lastPointerRef.current = { x: e.clientX, y: e.clientY }
      if (!prev) return
      const dist = Math.hypot(e.clientX - prev.x, e.clientY - prev.y)
      if (dist >= POINTER_WAKE_DISTANCE_PX) {
        handleUserActivity()
      }
    }

    window.addEventListener('pointermove', handlePointerMove, { passive: true })
    window.addEventListener('pointerdown', handleUserActivity, { passive: true })
    window.addEventListener('keydown', handleUserActivity)
    window.addEventListener('wheel', handleUserActivity, { passive: true })
    return () => {
      clearScheduled()
      window.removeEventListener('pointermove', handlePointerMove)
      window.removeEventListener('pointerdown', handleUserActivity)
      window.removeEventListener('keydown', handleUserActivity)
      window.removeEventListener('wheel', handleUserActivity)
    }
  }, [allowed, forcedAct, activeAct])

  // 为当前激活的演出调度节拍与结束收尾。
  const currentAct = allowed ? (forcedAct ?? activeAct) : null

  useEffect(() => {
    for (const timer of beatTimersRef.current) window.clearTimeout(timer)
    beatTimersRef.current = []

    if (!allowed || !currentAct) return

    const spec = IDLE_ACT_SPECS[currentAct]
    spec.beats.forEach((beat, idx) => {
      if (idx === 0) return
      const timer = window.setTimeout(() => {
        setBeatIndex(idx)
      }, beat.atMs)
      beatTimersRef.current.push(timer)
    })

    const endTimer = window.setTimeout(() => {
      if (forcedActRef.current === currentAct) {
        // 预览模式循环播放当前动作，便于持续观赏与截图。
        setBeatIndex(0)
        setCycle((prev) => prev + 1)
      } else {
        setActiveAct(null)
        setBeatIndex(0)
      }
    }, spec.durationMs)
    beatTimersRef.current.push(endTimer)

    return () => {
      for (const timer of beatTimersRef.current) window.clearTimeout(timer)
      beatTimersRef.current = []
    }
  }, [allowed, currentAct, cycle])

  useEffect(
    () => () => {
      clearScheduled()
      if (wakeTimerRef.current !== null) window.clearTimeout(wakeTimerRef.current)
    },
    [],
  )

  if (reduced || !visible) return NEUTRAL_STATE

  if (!allowed || !currentAct) {
    return waking ? { act: null, expression: 'wake', gazeTarget: null, waking: true } : NEUTRAL_STATE
  }

  const spec = IDLE_ACT_SPECS[currentAct]
  const beat = spec.beats[Math.min(beatIndex, spec.beats.length - 1)]
  return {
    act: currentAct,
    expression: beat.expression,
    gazeTarget: beat.gaze,
    waking: false,
  }
}
