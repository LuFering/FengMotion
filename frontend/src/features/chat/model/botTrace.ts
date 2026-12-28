import type { ChatMessageToolCall } from '@/api/types/chat'

const abilities = new Map([
  ['subtitle.line_length.v1', { title: '小字 · 字幕检查', action: '委托小字检查字幕' }],
  ['subtitle.reflow.v1', { title: '小字 · 字幕语义断行', action: '委托小字调整字幕' }],
  ['asset.repair.v1', { title: '小帧 · 素材缺件修复', action: '委托小帧补回缺图' }],
  ['render.repair.v1', { title: '白白 · 试渲与入口修复', action: '委托白白核对渲染入口' }],
])
const states = new Map([
  ['queued', '排队中'], ['running', '执行中'], ['delivered', '已交付'], ['applied', '已应用到工作稿'],
  ['cancelling', '正在停止'], ['cancelled', '已停止'], ['failed', '执行失败'], ['interrupted', '已中断'],
  ['awaiting_info', '等你确认'], ['unchanged', '已检查 · 无改动'],
])

// 旧版本的字数报告只保存 taskId、state。工具原始参数不能作为界面文案。
export function botTrace(call: ChatMessageToolCall) {
  try {
    const data = JSON.parse(call.arguments ?? '')
    if (!data || typeof data !== 'object') return {}
    const capability = data.capability ?? (data.taskId ? 'subtitle.line_length.v1' : undefined)
    const ability = abilities.get(capability)
    const report = capability === 'subtitle.line_length.v1'
    return { ability, report, state: states.get(data.state), taskId: typeof data.taskId === 'string' ? data.taskId : undefined }
  } catch { return {} }
}

export function delegatedSummary(calls: ChatMessageToolCall[]) {
  const tasks = new Map<string, string>()
  for (const call of calls) {
    if (!call.name.startsWith('fm_bot_') || !call.done) continue
    const { taskId, ability, report, state } = botTrace(call)
    if (!taskId || !ability) continue
    if (!tasks.has(taskId) && (call.name !== 'fm_bot_dispatch' || call.isError)) continue
    if (call.isError && !state) continue
    tasks.set(taskId, ability.title + (!report && state ? ' · ' + state : ''))
  }
  const [first] = tasks.values()
  return tasks.size > 1 ? first + ' 等 ' + tasks.size + ' 项' : first
}
