/**
 * Bot 页的展示辅助：头像图标、时间与状态文案。只做格式化，不碰数据层。
 */
import type { Receipt } from '../agents/registry'
import { parseFormAnswers } from '@/features/chat/model/questionForm'
import { SemIcons } from '@/shared/icons/UiIcon'
import { fmtDay, statusOf, type StatusKey } from '@/shared/lib/status'
import { resolveHarnessBrand, type Harness } from '@/features/harness/model/harnesses'
import type { BotIconKey, BotRun, BotRunState, BotTaskState } from '../model/types'

/** 头像图标：键与 SemIcons 同名，按顺序给资料卡的图标选择用。 */
export const BOT_ICONS: { key: BotIconKey; label: string }[] = [
  { key: 'fileText', label: '文稿' },
  { key: 'text', label: '文字' },
  { key: 'bot', label: '机器人' },
  { key: 'scan', label: '识别' },
  { key: 'terminal', label: '终端' },
]

export const botIcon = (key: BotIconKey) => SemIcons[key] ?? SemIcons.bot

/** 6 组色标的读法（色标单选的 aria-label）。 */
export const TONE_LABELS = ['蓝', '绿', '橙', '紫', '红', '青']

export const OUTPUT_LABEL = { ask: '只回答，不改工程', draft: '直接改工作稿' } as const

/** 单次运行状态 → 圆点语义键与全称。 */
export function runStateView(state: BotRunState): { s: StatusKey; label: string } {
  switch (state) {
    case 'submitting': return { s: 'running', label: '正在发送' }
    case 'running': return { s: 'running', label: '正在处理' }
    case 'completed': return { s: 'done', label: '已完成' }
    case 'awaiting_info': return { s: 'waiting', label: '需要你补充信息' }
    case 'failed': return { s: 'failed', label: '没有完成' }
    case 'cancelled': return { s: 'idle', label: '已停止' }
    default: return { s: 'waiting', label: '状态未知' }
  }
}

export const isActiveRun = (run: BotRun | null | undefined) =>
  !!run && (run.state === 'submitting' || run.state === 'running')

/** 计时读数 mm:ss */
export function fmtTimer(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000))
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

/** 用时：18s / 2 分 05 秒；没有结束时间返回空串。 */
export function fmtElapsed(startIso: string, endIso: string | null) {
  if (!endIso) return ''
  const ms = Date.parse(endIso) - Date.parse(startIso)
  if (!Number.isFinite(ms) || ms < 0) return ''
  const sec = Math.round(ms / 1000)
  if (sec < 60) return `${sec}s`
  return `${Math.floor(sec / 60)} 分 ${String(sec % 60).padStart(2, '0')} 秒`
}

export function fmtHm(iso: string) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** 今天 14:20 / 9月3日 08:05 */
export function fmtStamp(iso: string) {
  const hm = fmtHm(iso)
  return hm ? `${fmtDay(iso)} ${hm}` : ''
}

/** 联系人栏右侧的时间：今天显示时刻，其余显示日期。 */
export function fmtListTime(iso: string) {
  const day = fmtDay(iso)
  return day === '今天' ? fmtHm(iso) : day
}

/** 本地展示元数据（名称/品牌图标；未知品牌使用中性图标，不回落 DeepSeek）。 */
export function harnessMeta(id: string | null | undefined, fallbackName?: string | null): Harness | null {
  if (!id) return null
  return resolveHarnessBrand(id, fallbackName)
}

/** 分镜卡显示纯文字。只去掉成对的 Markdown 粗体标记，保留正文中的乘号和未闭合星号。 */
export function shotPreviewText(text: string) {
  return text.replace(/[*][*]([^*\n]+)[*][*]/g, '$1')
}

/** 记录里展示选中的内容，服务端会话保留原始表单消息。 */
export function requirementText(text: string) {
  const answers = parseFormAnswers(text)
  return answers ? answers.filter((a) => !a.skipped).map((a) => a.value).join(' · ') || '跳过提问' : text
}

/** Markdown 正文的首行纯文字摘要（联系人栏用）。 */
export function plainFirstLine(text: string | null | undefined) {
  if (!text) return ''
  for (const raw of requirementText(text).split('\n')) {
    const line = raw.replace(/^[#>*\-\s|]+/, '').replace(/[*_`|]/g, ' ').replace(/\s+/g, ' ').trim()
    if (line && !/^:?-{2,}/.test(line)) return line
  }
  return ''
}

/** 开场白的第一句（角色卡用）。 */
export function firstSentence(text: string) {
  const m = text.match(/^[^。！？!?]*[。！？!?]?/)
  return (m?.[0] || text).trim()
}

/** 任务状态 → 圆点语义键与短标签（任务栏），一律圆点加文字。 */
export const TASK_STATE_VIEW: Record<BotTaskState, { s: StatusKey; label: string }> = {
  idle: { s: 'idle', label: '待开始' },
  running: { s: 'running', label: '进行中' },
  review: { s: 'waiting', label: '待采用' },
  adopted: { s: 'done', label: '已采用' },
  attention: { s: 'failed', label: '需处理' },
}

/** 工作区头部的一句话任务状态。 */
export function taskSentence(task: BotTaskState, adoptedAt: string | null, opts: { updating?: boolean; awaiting?: boolean } = {}) {
  switch (task) {
    case 'idle': return '这个项目里还没开始'
    case 'running': return '正在处理'
    case 'review': return opts.updating ? '有新稿，可追加到项目方案' : '有结果还没采用'
    case 'adopted': return adoptedAt ? `已写入项目方案 · ${fmtStamp(adoptedAt)}` : '已写入项目方案'
    default: return opts.awaiting ? '等你补充信息' : '上一轮需要处理'
  }
}

export const outcome = { success: '已完成', failed: '未完成', rejected: '未执行', undone: '已撤销' } as const
export const receiptState = (item: Receipt) =>
  statusOf(item.outcome === 'success' ? 'done' : item.outcome === 'failed' ? 'failed' : 'idle').s
