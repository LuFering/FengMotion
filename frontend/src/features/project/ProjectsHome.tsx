import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { UiIcon, SemIcons, STATUS_ICONS, type StatusIconKey } from '@/shared/icons/UiIcon'
import { STAGE_LABEL, type ProjectSummary } from './model/projects'
import {
  buildChronicleSummary,
  buildDateStamp,
  buildGreetingTitle,
  extractJobEvents,
  formatAspectLabel,
  pickFocusProject,
  type ChronicleRange,
  type ChronicleSnapshot,
} from './model/studioChronicle'
import { StudioChronicleBoard } from './components/StudioChronicleBoard'
import { projectMonogramOf, projectToneOf } from '@/shared/lib/projectVisual'
import { formatClock, formatRecentTime } from '@/shared/lib/time'
import { toast } from '@/shared/lib/toast'
import { studioHttpApi } from '@/api'
import { listCreationJobs, type CreationJob } from '@/features/creation/services/creationClient'
import type { ProjectSceneState } from '@/api/taskClient'
import { EmptyState } from '@/shared/components/fm/EmptyState'
import { ErrorState } from '@/shared/components/fm/ErrorState'
import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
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

type Snapshot = ChronicleSnapshot & { error: string }
type PageMode = 'chronicle' | 'directory'
type StreamChip = 'all' | 'attention' | 'running' | 'done'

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

/* ── 筛选与排序（纯函数） ─────────────────────────────────────── */
const isActiveJob = (job: CreationJob | null | undefined) =>
  job?.state === 'running' || job?.state === 'accepted' || job?.state === 'cancelling'

const isAwaitingJob = (job: CreationJob | null | undefined) => job?.state === 'awaiting_info'

const isFailedJob = (job: CreationJob | null | undefined) => job?.state === 'failed' || job?.state === 'interrupted'

function describeStatus(p: ProjectSummary, s: Snapshot | undefined): { tone: StatusTone; label: string } {
  if (!s) return { tone: 'unknown', label: '读取中…' }
  if (s.error) return { tone: 'unknown', label: '状态未确认' }
  if (isActiveJob(s.job)) return { tone: 'running', label: '正在制作' }
  if (isAwaitingJob(s.job)) return { tone: 'idle', label: '等待补充' }
  if (isFailedJob(s.job)) return { tone: 'failed', label: '需要处理' }
  const stage = STAGE_LABEL[p.stage]
  if (!stage) return { tone: 'unknown', label: '状态未确认' }
  return { tone: p.stage === 'done' ? 'done' : p.stage === 'rendering' ? 'running' : 'idle', label: stage }
}

function describeFocusAction(p: ProjectSummary, s: Snapshot | undefined): string {
  if (isActiveJob(s?.job)) return '查看制作进度'
  if (isAwaitingJob(s?.job)) return '回答问题'
  if (isFailedJob(s?.job)) return '查看问题'
  if (p.stage === 'done') return '打开作品'
  return '继续创作'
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

/** 极简取景框无图标识：承接 FengMotion 品牌色标与干净排印，取代陈旧目录文件夹感。 */
function ViewfinderPlate({ name, compact = false }: { name: string; compact?: boolean }) {
  return (
    <span className="pj-vf" data-compact={compact || undefined} aria-hidden="true">
      <span className="pj-vf-corners" />
      <span className="pj-vf-label">{compact ? projectMonogramOf(name) || '片' : name}</span>
    </span>
  )
}

/** 主题原生光学氛围背景（严格使用项目 token，零外来花色）。 */
function ChronicleAmbientBackdrop() {
  return (
    <div className="pj-ambient" aria-hidden="true">
      <div className="pj-ambient-wash" />
      <div className="pj-ambient-dots" />
      <svg className="pj-ambient-svg" viewBox="0 0 960 640" preserveAspectRatio="xMidYMin slice" fill="none">
        <circle cx="780" cy="130" r="64" className="pj-ring-primary" />
        <circle cx="780" cy="130" r="126" className="pj-ring-dashed" />
        <circle cx="780" cy="130" r="208" className="pj-ring-soft" />
        <circle cx="780" cy="130" r="304" className="pj-ring-soft" />
        <path d="M780 54 V74 M780 186 V206 M704 130 H724 M836 130 H856" className="pj-ring-primary" />
        <path d="M-20 432 C240 404, 580 454, 980 416" className="pj-ring-soft" />
        <path d="M-20 458 C270 432, 600 476, 980 442" className="pj-ring-soft" />
      </svg>
    </div>
  )
}

export function ProjectsHome({
  projects,
  loading,
  error,
  currentProjectId,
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
  currentProjectId?: string | null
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
  const [pageMode, setPageMode] = useState<PageMode>(() =>
    embedded || initial.q.trim() !== '' || initial.filter !== 'all' ? 'directory' : 'chronicle',
  )
  const [range, setRange] = useState<ChronicleRange>(90)
  const [streamChip, setStreamChip] = useState<StreamChip>('all')
  const [revision, setRevision] = useState(0)
  const [creating, setCreating] = useState(false)
  /** 同步锁：`disabled` 要下一次渲染才生效，挡不住同帧内的第二下点击（#12）。 */
  const creationGate = useRef(new CreationGate()).current
  const [failure, setFailure] = useState('')
  const [failedCovers, setFailedCovers] = useState<Set<string>>(new Set())
  const [states, setStates] = useState<Record<string, Snapshot>>({})
  const [focusEditSummary, setFocusEditSummary] = useState<{ key: string; text: string }>({ key: '', text: '' })
  const [renaming, setRenaming] = useState<ProjectSummary | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [renameBusy, setRenameBusy] = useState(false)
  const [renameError, setRenameError] = useState('')
  const [purging, setPurging] = useState<ProjectSummary | null>(null)
  const [purgeBusy, setPurgeBusy] = useState(false)
  const [purgeError, setPurgeError] = useState('')
  const [archivingId, setArchivingId] = useState<string | null>(null)
  const [now] = useState(() => new Date())
  const ids = projects.map((p) => p.id).join(',')

  useEffect(() => {
    let alive = true
    let fetching = false
    let timer: ReturnType<typeof setTimeout> | null = null
    const scheduleNext = (hasRunning: boolean) => {
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
      if (!alive || !hasRunning || document.hidden) return
      timer = setTimeout(() => {
        timer = null
        void read()
      }, 7000)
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
              const sortedJobs = [...jobs].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
              const job =
                sortedJobs.find((j) => isActiveJob(j)) ??
                sortedJobs.find((j) => isAwaitingJob(j)) ??
                sortedJobs[0] ??
                null
              if (isActiveJob(job)) hasRunning = true
              const version = scene.initialized ? scene.version : null
              const poster = version
                ? `${studioHttpApi().config.baseUrl}/projects/${encodeURIComponent(p.id)}/poster?version=${version}`
                : undefined
              const events = extractJobEvents(jobs)
              return [
                p.id,
                {
                  version,
                  job,
                  events,
                  partial: jobs.length >= 200,
                  error: '',
                  poster,
                  size: sceneSize(scene),
                },
              ] as const
            } catch (err) {
              return [
                p.id,
                {
                  version: null,
                  job: null,
                  events: [],
                  partial: true,
                  error: err instanceof Error ? err.message : '读取项目状态失败',
                },
              ] as const
            }
          }),
        )
        if (!alive) return
        setStates(Object.fromEntries(results))
      } finally {
        fetching = false
        scheduleNext(hasRunning)
      }
    }
    const onVisible = () => {
      if (!document.hidden) void read()
    }
    if (projects.length) void read()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      alive = false
      if (timer) clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids, revision])

  const pageRef = useRef<HTMLElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const pendingFocusSearch = useRef(false)
  const listState = useRef<ProjectsListState>({ q, filter, sort, scrollTop: initial.scrollTop })
  const lastScroll = useRef(initial.scrollTop)
  const pendingScroll = useRef(initial.scrollTop)
  listState.current = { q, filter, sort, scrollTop: lastScroll.current }

  useEffect(() => {
    saveViewMode(viewMode)
  }, [viewMode])

  useEffect(() => {
    saveListState(listState.current)
  }, [q, filter, sort])

  useEffect(() => {
    if (pageMode === 'directory' && pendingFocusSearch.current) {
      pendingFocusSearch.current = false
      requestAnimationFrame(() => {
        searchRef.current?.focus()
        searchRef.current?.select()
      })
    }
  }, [pageMode])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey || !projects.length) return
      const target = e.target as HTMLElement | null
      if (target?.closest('input, textarea, [contenteditable]')) return
      e.preventDefault()
      if (pageMode !== 'directory') {
        pendingFocusSearch.current = true
        setPageMode('directory')
      } else {
        searchRef.current?.focus()
        searchRef.current?.select()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [projects.length, pageMode])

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

  const focusProject = useMemo(
    () => pickFocusProject(projects, states, currentProjectId),
    [projects, states, currentProjectId],
  )
  const focusVersion = focusProject ? states[focusProject.id]?.version ?? null : null

  useEffect(() => {
    if (!focusProject || !focusVersion) return
    const key = `${focusProject.id}:${focusVersion}`
    let alive = true
    void studioHttpApi()
      .task.sceneVersions(focusProject.id)
      .then((versions) => {
        if (!alive) return
        const matched = versions.find((v) => v.version === focusVersion)
        const text = matched?.editSummary?.trim() ?? ''
        setFocusEditSummary({ key, text })
      })
      .catch(() => {
        if (!alive) return
        setFocusEditSummary({ key, text: '' })
      })
    return () => {
      alive = false
    }
  }, [focusProject, focusVersion])

  const chronicle = useMemo(
    () => buildChronicleSummary(projects, states, range, now),
    [projects, states, range, now],
  )

  const recentSorted = useMemo(() => sortProjects(projects, 'updated'), [projects])
  const contactItems = useMemo(() => recentSorted.slice(0, 4), [recentSorted])
  const streamAttentionCount = useMemo(
    () => recentSorted.filter((p) => isAwaitingJob(states[p.id]?.job) || isFailedJob(states[p.id]?.job)).length,
    [recentSorted, states],
  )
  const streamRunningCount = useMemo(
    () => recentSorted.filter((p) => isActiveJob(states[p.id]?.job) || p.stage === 'rendering').length,
    [recentSorted, states],
  )
  const streamDoneCount = useMemo(
    () => recentSorted.filter((p) => p.stage === 'done').length,
    [recentSorted],
  )
  const streamItems = useMemo(() => {
    const pool = recentSorted.filter((p) => {
      if (streamChip === 'attention') return isAwaitingJob(states[p.id]?.job) || isFailedJob(states[p.id]?.job)
      if (streamChip === 'running') return isActiveJob(states[p.id]?.job) || p.stage === 'rendering'
      if (streamChip === 'done') return p.stage === 'done'
      return true
    })
    return pool.slice(0, 6)
  }, [recentSorted, states, streamChip])

  const renderedCount = projects.filter((p) => projectHasRender(p, states)).length
  const draftCount = Math.max(0, projects.length - renderedCount)
  const readError = error === null ? null : error.trim() || '暂时读不到项目，请稍后重试。'
  const waitingForVersions = pageMode === 'directory' && filter !== 'all' && projects.some((p) => !states[p.id])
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
      .then((result) => {
        if (result == null) setFailure('新建项目未能完成，请重试')
      })
      .catch((e) => setFailure(e instanceof Error ? e.message : '创建失败'))
      .finally(() => {
        creationGate.release()
        setCreating(false)
      })
  }

  const clearFilters = () => {
    setQ('')
    setFilter('all')
  }
  const hasActions = Boolean(onRename || onArchive || onPurge)

  const openDirectory = (focusSearch = false) => {
    if (focusSearch) pendingFocusSearch.current = true
    setPageMode('directory')
  }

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

  const renderProjectMenu = (p: ProjectSummary, className?: string) => {
    if (!hasActions) return null
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            type="button"
            className={className}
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
    )
  }

  const createButton = (
    <Button className="pj-create-btn" onClick={handleCreate} disabled={creating}>
      <UiIcon icon={creating ? SemIcons.loading : SemIcons.plus} size="sm" className={creating ? 'ico-spin' : undefined} />
      {creating ? '新建中…' : '新建项目'}
    </Button>
  )

  const emptyLibrary = !loading && !readError && projects.length === 0
  const initialFailed = Boolean(readError && !projects.length && !loading)
  const filters: MenuOption[] = [
    { value: 'all', label: '全部项目', count: projects.length },
    { value: 'draft', label: '暂无版本', count: draftCount },
    { value: 'rendered', label: '已有版本', count: renderedCount },
  ]

  const isChronicle = !embedded && pageMode === 'chronicle' && !emptyLibrary && !initialFailed
  const focusSnap = focusProject ? states[focusProject.id] : undefined
  const focusCoverSrc = focusProject
    ? [focusProject.cover, focusSnap?.poster].find((src) => src && !failedCovers.has(coverKey(focusProject, focusSnap, src)))
    : undefined
  const focusKey = focusProject && focusVersion ? `${focusProject.id}:${focusVersion}` : ''
  const focusNote =
    focusKey && focusEditSummary.key === focusKey && focusEditSummary.text
      ? `上次修改：${focusEditSummary.text}`
      : focusProject?.tagline || ''

  return (
    <section ref={pageRef} className="pj-page" data-mode={isChronicle ? 'chronicle' : 'directory'} aria-label="我的创作项目">
      {isChronicle && <ChronicleAmbientBackdrop />}

      {loading && !projects.length ? (
        <div className="pj-chronicle">
          <div className="pj-skeleton-stack" role="status" aria-label="正在读取项目">
            <span className="fm-skeleton-line fm-skeleton-line-wide" />
            <span className="fm-skeleton-media pj-skeleton-board" />
            <span className="fm-skeleton-line" />
          </div>
        </div>
      ) : initialFailed ? (
        <div className="pj-state-shell">
          <ErrorState
            title="项目列表读取失败"
            body={readError ?? undefined}
            onRetry={refresh}
            retryLabel="重试读取"
          />
        </div>
      ) : emptyLibrary ? (
        <div className="pj-state-shell">
          <EmptyState
            icon="creations"
            title="还没有项目"
            body="在工作台里写下想法，开始第一部作品。"
            action={{ label: creating ? '新建中…' : '新建项目', onClick: handleCreate, disabled: creating }}
          />
        </div>
      ) : isChronicle ? (
        <div className="pj-chronicle">
          {/* 1. 时序开场 */}
          <header className="pj-opening">
            <div className="pj-opening-bar">
              <span className="pj-date-stamp">我的创作 · {buildDateStamp(now)}</span>
              <div className="pj-opening-actions">
                <Button
                  className="pj-refresh"
                  variant="ghost"
                  size="icon-sm"
                  onClick={refresh}
                  disabled={loading}
                  aria-label="刷新项目"
                  title="刷新项目"
                >
                  <UiIcon icon={SemIcons.refresh} size="sm" className={loading ? 'ico-spin' : undefined} />
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="pj-dir-toggle"
                  onClick={() => openDirectory(false)}
                >
                  <UiIcon icon={SemIcons.gridView} size="xs" />
                  <span>目录管理 · {projects.length}</span>
                </Button>
                {createButton}
              </div>
            </div>

            <div className="pj-opening-title">
              <h1>{buildGreetingTitle(now)}</h1>
            </div>

            <p className="pj-poetic">
              <UiIcon icon={SemIcons.sparkles} size="xs" className="pj-poetic-ico" />
              <span>{chronicle.poeticLine}</span>
            </p>
          </header>

          {readError && (
            <NoticeBanner
              tone="error"
              title="刷新项目失败"
              body={readError}
              action={{ label: '重试读取', onClick: refresh, icon: 'refresh', disabled: loading }}
            />
          )}
          {failure && (
            <NoticeBanner
              tone="error"
              title="新建项目失败"
              body={failure}
              dismiss={{ label: '关闭', onClick: () => setFailure('') }}
            />
          )}

          {/* 2. 创作光场 × 24h 片场生物钟 一体聚合台 */}
          <StudioChronicleBoard
            summary={chronicle}
            range={range}
            onRangeChange={setRange}
            onOpenProject={onOpen}
            projectTotal={projects.length}
          />

          {/* 3. 轻盈「手头这部」单行焦点带 */}
          {focusProject && (() => {
            const status = describeStatus(focusProject, focusSnap)
            const updated = formatRecentTime(focusProject.updatedAt)
            const duration = focusProject.duration > 0 && Number.isFinite(focusProject.duration)
              ? formatClock(focusProject.duration) : ''
            const specs = [
              focusCoverSrc ? '' : duration,
              focusSnap?.version ? `v${focusSnap.version}` : '',
              focusSnap?.size ? `${focusSnap.size.width}×${focusSnap.size.height}` : '',
            ]
              .filter(Boolean)
              .join(' · ')
            return (
              <section className="pj-focus" aria-label="手头作品">
                <button
                  type="button"
                  className="pj-focus-main"
                  onClick={() => onOpen(focusProject.id)}
                  aria-label={`打开项目：${focusProject.name}（进入工作台）`}
                >
                  <span
                    className="pj-focus-thumb fm-project-tone"
                    data-tone={focusCoverSrc ? undefined : projectToneOf(focusProject.id)}
                  >
                    {focusCoverSrc ? (
                      <img
                        src={focusCoverSrc}
                        alt=""
                        loading="lazy"
                        draggable={false}
                        onError={() =>
                          setFailedCovers((prev) => new Set([...prev, coverKey(focusProject, focusSnap, focusCoverSrc)]))
                        }
                      />
                    ) : (
                      <ViewfinderPlate name={focusProject.name} compact />
                    )}
                    {focusCoverSrc && duration && (
                      <span className="pj-duration">{duration}</span>
                    )}
                  </span>

                  <span className="pj-focus-copy">
                    <span className="pj-focus-kicker">
                      <span className="pj-status" data-tone={status.tone}>
                        <UiIcon
                          icon={STATUS_ICONS[STATUS_ICON_KEY[status.tone]]}
                          size="xs"
                          className={status.tone === 'running' ? 'ico-spin' : undefined}
                        />
                        {status.label}
                      </span>
                      {specs && <span className="pj-mono-meta">{specs}</span>}
                      {updated && (
                        <time className="pj-mono-meta" dateTime={focusProject.updatedAt} title={formatProjectDateTitle(focusProject.updatedAt)}>
                          {updated}
                        </time>
                      )}
                    </span>
                    <strong className="pj-focus-title">{focusProject.name}</strong>
                    {focusNote && <span className="pj-focus-note">{focusNote}</span>}
                  </span>

                  <span className="pj-focus-cta" aria-hidden="true">
                    <span>{describeFocusAction(focusProject, focusSnap)}</span>
                    <UiIcon icon={SemIcons.forward} size="xs" />
                  </span>
                </button>
                {renderProjectMenu(focusProject, 'pj-focus-more')}
              </section>
            )
          })()}

          {/* 4. 接触印相 · 近期定格（>= 2 部作品时展示） */}
          {contactItems.length >= 2 && (
            <section className="pj-contact" aria-label="近期定格接触印相">
              <div className="pj-sec-head">
                <h2 className="pj-sec-title">接触印相 · 近期定格</h2>
                <span className="pj-mono-meta">最近 {contactItems.length} 部作品</span>
              </div>
              <div className="pj-contact-grid" data-count={contactItems.length}>
                {contactItems.map((p, idx) => {
                  const s = states[p.id]
                  const src = [p.cover, s?.poster].find((u) => u && !failedCovers.has(coverKey(p, s, u)))
                  const aspect = formatAspectLabel(s?.size)
                  const frameCode = String(idx + 1).padStart(2, '0')
                  return (
                    <button
                      key={p.id}
                      type="button"
                      className="pj-frame-card"
                      onClick={() => onOpen(p.id)}
                      aria-label={`进入作品：${p.name}`}
                    >
                      <span
                        className="pj-frame-still fm-project-tone"
                        data-tone={src ? undefined : projectToneOf(p.id)}
                      >
                        {src ? (
                          <img
                            src={src}
                            alt=""
                            loading="lazy"
                            draggable={false}
                            onError={() => setFailedCovers((prev) => new Set([...prev, coverKey(p, s, src)]))}
                          />
                        ) : (
                          <ViewfinderPlate name={p.name} />
                        )}
                        {p.duration > 0 && Number.isFinite(p.duration) && (
                          <span className="pj-duration">{formatClock(p.duration)}</span>
                        )}
                      </span>
                      <span className="pj-frame-foot">
                        <span className="pj-frame-index" aria-hidden="true">{frameCode}</span>
                        <strong className="pj-frame-name" title={p.name}>{p.name}</strong>
                        {aspect && <span className="pj-frame-aspect">{aspect}</span>}
                        <span className="pj-mono-meta">{s?.version ? `v${s.version}` : STAGE_LABEL[p.stage]}</span>
                      </span>
                    </button>
                  )
                })}
              </div>
            </section>
          )}

          {/* 5. 近期脉络（轻盈无框时间流 + 状态快筛微胶囊） */}
          <section className="pj-stream" aria-label="近期创作脉络">
            <div className="pj-stream-head">
              <div className="pj-chips" role="group" aria-label="脉络状态快筛">
                <button
                  type="button"
                  className="pj-chip"
                  aria-pressed={streamChip === 'all'}
                  onClick={() => setStreamChip('all')}
                >
                  近期脉络
                </button>
                {streamAttentionCount > 0 && (
                  <button
                    type="button"
                    className="pj-chip"
                    aria-pressed={streamChip === 'attention'}
                    onClick={() => setStreamChip('attention')}
                  >
                    <i className="pj-chip-dot" data-tone="warn" aria-hidden="true" />
                    待处理 {streamAttentionCount}
                  </button>
                )}
                {streamRunningCount > 0 && (
                  <button
                    type="button"
                    className="pj-chip"
                    aria-pressed={streamChip === 'running'}
                    onClick={() => setStreamChip('running')}
                  >
                    <i className="pj-chip-dot" data-tone="running" aria-hidden="true" />
                    制作中 {streamRunningCount}
                  </button>
                )}
                {streamDoneCount > 0 && (
                  <button
                    type="button"
                    className="pj-chip"
                    aria-pressed={streamChip === 'done'}
                    onClick={() => setStreamChip('done')}
                  >
                    已定稿 {streamDoneCount}
                  </button>
                )}
              </div>

              <button type="button" className="pj-kbd-trigger" onClick={() => openDirectory(true)}>
                <span>检索全部</span>
                <kbd aria-hidden="true">/</kbd>
              </button>
            </div>

            <ul className="pj-stream-list" aria-label="近期项目脉络">
              {streamItems.map((p) => {
                const s = states[p.id]
                const status = describeStatus(p, s)
                const failed = status.tone === 'failed'
                const note = failed ? s?.job?.error || '上次制作未完成' : p.tagline
                const updated = formatRecentTime(p.updatedAt)
                return (
                  <li key={p.id} className="pj-stream-item">
                    <button
                      type="button"
                      className="pj-stream-open"
                      onClick={() => onOpen(p.id)}
                      aria-label={`进入工作台：${p.name}`}
                    >
                      <span className="pj-stream-badge fm-project-tone" data-tone={projectToneOf(p.id)} aria-hidden="true">
                        {projectMonogramOf(p.name) || '片'}
                      </span>
                      <span className="pj-stream-main">
                        <strong className="pj-stream-name">{p.name}</strong>
                        {note && (
                          <span className="pj-stream-note" data-failed={failed || undefined}>
                            {note}
                          </span>
                        )}
                      </span>
                      <span className="pj-stream-right">
                        <span className="pj-status" data-tone={status.tone}>
                          <UiIcon
                            icon={STATUS_ICONS[STATUS_ICON_KEY[status.tone]]}
                            size="xs"
                            className={status.tone === 'running' ? 'ico-spin' : undefined}
                          />
                          {status.label}
                        </span>
                        {p.duration > 0 && Number.isFinite(p.duration) && (
                          <span className="pj-mono-meta">{formatClock(p.duration)}</span>
                        )}
                        {updated && (
                          <time className="pj-mono-meta" dateTime={p.updatedAt} title={formatProjectDateTitle(p.updatedAt)}>
                            {updated}
                          </time>
                        )}
                      </span>
                    </button>
                    {renderProjectMenu(p, 'pj-stream-more')}
                  </li>
                )
              })}
            </ul>

            <div className="pj-stream-foot">
              <button type="button" className="pj-expand-link" onClick={() => openDirectory(false)}>
                <span>查看全部 {projects.length} 部作品 · 筛选与列表视图</span>
                <UiIcon icon={SemIcons.forward} size="xs" />
              </button>
              <span className="pj-mono-meta">左侧导航栏可随时直达工作台</span>
            </div>
          </section>
        </div>
      ) : (
        /* 按需展开的完整目录管理视图（及 embedded 嵌入态） */
        <div className="pj-library">
          <header className="pj-heading">
            <div className="pj-location">
              {!embedded && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="pj-back-btn"
                  onClick={() => {
                    clearFilters()
                    setPageMode('chronicle')
                  }}
                >
                  <UiIcon icon={SemIcons.back} size="sm" />
                  <span>时光汇总</span>
                </Button>
              )}
              <h1>{embedded ? '全部项目' : '我的创作'}</h1>
              {projects.length > 0 && (
                <MenuSelect
                  className="pj-filter"
                  label=""
                  quiet
                  alwaysShowValue
                  allValue="all"
                  ariaLabel="筛选项目"
                  title="按工程版本筛选"
                  options={filters}
                  value={filter}
                  onChange={(v) => setFilter(v === 'draft' || v === 'rendered' ? v : 'all')}
                />
              )}
            </div>
            {projects.length > 0 && (
              <div className="pj-actions">
                <div className="pj-search" role="search" aria-label="查找项目">
                  <UiIcon icon={SemIcons.search} size="sm" />
                  <Input
                    ref={searchRef}
                    aria-keyshortcuts="/"
                    aria-label="搜索项目"
                    placeholder="搜索项目或简介"
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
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
                      <span className="pj-matches" role="status">
                        {waitingForVersions ? '…' : `${visible.length} 项`}
                      </span>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label="清空搜索词"
                        onClick={() => {
                          setQ('')
                          searchRef.current?.focus()
                        }}
                      >
                        <UiIcon icon={SemIcons.close} size="xs" />
                      </Button>
                    </>
                  ) : (
                    <kbd aria-hidden="true">/</kbd>
                  )}
                </div>
                <MenuSelect
                  className="pj-sort"
                  label=""
                  quiet
                  align="end"
                  title="排序方式"
                  ariaLabel="项目排序"
                  icon={<UiIcon icon={SemIcons.sort} size="sm" />}
                  value={sort}
                  options={PROJECT_SORT_OPTIONS}
                  onChange={(v) => setSort(v === 'name' ? 'name' : 'updated')}
                />
                <Button
                  className="pj-refresh"
                  variant="ghost"
                  size="icon"
                  onClick={refresh}
                  disabled={loading}
                  aria-label="刷新项目"
                  title="刷新项目"
                >
                  <UiIcon icon={SemIcons.refresh} size="sm" className={loading ? 'ico-spin' : undefined} />
                </Button>
                <div className="pj-view" role="group" aria-label="项目展示方式">
                  {(['gallery', 'list'] as const).map((mode) => {
                    const label = mode === 'gallery' ? '画廊视图' : '列表视图'
                    return (
                      <Button
                        key={mode}
                        variant="ghost"
                        size="icon-sm"
                        aria-pressed={viewMode === mode}
                        onClick={() => setViewMode(mode)}
                        aria-label={label}
                        title={label}
                      >
                        <UiIcon icon={mode === 'gallery' ? SemIcons.gridView : SemIcons.listView} size="sm" />
                      </Button>
                    )
                  })}
                </div>
              </div>
            )}
            {createButton}
          </header>

          {readError && (
            <NoticeBanner
              tone="error"
              title="刷新项目失败"
              body={readError}
              action={{ label: '重试读取', onClick: refresh, icon: 'refresh', disabled: loading }}
            />
          )}
          {failure && (
            <NoticeBanner
              tone="error"
              title="新建项目失败"
              body={failure}
              dismiss={{ label: '关闭', onClick: () => setFailure('') }}
            />
          )}

          {waitingForVersions ? (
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
          ) : !visible.length ? (
            <div className="pj-state-shell">
              <EmptyState
                icon="search"
                title="没有匹配的项目"
                body="换个关键词，或清空筛选查看全部项目。"
                action={{ label: '清空筛选', onClick: clearFilters }}
              />
            </div>
          ) : (
            <ul className="pj-rows" data-view={viewMode} aria-label="项目列表">
              {visible.map((p) => {
                const s = states[p.id]
                const coverSrc = [p.cover, s?.poster].find((src) => src && !failedCovers.has(coverKey(p, s, src)))
                const status = describeStatus(p, s)
                const failed = status.tone === 'failed'
                const subtitle = failed ? s?.job?.error || '上次制作未完成' : p.tagline
                const updated = formatRecentTime(p.updatedAt)
                const facts = [s?.version ? `v${s.version}` : '', s?.size ? `${s.size.width}×${s.size.height}` : '']
                  .filter(Boolean)
                  .join(' · ')
                return (
                  <li key={p.id} className="pj-item" data-has-menu={hasActions || undefined}>
                    <Button
                      variant="ghost"
                      className="pj-open"
                      onClick={() => onOpen(p.id)}
                      aria-label={`打开项目：${p.name}（进入工作台）`}
                    >
                      <span className="pj-thumb fm-project-tone" data-tone={coverSrc ? undefined : projectToneOf(p.id)}>
                        {coverSrc ? (
                          <img
                            src={coverSrc}
                            alt=""
                            loading="lazy"
                            draggable={false}
                            onError={() => setFailedCovers((prev) => new Set([...prev, coverKey(p, s, coverSrc)]))}
                          />
                        ) : (
                          <ViewfinderPlate name={p.name} />
                        )}
                        {p.duration > 0 && Number.isFinite(p.duration) && (
                          <span className="pj-duration">{formatClock(p.duration)}</span>
                        )}
                      </span>
                      <span className="pj-copy">
                        <strong title={p.name}>{p.name}</strong>
                        {subtitle && (
                          <span className="pj-summary" data-failed={failed || undefined} title={subtitle}>
                            {subtitle}
                          </span>
                        )}
                      </span>
                      <span className="pj-meta">
                        <span className="pj-status" data-tone={status.tone} title={s?.error || undefined}>
                          <UiIcon
                            icon={STATUS_ICONS[STATUS_ICON_KEY[status.tone]]}
                            size="xs"
                            className={status.tone === 'running' ? 'ico-spin' : undefined}
                          />
                          {status.label}
                        </span>
                        {facts && (
                          <span className="pj-facts" title={facts}>
                            {facts}
                          </span>
                        )}
                        {updated && (
                          <time dateTime={p.updatedAt} title={formatProjectDateTitle(p.updatedAt)}>
                            {updated}
                          </time>
                        )}
                      </span>
                    </Button>
                    {renderProjectMenu(p, 'pj-more-btn')}
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}

      <Dialog
        open={Boolean(renaming)}
        onOpenChange={(open) => {
          if (!open && !renameBusy) setRenaming(null)
        }}
      >
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle>重命名项目</DialogTitle>
            <DialogDescription>修改项目在列表与工作台中的显示名称。</DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void submitRename(e)} className="grid gap-3">
            <Input
              value={renameDraft}
              onChange={(e) => {
                setRenameDraft(e.target.value)
                if (renameError) setRenameError('')
              }}
              placeholder="输入项目名称"
              autoFocus
              disabled={renameBusy}
              aria-label="项目名称"
            />
            {renameError && (
              <p className="text-xs text-destructive m-0" role="alert">
                {renameError}
              </p>
            )}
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

      <Dialog
        open={Boolean(purging)}
        onOpenChange={(open) => {
          if (!open && !purgeBusy) setPurging(null)
        }}
      >
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle>彻底删除项目？</DialogTitle>
            <DialogDescription>
              将永久删除「{purging?.name}」的磁盘项目目录与全部从属数据，此操作不可撤销。如果只想先移出列表，请改用「归档」。
            </DialogDescription>
          </DialogHeader>
          {purgeError && (
            <p className="text-xs text-destructive m-0" role="alert">
              {purgeError}
            </p>
          )}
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
