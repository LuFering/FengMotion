/**
 * 桌面端更新纯逻辑与契约类型（不依赖 Electron 运行时，便于单测）。
 */

export type UpdatePhase =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'installing'
  | 'error'

export type UpdateChannel = 'auto' | 'manual-download' | 'external-only'
export type UpdateCheckSource = 'auto' | 'manual'

export interface UpdateReleaseInfo {
  version: string
  tagName: string
  name: string
  publishedAt: string | null
  notes: string
  releaseUrl: string
  assetName: string | null
  assetUrl: string | null
  assetSize: number | null
}

export interface UpdateProgress {
  percent: number
  transferred: number
  total: number
  bytesPerSecond: number
}

export interface UpdateSnapshot {
  phase: UpdatePhase
  source: UpdateCheckSource | null
  currentVersion: string
  channel: UpdateChannel
  channelReason: string | null
  autoCheckEnabled: boolean
  autoRestartOnDownloaded: boolean
  lastCheckedAt: string | null
  release: UpdateReleaseInfo | null
  progress: UpdateProgress | null
  downloadedFilePath: string | null
  error: string | null
}

export interface ChannelContext {
  packaged: boolean
  platform: NodeJS.Platform
  env: Record<string, string | undefined>
  macSigned?: boolean
}

export interface GitHubReleaseAsset {
  name?: unknown
  browser_download_url?: unknown
  size?: unknown
}

export interface GitHubReleasePayload {
  draft?: unknown
  prerelease?: unknown
  tag_name?: unknown
  name?: unknown
  published_at?: unknown
  body?: unknown
  html_url?: unknown
  assets?: unknown
}

export const GITHUB_REPO_OWNER = 'LuFering'
export const GITHUB_REPO_NAME = 'FengMotion'
export const GITHUB_RELEASES_URL = `https://github.com/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/releases`
export const GITHUB_LATEST_API_URL = `https://api.github.com/repos/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/releases/latest`

/** 去掉前导 v/V 与空白，保留标准 SemVer 主干及预发布段。 */
export function normalizeVersion(raw: string): string {
  return String(raw ?? '').trim().replace(/^v/i, '').split('+')[0] ?? ''
}

interface ParsedSemver {
  core: number[]
  pre: string[]
}

function parseSemver(raw: string): ParsedSemver | null {
  const clean = normalizeVersion(raw)
  const match = clean.match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/)
  if (!match) return null
  return {
    core: [Number(match[1]), Number(match[2]), Number(match[3])],
    pre: match[4] ? match[4].split('.') : [],
  }
}

/** SemVer 比较：a > b 返回 1，a < b 返回 -1，相等返回 0。 */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a)
  const pb = parseSemver(b)
  if (!pa || !pb) return normalizeVersion(a).localeCompare(normalizeVersion(b))
  for (let i = 0; i < 3; i += 1) {
    if (pa.core[i] !== pb.core[i]) return pa.core[i] > pb.core[i] ? 1 : -1
  }
  if (pa.pre.length === 0 && pb.pre.length === 0) return 0
  if (pa.pre.length === 0) return 1
  if (pb.pre.length === 0) return -1
  const len = Math.max(pa.pre.length, pb.pre.length)
  for (let i = 0; i < len; i += 1) {
    const x = pa.pre[i]
    const y = pb.pre[i]
    if (x === undefined) return -1
    if (y === undefined) return 1
    if (x === y) continue
    const xNum = /^\d+$/.test(x)
    const yNum = /^\d+$/.test(y)
    if (xNum && yNum) return Number(x) > Number(y) ? 1 : -1
    if (xNum !== yNum) return xNum ? -1 : 1
    return x > y ? 1 : -1
  }
  return 0
}

/** 根据系统、打包态与签名能力决定更新通道。 */
export function detectUpdateChannel(ctx: ChannelContext): {
  channel: UpdateChannel
  reason: string | null
} {
  if (!ctx.packaged) {
    return {
      channel: 'manual-download',
      reason: '当前为开发运行环境，可检查新版本与查看日志，下载安装包不会覆盖源码目录。',
    }
  }
  if (ctx.platform === 'win32') {
    if (ctx.env.PORTABLE_EXECUTABLE_FILE) {
      return {
        channel: 'manual-download',
        reason: '当前为 Windows 便携版，将直接下载新版便携程序，完成后打开所在目录替换即可。',
      }
    }
    return { channel: 'auto', reason: null }
  }
  if (ctx.platform === 'linux') {
    if (ctx.env.APPIMAGE) {
      return { channel: 'auto', reason: null }
    }
    return {
      channel: 'manual-download',
      reason: '当前非 AppImage 形态，将直接下载新版 AppImage 到下载目录，完成后可一键定位运行。',
    }
  }
  if (ctx.platform === 'darwin') {
    if (ctx.macSigned) {
      return { channel: 'auto', reason: null }
    }
    return {
      channel: 'manual-download',
      reason: '当前 macOS 版本未进行 Developer ID 签名，将直接下载新版 DMG 安装包，完成后自动打开以便拖入安装。',
    }
  }
  return {
    channel: 'external-only',
    reason: '当前系统暂不支持应用内自动更新，请前往 GitHub Releases 页面下载。',
  }
}

/** 按当前平台/架构/便携版标记匹配 Release 安装包资产。 */
export function selectReleaseAsset(
  assets: unknown,
  target: { platform: NodeJS.Platform; arch: string; isPortable: boolean },
): { name: string; url: string; size: number | null } | null {
  if (!Array.isArray(assets)) return null
  const valid = assets
    .filter((item): item is { name: string; browser_download_url: string; size?: unknown } => {
      if (!item || typeof item !== 'object') return false
      const a = item as GitHubReleaseAsset
      return (
        typeof a.name === 'string'
        && typeof a.browser_download_url === 'string'
        && /^https:\/\/github\.com\/LuFering\/FengMotion\/releases\/download\//.test(a.browser_download_url)
      )
    })
    .map(a => ({
      name: a.name,
      url: a.browser_download_url,
      size: typeof a.size === 'number' && Number.isFinite(a.size) ? a.size : null,
    }))

  const find = (re: RegExp) => valid.find(a => re.test(a.name)) ?? null
  if (target.platform === 'darwin') {
    if (target.arch === 'arm64') return find(/-mac-arm64\.dmg$/i) ?? find(/\.dmg$/i)
    if (target.arch === 'x64') return find(/-mac-x64\.dmg$/i) ?? find(/\.dmg$/i)
    return find(/\.dmg$/i)
  }
  if (target.platform === 'win32') {
    if (target.isPortable) return find(/-win-x64-portable\.exe$/i) ?? find(/portable.*\.exe$/i)
    return find(/-win-x64-setup\.exe$/i) ?? find(/setup\.exe$/i) ?? find(/\.exe$/i)
  }
  if (target.platform === 'linux') {
    return find(/-x86_64\.AppImage$/i) ?? find(/\.AppImage$/i)
  }
  return null
}

/** 校验 Release 链接必须指向本仓库官方域名。 */
export function isAllowedReleaseUrl(url: string): boolean {
  return typeof url === 'string' && /^https:\/\/github\.com\/LuFering\/FengMotion(?:\/|$)/.test(url)
}

/** 解析 GitHub Releases API latest 响应。draft 返回 null。 */
export function parseGitHubRelease(
  payload: unknown,
  target: { platform: NodeJS.Platform; arch: string; isPortable: boolean },
): UpdateReleaseInfo | null {
  if (!payload || typeof payload !== 'object') return null
  const raw = payload as GitHubReleasePayload
  if (raw.draft === true) return null
  const tagName = typeof raw.tag_name === 'string' ? raw.tag_name.trim() : ''
  const version = normalizeVersion(tagName)
  if (!version) return null
  const htmlUrl = typeof raw.html_url === 'string' && isAllowedReleaseUrl(raw.html_url)
    ? raw.html_url
    : `${GITHUB_RELEASES_URL}/tag/${encodeURIComponent(tagName)}`
  const asset = selectReleaseAsset(raw.assets, target)
  return {
    version,
    tagName,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : `FengMotion v${version}`,
    publishedAt: typeof raw.published_at === 'string' && raw.published_at.trim() ? raw.published_at : null,
    notes: typeof raw.body === 'string' ? raw.body.trim() : '',
    releaseUrl: htmlUrl,
    assetName: asset?.name ?? null,
    assetUrl: asset?.url ?? null,
    assetSize: asset?.size ?? null,
  }
}

/** 兼容旧版 onUpdateStatus 纯文本消息格式。 */
export function formatUpdateStatusText(snapshot: UpdateSnapshot): string {
  const ver = snapshot.release?.version
  switch (snapshot.phase) {
    case 'checking':
      return '正在检查更新…'
    case 'up-to-date':
      return `当前已是最新版本 v${snapshot.currentVersion}`
    case 'available':
      return ver ? `发现新版本 ${ver}，可在设置或灵动岛查看更新详情` : '发现新版本'
    case 'downloading': {
      const pct = snapshot.progress ? Math.max(0, Math.min(100, Math.floor(snapshot.progress.percent))) : 0
      return `正在下载更新 ${pct}%`
    }
    case 'downloaded':
      return snapshot.channel === 'auto'
        ? `新版本 ${ver ?? ''} 已就绪，重启后生效`.trim()
        : `新版本 ${ver ?? ''} 安装包已下载`.trim()
    case 'installing':
      return '正在重启并安装更新…'
    case 'error':
      return snapshot.error ? `更新失败：${snapshot.error}` : '更新检查或下载失败'
    default:
      return ''
  }
}
