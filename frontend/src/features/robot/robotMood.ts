import type { RobotExpression } from './robotIdle'

const outcomes = { success: 'done', rejected: 'rejected', failed: 'failed', undone: 'undone' } as const
type Result = { id: string; outcome: keyof typeof outcomes }
export type RobotMood = typeof outcomes[keyof typeof outcomes] | 'idle' | 'listening' | 'approval' | 'running' | 'confused'

export const faces = {
  listening: 'curious', approval: 'skeptical', running: 'focused', done: 'delighted',
  rejected: 'squint', failed: 'furrow', undone: 'wink', confused: 'skeptical',
} as const satisfies Record<Exclude<RobotMood, 'idle'>, RobotExpression>

/** 加入的新回执和原地撤销才有反馈。清空、回读旧消息或切换项目不会重放。 */
export function changedReceipt(before: readonly Result[], after: readonly Result[]) {
  const first = after[0]
  if (!first) return
  const old = new Map(before.map(row => [row.id, row.outcome]))
  if (!old.has(first.id)) return { id: first.id, mood: outcomes[first.outcome] }
  const undo = after.find(row => row.outcome === 'undone' && old.get(row.id) === 'success')
  if (undo) return { id: undo.id, mood: outcomes.undone }
}

/** 只传递光标在当前行的位置。对话左侧小头像向右下看，欢迎页头像从左向右看。 */
export function inputGaze(column: number, welcome: boolean) {
  const x = Math.min(1, Math.max(0, column) / 32)
  return welcome ? { x: -.28 + x * .56, y: .38 } : { x: .1 + x * .27, y: .33 }
}
