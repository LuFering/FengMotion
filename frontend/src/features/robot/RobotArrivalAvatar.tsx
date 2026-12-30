import './arrival.css'
import { useEffect, useState } from 'react'
import { EyeTracker } from '@/features/workbench/components/EyeTracker'
import { Button } from '@/shared/ui/button'
import { HintTooltip } from '@/shared/ui/tooltip'
import { RobotIdleStage } from './RobotIdleStage'
import { ROBOT_ARRIVAL_SURVEY_BEATS, ROBOT_ARRIVAL_TOTAL_MS, type RobotDestination } from './robotPresence'
import type { RobotIdleState } from './useRobotIdle'
import { inputGaze, faces, type RobotMood } from './robotMood'
import { useRobotGesture } from './useRobotGesture'

const gazes = {
  approval: { x: .25, y: .18 }, running: { x: .32, y: .12 }, done: { x: 0, y: 0 },
  rejected: { x: 0, y: .1 }, failed: { x: .25, y: .15 }, undone: { x: -.09, y: .03 },
  confused: { x: 0, y: .23 },
}

type AvatarProps = {
  idle: RobotIdleState
  reduced: boolean
  onEngage: (engaged: boolean) => void
} & (
  | { kind: RobotDestination; mood: RobotMood; column?: number }
  | { kind: 'home'; onSummon: () => void; label: string; disabled: boolean }
)

export function RobotArrivalAvatar(props: AvatarProps) {
  const { kind, idle, reduced, onEngage } = props
  const home = props.kind === 'home' ? props : null
  // 首页只接收闲时动作和用户手势，审批与执行反馈留在工位。
  const mood = props.kind === 'home' ? 'idle' : props.mood
  const column = props.kind === 'home' ? undefined : props.column
  const welcome = kind === 'welcome'
  const playing = welcome && !reduced && mood === 'idle'
  const [beat, survey] = useState<number | null>(() => playing ? 0 : null)
  const interactive = (welcome || !!home) && !home?.disabled && !reduced && (mood === 'idle' || mood === 'listening')
  const { gesture, style, handlers, cancel } = useRobotGesture(interactive, home?.onSummon)
  const [hovering, hover] = useState(false)
  const [keyboard, focus] = useState(false)
  const reacting = !!gesture || (interactive && (keyboard || hovering))
  useEffect(() => {
    if (!reacting) return
    onEngage(true)
    return () => onEngage(false)
  }, [reacting, onEngage])
  // 被输入、问候或实际任务打断后，旧环顾动作不能从中途恢复。
  const surveying = beat !== null
  if (surveying && (!playing || reacting || idle.act)) survey(null)
  useEffect(() => {
    if (!surveying) return
    const timers = ROBOT_ARRIVAL_SURVEY_BEATS.slice(1).map((step, i) => window.setTimeout(() => survey(i + 1), step.atMs))
    timers.push(window.setTimeout(() => survey(null), ROBOT_ARRIVAL_TOTAL_MS))
    return () => timers.forEach(id => window.clearTimeout(id))
  }, [surveying])
  const landing = beat === null ? null : ROBOT_ARRIVAL_SURVEY_BEATS[beat]
  const expression = gesture?.expression ?? (mood !== 'idle' ? faces[mood] : landing?.expression ?? (hovering && !idle.waking ? 'peek' : idle.expression))
  const gaze = gesture ? { x: (gesture.offset?.x ?? 0) / 115, y: (gesture.offset?.y ?? 0) / 84 }
    : mood === 'listening' ? inputGaze(column ?? 16, welcome)
    : mood !== 'idle' ? gazes[mood] : landing?.gaze ?? idle.gazeTarget
  return <div className="fm-robot-arrival" data-mood={mood} data-reduced={reduced} data-gesture={gesture?.phase}
    data-greeting={gesture?.phase === 'greet' ? expression : undefined} style={style}
    data-idle-act={idle.act ?? undefined} data-idle-wake={idle.waking} data-landing={surveying}>
    <div className="fm-robot-arrival-disc" aria-hidden="true">
      <EyeTracker size={home ? 72 : welcome ? 88 : 24} shape="Ball" eyes="Slant" eyeScale={welcome || home ? 1.6 : 1.85}
        follow={32} bounce={24} interactive={false} within={home ? '#app' : '.agent-space'} expression={expression} gazeTarget={gaze} />
    </div>
    {(welcome || home) && <RobotIdleStage act={idle.act} waking={idle.waking} reduced={reduced} />}
    {welcome && mood === 'confused' && <svg className="fm-robot-puzzle" aria-hidden="true" viewBox="0 0 20 24">
      <path d="M4 7C4 0 16 0 16 7C16 12 10 11 10 15M10 21v.1" />
    </svg>}
    {gesture?.expression === 'hearts' && <svg className="fm-robot-affection" aria-hidden="true" viewBox="0 0 100 100">
      <path d="M8 19C-4 12 3 3 8 9C13 3 20 12 8 19Z" />
      <path d="M88 9C73 0 82-9 88-3C94-9 103 0 88 9Z" />
    </svg>}
    {(interactive || home) && <HintTooltip label={home?.label ?? '打个招呼'} meta={interactive ? '按住或轻拖试试' : undefined} side="top">
      <Button variant="ghost" size="icon" className="fm-robot-hello" aria-label={home?.label ?? '和全局 Bot 打个招呼'}
        disabled={home?.disabled} onFocus={e => focus(e.currentTarget.matches(':focus-visible'))}
        onPointerEnter={() => { if (home && interactive) hover(true) }} onPointerLeave={() => hover(false)}
        onBlur={() => { focus(false); if (!home) cancel() }}
        {...(interactive ? handlers : { onClick: home?.onSummon })} />
    </HintTooltip>}
  </div>
}
