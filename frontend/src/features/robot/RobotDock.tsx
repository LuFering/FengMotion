import { useLayoutEffect, useRef } from 'react'
import { attachRobotDock, type RobotSlot } from './useRobotDock'

export function RobotDock({ kind, replyId, column, invalid }: RobotSlot) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => attachRobotDock({ node: ref.current!, kind, replyId, column, invalid }),
    [kind, replyId, column, invalid])
  return <div className="agent-mark fm-robot-dock" ref={ref} data-kind={kind} />
}
