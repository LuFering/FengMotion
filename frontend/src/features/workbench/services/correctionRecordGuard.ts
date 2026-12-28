/**
 * 框选 / 时间段修改的「审阅记录只记一次」守卫（调用侧去重）。
 *
 * <p>为什么需要：定向修改在任务结束后才把意见记进审阅文档（review.addCorrection），
 * 且失败也要记，让用户看得到这条意见确实提过。但失败后重发会换一个新的 requestId，
 * 原先每次都追加一条，审阅文档里就出现两条一模一样的补充，随 creativeBrief
 * 进入后续提交，agent 会看到重复要求。</p>
 *
 * <p>规则：同一项目、同一基准版本、同一条意见文字视为同一请求。
 * 失败时记一次并留下标记，之后重发（无论再失败还是成功）都不再追加；
 * 成功后清掉标记，此后再提交同一句话按新请求正常记录。
 * 审阅记录只有 id / text / createdAt，文字相同的两条本来就无法区分，所以按文字判定。</p>
 *
 * <p>标记放 sessionStorage（与 fm-correction-attempt 同级），刷新页面后重发也不会重复；
 * 存储不可用时退回本页内存。</p>
 */

const memory = new Map<string, string>()
const storeKey = (projectId: string) => `fm-correction-recorded:${projectId}`

function readMark(projectId: string): string | null {
  /* 存储可用时只认存储：存储里没有就是没有，不能退回内存里可能已过期的标记
     （存储被清空后，内存残留会把一条新意见误判成「已记过」而漏记）。 */
  try {
    return sessionStorage.getItem(storeKey(projectId))
  } catch {
    return memory.get(projectId) ?? null
  }
}

function writeMark(projectId: string, key: string | null) {
  if (key === null) memory.delete(projectId)
  else memory.set(projectId, key)
  try {
    if (key === null) sessionStorage.removeItem(storeKey(projectId))
    else sessionStorage.setItem(storeKey(projectId), key)
  } catch { /* 内存里已有，本页内仍能去重 */ }
}

/** 同一请求的判定键：基准版本 + 去掉首尾空白的意见文字。 */
export function correctionRecordKey(baseVersion: number | null | undefined, text: string): string {
  return JSON.stringify([baseVersion ?? null, text.trim()])
}

/**
 * 定向修改结束后调用：决定这次要不要把意见记进审阅文档。
 *
 * @param failed 本次任务是否失败
 * @param add    真正的记录动作（review.addCorrection）
 * @returns 本次是否追加了记录
 */
export function noteTargetedCorrection(projectId: string, key: string, failed: boolean, add: () => void): boolean {
  const alreadyRecorded = readMark(projectId) === key
  if (!alreadyRecorded) add()
  writeMark(projectId, failed ? key : null)
  return !alreadyRecorded
}
