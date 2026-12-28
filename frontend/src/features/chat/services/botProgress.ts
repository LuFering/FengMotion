import type { ChatMessageToolCall } from '@/api/types/chat'
import { jobUpdates } from '@/shared/lib/jobUpdates'

const check = {
  queued: '核对排队中', running: '核对字幕字数', cancelling: '正在停止核对', cancelled: '已停止核对',
  delivered: '报告已就绪', retrieved: '已取回报告', failed: '核对失败',
}
const labels = {
  queued: '委托排队中', running: '正在执行委托', cancelling: '正在停止委托', cancelled: '已停止委托',
  delivered: '待应用', retrieved: '已取回结果', failed: '委托失败', awaiting_info: '等你确认',
  applied: '已采用', reviewed: '已交付建议', unchanged: '已检查', interrupted: '委托中断',
}
export const isSubtitleRunning = (label: string) => label === check.running

interface Receipt { taskId: string; botId?: string; label: string; executing: boolean }
export interface BotProgress extends Receipt {
  projectId: string
  sessionId: string
  requestId: string
}
const updates = jobUpdates<BotProgress>()
export const observeBotProgress = updates.subscribe

/** 只接受本轮派单回执。旧字数工具仅返回 taskId 和 state，项目成员另有 botId 和 capability。 */
export function delegationProgress(calls: ChatMessageToolCall[]) {
  const dispatched = new Map<string, { botId?: string; legacy: boolean }>()
  const retrieved = new Set<string>()
  let latest: Receipt | undefined
  for (const call of calls) {
    if (!call?.done || !call.arguments || !['fm_bot_dispatch', 'fm_bot_status', 'fm_bot_result', 'fm_bot_cancel', 'fm_bot_apply'].includes(call.name)) continue
    let data
    try { data = JSON.parse(call.arguments) } catch { continue }
    const { state, taskId, error, botId, capability } = data ?? {}
    if (typeof taskId !== 'string' || !taskId.trim() || typeof state !== 'string' || !Object.hasOwn(labels, state) || state === 'retrieved') continue
    if ((call.isError || error) && !(state === 'failed' && error === 'report_failed')) continue
    if (call.name === 'fm_bot_dispatch') {
      const legacy = capability === 'subtitle.line_length.v1' || (!botId && !capability)
      dispatched.set(taskId, { legacy, botId: typeof botId === 'string' ? botId : legacy ? 'subtitle' : undefined })
    }
    const owner = dispatched.get(taskId)
    if (!owner || (botId && owner.botId !== botId)) continue
    if (call.name === 'fm_bot_result' && state === 'delivered') retrieved.add(taskId)
    const key = retrieved.has(taskId) && state === 'delivered' ? 'retrieved' : state as keyof typeof labels
    const label = owner.legacy && Object.hasOwn(check, key) ? check[key as keyof typeof check] : labels[key]
    latest = { taskId, botId: owner.botId, label, executing: key === 'running' }
  }
  return latest
}

export const subtitleProgress = (calls: ChatMessageToolCall[]) => delegationProgress(calls)?.label

export function publishBotProgress(projectId: string, sessionId: string, live: { requestId: string; toolCalls: ChatMessageToolCall[] }) {
  const receipt = delegationProgress(live.toolCalls)
  if (receipt) updates.publish({ projectId, sessionId, requestId: live.requestId, ...receipt })
}
