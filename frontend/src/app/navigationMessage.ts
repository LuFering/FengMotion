/**
 * 校验跨页导航 postMessage 发送源：
 * 仅允许当前窗口自身（isSelfSource）或严格同源（且非 `'null'` 沙箱源）发送 `fm-nav`，
 * 拒绝 `'null'` 源与一切跨源页面。
 */
export function isTrustedNavMessage(origin: string, windowOrigin: string, isSelfSource: boolean): boolean {
  if (isSelfSource) return true
  if (!origin || origin === 'null' || !windowOrigin || windowOrigin === 'null') return false
  return origin === windowOrigin
}
