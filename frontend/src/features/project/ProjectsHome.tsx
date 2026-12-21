import { useEffect, useRef, useState, type FormEvent } from 'react'
import { UiIcon, SemIcons, STATUS_ICONS, type StatusIconKey } from '@/shared/icons/UiIcon'
import { STAGE_LABEL, type ProjectSummary } from './model/projects'
import { projectToneOf } from '@/shared/lib/projectVisual'
import { formatClock, formatRecentTime } from '@/shared/lib/time'
import { toast } from '@/shared/lib/toast'
import { studioHttpApi } from '@/api'
import { listCreationJobs, type CreationJob } from '@/features/creation/services/creationClient'
import type { ProjectSceneState } from '@/api/taskClient'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/shared/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/shared/ui/dropdown-menu'
import { MenuSelect, type MenuOption } from '@/shared/components/MenuSelect'
import { CreationGate } from './hooks/useProjects'
import './styles/projects-home.css'

type Snapshot = {
  version: number | null
  job: CreationJob | null
  error: string
  poster?: string
  size?: { width: number; height: number }
}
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
type StatusTone = 'unknown' | 'idle' | 'running' | 'done' | 'failed'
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
  const scrollTop = typeof r.scrollTop === 'number' && Number.isFinite(r.scrollTop) && r.scrollTop > 0 ? Math.round(r.scrollTop) : 0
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

/* ── 筛选与排序（纯函数） ─────────────────────────────────────── */
const isActiveJob = (job: CreationJob | null | undefined) =>
  job?.state === 'running' || job?.state === 'accepted' || job?.state === 'cancelling'

const isFailedJob = (job: CreationJob | null | undefined) => job?.state === 'failed' || job?.state === 'interrupted'

function describeStatus(p: ProjectSummary, s: Snapshot | undefined): { tone: StatusTone; label: string } {
  if (!s) return { tone: 'unknown', label: '读取中…' }
  if (s.error) return { tone: 'unknown', label: '状态未确认' }
  if (isActiveJob(s.job)) return { tone: 'running', label: '正在制作' }
  if (isFailedJob(s.job)) return { tone: 'failed', label: '需要处理' }
  const stage = STAGE_LABEL[p.stage]
  if (!stage) return { tone: 'unknown', label: '状态未确认' }
  return { tone: p.stage === 'done' ? 'done' : p.stage === 'rendering' ? 'running' : 'idle', label: stage }
}

/** 状态微标：unknown（读取中 / 未确认）走 waiting，其余与五态键同名。 */
const STATUS_ICON_KEY: Record<StatusTone, StatusIconKey> = {
  unknown: 'waiting',
  idle: 'idle',
  running: 'running',
  done: 'done',
  failed: 'failed',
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

function sceneSize(scene: ProjectSceneState) {
  const film = scene.initialized ? scene.film : null
  if (!film) return undefined
  const box = 'output' in film ? film.output : film
  return box.width > 0 && box.height > 0 ? { width: box.width, height: box.height } : undefined
}

function formatProjectDateTitle(iso: string) {
  const at = Date.parse(iso)
  return Number.isNaN(at) ? undefined : new Date(at).toLocaleString('zh-CN', { hour12: false })
}

/** 仅作无图项目标识。真实封面或工程海报可用时不绘制。 */
function ProjectFolder() {
  return (
    <span className="pj-folder" aria-hidden="true">
      <span className="pj-folder-back" />
      <span className="pj-slate" />
      <span className="pj-glass" />
    </span>
  )
}

export function ProjectsHome({
  projects,
  loading,
  error,
  onRefresh,
  onCreate,
  onOpen,
  onRename,
  onArchive,
  onPurge,
  embedded = false,
}: {
  projects: ProjectSummary[]
  loading: boolean
  error: string | null
  onRefresh: () => void
  /** 返回创建结果；返回 null 表示失败（原因已由调用方提示）。 */
  onCreate: () => Promise<unknown>
  onOpen: (id: string) => void
  onRename?: (id: string, name: string) => Promise<void>
  onArchive?: (id: string) => Promise<void>
  onPurge?: (id: string) => Promise<void>
  embedded?: boolean
}) {
  const [initial] = useState(() => loadListState())
  const [q, setQ] = useState(initial.q)
  const [filter, setFilter] = useState<ProjectFilter>(initial.filter)
  const [sort, setSort] = useState<ProjectSort>(initial.sort)
  const [viewMode, setViewMode] = useState<ProjectView>(() => loadViewMode())
  const [revision, setRevision] = useState(0)
  const [creating, setCreating] = useState(false)
  /** 同步锁：`disabled` 要下一次渲染才生效，挡不住同帧内的第二下点击（#12）。 */
  const creationGate = useRef(new CreationGate()).current
  const [failure, setFailure] = useState('')
  const [failedCovers, setFailedCovers] = useState<Set<string>>(new Set())
  const [states, setStates] = useState<Record<string, Snapshot>>({})
  const [renaming, setRenaming] = useState<ProjectSummary | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [renameBusy, setRenameBusy] = useState(false)
  const [renameError, setRenameError] = useState('')
  const [purging, setPurging] = useState<ProjectSummary | null>(null)
  const [purgeBusy, setPurgeBusy] = useState(false)
  const [purgeError, setPurgeError] = useState('')
  const [archivingId, setArchivingId] = useState<string | null>(null)
  const ids = projects.map((p) => p.id).join(',')

  useEffect(() => {
    let alive = true
    let fetching = false
    let timer: ReturnType<typeof setTimeout> | null = null
    const scheduleNext = (hasRunning: boolean) => {
      if (timer) { clearTimeout(timer); timer = null }
      if (!alive || !hasRunning || document.hidden) return
      timer = setTimeout(() => { timer = null; void read() }, 7000)
    }
    const read = async () => {
      if (fetching || document.hidden) return
      fetching = true
      let hasRunning = false
      try {
        const results = await Promise.all(
          projects.map(async (p) => {
            try {
              const [scene, jobs] = await Promise.all([studioHttpApi().task.currentScene(p.id), listCreationJobs(p.id)])
              const job =
                jobs.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).find((j) => j.state === 'running' || j.state === 'accepted' || j.state === 'cancelling') ??
                jobs[0] ??
                null
              if (job && (job.state === 'running' || job.state === 'accepted' || job.state === 'cancelling')) hasRunning = true
              return [
                p.id,
                {
                  version: scene.initialized ? scene.version : null,
                  job,
                  error: '',
                  size: sceneSize(scene),
                  poster: scene.initialized ? `${studioHttpApi().config.baseUrl}/projects/${encodeURIComponent(p.id)}/poster?version=${scene.version}` : undefined,
                },
              ] as const
            } catch (e) {
              return [p.id, { version: null, job: null, error: e instanceof Error ? e.message : '状态读取失败' }] as const
            }
          }),
        )
        if (alive) setStates(Object.fromEntries(results))
      } finally {
        fetching = false
        scheduleNext(hasRunning)
      }
    }
    void read()
    const visible = () => {
      if (!document.hidden) void read()
      else if (timer) { clearTimeout(timer); timer = null }
    }
    document.addEventListener('visibilitychange', visible)
    return () => {
      alive = false
      if (timer) clearTimeout(timer)
      document.removeEventListener('visibilitychange', visible)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids, revision])

  /* 页面内的搜索快捷键不抢占输入框或浮层。 */
  const pageRef = useRef<HTMLElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const onShortcut = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.isComposing || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return
      if (event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.closest('input, textarea, select, [role="textbox"], [role="dialog"], [role="menu"]'))) return
      const field = searchRef.current
      if (!field || field.closest('[inert], [aria-hidden="true"]')) return
      event.preventDefault()
      field.focus()
      field.select()
    }
    document.addEventListener('keydown', onShortcut)
    return () => document.removeEventListener('keydown', onShortcut)
  }, [])

  /* 跨工作台往返的视图、筛选和滚动记忆。 */
  const pendingScroll = useRef(initial.scrollTop)
  const lastScroll = useRef(initial.scrollTop)
  const listState = useRef({ q, filter, sort })

  useEffect(() => { saveViewMode(viewMode) }, [viewMode])

  useEffect(() => {
    const prev = listState.current
    if (prev.q === q && prev.filter === filter && prev.sort === sort) return
    listState.current = { q, filter, sort }
    pendingScroll.current = lastScroll.current = 0
    if (pageRef.current) pageRef.current.scrollTop = 0
    saveListState({ q, filter, sort, scrollTop: 0 })
  }, [q, filter, sort])

  useEffect(() => {
    const page = pageRef.current
    if (!page) return
    let frame = 0
    const save = () => {
      frame = 0
      saveListState({ ...listState.current, scrollTop: lastScroll.current })
    }
    const onScroll = () => {
      if (pendingScroll.current || !page.isConnected) return
      lastScroll.current = page.scrollTop
      if (!frame) frame = requestAnimationFrame(save)
    }
    page.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      page.removeEventListener('scroll', onScroll)
      if (frame) cancelAnimationFrame(frame)
      save()
    }
  }, [])

  useEffect(() => {
    const page = pageRef.current
    if (!page || !pendingScroll.current || loading || !projects.length) return
    if (filter !== 'all' && projects.some((p) => !states[p.id])) return
    page.scrollTop = pendingScroll.current
    lastScroll.current = page.scrollTop
    pendingScroll.current = 0
  }, [projects, loading, states, filter])

  const renderedCount = projects.filter((p) => projectHasRender(p, states)).length
  const draftCount = Math.max(0, projects.length - renderedCount)
  const readError = error === null ? null : error.trim() || '暂时读不到项目，请稍后重试。'
  const waitingForVersions = filter !== 'all' && projects.some((p) => !states[p.id])
  const visible = queryProjects(projects, { q, filter, sort }, states)

  const coverKey = (p: ProjectSummary, s: Snapshot | undefined, src: string) => `${p.id}:${s?.version}:${src}`
  const refresh = () => {
    setRevision((v) => v + 1)
    setFailedCovers(new Set())
    onRefresh()
  }

  const handleCreate = () => {
    if (!creationGate.tryAcquire()) return
    setCreating(true)
    setFailure('')
    void onCreate()
      .then((result) => { if (result == null) setFailure('新建项目未能完成，请重试') })
      .catch((e) => setFailure(e instanceof Error ? e.message : '创建失败'))
      .finally(() => { creationGate.release(); setCreating(false) })
  }
  const clearFilters = () => {
    setQ('')
    setFilter('all')
  }
  const hasActions = Boolean(onRename || onArchive || onPurge)

  const openRenameDialog = (p: ProjectSummary) => {
    setRenaming(p)
    setRenameDraft(p.name)
    setRenameError('')
  }

  const submitRename = async (e: FormEvent) => {
    e.preventDefault()
    if (!renaming || !onRename || renameBusy) return
    const next = renameDraft.trim()
    if (!next) {
      setRenameError('项目名称不能为空')
      return
    }
    if (next === renaming.name) {
      setRenaming(null)
      return
    }
    setRenameBusy(true)
    setRenameError('')
    try {
      await onRename(renaming.id, next)
      toast(`已重命名为「${next}」`)
      setRenaming(null)
    } catch (err) {
      setRenameError(err instanceof Error ? err.message : '重命名失败，请重试')
    } finally {
      setRenameBusy(false)
    }
  }

  const runArchive = async (p: ProjectSummary) => {
    if (!onArchive || archivingId) return
    setArchivingId(p.id)
    try {
      await onArchive(p.id)
      toast(`已归档「${p.name}」（磁盘文件已保留）`)
    } catch (err) {
      toast(err instanceof Error ? err.message : '归档失败，请重试')
    } finally {
      setArchivingId(null)
    }
  }

  const confirmPurge = async () => {
    if (!purging || !onPurge || purgeBusy) return
    setPurgeBusy(true)
    setPurgeError('')
    try {
      const name = purging.name
      await onPurge(purging.id)
      toast(`已彻底删除「${name}」`)
      setPurging(null)
    } catch (err) {
      setPurgeError(err instanceof Error ? err.message : '删除失败，请重试')
    } finally {
      setPurgeBusy(false)
    }
  }

  const createButton = (
    <Button size="sm" className="pj-create-btn" disabled={creating} onClick={handleCreate}>
      <UiIcon icon={SemIcons.plus} size="sm" />
      {creating ? '正在创建…' : '新建项目'}
    </Button>
  )

  const emptyLibrary = !loading && !readError && projects.length === 0
  const filters: MenuOption[] = [
    { value: 'all', label: '全部项目', count: projects.length },
    { value: 'draft', label: '暂无版本', count: draftCount },
    { value: 'rendered', label: '已有版本', count: renderedCount },
  ]

  return (
    <section ref={pageRef} className="pj-page" aria-label="我的创作项目">
      <div className="pj-library">
        <header className="pj-heading">
          <div className="pj-location">
            <h1>{embedded ? '全部项目' : '我的创作'}</h1>
            {projects.length > 0 && (
              <MenuSelect
                className="pj-filter" label="" quiet alwaysShowValue allValue="all"
                ariaLabel="筛选项目" title="按工程版本筛选" options={filters} value={filter}
                onChange={(v) => setFilter(v === 'draft' || v === 'rendered' ? v : 'all')}
              />
            )}
          </div>
          {projects.length > 0 && (
            <div className="pj-actions">
              <div className="pj-search" role="search" aria-label="查找项目">
                <UiIcon icon={SemIcons.search} size="sm" />
                <Input
                  ref={searchRef} aria-keyshortcuts="/" aria-label="搜索项目" placeholder="搜索项目或简介"
                  value={q} onChange={(e) => setQ(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return
                    if (e.key === 'Escape') {
                      e.stopPropagation()
                      if (q) setQ('')
                      else e.currentTarget.blur()
                    }
                    if (e.key === 'ArrowDown') {
                      const first = pageRef.current?.querySelector<HTMLButtonElement>('button.pj-open')
                      if (first) {
                        e.preventDefault()
                        first.focus()
                      }
                    }
                  }}
                />
                {q ? (
                  <>
                    <span className="pj-matches" role="status">{waitingForVersions ? '…' : `${visible.length} 项`}</span>
                    <Button variant="ghost" size="icon-xs" aria-label="清空搜索词" onClick={() => {
                      setQ('')
                      searchRef.current?.focus()
                    }}>
                      <UiIcon icon={SemIcons.close} size="xs" />
                    </Button>
                  </>
                ) : <kbd aria-hidden="true">/</kbd>}
              </div>
              <MenuSelect
                className="pj-sort" label="" quiet align="end" title="排序方式" ariaLabel="项目排序"
                icon={<UiIcon icon={SemIcons.sort} size="sm" />}
                value={sort} options={PROJECT_SORT_OPTIONS} onChange={(v) => setSort(v === 'name' ? 'name' : 'updated')}
              />
              <Button className="pj-refresh" variant="ghost" size="icon" onClick={refresh} disabled={loading} aria-label="刷新项目" title="刷新项目">
                <UiIcon icon={SemIcons.refresh} size="sm" className={loading ? 'ico-spin' : undefined} />
              </Button>
              <div className="pj-view" role="group" aria-label="项目展示方式">
                {(['gallery', 'list'] as const).map((mode) => {
                  const label = mode === 'gallery' ? '画廊视图' : '列表视图'
                  return (
                    <Button key={mode} variant="ghost" size="icon-sm" aria-pressed={viewMode === mode}
                      onClick={() => setViewMode(mode)} aria-label={label} title={label}>
                      <UiIcon icon={mode === 'gallery' ? SemIcons.gridView : SemIcons.listView} size="sm" />
                    </Button>
                  )
                })}
              </div>
            </div>
          )}
          {!emptyLibrary && createButton}
        </header>


        {readError && (
          <div className="pj-alert" role="alert">
            <span>{readError}</span>
            <Button variant="outline" size="sm" disabled={loading} onClick={refresh}>重试读取</Button>
          </div>
        )}
        {failure && <p className="pj-alert" role="alert">{failure}</p>}

        {(loading && !projects.length) || waitingForVersions ? (
          <ul className="pj-rows" data-view={viewMode} role="status" aria-label="正在读取项目">
            {Array.from({ length: 4 }, (_, i) => (
              <li key={i} className="pj-item" aria-hidden="true">
                <div className="pj-open">
                  <span className="fm-skeleton-media pj-thumb" />
                  <span className="pj-copy">
                    <span className="fm-skeleton-line fm-skeleton-line-wide" />
                    <span className="fm-skeleton-line" />
                  </span>
                </div>
              </li>
            ))}
          </ul>
        ) : readError && !projects.length ? null : !visible.length ? (
          <div className="pj-empty">
            {emptyLibrary ? <ProjectFolder /> : <UiIcon icon={SemIcons.search} size="xl" />}
            <h2>{emptyLibrary ? '还没有项目' : '没有匹配的项目'}</h2>
            <p>{emptyLibrary ? '在工作台里写下想法，开始第一部作品。' : '换个关键词，或清空筛选查看全部项目。'}</p>
            {emptyLibrary ? createButton : <Button variant="outline" size="sm" onClick={clearFilters}>清空筛选</Button>}
          </div>
        ) : (
          <ul className="pj-rows" data-view={viewMode} aria-label="项目列表">
            {visible.map((p) => {
              const s = states[p.id]
              const coverSrc = [p.cover, s?.poster].find((src) => src && !failedCovers.has(coverKey(p, s, src)))
              const status = describeStatus(p, s)
              const failed = status.tone === 'failed'
              const subtitle = failed ? s.job?.error || '上次制作未完成' : p.tagline
              const updated = formatRecentTime(p.updatedAt)
              const facts = [s?.version ? `v${s.version}` : '', s?.size ? `${s.size.width}×${s.size.height}` : ''].filter(Boolean).join(' · ')
              return (
                <li key={p.id} className="pj-item" data-has-menu={hasActions || undefined}>
                  <Button variant="ghost" className="pj-open" onClick={() => onOpen(p.id)}
                    aria-label={`打开项目：${p.name}（进入工作台）`}>
                    <span className="pj-thumb fm-project-tone" data-tone={coverSrc ? undefined : projectToneOf(p.id)}>
                      {coverSrc ? (
                        <img src={coverSrc} alt="" loading="lazy" draggable={false}
                          onError={() => setFailedCovers((prev) => new Set([...prev, coverKey(p, s, coverSrc)]))} />
                      ) : <ProjectFolder />}
                      {p.duration > 0 && Number.isFinite(p.duration) && <span className="pj-duration">{formatClock(p.duration)}</span>}
                    </span>
                    <span className="pj-copy">
                      <strong title={p.name}>{p.name}</strong>
                      {subtitle && <span className="pj-summary" data-failed={failed || undefined} title={subtitle}>{subtitle}</span>}
                    </span>
                    <span className="pj-meta">
                      <span className="pj-status" data-tone={status.tone} title={s?.error || undefined}>
                        <UiIcon icon={STATUS_ICONS[STATUS_ICON_KEY[status.tone]]} size="xs" className={status.tone === 'running' ? 'ico-spin' : undefined} />
                        {status.label}
                      </span>
                      {facts && <span className="pj-facts" title={facts}>{facts}</span>}
                      {updated && <time dateTime={p.updatedAt} title={formatProjectDateTitle(p.updatedAt)}>{updated}</time>}
                    </span>
                  </Button>
                  {hasActions && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon-sm"
                          type="button"
                          className="pj-more-btn"
                          aria-label={`更多操作：${p.name}`}
                          title="项目操作"
                          disabled={archivingId === p.id}
                        >
                          <UiIcon icon={SemIcons.more} size="sm" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" sideOffset={6} className="min-w-[172px]">
                        <DropdownMenuItem onSelect={() => onOpen(p.id)}>
                          <UiIcon icon={SemIcons.creations} size="sm" />
                          <span>进入工作台</span>
                        </DropdownMenuItem>
                        {onRename && (
                          <DropdownMenuItem onSelect={() => openRenameDialog(p)}>
                            <UiIcon icon={SemIcons.edit} size="sm" />
                            <span>重命名…</span>
                          </DropdownMenuItem>
                        )}
                        {(onArchive || onPurge) && <DropdownMenuSeparator />}
                        {onArchive && (
                          <DropdownMenuItem onSelect={() => void runArchive(p)}>
                            <UiIcon icon={SemIcons.archive} size="sm" />
                            <span>归档（保留文件）</span>
                          </DropdownMenuItem>
                        )}
                        {onPurge && (
                          <DropdownMenuItem
                            variant="destructive"
                            onSelect={() => {
                              setPurging(p)
                              setPurgeError('')
                            }}
                          >
                            <UiIcon icon={SemIcons.trash} size="sm" />
                            <span>彻底删除…</span>
                          </DropdownMenuItem>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </div>

      <Dialog open={Boolean(renaming)} onOpenChange={(open) => { if (!open && !renameBusy) setRenaming(null) }}>
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle>重命名项目</DialogTitle>
            <DialogDescription>修改项目在列表与工作台中的显示名称。</DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void submitRename(e)} className="grid gap-3">
            <Input
              value={renameDraft}
              onChange={(e) => { setRenameDraft(e.target.value); if (renameError) setRenameError('') }}
              placeholder="输入项目名称"
              autoFocus
              disabled={renameBusy}
              aria-label="项目名称"
            />
            {renameError && <p className="text-xs text-destructive m-0" role="alert">{renameError}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" size="sm" disabled={renameBusy} onClick={() => setRenaming(null)}>
                取消
              </Button>
              <Button type="submit" size="sm" disabled={renameBusy || !renameDraft.trim()}>
                {renameBusy ? '保存中…' : '保存名称'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(purging)} onOpenChange={(open) => { if (!open && !purgeBusy) setPurging(null) }}>
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle>彻底删除项目？</DialogTitle>
            <DialogDescription>
              将永久删除「{purging?.name}」的磁盘项目目录与全部从属数据，此操作不可撤销。如果只想先移出列表，请改用「归档」。
            </DialogDescription>
          </DialogHeader>
          {purgeError && <p className="text-xs text-destructive m-0" role="alert">{purgeError}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" size="sm" disabled={purgeBusy} onClick={() => setPurging(null)}>
              取消
            </Button>
            <Button type="button" variant="destructive" size="sm" disabled={purgeBusy} onClick={() => void confirmPurge()}>
              {purgeBusy ? '删除中…' : '确认彻底删除'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}
