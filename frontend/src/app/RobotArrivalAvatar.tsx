import { useEffect, useState, useSyncExternalStore } from 'react'
import { EyeTracker } from '@/features/workbench/components/EyeTracker'
import { ROBOT_ARRIVAL_SURVEY_BEATS, ROBOT_ARRIVAL_TOTAL_MS } from './robotPresence'

const motionQuery = '(prefers-reduced-motion: reduce)'
const isReducedMotion = () =>
  typeof window === 'undefined' ||
  document.documentElement.dataset.motion === 'reduce' ||
  window.matchMedia(motionQuery).matches

function watchReducedMotion(notify: () => void) {
  if (typeof window === 'undefined') return () => {}
  const media = window.matchMedia(motionQuery)
  const observer = new MutationObserver(notify)
  observer.observe(document.documentElement, { attributeFilter: ['data-motion'] })
  media.addEventListener('change', notify)
  return () => {
    observer.disconnect()
    media.removeEventListener('change', notify)
  }
}

export interface RobotArrivalAvatarProps {
  /** 球体尺寸（像素），默认 44px 适配 Bot 页面主体。 */
  size?: number
  /** 是否在挂载时自动播放一次“抵达后环顾四周”。 */
  surveyOnMount?: boolean
  className?: string
  within?: string
  onSurveyDone?: () => void
}

/**
 * 预留组件（供后续全局 Bot 页面一行接入，本轮不改动 Bot 页面源码以避免与远程分支冲突）：
 * 机器人从顶栏穿梭抵达后，先弹性落地并环顾四周了解环境，随后微笑切回正常追随光标状态。
 */
export function RobotArrivalAvatar({
  size = 44,
  surveyOnMount = true,
  className,
  within = '#app',
  onSurveyDone,
}: RobotArrivalAvatarProps) {
  const reduced = useSyncExternalStore(watchReducedMotion, isReducedMotion, () => true)
  const [beatIndex, setBeatIndex] = useState<number | null>(() => (surveyOnMount ? 0 : null))

  useEffect(() => {
    if (!surveyOnMount || reduced || typeof window === 'undefined') return
    const timers: number[] = []
    ROBOT_ARRIVAL_SURVEY_BEATS.forEach((beat, idx) => {
      if (idx === 0) return
      timers.push(window.setTimeout(() => setBeatIndex(idx), beat.atMs))
    })
    timers.push(
      window.setTimeout(() => {
        setBeatIndex(null)
        onSurveyDone?.()
      }, ROBOT_ARRIVAL_TOTAL_MS),
    )
    return () => {
      for (const id of timers) window.clearTimeout(id)
    }
  }, [surveyOnMount, reduced, onSurveyDone])

  const activeBeat =
    !reduced && beatIndex !== null
      ? ROBOT_ARRIVAL_SURVEY_BEATS[Math.min(beatIndex, ROBOT_ARRIVAL_SURVEY_BEATS.length - 1)]
      : null

  const classes = ['fm-robot-arrival', activeBeat ? 'is-surveying' : '', className ?? '']
    .filter(Boolean)
    .join(' ')

  return (
    <div
      className={classes}
      data-surveying={activeBeat ? 'true' : undefined}
      style={{ '--fm-arrival-size': `${size}px` } as React.CSSProperties}
    >
      <span className="fm-robot-arrival-disc">
        <EyeTracker
          size={size}
          shape="Ball"
          eyeScale={1.55}
          follow={32}
          bounce={26}
          interactive={false}
          within={within}
          expression={activeBeat ? activeBeat.expression : 'neutral'}
          gazeTarget={activeBeat ? activeBeat.gaze : null}
        />
      </span>
    </div>
  )
}
