/**
 * 步骤成果的安全呈现：只有图片 / 视频 / 音频 / 纯文本可以「在页面里看」，
 * 其余（HTML、SVG、脚本、未知扩展）一律走**下载**，而且下载也走 Blob：
 * 先把内容取成 Blob 再触发保存，浏览器不会因为 `target=_blank` 导航去执行不可信 HTML。
 */

export type ArtifactViewKind = 'image' | 'video' | 'audio' | 'text' | 'file'

const GROUPS = {
  image: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif'],
  video: ['mp4', 'webm', 'mov', 'm4v'],
  audio: ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac'],
  text: ['md', 'markdown', 'txt', 'json', 'csv', 'css', 'py', 'log', 'yaml', 'yml'],
  /** 明确排除：这些绝不在页面里直接打开 */
  unsafe: ['html', 'htm', 'xhtml', 'svg', 'xml', 'js', 'jsx', 'mjs', 'php', 'pdf', 'ts', 'tsx'],
}

export function artifactViewKind(path: string): ArtifactViewKind {
  const ext = (path.split('.').pop() ?? '').toLowerCase()
  if (GROUPS.image.includes(ext)) return 'image'
  if (GROUPS.video.includes(ext)) return 'video'
  if (GROUPS.audio.includes(ext)) return 'audio'
  if (GROUPS.unsafe.includes(ext)) return 'file'
  if (GROUPS.text.includes(ext)) return 'text'
  return 'file'
}

/** 文本预览上限：超过就只给下载，避免把整片素材当文本渲染。 */
export const TEXT_PREVIEW_LIMIT = 200_000

function triggerDownload(blob: Blob, name: string) {
  const objectUrl = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = objectUrl
  anchor.download = name
  anchor.rel = 'noopener'
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000)
}

/**
 * 下载一个成果：始终先取 Blob 再保存。
 * HTML / SVG 等不可信内容因此只会被保存成文件，不会被浏览器当成页面执行。
 */
export async function downloadArtifactSafely(url: string, name: string): Promise<void> {
  const response = await fetch(url, { cache: 'no-store' })
  if (!response.ok) throw new Error(`文件读不到（HTTP ${response.status}）`)
  triggerDownload(await response.blob(), name)
}

/** 纯文本预览：只读字符串，按纯文本渲染（调用方用 <pre>，不拼 HTML）。 */
export async function readArtifactText(url: string): Promise<{ text: string; truncated: boolean }> {
  const response = await fetch(url, { cache: 'no-store' })
  if (!response.ok) throw new Error(`文件读不到（HTTP ${response.status}）`)
  const blob = await response.blob()
  const text = await blob.slice(0, TEXT_PREVIEW_LIMIT).text()
  return { text, truncated: blob.size > TEXT_PREVIEW_LIMIT }
}
