import type { StatusIconKey } from '@/shared/icons/UiIcon'

/**
 * 工作流运行状态 → 状态微标（与 TASK_STATUS_LABEL 的键对应；未知状态按静默态处理，不乱猜）。
 * 文字仍读 TASK_STATUS_LABEL：微标只负责形状，不单独承载含义。
 */
export function workflowRunStatusKey(status: string): StatusIconKey {
  if (status === 'running' || status === 'building') return 'running'
  if (status === 'queued' || status === 'awaiting_info') return 'waiting'
  if (status === 'failed') return 'failed'
  if (status === 'completed') return 'done'
  return 'idle'
}

/**
 * 任务摘要 → 状态微标。有报错就是失败；否则以「是否在跑」为准，
 * 不去猜 state 文案（它是自由文本，中英文都可能出现）。
 */
export function taskStateIcon(summary: { state: string; error?: string } | null | undefined, isTaskRunning: boolean): StatusIconKey {
  if (!summary) return 'idle'
  if (summary.error) return 'failed'
  return isTaskRunning ? 'running' : 'done'
}

/** 画面外顶边一行的状态：运行中 / 失败 / 等待补充（R5-F2，取代压在画面上的浮条与「本轮说明」） */
export type MonitorStatus =
  | { kind: 'running'; label: string; startedAt?: number | null; onStop?: (() => void) | null; stopping?: boolean; stopError?: string; steps?: number | null }
  | { kind: 'failed'; label: string; detail?: string; onDismiss?: () => void }
  | { kind: 'awaiting'; label: string; onAnswer?: () => void }

/** 状态行三种情形对应的状态微标（与 status.ts 五态键同一套：running / failed / waiting） */
export const MONITOR_STATUS_ICON: Record<MonitorStatus['kind'], StatusIconKey> = {
  running: 'running',
  failed: 'failed',
  awaiting: 'waiting',
}
