/**
 * 校验源场景文件路径是否为安全的相对路径：
 * 拒绝空串、首尾空白、控制字符、前导 `/`、反斜杠 `\`、路径穿越 `..` 及任意 URL scheme（如 `http:`/`https:`/`javascript:`/`data:`）。
 */
export function isSafeRelativeSceneFile(file: string | undefined | null): boolean {
  if (typeof file !== 'string') return false
  const trimmed = file.trim()
  if (!trimmed || trimmed !== file) return false
  for (const character of trimmed) {
    const code = character.charCodeAt(0)
    if (code < 32 || code === 127) return false
  }
  if (trimmed.startsWith('/') || trimmed.includes('\\') || trimmed.includes('..')) return false
  if (/^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(trimmed)) return false
  let decoded: string
  try {
    decoded = decodeURIComponent(trimmed)
  } catch {
    return false
  }
  if (decoded.startsWith('/') || decoded.includes('\\') || decoded.includes('..')) return false
  if (/^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(decoded)) return false
  return true
}
