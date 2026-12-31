import { useSlidingIndicator } from '@/shared/hooks/useSlidingIndicator'
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { UiIcon, SemIcons, STATUS_ICONS, type StatusIconKey } from '@/shared/icons/UiIcon'
import { type ProjectSummary } from './model/projects'
import { resolveProjectStatus } from './model/projectLiveStatus'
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
import { formatBytes } from '@/features/assets/services/assetApiService'
import { studioHttpApi } from '@/api'
import { listCreationJobs, type CreationJob } from '@/features/creation/services/creationClient'
import type { ProjectSceneState } from '@/api/taskClient'
import { EmptyState } from '@/shared/components/fm/EmptyState'
import { ErrorState } from '@/shared/components/fm/ErrorState'
import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import { Button } from '@/shared/ui/button'
import { HintTooltip } from '@/shared/ui/tooltip'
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
import { errorMessage } from '@/shared/lib/errorMessage'
import {
  PROJECT_SORT_OPTIONS, loadListState, saveListState, loadViewMode, saveViewMode,
  projectHasRender, queryProjects, sortProjects,
  type ProjectsListState, type ProjectFilter, type ProjectSort, type ProjectView,
} from './model/projectList'
import { ChronicleAmbientBackdrop } from './components/ChronicleAmbientBackdrop'
import { WindowScenePicker } from './components/WindowScenePicker'
import { loadScene, resolveScene, saveScene } from './model/windowScene'
import './styles/projects-home.css'

type Snapshot = ChronicleSnapshot & { error: string }
type PageMode = 'chronicle' | 'directory'
type StreamChip = 'all' | 'attention' | 'running' | 'done'

type StatusTone = 'unknown' | 'idle' | 'running' | 'done' | 'failed'

/* ── 筛选与排序（纯函数） ─────────────────────────────────────── */
const isActiveJob = (job: CreationJob | null | undefined) =>
  job?.state === 'running' || job?.state === 'accepted' || job?.state === 'cancelling'

const isAwaitingJob = (job: CreationJob | null | undefined) => job?.state === 'awaiting_info'

const isFailedJob = (job: CreationJob | null | undefined) => job?.state === 'failed' || job?.state === 'interrupted'

function describeStatus(p: ProjectSummary, s: Snapshot | undefined): { tone: StatusTone; label: string } {
  if (!s && !p.workState) return { tone: 'unknown', label: '读取中…' }
  if (s && s.error) return { tone: 'unknown', label: '状态未确认' }
  if (s && isActiveJob(s.job)) return { tone: 'running', label: '正在制作' }
  if (s && isAwaitingJob(s.job)) return { tone: 'idle', label: '待确认' }
  if (s && isFailedJob(s.job)) return { tone: 'failed', label: '需处理' }
  const resolved = resolveProjectStatus(p)
  const tone: StatusTone = resolved.tone === 'done'
    ? 'done'
    : resolved.tone === 'running'
      ? 'running'
      : resolved.tone === 'failed'
        ? 'failed'
        : 'idle'
  return { tone, label: resolved.label }
}

function describeFocusAction(p: ProjectSummary, s: Snapshot | undefined): string {
  if (isActiveJob(s?.job)) return '查看制作进度'
  if (isAwaitingJob(s?.job)) return '回答问题'
  if (isFailedJob(s?.job)) return p.workState?.hasWorktree ? '继续未完成的工作稿' : '查看问题'
  switch (p.workState?.state) {
    case 'awaiting_info': return '回答问题'
    case 'creating': case 'rendering': return '查看制作进度'
    case 'draft_dirty': return '查看最新修改'
    case 'preview_ready': return '预览工作稿'
    case 'rendered': return '查看成片'
    case 'failed': return p.workState.hasWorktree ? '继续未完成的工作稿' : '查看问题'
  }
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
  onCreate: () => void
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
  const [panel, setPanel] = useState<'works' | 'insights'>('works')
  const [streamChip, setStreamChip] = useState<StreamChip>('all')
  const [revision, setRevision] = useState(0)
  const [failedCovers, setFailedCovers] = useState<Set<string>>(new Set())
  const [states, setStates] = useState<Record<string, Snapshot>>({})
  const [focusEditSummary, setFocusEditSummary] = useState<{ key: string; text: string; film?: string }>({ key: '', text: '' })
  const [renaming, setRenaming] = useState<ProjectSummary | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [renameBusy, setRenameBusy] = useState(false)
  const [renameError, setRenameError] = useState('')
  const [purging, setPurging] = useState<ProjectSummary | null>(null)
  const [purgeBusy, setPurgeBusy] = useState(false)
  const [purgeError, setPurgeError] = useState('')
  const [archivingId, setArchivingId] = useState<string | null>(null)
  const [now, setNow] = useState(() => new Date())
  const [sceneChoice, setSceneChoice] = useState(loadScene)
  const scene = resolveScene(sceneChoice, now)
  const readError = error === null ? null : error.trim() || '暂时读不到项目，请稍后重试。'
  const initialFailed = Boolean(readError && !projects.length && !loading)
  // 确认项目为空后丢弃旧的搜索条件，避免首次建项返回时落到无匹配的目录。
  const emptyLibrary = !loading && !readError && !projects.length
  if (emptyLibrary && !embedded && pageMode === 'directory') {
    setPageMode('chronicle')
    setQ('')
    setFilter('all')
  }
  const isChronicle = !embedded && !initialFailed && pageMode === 'chronicle'
  useEffect(() => {
    if (!isChronicle) return
    const syncLocalTime = () => setNow(new Date())
    syncLocalTime()
    const timer = window.setInterval(syncLocalTime, 60_000)
    document.addEventListener('visibilitychange', syncLocalTime)
    window.addEventListener('focus', syncLocalTime)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', syncLocalTime)
      window.removeEventListener('focus', syncLocalTime)
    }
  }, [isChronicle])

  const ids = JSON.stringify(projects.map((p) => p.id).sort())

  useEffect(() => {
    const projectIds: string[] = JSON.parse(ids)
    if (!projectIds.length) return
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
          projectIds.map(async (id) => {
            try {
              const [scene, jobs] = await Promise.all([studioHttpApi().task.currentScene(id), listCreationJobs(id)])
              const sortedJobs = [...jobs].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
              const job =
                sortedJobs.find((j) => isActiveJob(j)) ??
                sortedJobs.find((j) => isAwaitingJob(j)) ??
                sortedJobs[0] ??
                null
              if (isActiveJob(job)) hasRunning = true
              const version = scene.initialized ? scene.version : null
              const poster = version
                ? `${studioHttpApi().config.baseUrl}/projects/${encodeURIComponent(id)}/poster?version=${version}`
                : undefined
              const events = extractJobEvents(jobs)
              return [
                id,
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
                id,
                {
                  version: null,
                  job: null,
                  events: [],
                  partial: true,
                  error: errorMessage(err, '读取项目状态失败'),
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
    void read()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      alive = false
      if (timer) clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [ids, revision])

  const initialLoading = loading && !projects.length
  const directoryVisible = !initialLoading && !initialFailed && !isChronicle
  const resultsRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const pendingFocusSearch = useRef(false)
  const listState = useRef<ProjectsListState>({ q, filter, sort, scrollTop: initial.scrollTop })
  const lastScroll = useRef(initial.scrollTop)
  const pendingScroll = useRef(initial.scrollTop)

  useEffect(() => {
    saveViewMode(viewMode)
  }, [viewMode])

  useEffect(() => {
    if (emptyLibrary) {
      pendingScroll.current = 0
      lastScroll.current = 0
    }
    listState.current = { q, filter, sort, scrollTop: lastScroll.current }
    saveListState(listState.current)
  }, [q, filter, sort, emptyLibrary])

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
      if (e.defaultPrevented || e.isComposing || e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey || !projects.length) return
      const target = e.target as HTMLElement | null
      if (target?.closest('input, textarea, [contenteditable], [role=dialog], [role=menu], [role=alertdialog]')) return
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
    const results = resultsRef.current
    if (!directoryVisible || !results) return
    let frame = 0
    const save = () => {
      frame = 0
      saveListState({ ...listState.current, scrollTop: lastScroll.current })
    }
    const onScroll = () => {
      if (pendingScroll.current || !results.isConnected) return
      lastScroll.current = results.scrollTop
      if (!frame) frame = requestAnimationFrame(save)
    }
    results.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      results.removeEventListener('scroll', onScroll)
      if (frame) cancelAnimationFrame(frame)
      save()
      pendingScroll.current = lastScroll.current
    }
  }, [directoryVisible])

  useEffect(() => {
    const results = resultsRef.current
    if (!directoryVisible || !results || !pendingScroll.current || loading || !projects.length) return
    if (filter !== 'all' && projects.some((p) => !states[p.id])) return
    results.scrollTop = pendingScroll.current
    lastScroll.current = results.scrollTop
    pendingScroll.current = 0
  }, [directoryVisible, projects, loading, states, filter])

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
        const film = matched?.artifactPath ? studioHttpApi().artifacts.contentUrl(focusProject.id, matched.artifactPath) : undefined
        setFocusEditSummary({ key, text, film })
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
  const panelRef = useSlidingIndicator({ activeKey: panel })
  const viewRef = useSlidingIndicator({ activeKey: viewMode })
  const chipsRef = useSlidingIndicator({ activeKey: streamChip, deps: [streamAttentionCount, streamRunningCount, streamDoneCount] })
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
  const missingSnapshots = projects.filter(p => !states[p.id]).length
  const failedSnapshots = projects.filter(p => states[p.id]?.error).length
  const noSnapshots = projects.length > 0 && failedSnapshots === projects.length
  const hasInsights = projects.length > 0 && (!noSnapshots || contactItems.length >= 2)
  const hasBothPanels = hasInsights && projects.length > 0
  const waitingForVersions = pageMode === 'directory' && filter !== 'all' && missingSnapshots > 0
  const visible = queryProjects(projects, { q, filter, sort }, states)

  const coverKey = (p: ProjectSummary, s: Snapshot | undefined, src: string) => `${p.id}:${s?.version}:${src}`
  const refresh = () => {
    setRevision((v) => v + 1)
    setFailedCovers(new Set())
    onRefresh()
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
      setRenameError(errorMessage(err, '重命名失败，请重试'))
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
      toast(errorMessage(err, '归档失败，请重试'))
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
      setPurgeError(errorMessage(err, '删除失败，请重试'))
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
          {!p.planned && <CacheAction projectId={p.id} />}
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
    <Button className="pj-create-btn" onClick={onCreate} aria-haspopup="dialog">
      <UiIcon icon={SemIcons.plus} size="sm" />
      新建项目
    </Button>
  )

  const filters: MenuOption[] = [
    { value: 'all', label: '全部项目', count: projects.length },
    { value: 'draft', label: '暂无版本', count: draftCount },
    { value: 'rendered', label: '已有版本', count: renderedCount },
  ]

  const statusWarning = failedSnapshots > 0 && !readError && (
    <NoticeBanner
      tone="warn"
      title={noSnapshots ? '暂时读不到制作记录' : String(failedSnapshots) + ' 部作品的制作记录未更新'}
      body={noSnapshots ? '仍可打开项目，稍后再试。' : '汇总仅包含已读取的记录。'}
      action={{ label: '重试读取', icon: 'refresh', onClick: refresh, disabled: loading }}
    />
  )

  const [hoverFilm, setHoverFilm] = useState('')
  const focusSnap = focusProject ? states[focusProject.id] : undefined
  const focusCoverSrc = focusProject
    ? [focusProject.cover, focusSnap?.poster].find((src) => src && !failedCovers.has(coverKey(focusProject, focusSnap, src)))
    : undefined
  const focusKey = focusProject && focusVersion ? `${focusProject.id}:${focusVersion}` : ''
  const focusFilm = focusEditSummary.key === focusKey ? focusEditSummary.film : undefined
  const focusNote =
    focusKey && focusEditSummary.key === focusKey && focusEditSummary.text
      ? `上次修改：${focusEditSummary.text}`
      : focusProject?.tagline || ''

  return (
    <section className="pj-page" data-mode={isChronicle ? 'chronicle' : 'directory'} aria-label="我的创作项目">
      {isChronicle && <ChronicleAmbientBackdrop now={now} scene={scene} />}

      {initialLoading ? (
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
      ) : isChronicle ? (
        <div className="pj-chronicle" key="chronicle">
          {/* 1. 时序开场 */}
          <header className="pj-opening">
            <div className="pj-opening-bar">
              <div className="pj-opening-date">
                <span className="pj-date-stamp">我的创作 · {buildDateStamp(now)}</span>
                <WindowScenePicker scene={scene} choice={sceneChoice} onChange={choice => {
                  setSceneChoice(choice)
                  saveScene(choice)
                }} />
              </div>
              <div className="pj-opening-actions">
                <HintTooltip label="刷新项目" side="bottom" sideOffset={8}>
                  <Button
                    className="pj-refresh"
                    variant="ghost"
                    size="icon-sm"
                    onClick={refresh}
                    disabled={loading}
                    aria-label="刷新项目"
                  >
                    <UiIcon icon={SemIcons.refresh} size="sm" className={loading ? 'ico-spin' : undefined} />
                  </Button>
                </HintTooltip>
                {projects.length > 0 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="pj-dir-toggle"
                    onClick={() => openDirectory(false)}
                  >
                    <UiIcon icon={SemIcons.gridView} size="xs" />
                    <span>目录管理 · {projects.length}</span>
                  </Button>
                )}
                {createButton}
              </div>
            </div>

            <div className="pj-opening-title">
              <h1>{buildGreetingTitle(now, projects.length)}</h1>
            </div>

            <p className="pj-poetic">
              <UiIcon icon={SemIcons.sparkles} size="xs" className="pj-poetic-ico" />
              <span>{missingSnapshots ? '正在读取制作记录…' : failedSnapshots
                ? '最近更新的作品仍可继续编辑。' : chronicle.poeticLine}</span>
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
          {statusWarning}

          {hasBothPanels && (
            <div ref={panelRef} className="pj-panel-switch pj-seg fm-slide fm-slide-track" role="group" aria-label="创作首页视图">
              <span className="fm-slide-thumb" aria-hidden="true" />
              <Button variant="ghost" size="sm" className="pj-seg-btn" aria-pressed={panel === 'works'}
                onClick={() => setPanel('works')}>近期作品</Button>
              <Button variant="ghost" size="sm" className="pj-seg-btn" aria-pressed={panel === 'insights'}
                onClick={() => setPanel('insights')}>{noSnapshots ? '近期定格' : '创作概览'}</Button>
            </div>
          )}

          <div className="pj-dashboard" data-panel={hasBothPanels ? panel : undefined}>
            {!projects.length && <EmptyState icon="creations" title="新建的项目会显示在这里" />}
            {hasInsights && <div className="pj-insights">
              {!noSnapshots && <StudioChronicleBoard
                loading={missingSnapshots > 0}
                summary={chronicle}
                range={range}
                onRangeChange={setRange}
                onOpenProject={onOpen}
                projectTotal={projects.length}
              />}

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
                              <ViewfinderPlate name={p.name} compact={viewMode === 'list'} />
                            )}
                            {p.duration > 0 && Number.isFinite(p.duration) && (
                              <span className="pj-duration">{formatClock(p.duration)}</span>
                            )}
                          </span>
                          <span className="pj-frame-foot">
                            <span className="pj-frame-index" aria-hidden="true">{frameCode}</span>
                            <strong className="pj-frame-name" title={p.name}>{p.name}</strong>
                            {aspect && <span className="pj-frame-aspect">{aspect}</span>}
                            <span className="pj-mono-meta">{s?.version ? `v${s.version}` : resolveProjectStatus(p).label}</span>
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </section>
              )}
            </div>}

            {projects.length > 0 && <div className="pj-works">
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
                      onPointerEnter={e => {
                        if (e.pointerType === 'mouse' && focusFilm && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
                          setHoverFilm(focusFilm)
                        }
                      }}
                      onPointerLeave={() => setHoverFilm('')}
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
                        {hoverFilm && hoverFilm === focusFilm && <video
                          key={hoverFilm} src={hoverFilm} muted autoPlay playsInline aria-hidden="true"
                          onTimeUpdate={e => { if (e.currentTarget.currentTime >= 5) e.currentTarget.pause() }}
                          onError={() => setHoverFilm('')} />}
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

              <section className="pj-stream" aria-label="近期创作脉络">
                <div className="pj-stream-head">
                  <div ref={chipsRef} className="pj-chips fm-slide" role="group" aria-label="脉络状态快筛">
                    <span className="fm-slide-thumb" aria-hidden="true" />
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
                    const poster = [p.cover, s?.poster].find(src => src && !failedCovers.has(coverKey(p, s, src)))
                    const failed = status.tone === 'failed'
                    const note = failed || isAwaitingJob(s?.job) || isActiveJob(s?.job) ? describeFocusAction(p, s) : p.tagline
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
                            {poster ? <img src={poster} alt="" loading="lazy"
                              onError={() => setFailedCovers(prev => new Set([...prev, coverKey(p, s, poster)]))} />
                              : projectMonogramOf(p.name) || '片'}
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
            </div>}
          </div>
        </div>
      ) : (
        /* 按需展开的完整目录管理视图（及 embedded 嵌入态） */
        <div className="pj-library" key="directory">
          <header className="pj-heading">
            <div className="pj-location">
              {!embedded && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="pj-back-btn"
                  aria-label="时光汇总"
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
                      if (e.key === 'ArrowDown' || (e.key === 'Enter' && q.trim())) {
                        const first = resultsRef.current?.querySelector<HTMLButtonElement>('button.pj-open')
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
                <div ref={viewRef} className="pj-view fm-slide fm-slide-track" role="group" aria-label="项目展示方式">
                  <span className="fm-slide-thumb" aria-hidden="true" />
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
                {createButton}
              </div>
            )}
            {!projects.length && createButton}
          </header>

          {readError && (
            <NoticeBanner
              tone="error"
              title="刷新项目失败"
              body={readError}
              action={{ label: '重试读取', onClick: refresh, icon: 'refresh', disabled: loading }}
            />
          )}
          {statusWarning}

          <div className="pj-results" ref={resultsRef}>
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
            ) : !projects.length ? (
              <EmptyState icon="creations" title="新建的项目会显示在这里" />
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
                            <ViewfinderPlate name={p.name} compact={viewMode === 'list'} />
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

interface CacheStats {
  reclaimableBytes: number
  removedBytes: number
}

/** 菜单展开时才读取当前项目，避免目录列表逐项扫描磁盘。 */
function CacheAction({ projectId }: { projectId: string }) {
  const [bytes, setBytes] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const path = '/projects/' + encodeURIComponent(projectId) + '/cache'
  useEffect(() => {
    const controller = new AbortController()
    void studioHttpApi().http.get<CacheStats>(path, { signal: controller.signal }).then(stats => {
      if (!controller.signal.aborted) setBytes(Number.isSafeInteger(stats.reclaimableBytes) ? stats.reclaimableBytes : -1)
    }).catch(() => { if (!controller.signal.aborted) setBytes(-1) })
    return () => controller.abort()
  }, [path])

  const clear = async () => {
    if (!bytes || bytes < 0 || busy) return
    setBusy(true)
    try {
      const result = await studioHttpApi().http.data<CacheStats>('DELETE', path)
      setBytes(result.reclaimableBytes)
      toast('已清理项目缓存，释放 ' + formatBytes(result.removedBytes))
    } catch (error) {
      toast(errorMessage(error, '缓存清理失败，请稍后重试'))
    } finally { setBusy(false) }
  }
  return <DropdownMenuItem disabled={busy || !bytes || bytes < 0}
    onSelect={event => { event.preventDefault(); void clear() }}>
    <UiIcon icon={SemIcons.archive} size="sm" />
    <span className="flex flex-col gap-1">
      <span>{busy ? '正在清理…' : '清理项目缓存'}</span>
      <span className="text-[11px] tabular-nums text-muted-foreground">
        {bytes === null ? '正在统计…' : bytes < 0 ? '暂时无法统计' : '可释放 ' + formatBytes(bytes)} · 历史截帧与过期预览
      </span>
    </span>
  </DropdownMenuItem>
}
