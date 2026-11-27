/** 临时工作副本与私有技能文件不是用户可打开的产物链接；只保留其可读标签。 */
export function isInternalAssistantLink(href: string | undefined): boolean {
  if (!href) return false
  let decoded = href
  try { decoded = decodeURIComponent(href) } catch { /* 损坏的转义仍按原文检测 */ }
  if (/^https?:\/\/(?!localhost(?::|\/)|127\.0\.0\.1(?::|\/))/i.test(decoded)) return false
  return /(?:^|\/)(?:\.fengmotion\/skills|fengmotion-scene-edit-[^/]+|fm-source-frame-[^/]+)(?:\/|$)/i.test(decoded)
}
