/**
 * 可恢复的请求身份（不丢回执、不重复 UUID、同一身份不换内容）。
 *
 * 一次「开始 / 重试 / 重做」就是一个固定 UUID，连同**完整请求体快照**一起写进 sessionStorage：
 * - 重试 / 刷新接回时用保存下来的 payload（含 expectedRevision、引擎选择、本轮原话）原样重发，
 *   绝不因为重新读一次状态就换了内容——后端按「同一 requestId 同一内容」才回执；
 * - 双击 / 连点：同步取用同一个身份，`inFlight` 里已有就直接复用 promise；
 * - 收到**服务回执**（成功返回、或 409 明确拒绝）才移除记录；超时 / 断网 / 5xx 一律**保留**，
 *   在记录还在时不得新建第二个身份；
 * - 按 scope（项目 + 工作流 + 接入说明版本）隔离即可；切项目**不删除**记录，
 *   只是界面按 epoch 丢弃旧响应，所以未确认的请求在切回来之后仍能接回。
 *
 * key 的构成：项目 + 工作流 + 接入说明版本 + 步骤 + 动作。key 相同则身份必须相同。
 */

import type { AgentReference } from '@/api/studioApi'

export interface SourceRunSnapshot {
  harness?: string
  model?: string
  reasoningEffort?: string
}

export interface SourceRequestRecord {
  requestId: string
  projectId: string
  workflowId: string
  integrationRevision: number
  stepId: string
  action: 'run' | 'confirm' | 'skip'
  /** 发起时用户这一轮的原话（run / skip 才有；confirm 为 ''） */
  instruction: string
  /** 发起那一刻读到的台账 revision（后端按它做乐观锁） */
  expectedRevision: number
  /** 发起那一刻的引擎选择；重发必须原样带上，不能重新读成新值 */
  engine: SourceRunSnapshot
  /** 发起那一刻附带的上传素材或引用；重发必须原样带上 */
  references?: AgentReference[]
  /**
   * 只有 confirm 记录才有：确认成功后要接着开的下一步。
   * 连点 / 丢确认回执后重发时，下一步也按这份 payload 原样发，不再重新读状态、不换身份。
   */
  next?: { stepId: string; instruction: string; requestId: string; expectedRevision: number; engine: SourceRunSnapshot }
  createdAt: string
}

export interface SourceRequestScope {
  projectId: string
  workflowId: string
  integrationRevision: number
  stepId: string
  action: 'run' | 'confirm' | 'skip'
}

const NS = 'fengmotion:source-skill-request:v1'
const keyOf = (scope: SourceRequestScope) =>
  [scope.projectId, scope.workflowId, scope.integrationRevision, scope.stepId, scope.action].join('|')

function storage(): Storage | null {
  try {
    /* 直接读浏览器原生存储。不用 `window.sessionStorage`：一旦页面里有人给它套了一层包装
       （比如测试夹具），读到的就是壳而不是真存储在用的引用，写进去也查不到 */
    return globalThis.sessionStorage ?? null
  } catch {
    return null
  }
}

/** crypto.randomUUID 在非安全上下文可能缺失：退回 getRandomValues，仍保持标准 UUID v4 形状。 */
export function newRequestId(): string {
  const c = globalThis.crypto
  if (c?.randomUUID) return c.randomUUID()
  const bytes = new Uint8Array(16)
  if (c?.getRandomValues) c.getRandomValues(bytes)
  else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256)
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

export function readSourceRequest(scope: SourceRequestScope): SourceRequestRecord | null {
  try {
    const raw = storage()?.getItem(NS)
    if (!raw) return null
    const all = JSON.parse(raw) as Record<string, SourceRequestRecord>
    const record = all[keyOf(scope)]
    return record && record.requestId ? record : null
  } catch {
    return null
  }
}

/** 该 scope 下是否已有尚未确认的请求：有就不要新建身份（说明结果未知或还在跑）。 */
export function hasPendingSourceRequest(scope: SourceRequestScope): boolean {
  return readSourceRequest(scope) !== null
}

export function writeSourceRequest(record: SourceRequestRecord): void {
  try {
    const s = storage()
    if (!s) return
    const raw = s.getItem(NS)
    const all = raw ? (JSON.parse(raw) as Record<string, SourceRequestRecord>) : {}
    all[keyOf(record)] = record
    s.setItem(NS, JSON.stringify(all))
  } catch { /* 存不下只影响刷新后接回，不阻塞本次运行 */ }
}

export function discardSourceRequest(scope: SourceRequestScope): void {
  try {
    const s = storage()
    const raw = s?.getItem(NS)
    if (!s || !raw) return
    const all = JSON.parse(raw) as Record<string, SourceRequestRecord>
    delete all[keyOf(scope)]
    /* 全空就移除键本身：残留的 `{}` 在非浏览器环境（测试桩）里和「没有记录」看起来一样 */
    if (Object.keys(all).length === 0) s.removeItem(NS)
    else s.setItem(NS, JSON.stringify(all))
  } catch { /* ignore */ }
}

/**
 * 已废弃：切项目**不再**删除请求身份。
 *
 * 以前在这里按项目清理，会把「结果未知、尚未确认」的运行身份一起丢掉，
 * 用户切回来时只能新建 UUID，等于同一轮可能重跑。现在按 scope 隔离即可：
 * 读取本身带 projectId / workflowId，别的项目拿不到这条记录，旧响应由调用方 epoch 丢弃。
 */
export function discardProjectRequests(_projectId?: string): void {
  void _projectId
}

const inFlight = new Map<string, Promise<unknown>>()

/**
 * 同一份身份只允许一个在途请求：连点时第二次拿到的是第一个的 promise，不会产生第二个 UUID。
 */
export function shareInFlight<T>(requestId: string, run: () => Promise<T>, key?: string): Promise<T> {
  const id = key ? `${key}::${requestId}` : requestId
  const existing = inFlight.get(id) as Promise<T> | undefined
  if (existing) return existing
  const promise = run().finally(() => { inFlight.delete(id) })
  inFlight.set(id, promise)
  return promise
}

export function hasInFlight(requestId: string, key?: string): boolean {
  return inFlight.has(key ? `${key}::${requestId}` : requestId)
}

/** 只给测试清理用；生产不要在界面里调用。 */
export function __resetSourceRequests(): void {
  inFlight.clear()
  try { storage()?.removeItem(NS) } catch { /* ignore */ }
}

/** 这些状态说明请求肯定没被受理，可以丢弃身份；其它（超时、断网、5xx）一律保留以便接回。 */
export function isDefiniteRejection(error: unknown): boolean {
  const e = error as { httpStatus?: number; code?: string; status?: number }
  const status = e?.httpStatus ?? e?.status
  return status === 400 || status === 404 || status === 409 || status === 422
}
