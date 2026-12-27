import type { ChatMessageToolCall } from '@/api/types/chat'
import { jobUpdates } from '@/shared/lib/jobUpdates'

const labels = {
  queued: '核对排队中', running: '核对字幕字数', cancelling: '正在停止核对', cancelled: '已停止核对',
  delivered: '报告已就绪', retrieved: '已取回报告', failed: '核对失败',
}
export const isSubtitleRunning = (label: string) => label === labels.running

export interface BotProgress {
  projectId: string
  sessionId: string
  requestId: string
  label: string
}
const updates = jobUpdates<BotProgress>()
export const observeBotProgress = updates.subscribe

/** 当前工具契约只有小字的逐行字数核对。只接受有派遣回执的任务，不透传工具参数和报告。 */
export function subtitleProgress(calls: ChatMessageToolCall[]) {
  const dispatched = new Set<string>()
  const retrieved = new Set<string>()
  let label: string | undefined
  for (const call of calls) {
    if (!call?.done || !call.arguments || !['fm_bot_dispatch', 'fm_bot_status', 'fm_bot_result', 'fm_bot_cancel'].includes(call.name)) continue
    let data
    try { data = JSON.parse(call.arguments) } catch { continue }
    const { state, taskId, error } = data ?? {}
    if (typeof taskId !== 'string' || !taskId.trim() || typeof state !== 'string' || !Object.hasOwn(labels, state) || state === 'retrieved') continue
    const failed = state === 'failed' && error === 'report_failed'
    if (!failed && (call.isError || error)) continue
    if (call.name === 'fm_bot_dispatch') dispatched.add(taskId)
    if (!dispatched.has(taskId)) continue
    if (call.name === 'fm_bot_result' && state === 'delivered') retrieved.add(taskId)
    label = retrieved.has(taskId) ? labels.retrieved : labels[state as keyof typeof labels]
  }
  return label
}

export function publishBotProgress(projectId: string, sessionId: string, live: { requestId: string; toolCalls: ChatMessageToolCall[] }) {
  const label = subtitleProgress(live.toolCalls)
  if (label) updates.publish({ projectId, sessionId, requestId: live.requestId, label })
}
