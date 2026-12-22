import { STAGE_LABEL, type ProjectSummary } from '@/features/project/model/projects'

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
