import { useSyncExternalStore } from 'react'
import type { RescuePhase } from './homeRescueModel'
import type { RobotDestination } from './robotPresence'

export type RobotAttention = { column?: number; invalid?: boolean }
export type RobotSlot = RobotAttention & { kind: RobotDestination; replyId?: string }
export type HeroDock = { kind: 'hero'; node: HTMLDivElement; stamp: HTMLDivElement; mark: HTMLButtonElement; rescue: RescuePhase }
type Dock = (RobotSlot & { node: HTMLDivElement }) | HeroDock

// 对话区和首页只提供落点。顶栏保留唯一的状态机，借 portal 把表情和道具带到当前落点。
let dock: Dock | null = null
const listeners = new Set<() => void>()
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
function publish(next: Dock | null) {
  dock = next
  for (const listener of listeners) listener()
}

export function useRobotDock() {
  return useSyncExternalStore(subscribe, () => dock, () => null)
}

export function attachRobotDock(target: Dock) {
  publish(target)
  return () => { if (dock === target) publish(null) }
}
