/**
 * 用户气泡正文的显示处理（R5 F4-3）。
 *
 * 旧版工作台发送时间段修改，会把范围拼进消息正文：`原话\n（00:01.039–00:02.113）`，
 * 同时引用标签写「时间段修改（00:01.039–00:02.113）」，气泡里就出现两遍。
 * 新消息正文只存原话；历史消息在显示时识别这种后缀并去掉 ——
 * **仅当**后缀括号里的范围与某条引用标签括号里的范围逐字相同，避免误删用户自己写的括号。
 * 只改显示，不改存储。
 */

const TRAILING_RANGE = /\n（([^（）\n]+)）\s*$/

/** 引用标签里的括号内容：「时间段修改（A–B）」→「A–B」；全角括号。 */
function bracketed(label: string | undefined): string | null {
  const m = /（([^（）]+)）\s*$/.exec(label ?? '')
  return m ? m[1] : null
}

export function stripEchoedRange(text: string, references: ReadonlyArray<{ label?: string }> | undefined): string {
  if (!text || !references?.length) return text
  const m = TRAILING_RANGE.exec(text)
  if (!m) return text
  const suffix = m[1]
  if (!references.some((r) => bracketed(r.label) === suffix)) return text
  const body = text.slice(0, m.index).trimEnd()
  return body || text
}
