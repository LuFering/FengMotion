/**
 * 控制台执行日志的制作任务与项目要求抽屉的数据整理（纯函数，便于单测）。
 *
 * <p>记录 = 创作任务（GET /projects/{pid}/creation-jobs）+ 出片任务（GET /projects/{pid}/render-jobs），
 * 按时间倒序，只陈述任务事实：状态、耗时、产出的版本号、失败原因。
 * 每条任务的标题取 corrections.md 里按 requestId 标记的用户原话 —— 不用发给 Agent 的包装提示。
 * 成片的播放、下载、恢复统一在「版本」页签，这里只给出跳转。
 * 网络读取在 hooks/rightpanel/useConsoleRecords.ts。</p>
 */
import { describeFailure, isRunningState, type FailureCopy } from '@/features/chat/model/creationTurn'
import type { ChatMessage } from '@/features/chat/hooks/useChat'
import { isPlainAskTurn, pendingQuestionOf } from '@/features/workbench/model/stageRecovery'
import type { StatusKey } from '@/shared/lib/status'

export interface CreationJobRow {
  requestId: string
  userMessageId?: string | null
  sessionId?: string | null
  state: string
  phase?: string | null
  result?: {
    version?: number | null
    reply?: string | null
    sketches?: readonly unknown[] | null
    agentMs?: number | null
    renderMs?: number | null
  } | null
  error?: string | null
  errorCode?: string | null
  draftKept?: boolean | null
  createdAt: string
  updatedAt?: string | null
}
export interface RenderJobRow {
  requestId: string
  state: string
  result?: { version?: number | null; renderMs?: number | null } | null
  error?: string | null
  errorCode?: string | null
  draftKept?: boolean | null
  createdAt: string
  /** 最近一次状态变化的时间；任务结束时即结束时间 */
  updatedAt?: string | null
}
export interface CorrectionEntry { requestId: string | null; at: string; text: string }

export interface RecordItem {
  id: string
  /** 后端任务 requestId（停止按钮按 kind 调用取消接口时使用） */
  requestId: string
  kind: 'creation' | 'render'
  /** 后端原始任务状态（区分 failed / interrupted / cancelled 等） */
  rawState: string
  title: string
  status: { label: string; s: StatusKey }
  /** 这条任务产出的版本；没出片为 null */
  version: number | null
  /** 对应的对话用户消息 ID（用于失败或未出片记录一键定位回原对话轮次） */
  userMessageId: string | null
  /** 对应的会话 ID（用于跨会话任务点击「回原对话」时切回所属会话） */
  sessionId?: string | null
  /** 用户当时的原话（来自 corrections.md 或会话消息）；拿不到为 null，此时不提供重试 */
  prompt: string | null
  at: string
  /** 原始失败原因；其余状态为 null */
  detail: string | null
  /** 白话失败说明与工作稿保留提示（由 describeFailure 统一换算）；其余状态为 null */
  failure: FailureCopy | null
  /** 从创建到最近一次状态变化的耗时（兜底 result.agentMs / result.renderMs）；仍在进行或无可用计时时为 null */
  durationMs: number | null
}

/** 两个 ISO 时间之间的毫秒数；任一无法解析或结果为负时返回 null。 */
export function elapsedMs(start?: string | null, end?: string | null): number | null {
  if (!start || !end) return null
  const ms = Date.parse(end) - Date.parse(start)
  return Number.isFinite(ms) && ms >= 0 ? ms : null
}

/**
 * corrections.md → 每次纠正一条。块以 `## <ISO 时间>` 开头，内含
 * `<!-- fengmotion-request:<requestId>:<hash> -->`；同一块里可能有两处「用户原话：」
 * （第一处是发给 Agent 的整段包装，最后一处才是用户真正说的话），取最后一处。
 */
export function parseCorrections(md: string): CorrectionEntry[] {
  const out: CorrectionEntry[] = []
  const marker = '用户原话：'
  for (const block of md.split(/^## /m).slice(1)) {
    const nl = block.indexOf('\n')
    const head = (nl < 0 ? block : block.slice(0, nl)).trim()
    if (Number.isNaN(Date.parse(head))) continue
    const body = nl < 0 ? '' : block.slice(nl + 1)
    const id = /fengmotion-request:([0-9A-Za-z_-]+)/.exec(body)?.[1] ?? null
    const lastIdx = body.lastIndexOf(marker)
    if (lastIdx < 0) continue
    const rest = body.slice(lastIdx + marker.length)
    const stop = rest.search(/\r?\n(?:<!--\s*|(?:-\s+)?(?:影响范围|是否已落实(?:到\s*decisions)?|处理结果|关联决定)[:：]|#{1,6}\s)/)
    const text = (stop < 0 ? rest : rest.slice(0, stop)).replace(/\r\n/g, '\n').trim()
    if (text) out.push({ requestId: id, at: head, text })
  }
  return out
}

export function creationStatus(state: string): { label: string; s: StatusKey } {
  if (isRunningState(state)) return { label: '进行中', s: 'running' }
  switch (state) {
    case 'rendered': return { label: '已出片', s: 'done' }
    case 'edited': return { label: '已改工作稿', s: 'done' }
    case 'awaiting_info': return { label: '等待补充', s: 'waiting' }
    case 'cancelled': return { label: '已停止', s: 'idle' }
    case 'interrupted': return { label: '中断', s: 'failed' }
    case 'failed': return { label: '失败', s: 'failed' }
    default: return { label: state || '未知', s: 'idle' }
  }
}

function firstLine(text: string | null | undefined): string | null {
  const line = (text ?? '').split('\n').map((l) => l.replace(/[*#>`]/g, '').trim()).find(Boolean)
  if (!line) return null
  return line.length > 60 ? `${line.slice(0, 60)}…` : line
}

const versionOf = (r: { result?: { version?: number | null } | null }) =>
  typeof r.result?.version === 'number' ? r.result.version : null

function turnStatus(job: CreationJobRow, user?: ChatMessage, reply?: ChatMessage, followedUp = false): RecordItem['status'] {
  if (job.state !== 'awaiting_info') return creationStatus(job.state)
  if (job.result?.sketches?.length || reply?.render?.sketches?.length) return { label: '待选样图', s: 'waiting' }
  const question = (reply && pendingQuestionOf([reply], true)) ||
    pendingQuestionOf([{ id: job.requestId, role: 'ai', text: job.result?.reply ?? '' }], true)
  if (user && isPlainAskTurn([user], Boolean(question), false) && (job.result?.reply?.trim() || reply?.text.trim())) {
    return { label: '已答复', s: 'done' }
  }
  // 同一会话已有后续消息时，历史提问不再提示还要补充。任务原始状态保留。
  if (question && followedUp) return { label: '已提问', s: 'done' }
  return creationStatus(job.state)
}

function durationOf(row: CreationJobRow | RenderJobRow): number | null {
  if (isRunningState(row.state)) return null
  const byTimestamps = elapsedMs(row.createdAt, row.updatedAt)
  if (byTimestamps !== null) return byTimestamps
  const result = row.result
  if (!result) return null
  const agentMs = 'agentMs' in result && typeof result.agentMs === 'number' && Number.isFinite(result.agentMs) && result.agentMs > 0
    ? result.agentMs
    : 0
  const renderMs = typeof result.renderMs === 'number' && Number.isFinite(result.renderMs) && result.renderMs > 0
    ? result.renderMs
    : 0
  const total = agentMs + renderMs
  return total > 0 ? total : null
}

export function buildRecords(
  creation: CreationJobRow[], renders: RenderJobRow[], corrections: CorrectionEntry[],
  messages?: readonly ChatMessage[],
  activeSessionId?: string | null,
): RecordItem[] {
  const users = new Map(messages?.filter(m => m.role === 'user').map(m => [m.id, m]))
  const replies = new Map(messages?.filter(m => m.role === 'ai' && m.taskId).map(m => [m.taskId, m]))
  // messages 是当前会话的有序消息。只使用能定位到原提问的记录，跨会话或历史未加载时不推测。
  const followedUp = new Set<string>()
  const laterUsers = new Set<string>()
  for (let i = (messages?.length ?? 0) - 1; messages && i >= 0; i--) {
    const message = messages[i]
    const sid = message.sessionId || activeSessionId || ''
    if (message.role === 'user') laterUsers.add(sid)
    else if (message.role === 'ai' && message.taskId && laterUsers.has(sid)) followedUp.add(message.taskId)
  }
  const said = new Map(corrections.filter((c) => c.requestId).map((c) => [c.requestId as string, c.text]))
  const items: RecordItem[] = []
  const push = (
    kind: RecordItem['kind'],
    row: CreationJobRow | RenderJobRow,
    title: string,
    userMessageId: string | null = null,
    status = creationStatus(row.state),
    prompt: string | null = null,
    sessionId: string | null = null,
  ) => {
    const version = row.state === 'rendered' ? versionOf(row) : null
    const failed = row.state === 'failed' || row.state === 'interrupted'
    const rawDetail = failed ? row.error || null : null
    const failure = failed
      ? describeFailure(
          row.error || (row.state === 'interrupted' ? '后台重启，这一轮中断了' : ''),
          row.errorCode ?? (row.state === 'interrupted' ? 'shutdown' : undefined),
          row.draftKept === true,
        )
      : null
    items.push({
      id: `${kind}:${row.requestId}`,
      requestId: row.requestId,
      kind,
      rawState: row.state,
      title,
      status,
      version,
      userMessageId,
      sessionId,
      prompt,
      durationMs: durationOf(row),
      at: row.createdAt,
      /* 「已停止」不挂原因：后端那句「已写入的工程更改仍保留」会被读成出了问题 */
      detail: rawDetail,
      failure,
    })
  }
  const activeSid = activeSessionId?.trim() || null
  for (const job of creation) {
    const id = job.userMessageId?.trim() || null
    const jobSid = job.sessionId?.trim() || null
    const match = id ? users.get(id) : undefined
    /* 修复跨会话判定：messages 仅含当前会话消息，以 activeSessionId 为准判断是否属于其他会话；
       跨会话任务仍保留 userMessageId 与 sessionId，由「回原对话」透传 sessionId 切换会话并定位。 */
    const otherSession = activeSid
      ? Boolean(jobSid && jobSid !== activeSid)
      : Boolean(match && jobSid && match.sessionId && match.sessionId !== jobSid)
    const user = match && !otherSession ? match : undefined
    const reply = user && replies.get(user.id)
    const saidText = said.get(job.requestId) || user?.text.trim() || ''
    const title = saidText || firstLine(job.result?.reply) || '一轮修改'
    push('creation', job, title, id, turnStatus(job, user, reply, Boolean(user && followedUp.has(user.id))), saidText || null, jobSid ?? user?.sessionId ?? null)
  }
  for (const r of renders) push('render', r, '出片', null)
  return items.sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0))
}

/** 任务耗时：1.8s / 2:32；没有结束时间时返回空串 */
export function recordDuration(ms: number | null): string {
  if (ms === null) return ''
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`
  const total = Math.round(ms / 1000)
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

/** 11/26 14:07 */
export function recordTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}
