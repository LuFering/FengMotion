import { STAGE_LABEL, type ProjectSummary } from '@/features/project/model/projects'

export interface QuickPage {
  id: string
  label: string
  hint: string
  current?: boolean
  run: () => void
}

export type QuickEntry =
  | { key: string; kind: 'project'; project: ProjectSummary }
  | { key: string; kind: 'page'; page: QuickPage }

export interface QuickResult {
  projects: ProjectSummary[]
  pages: QuickPage[]
  flat: QuickEntry[]
}

export const EMPTY_QUERY_PROJECTS = 4
export const QUERY_PROJECTS = 8

export function sortRecent(projects: ProjectSummary[]): ProjectSummary[] {
  return [...projects].sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0))
}

export function stageLabelOf(project: ProjectSummary): string {
  return STAGE_LABEL[project.stage] ?? '状态未确认'
}

function queryTokens(query: string): string[] {
  return query.trim().toLowerCase().split(/\s+/).filter(Boolean)
}

function matchesAll(haystack: string, tokens: string[]): boolean {
  const text = haystack.toLowerCase()
  return tokens.every((t) => text.includes(t))
}

export interface HighlightSegment {
  text: string
  matched: boolean
}

function matchRanges(haystack: string, tokens: string[]): Array<[number, number]> {
  const lower = haystack.toLowerCase()
  const ranges: Array<[number, number]> = []
  for (const token of tokens) {
    if (!token) continue
    let from = 0
    while (true) {
      const idx = lower.indexOf(token, from)
      if (idx === -1) break
      ranges.push([idx, idx + token.length])
      from = idx + 1
    }
  }
  if (ranges.length === 0) return ranges
  ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const merged: Array<[number, number]> = [ranges[0]]
  for (let i = 1; i < ranges.length; i += 1) {
    const last = merged[merged.length - 1]
    const [start, end] = ranges[i]
    if (start <= last[1]) last[1] = Math.max(last[1], end)
    else merged.push([start, end])
  }
  return merged
}

/** 按空白拆 query 为 token，对 text 做大小写不敏感匹配并合并相邻/重叠命中区间，供渲染层包 <mark> 使用；不改变 buildQuickResult 的匹配与排序行为。 */
export function highlightSegments(text: string, query: string): HighlightSegment[] {
  const tokens = queryTokens(query)
  if (tokens.length === 0) return [{ text, matched: false }]
  const ranges = matchRanges(text, tokens)
  if (ranges.length === 0) return [{ text, matched: false }]
  const segments: HighlightSegment[] = []
  let cursor = 0
  for (const [start, end] of ranges) {
    if (start > cursor) segments.push({ text: text.slice(cursor, start), matched: false })
    segments.push({ text: text.slice(start, end), matched: true })
    cursor = end
  }
  if (cursor < text.length) segments.push({ text: text.slice(cursor), matched: false })
  return segments
}

export function buildQuickResult(projects: ProjectSummary[], pages: QuickPage[], query: string): QuickResult {
  const tokens = queryTokens(query)
  const sorted = sortRecent(projects)
  const matchedProjects = tokens.length === 0
    ? sorted.slice(0, EMPTY_QUERY_PROJECTS)
    : sorted
      .filter((p) => matchesAll(`${p.name} ${p.tagline ?? ''} ${stageLabelOf(p)}`, tokens))
      .slice(0, QUERY_PROJECTS)
  const matchedPages = tokens.length === 0
    ? pages
    : pages.filter((page) => matchesAll(`${page.label} ${page.hint}`, tokens))
  const flat: QuickEntry[] = [
    ...matchedProjects.map((project): QuickEntry => ({ key: `project:${project.id}`, kind: 'project', project })),
    ...matchedPages.map((page): QuickEntry => ({ key: `page:${page.id}`, kind: 'page', page })),
  ]
  return { projects: matchedProjects, pages: matchedPages, flat }
}

export function moveIndex(current: number, delta: number, length: number): number {
  if (length <= 0) return 0
  return (((current + delta) % length) + length) % length
}

export function isImeEnter(ev: { isComposing?: boolean; keyCode?: number }, composing: boolean): boolean {
  return composing || Boolean(ev.isComposing) || ev.keyCode === 229
}

export function formatProjectMeta(project: ProjectSummary): string {
  const parts = [stageLabelOf(project)]
  if (project.duration > 0) parts.push(`${project.duration.toFixed(1)} 秒`)
  return parts.join(' · ')
}

export { formatRecentTime } from '@/shared/lib/time'
