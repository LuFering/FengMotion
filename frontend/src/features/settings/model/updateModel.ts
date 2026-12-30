/**
 * 桌面端更新视图模型：
 * - 安全解析 GitHub Release Markdown 更新日志（零 dangerouslySetInnerHTML）
 * - 把 UpdateSnapshot 映射为顶部灵动岛提醒信号
 * - 控制「自动检查不弹窗、手动检查才弹窗」策略
 */

import type { UpdateSnapshot } from '@/shared/lib/desktopBridge'
import type { IslandSignal } from '@/shared/lib/islandSignals'

export type ReleaseInline =
  | { type: 'text'; text: string }
  | { type: 'bold'; text: string }
  | { type: 'code'; text: string }
  | { type: 'link'; text: string; href: string }

export type ReleaseBlock =
  | { type: 'heading'; level: 2 | 3; inlines: ReleaseInline[] }
  | { type: 'list'; items: ReleaseInline[][] }
  | { type: 'paragraph'; inlines: ReleaseInline[] }

/** 仅允许 https:// 安全链接进入更新日志。 */
export function isSafeHttpsUrl(href: string): boolean {
  try {
    const parsed = new URL(href.trim())
    return parsed.protocol === 'https:'
  } catch {
    return false
  }
}

/** 解析行内加粗、行内代码与安全外链。 */
export function parseInlineMarkdown(line: string): ReleaseInline[] {
  const result: ReleaseInline[] = []
  const re = /`([^`]+)`|\*\*([^*]+)\*\*|\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/g
  let lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = re.exec(line)) !== null) {
    if (match.index > lastIndex) {
      result.push({ type: 'text', text: line.slice(lastIndex, match.index) })
    }
    if (match[1] !== undefined) {
      result.push({ type: 'code', text: match[1] })
    } else if (match[2] !== undefined) {
      result.push({ type: 'bold', text: match[2] })
    } else if (match[3] !== undefined && match[4] !== undefined && isSafeHttpsUrl(match[4])) {
      result.push({ type: 'link', text: match[3], href: match[4] })
    } else {
      result.push({ type: 'text', text: match[0] })
    }
    lastIndex = re.lastIndex
  }
  if (lastIndex < line.length) {
    result.push({ type: 'text', text: line.slice(lastIndex) })
  }
  return result
}

/** 将 GitHub Release body 解析为结构化渲染块（忽略 HTML 注释与危险标签）。 */
export function parseReleaseNotes(markdown: string): ReleaseBlock[] {
  const cleaned = (markdown || '')
    .replace(/\r\n/g, '\n')
    .replace(/<!--[\s\S]*?-->/g, '')
    .trim()
  if (!cleaned) return []

  const blocks: ReleaseBlock[] = []
  let listItems: ReleaseInline[][] = []
  let paraLines: string[] = []

  const flushList = () => {
    if (listItems.length) {
      blocks.push({ type: 'list', items: listItems })
      listItems = []
    }
  }
  const flushPara = () => {
    if (paraLines.length) {
      blocks.push({ type: 'paragraph', inlines: parseInlineMarkdown(paraLines.join(' ')) })
      paraLines = []
    }
  }

  for (const rawLine of cleaned.split('\n')) {
    const line = rawLine.trim()
    if (!line || /^---+$/.test(line)) {
      flushList()
      flushPara()
      continue
    }
    const heading = line.match(/^(#{1,4})\s+(.+)$/)
    if (heading) {
      flushList()
      flushPara()
      const level: 2 | 3 = heading[1].length <= 2 ? 2 : 3
      blocks.push({ type: 'heading', level, inlines: parseInlineMarkdown(heading[2].trim()) })
      continue
    }
    const item = line.match(/^[-*+]\s+(.+)$/)
    if (item) {
      flushPara()
      listItems.push(parseInlineMarkdown(item[1].trim()))
      continue
    }
    flushList()
    paraLines.push(line)
  }
  flushList()
  flushPara()
  return blocks
}

/** 自动检查永不直接弹出详情弹窗，仅手动检查发现新版时自动打开。 */
export function shouldAutoOpenUpdateModal(
  prev: UpdateSnapshot | null,
  next: UpdateSnapshot,
): boolean {
  if (next.source !== 'manual' || next.phase !== 'available') return false
  if (!prev) return true
  return prev.phase === 'checking' || prev.phase !== 'available' || prev.release?.version !== next.release?.version
}

/** 将结构化更新快照映射为顶部灵动岛提醒信号。 */
export function updateIslandSignal(snapshot: UpdateSnapshot): IslandSignal {
  const version = snapshot.release?.version ? `v${snapshot.release.version}` : ''
  const base = { id: 'update', source: 'system' as const, destination: 'update' as const }
  switch (snapshot.phase) {
    case 'available':
      return {
        ...base,
        status: 'waiting',
        stage: version ? `发现新版本 ${version}` : '发现新版本',
      }
    case 'downloading': {
      const pct = snapshot.progress ? Math.max(0, Math.min(100, Math.floor(snapshot.progress.percent))) : 0
      return {
        ...base,
        status: 'running',
        executing: true,
        progress: pct / 100,
        stage: version ? `正在下载 ${version} · ${pct}%` : `正在下载更新 ${pct}%`,
      }
    }
    case 'downloaded':
      return {
        ...base,
        status: 'waiting',
        stage: snapshot.channel === 'auto'
          ? (version ? `${version} 已就绪，点击重启` : '更新已就绪，点击重启')
          : (version ? `${version} 安装包已下载` : '安装包已下载'),
      }
    case 'installing':
      return {
        ...base,
        status: 'running',
        executing: true,
        stage: '正在重启并安装更新…',
      }
    case 'error':
      if (snapshot.source === 'manual' || snapshot.release) {
        return {
          ...base,
          status: 'failed',
          stage: '更新失败，点击查看详情',
        }
      }
      return { ...base, status: 'cancelled', stage: '' }
    default:
      return { ...base, status: 'cancelled', stage: '' }
  }
}

export function formatUpdateBytes(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes <= 0) return '—'
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export function formatUpdateSpeed(bytesPerSecond: number | null | undefined): string {
  if (bytesPerSecond == null || !Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return ''
  return `${formatUpdateBytes(bytesPerSecond)}/s`
}

export function formatReleaseDate(iso: string | null | undefined): string {
  if (!iso) return ''
  const ts = Date.parse(iso)
  if (!Number.isFinite(ts)) return ''
  const d = new Date(ts)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function updateSummaryText(snapshot: UpdateSnapshot | null, fallbackStatus: string | null, appVersion: string): string {
  if (!snapshot) return fallbackStatus || `当前运行桌面版 v${appVersion}`
  const ver = snapshot.release?.version ? `v${snapshot.release.version}` : ''
  switch (snapshot.phase) {
    case 'checking':
      return '正在检查 GitHub Releases 最新版本…'
    case 'up-to-date':
      return `当前已是最新版本 v${snapshot.currentVersion}`
    case 'available':
      return ver ? `发现新版本 ${ver}，可查看更新详情并安装` : '发现新版本'
    case 'downloading': {
      const pct = snapshot.progress ? Math.floor(snapshot.progress.percent) : 0
      return ver ? `正在下载 ${ver}（${pct}%）` : `正在下载更新（${pct}%）`
    }
    case 'downloaded':
      return snapshot.channel === 'auto'
        ? `新版本 ${ver} 已下载就绪，重启后生效`
        : `新版本 ${ver} 安装包已下载完成`
    case 'installing':
      return '正在安全停止后台服务并重启安装…'
    case 'error':
      return snapshot.error || '检查或下载更新失败'
    default:
      return fallbackStatus || `当前运行桌面版 v${snapshot.currentVersion}`
  }
}
