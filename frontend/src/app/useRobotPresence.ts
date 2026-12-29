import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { GazePoint, RobotExpression } from './robotIdle'
import {
  ESCAPE_DURATION_MS,
  ESCAPE_PANIC_BEATS,
  RETURN_BEATS,
  RETURN_DURATION_MS,
  escapeRobot,
  getRobotPresence,
  isValidPresencePhase,
  readPreviewPresence,
  readPreviewPresenceFreeze,
  recallRobot,
  resetRobotPresence,
  setRobotPresence,
  subscribeRobotPresence,
  type RobotPresencePhase,
} from './robotPresence'

export interface UseRobotPresenceOptions {
  reduced: boolean
}

export interface RobotPresenceViewState {
  phase: RobotPresencePhase
  target: string | null
  expression: RobotExpression
  gazeTarget: GazePoint | null
}

const SERVER_SNAPSHOT = { phase: 'present' as const, target: null }

/**
 * 订阅顶栏机器人穿梭离岗状态，并调度出逃 / 回到工位的自动阶段推进与惊慌节拍。
 * 遵循 react(set-state-in-effect) 规范：所有 setState 只在定时器或事件回调内触发。
 */
export function useRobotPresence({ reduced }: UseRobotPresenceOptions): RobotPresenceViewState {
  const snapshot = useSyncExternalStore(
    subscribeRobotPresence,
    getRobotPresence,
    () => SERVER_SNAPSHOT,
  )
  const [beatIndex, setBeatIndex] = useState(0)
  const frozenRef = useRef(
    typeof window !== 'undefined' ? readPreviewPresenceFreeze(window.location.search) : false,
  )
  const initializedRef = useRef(false)
  const reducedRef = useRef(reduced)

  useEffect(() => {
    reducedRef.current = reduced
  }, [reduced])

  // 仅在首次挂载时响应 URL 预览参数 `?robotPresence=...`
  useEffect(() => {
    if (initializedRef.current || typeof window === 'undefined') return
    initializedRef.current = true
    const preview = readPreviewPresence(window.location.search)
    if (preview) {
      setRobotPresence(preview, preview === 'escaping' || preview === 'escaped' ? 'global-bot' : null)
    }
  }, [])

  // 阶段推进与惊慌微表情节拍调度（若 frozenRef 为 true 则停在当前阶段便于分帧截图验收）
  const { phase, target } = snapshot
  useEffect(() => {
    if (typeof window === 'undefined') return
    const timers: number[] = []

    if (phase === 'escaping') {
      if (reduced && !frozenRef.current) {
        timers.push(window.setTimeout(() => setRobotPresence('escaped', target), 0))
      } else if (!frozenRef.current) {
        ESCAPE_PANIC_BEATS.forEach((beat, idx) => {
          if (idx === 0) {
            timers.push(window.setTimeout(() => setBeatIndex(0), 0))
            return
          }
          timers.push(window.setTimeout(() => setBeatIndex(idx), beat.atMs))
        })
        timers.push(
          window.setTimeout(() => {
            setRobotPresence('escaped', target)
            setBeatIndex(0)
          }, ESCAPE_DURATION_MS),
        )
      }
    } else if (phase === 'returning') {
      if (reduced && !frozenRef.current) {
        timers.push(window.setTimeout(() => resetRobotPresence(), 0))
      } else if (!frozenRef.current) {
        RETURN_BEATS.forEach((beat, idx) => {
          if (idx === 0) {
            timers.push(window.setTimeout(() => setBeatIndex(0), 0))
            return
          }
          timers.push(window.setTimeout(() => setBeatIndex(idx), beat.atMs))
        })
        timers.push(
          window.setTimeout(() => {
            resetRobotPresence()
            setBeatIndex(0)
          }, RETURN_DURATION_MS),
        )
      }
    }

    return () => {
      for (const id of timers) window.clearTimeout(id)
    }
  }, [phase, target, reduced])

  // 挂载/扩展 `window.__fmRobotIdle` 调试控制命令
  useEffect(() => {
    if (typeof window === 'undefined') return
    const timer = window.setTimeout(() => {
      const target = (window.__fmRobotIdle ?? {}) as NonNullable<typeof window.__fmRobotIdle> & {
        escape?: (dest?: string) => boolean
        recall?: () => boolean
        setPresence?: (phase: RobotPresencePhase, freeze?: boolean, beatIdx?: number) => boolean
        presence?: () => RobotPresencePhase
      }
      target.escape = (dest = 'global-bot') => {
        frozenRef.current = false
        if (reducedRef.current) {
          setRobotPresence('escaped', dest)
          return true
        }
        return escapeRobot(dest)
      }
      target.recall = () => {
        frozenRef.current = false
        if (reducedRef.current) {
          resetRobotPresence()
          return true
        }
        return recallRobot()
      }
      target.setPresence = (phase, freeze = false, beatIdx = 0) => {
        if (!isValidPresencePhase(phase)) return false
        frozenRef.current = freeze
        setBeatIndex(Math.max(0, beatIdx))
        setRobotPresence(phase, phase === 'escaping' || phase === 'escaped' ? 'global-bot' : null)
        return true
      }
      target.presence = () => getRobotPresence().phase
      window.__fmRobotIdle = target
    }, 0)
    return () => window.clearTimeout(timer)
  }, [])

  if (snapshot.phase === 'escaping') {
    const beat = ESCAPE_PANIC_BEATS[Math.min(beatIndex, ESCAPE_PANIC_BEATS.length - 1)]
    return {
      phase: snapshot.phase,
      target: snapshot.target,
      expression: reduced ? 'neutral' : beat.expression,
      gazeTarget: reduced ? null : beat.gaze,
    }
  }

  if (snapshot.phase === 'returning') {
    const beat = RETURN_BEATS[Math.min(beatIndex, RETURN_BEATS.length - 1)]
    return {
      phase: snapshot.phase,
      target: snapshot.target,
      expression: reduced ? 'neutral' : beat.expression,
      gazeTarget: reduced ? null : beat.gaze,
    }
  }

  return {
    phase: snapshot.phase,
    target: snapshot.target,
    expression: 'neutral',
    gazeTarget: null,
  }
}
