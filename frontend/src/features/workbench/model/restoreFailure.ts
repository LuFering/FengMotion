/**
 * 「回到上一版」/ 版本面板恢复失败的归类与兜底文案（纯函数，便于单测）。
 *
 * <p>为什么要分开：界面对这几种的处理完全不同 ——
 * 「有别的修改抢先了」应该让用户刷新后重试；「就是当前版本」根本不该报错，
 * 是用户点错了；「没有快照」则是这个项目从没留下历史。</p>
 *
 * <p>为什么要兜底：服务端错误体为空（或 5xx 只回状态码）时，`ApiError.message`
 * 是空串，界面会只剩「没能恢复：」半句话。这里保证 message 永远是一句可读的话；
 * 服务端给了 message 时仍原样使用（契约规定它面向用户）。</p>
 */
export type RestoreFailure =
  /** 看到的版本已过期，期间有别的修改提交了 */
  | { reason: 'conflict'; message: string }
  /** 目标就是当前版本，无需回退 */
  | { reason: 'noop'; message: string }
  /** 快照数据损坏，不能用来覆盖当前场景 */
  | { reason: 'corrupt'; message: string }
  /** 后端连不上 */
  | { reason: 'unreachable'; message: string }
  /** 其它拒绝 */
  | { reason: 'rejected'; message: string }

/** 与 api/errors.ts 的 network_error 本地文案保持一致 */
export const RESTORE_UNREACHABLE_MESSAGE = '连不上本地服务，请确认后端已启动且地址正确。'
export const RESTORE_CONFLICT_MESSAGE = '场景已被其他修改更新，请刷新后重试'

/**
 * 给某一类失败补一句兜底文案（服务端没给 message 时使用）。
 *
 * @param reason 归类结果
 * @param status HTTP 状态；null 表示请求没到服务端
 */
export function restoreFallbackMessage(reason: RestoreFailure['reason'], status: number | null): string {
  switch (reason) {
    case 'unreachable': return RESTORE_UNREACHABLE_MESSAGE
    case 'conflict': return RESTORE_CONFLICT_MESSAGE
    case 'noop': return '目标就是当前版本，无需恢复'
    case 'corrupt': return '该版本的工程快照已损坏，不能用来恢复'
    case 'rejected':
      if (status !== null && status >= 500) return `服务端处理失败（HTTP ${status}），请稍后重试`
      return status !== null ? `服务端拒绝了这次恢复（HTTP ${status}）` : '恢复没有完成，请稍后重试'
  }
}

/**
 * 把回退异常归类，并保证 message 非空。
 *
 * <p>只看错误码与 HTTP 状态，不猜文案 —— 靠 message 关键词判断
 * 会在改文案时静默失效。</p>
 *
 * @param error 抛出的异常
 * @returns 归类结果
 */
export function describeRestoreFailure(error: unknown): RestoreFailure {
  const status = (error as { httpStatus?: number | null } | null)?.httpStatus ?? null
  const code = (error as { code?: string } | null)?.code ?? null
  const raw = error instanceof Error ? error.message : error == null ? '' : String(error)

  let reason: RestoreFailure['reason']
  if (status === null) reason = 'unreachable'
  else if (code === 'scene_version_conflict' || status === 409) reason = 'conflict'
  else if (code === 'noop_restore') reason = 'noop'
  else if (code === 'snapshot_corrupt') reason = 'corrupt'
  else reason = 'rejected'

  const message = raw.trim() || restoreFallbackMessage(reason, status)
  return { reason, message }
}
