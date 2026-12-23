import type { ProjectSummary } from './projects'
import type { MenuOption } from '@/shared/components/MenuSelect'

export type ProjectFilter = 'all' | 'draft' | 'rendered'
export type ProjectView = 'gallery' | 'list'
export type ProjectSort = 'updated' | 'name'

/** 「我的创作」列表状态：进工作台再返回时原样恢复。 */
export interface ProjectsListState {
  q: string
  filter: ProjectFilter
  sort: ProjectSort
  scrollTop: number
}
type RenderLookup = Record<string, { version?: number | null } | undefined>
type StorageLike = Pick<Storage, 'getItem' | 'setItem'>

export const PROJECTS_VIEW_KEY = 'fm-projects-view-v1'
export const PROJECTS_STATE_KEY = 'fm-projects-state-v1'
export const PROJECT_SORT_OPTIONS: MenuOption[] = [
  { value: 'updated', label: '最近更新' },
  { value: 'name', label: '名称排序' },
]
const DEFAULT_LIST_STATE: ProjectsListState = { q: '', filter: 'all', sort: 'updated', scrollTop: 0 }

/* ── 持久化（纯函数，存储被禁用时静默降级） ─────────────────────── */
function pickStorage(kind: 'localStorage' | 'sessionStorage'): StorageLike | null {
  try {
    return typeof window === 'undefined' ? null : window[kind]
  } catch {
    return null
  }
}
function readJson(key: string, store: StorageLike | null): unknown {
  try {
    const raw = store?.getItem(key)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}
function writeJson(key: string, value: unknown, store: StorageLike | null) {
  try {
    store?.setItem(key, JSON.stringify(value))
  } catch {
    /* 隐私模式 / 配额已满：不持久化即可，不打断当前操作 */
  }
}

export function normalizeView(raw: unknown): ProjectView {
  return raw === 'list' ? 'list' : 'gallery'
}

export function normalizeListState(raw: unknown): ProjectsListState {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const scrollTop =
    typeof r.scrollTop === 'number' && Number.isFinite(r.scrollTop) && r.scrollTop > 0 ? Math.round(r.scrollTop) : 0
  return {
    q: typeof r.q === 'string' ? r.q : DEFAULT_LIST_STATE.q,
    filter: r.filter === 'draft' || r.filter === 'rendered' ? r.filter : DEFAULT_LIST_STATE.filter,
    sort: r.sort === 'name' ? 'name' : DEFAULT_LIST_STATE.sort,
    scrollTop,
  }
}

export function loadViewMode(store: StorageLike | null = pickStorage('localStorage')): ProjectView {
  return normalizeView(readJson(PROJECTS_VIEW_KEY, store))
}

export function saveViewMode(view: ProjectView, store: StorageLike | null = pickStorage('localStorage')) {
  writeJson(PROJECTS_VIEW_KEY, normalizeView(view), store)
}

export function loadListState(store: StorageLike | null = pickStorage('sessionStorage')): ProjectsListState {
  return normalizeListState(readJson(PROJECTS_STATE_KEY, store))
}

export function saveListState(state: ProjectsListState, store: StorageLike | null = pickStorage('sessionStorage')) {
  writeJson(PROJECTS_STATE_KEY, normalizeListState(state), store)
}

/** 工程已有版本或阶段为已完成，不能据此推断用户已导出视频。 */
export function projectHasRender(p: ProjectSummary, states: RenderLookup = {}): boolean {
  return Boolean(states[p.id]?.version) || p.stage === 'done'
}

export function filterProjects(
  projects: ProjectSummary[],
  state: { q: string; filter: ProjectFilter },
  states: RenderLookup = {},
): ProjectSummary[] {
  const needle = state.q.trim().toLowerCase()
  return projects.filter((p) => {
    if (needle && !`${p.name} ${p.tagline}`.toLowerCase().includes(needle)) return false
    const hasRender = projectHasRender(p, states)
    if (state.filter === 'rendered') return hasRender
    if (state.filter === 'draft') return !hasRender
    return true
  })
}

/** 返回新数组，不改入参；两种排序都以名称作稳定的次级键。 */
export function sortProjects(projects: ProjectSummary[], sort: ProjectSort): ProjectSummary[] {
  const byName = (a: ProjectSummary, b: ProjectSummary) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true })
  const list = [...projects]
  if (sort === 'name') return list.sort(byName)
  const at = (p: ProjectSummary) => {
    const t = Date.parse(p.updatedAt)
    return Number.isNaN(t) ? Number.NEGATIVE_INFINITY : t
  }
  return list.sort((a, b) => at(b) - at(a) || byName(a, b))
}

type ListQuery = Pick<ProjectsListState, 'q' | 'filter' | 'sort'>

export function queryProjects(projects: ProjectSummary[], state: ListQuery, states: RenderLookup = {}): ProjectSummary[] {
  return sortProjects(filterProjects(projects, state, states), state.sort)
}
