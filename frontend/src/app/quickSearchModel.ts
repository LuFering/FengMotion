import { resolveProjectStatus } from '@/features/project/model/projectLiveStatus'
import type { ProjectSummary } from '@/features/project/model/projects'

export interface QuickPage {
  id: string
  label: string
  icon?: string
  hint: string
  current?: boolean
  run: () => void
}

export type QuickEntry =
  | { key: string; kind: 'project'; project: ProjectSummary }
  | { key: string; kind: 'page'; page: QuickPage }

export type QuickScope = 'all' | 'projects' | 'pages'

export interface QuickResult {
  tokens: string[]
  projectCount: number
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
  return resolveProjectStatus(project).label
}

function queryTokens(query: string): string[] {
  return [...new Set(query.trim().toLowerCase().split(/\s+/).filter(Boolean))]
}

function matchesAll(haystack: string, tokens: string[]): boolean {
  const text = haystack.toLowerCase()
  return tokens.every((t) => text.includes(t))
}

export function buildQuickResult(projects: ProjectSummary[], pages: QuickPage[], query: string, scope: QuickScope = 'all'): QuickResult {
  const tokens = queryTokens(query)
  const sorted = scope === 'pages' ? [] : sortRecent(projects)
  const matches = !tokens.length ? sorted : sorted.filter((p) =>
    matchesAll(`${p.name} ${p.tagline ?? ''} ${stageLabelOf(p)}`, tokens))
  const matchedProjects = scope === 'projects' ? matches : matches.slice(0, tokens.length ? QUERY_PROJECTS : EMPTY_QUERY_PROJECTS)
  const matchedPages = scope === 'projects' ? [] : !tokens.length ? pages
    : pages.filter((page) => matchesAll(`${page.label} ${page.hint}`, tokens))
  const flat: QuickEntry[] = [
    ...matchedProjects.map((project): QuickEntry => ({ key: `project:${project.id}`, kind: 'project', project })),
    ...matchedPages.map((page): QuickEntry => ({ key: `page:${page.id}`, kind: 'page', page })),
  ]
  return { projects: matchedProjects, pages: matchedPages, flat, tokens, projectCount: matches.length }
}

/** 把命中位置附近的原始简介露出来，避免只显示同名项目或截断的前缀。 */
export function quickProjectDetail(project: ProjectSummary, tokens: string[]): string {
  const tagline = project.tagline?.trim()
  const meta = formatProjectMeta(project)
  if (!tagline || !tokens.length || matchesAll(`${project.name} ${stageLabelOf(project)}`, tokens)) return meta
  const text = tagline.toLowerCase()
  const token = tokens.find((t) => text.includes(t) && !matchesAll(`${project.name} ${stageLabelOf(project)}`, [t]))
  const index = token ? text.indexOf(token) : 0
  const start = index > 6 ? index - 4 : 0
  const snippet = start ? '…' + tagline.slice(start).replace(/^[\uDC00-\uDFFF]/, '') : tagline
  return `${snippet} · ${meta}`
}

/** 按字面量合并重叠匹配；用户输入从不作为正则表达式执行。 */
export function matchSpans(text: string, tokens: string[]): Array<[number, number]> {
  const source = text.toLowerCase()
  const ranges: Array<[number, number]> = []
  for (const token of tokens) {
    if (!token) continue
    for (let i = source.indexOf(token); i >= 0; i = source.indexOf(token, i + 1)) {
      ranges.push([i, i + token.length])
    }
  }
  const merged: Array<[number, number]> = []
  for (const range of ranges.sort((a, b) => a[0] - b[0])) {
    const last = merged.at(-1)
    if (last && last[1] >= range[0]) last[1] = Math.max(last[1], range[1])
    else merged.push(range)
  }
  return merged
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
