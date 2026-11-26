/**
 * 控制台「记录」页签与「创作要求」抽屉的数据整理（纯函数，便于单测）。
 *
 * <p>记录 = 创作任务（GET /projects/{pid}/creation-jobs）+ 出片任务（GET /projects/{pid}/render-jobs），
 * 按时间倒序；出了版本的那条再挂上该版本的审阅状态（GET /scene/versions/{v}/reviews）。
 * 每条任务的标题取 corrections.md 里按 requestId 标记的用户原话 —— 不用发给 Agent 的包装提示。
 * 网络读取在 hooks/rightpanel/useConsoleRecords.ts。</p>
 */
import { isRunningState } from '@/features/chat/model/creationTurn'
import type { StatusKey } from '@/shared/lib/status'

export interface CreationJobRow {
  requestId: string
  state: string
  phase?: string | null
  result?: { version?: number | null; reply?: string | null } | null
  error?: string | null
  createdAt: string
}
export interface RenderJobRow {
  requestId: string
  state: string
  result?: { version?: number | null } | null
  error?: string | null
  createdAt: string
}
export interface ReviewRow { version: number; state: string }
export interface CorrectionEntry { requestId: string | null; at: string; text: string }

export interface RecordItem {
  id: string
  kind: 'creation' | 'render'
  title: string
  status: { label: string; s: StatusKey }
  /** 这条任务产出的版本；没出片为 null */
  version: number | null
  /** 该版本的审阅状态（未审阅 / 已通过 / 已退回）；读不到为 null */
  review: string | null
  at: string
  /** 失败原因；其余状态为 null */
  detail: string | null
}

/**
 * corrections.md → 每次纠正一条。块以 `## <ISO 时间>` 开头，内含
 * `<!-- fengmotion-request:<requestId>:<hash> -->`；同一块里可能有两处「用户原话：」
 * （第一处是发给 Agent 的整段包装，最后一处才是用户真正说的话），取最后一处。
 */
export function parseCorrections(md: string): CorrectionEntry[] {
  const out: CorrectionEntry[] = []
  for (const block of md.split(/^## /m).slice(1)) {
    const nl = block.indexOf('\n')
    const head = (nl < 0 ? block : block.slice(0, nl)).trim()
    if (Number.isNaN(Date.parse(head))) continue
    const id = /fengmotion-request:([0-9A-Za-z_-]+)/.exec(block)?.[1] ?? null
    const said = [...block.matchAll(/用户原话：(.*)/g)]
    const text = (said.length ? said[said.length - 1][1] : '').trim()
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

export function reviewLabel(state: string | null | undefined): string | null {
  if (state === 'approved') return '已通过'
  if (state === 'rejected') return '已退回'
  if (state === 'unreviewed') return '未审阅'
  return null
}

function firstLine(text: string | null | undefined): string | null {
  const line = (text ?? '').split('\n').map((l) => l.replace(/[*#>`]/g, '').trim()).find(Boolean)
  if (!line) return null
  return line.length > 60 ? `${line.slice(0, 60)}…` : line
}

const versionOf = (r: { result?: { version?: number | null } | null }) =>
  typeof r.result?.version === 'number' ? r.result.version : null

/** 出过片的版本号（去重），用来逐个读审阅状态。 */
export function producedVersions(creation: CreationJobRow[], renders: RenderJobRow[]): number[] {
  const set = new Set<number>()
  for (const r of [...creation, ...renders]) {
    const v = versionOf(r)
    if (r.state === 'rendered' && v !== null) set.add(v)
  }
  return [...set].sort((a, b) => a - b)
}

export function buildRecords(creation: CreationJobRow[], renders: RenderJobRow[], corrections: CorrectionEntry[], reviews: ReviewRow[]): RecordItem[] {
  const said = new Map(corrections.filter((c) => c.requestId).map((c) => [c.requestId as string, c.text]))
  const reviewOf = new Map(reviews.map((r) => [r.version, reviewLabel(r.state)]))
  const items: RecordItem[] = []
  const push = (kind: RecordItem['kind'], row: CreationJobRow | RenderJobRow, title: string) => {
    const version = row.state === 'rendered' ? versionOf(row) : null
    items.push({
      id: `${kind}:${row.requestId}`,
      kind,
      title,
      status: creationStatus(row.state),
      version,
      review: version !== null ? reviewOf.get(version) ?? null : null,
      at: row.createdAt,
      /* 「已停止」不挂原因：后端那句「已写入的工程更改仍保留」会被读成出了问题 */
      detail: row.state === 'failed' || row.state === 'interrupted' ? row.error || null : null,
    })
  }
  for (const j of creation) push('creation', j, said.get(j.requestId) ?? firstLine(j.result?.reply) ?? '一轮修改')
  for (const r of renders) push('render', r, '出片')
  return items.sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0))
}

/** 11/26 14:07 */
export function recordTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}
