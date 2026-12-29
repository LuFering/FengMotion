import { useSyncExternalStore } from 'react'
import type { RobotDestination } from './robotPresence'

export type RobotAttention = { column?: number; invalid?: boolean }
export type RobotSlot = RobotAttention & { kind: RobotDestination; replyId?: string }
type Dock = RobotSlot & { node: HTMLDivElement }

// 对话区只提供落点。顶栏保留唯一的状态机，借 portal 把表情和道具带到当前对话。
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
