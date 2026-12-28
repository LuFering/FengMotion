import { parseRepository } from '@/features/workflow/components/import/importDisplay'
import type { IslandTarget } from './islandActivity'

/** 只接收完整的仓库地址，不能把正文里的路径或任意网页当作技能。 */
export function openIslandRepository(input: string, open?: (target: IslandTarget) => void) {
  const repository = input.trim()
  if (!open || !repository.startsWith('https://github.com/') || /[\s?#\\]/.test(repository)) return false
  const parsed = parseRepository(repository)
  if (!parsed?.repo || repository.split('/').some(part => part === '.' || part === '..')) return false
  open({ projectId: null, destination: 'methods', repository })
  return true
}

// 应用内素材、画布节点等也会附带 text/plain，保持自定义 MIME 拖放的归属。
export function textTransfer(transfer: DataTransfer) {
  return transfer.types.some(type => type === 'text/plain' || type === 'text/uri-list')
    && transfer.types.every(type => ['text/plain', 'text/html', 'text/uri-list'].includes(type))
}

export function transferText(transfer: DataTransfer) {
  const uri = transfer.getData('text/uri-list').split(/\r?\n/).filter(line => line && !line.startsWith('#'))
  return (uri.length === 1 ? uri[0] : transfer.getData('text/plain')).trim()
}

export function fileKind(file: Pick<File, 'name' | 'type'>) {
  if (/\.(srt|vtt)$/i.test(file.name)) return 'subtitle'
  if (/^(image|video|audio)\//.test(file.type) || /\.(png|jpe?g|webp|gif|mp4|mov|webm|mp3|wav|m4a|flac|ogg|aac)$/i.test(file.name)) return 'media'
  return 'unsupported'
}

/** 小字的文字断句模板只接收正文。时间码、序号、VTT 样式及注释不属于台词。 */
export function subtitleText(source: string) {
  const cues: string[] = []
  for (const block of source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split(/\n[ \t]*\n+/)) {
    const lines = block.trim().split('\n')
    if (/^(NOTE|STYLE|REGION)(\s|$)/.test(lines[0])) continue
    const time = lines.findIndex(line => /^\s*(?:\d+:)?\d{2}:\d{2}[.,]\d{3}\s+-->\s+(?:\d+:)?\d{2}:\d{2}[.,]\d{3}/.test(line))
    if (time < 0) continue
    const text = lines.slice(time + 1).join('\n').replace(/<[^>\n]+>/g, '').trim()
    if (text) cues.push(text)
  }
  return cues.join('\n')
}
