/**
 * AI 回复中的时间码解析与行内切分（纯函数，无 DOM / React 依赖）。
 *
 * 支持：
 * - 单点时间码：`00:03`、`0:05.4`、`1:25.5`、`01:02:03`、`1:02:03.25`
 * - 时间段范围：`00:00–00:03`、`0:04.2 - 0:08.5`、`00:03~00:06`、`00:10～00:15`
 * - 紧贴中文正文（无空格）：`在00:00–00:03片头`、`调整00:00–00:03与00:05.5处节奏`
 *
 * 严格规避：
 * - URL 与端口（`http://localhost:8090`、`https://...`、`127.0.0.1:8090`）
 * - 画幅比（`16:9`、`4:3`、`21:9`）
 * - 日期与非法时间（`2026-12-20`、`2026-12-20 14:30`、`00:75`、`99:99`、`01:65:00`）
 * - 嵌在字母/数字标识符内部（`foo01:23bar`、`v1.00:03`）
 */

export type TimecodeSegment =
  | { kind: 'text'; text: string }
  | { kind: 'timecode'; text: string; startSeconds: number; endSeconds?: number }

const MAX_HOURS = 99
const MAX_MINUTES_NO_HOURS = 99
const TIMECODE_EXACT_RE = /^(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.(\d{1,6}))?$/

/**
 * 解析单个时间码字符串为非负秒数；非法格式或越界值返回 null。
 *
 * - `MM:SS` / `MM:SS.d+`：秒必须 `< 60`，分钟 `0..99`
 * - `HH:MM:SS` / `HH:MM:SS.d+`：小时 `0..99`，分钟 `< 60`，秒 `< 60`
 */
export function parseTimecodeSeconds(raw: string): number | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const match = TIMECODE_EXACT_RE.exec(trimmed)
  if (!match) return null

  const first = Number(match[1])
  const second = Number(match[2])
  const third = match[3] !== undefined ? Number(match[3]) : null
  const frac = match[4]

  let wholeSeconds: number
  if (third !== null) {
    const hours = first
    const minutes = second
    const seconds = third
    if (hours > MAX_HOURS || minutes >= 60 || seconds >= 60) return null
    wholeSeconds = hours * 3600 + minutes * 60 + seconds
  } else {
    const minutes = first
    const seconds = second
    if (minutes > MAX_MINUTES_NO_HOURS || seconds >= 60) return null
    wholeSeconds = minutes * 60 + seconds
  }

  const total = frac !== undefined ? Number(`${wholeSeconds}.${frac}`) : wholeSeconds
  if (!Number.isFinite(total) || total < 0) return null
  return total
}

/** 识别 URL 区间，避免误把链接内的端口或查询参数里的数字切成时间码。 */
const URL_SPAN_RE = /(?:https?|wss?|ftp|file):\/\/[^\s<>()[\]'"`，。；、！？）】》]+/gi

/** 识别紧邻时间码之前的日期前缀（如 `2026-12-20 14:30`），避免把墙钟日期时间当成视频时间码。 */
const PRECEDING_DATE_RE = /(?:^|[^\d])\d{4}[-/]\d{1,2}[-/]\d{1,2}[T\s]+$/

/**
 * 行内时间码及可选范围正则：
 * - 前边界不能紧贴 ASCII 字母/数字/下划线/冒号/点/斜杠（允许中文、空格、括号、标点）
 * - 后边界不能紧贴 ASCII 字母/数字/下划线/冒号，也不能紧贴 `.数字`（保留英文句尾句号如 `at 00:03.`）
 * - 秒位强制 2 位数字（天然排除 `16:9`、`4:3`、`21:9` 等画幅比）
 */
const TC_ATOM = String.raw`\d{1,2}:\d{2}(?::\d{2})?(?:\.\d{1,6})?`
const INLINE_TIMECODE_RE = new RegExp(
  String.raw`(?<![A-Za-z0-9_:./])(${TC_ATOM})(?:(\s*[–—~～−-]\s*)(${TC_ATOM}))?(?![A-Za-z0-9_:]|\.\d)`,
  'g',
)

function findUrlSpans(text: string): Array<[number, number]> {
  if (!text.includes('://')) return []
  const spans: Array<[number, number]> = []
  URL_SPAN_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = URL_SPAN_RE.exec(text)) !== null) {
    spans.push([match.index, match.index + match[0].length])
  }
  return spans
}

function overlapsAny(start: number, end: number, spans: Array<[number, number]>): boolean {
  for (const [s, e] of spans) {
    if (start < e && end > s) return true
  }
  return false
}

/**
 * 将纯文本拆分为普通文本段与时间码段。
 * 保证所有段的 `text` 顺序拼接后严格等于原始输入字符串。
 */
export function splitTimecodeSegments(text: string): TimecodeSegment[] {
  if (!text) return []
  if (!text.includes(':')) return [{ kind: 'text', text }]

  const urlSpans = findUrlSpans(text)
  const segments: TimecodeSegment[] = []
  let cursor = 0

  INLINE_TIMECODE_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = INLINE_TIMECODE_RE.exec(text)) !== null) {
    const full = match[0]
    const startRaw = match[1]
    const endRaw = match[3]
    const matchStart = match.index
    const matchEnd = matchStart + full.length

    if (overlapsAny(matchStart, matchEnd, urlSpans)) continue
    if (PRECEDING_DATE_RE.test(text.slice(0, matchStart))) continue

    const startSeconds = parseTimecodeSeconds(startRaw)
    if (startSeconds === null) continue

    if (endRaw !== undefined) {
      const endSeconds = parseTimecodeSeconds(endRaw)
      if (endSeconds === null || endSeconds < startSeconds) continue
      if (matchStart > cursor) {
        segments.push({ kind: 'text', text: text.slice(cursor, matchStart) })
      }
      segments.push({ kind: 'timecode', text: full, startSeconds, endSeconds })
      cursor = matchEnd
    } else {
      if (matchStart > cursor) {
        segments.push({ kind: 'text', text: text.slice(cursor, matchStart) })
      }
      segments.push({ kind: 'timecode', text: full, startSeconds })
      cursor = matchEnd
    }
  }

  if (segments.length === 0) return [{ kind: 'text', text }]
  if (cursor < text.length) {
    segments.push({ kind: 'text', text: text.slice(cursor) })
  }
  return segments
}

/** 只为正文中明确的有效区间生成预览，排除 Markdown 示例和链接目标。 */
export function firstPreviewRange(text: string, duration: number) {
  if (!Number.isFinite(duration) || duration <= 0) return null
  const prose = text.replace(/```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|`[^`\n]*`|\[[^\]\n]*\]\([^)]*\)/g, ' ')
  for (const token of splitTimecodeSegments(prose)) {
    if (token.kind !== 'timecode' || token.endSeconds === undefined) continue
    if (token.startSeconds < token.endSeconds && token.endSeconds <= duration) {
      return { start: token.startSeconds, end: token.endSeconds }
    }
  }
  return null
}
