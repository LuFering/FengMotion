import { useEffect, useState } from 'react'
import { UiIcon, SemIcons, STATUS_ICON } from '@/shared/icons/UiIcon'
import { Grid01, List, MessageSquare01 } from '@untitledui/icons'
import { STAGE_LABEL, type ProjectSummary } from './model/projects'
import { formatRecentTime } from '@/shared/lib/time'
import { studioHttpApi } from '@/api'
import { listCreationJobs, type CreationJob } from '@/features/creation/services/creationClient'
import type { ProjectSceneState } from '@/api/taskClient'
import { Button } from '@/shared/ui/button'
import { MenuSelect } from '@/shared/components/MenuSelect'
import './styles/projects-home.css'

type Snapshot = {
  version: number | null
  job: CreationJob | null
  error: string
  poster?: string
  size?: { width: number; height: number }
}
type ProjectFilter = 'all' | 'draft' | 'rendered'
type StatusTone = 'unknown' | 'idle' | 'running' | 'done' | 'failed'
type ViewMode = 'grid' | 'list'
type SortBy = 'updated' | 'name'

const VIEW_MODE_KEY = 'fm-projects-view-v1'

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

function loadViewMode(embedded: boolean): ViewMode {
  try {
    const saved = localStorage.getItem(VIEW_MODE_KEY)
    if (saved === 'grid' || saved === 'list') return saved
  } catch {
    // 存储不可用（隐私模式等）时静默回退默认值
  }
  return embedded ? 'list' : 'grid'
}

/** 网格卡片与列表行共用的项目派生数据，避免两套视图各算一遍、互相漂移。 */
function buildCardView(p: ProjectSummary, s: Snapshot | undefined, failedCovers: Set<string>) {
  const coverKey = `${p.id}:${s?.version}`
  const coverSrc = !failedCovers.has(coverKey) ? p.cover || s?.poster : undefined
  const hasVersion = Boolean(s?.version)
  const status = describeStatus(p, s)
  const isFailed = status.tone === 'failed'
  const subtitle = isFailed ? s?.job?.error || '上次制作未完成' : p.tagline
  const facts = [
    s?.version ? `工程 v${s.version}` : '',
    p.duration > 0 ? `${p.duration.toFixed(1)} 秒` : '',
    s?.size ? `${s.size.width}×${s.size.height}` : '',
  ]
    .filter(Boolean)
    .join(' · ')
  const updated = formatRecentTime(p.updatedAt)
  return { coverKey, coverSrc, hasVersion, status, isFailed, subtitle, facts, updated, version: s?.version ?? null }
}

export function ProjectsHome({
  projects,
  loading,
  error,
  onRefresh,
  onCreate,
  onOpen,
  onChat,
  embedded = false,
}: {
  projects: ProjectSummary[]
  loading: boolean
  error: string | null
  onRefresh: () => void
  onCreate: () => Promise<unknown>
  onOpen: (id: string, mode: 'conversation' | 'production') => void
  onChat: () => void
  embedded?: boolean
}) {
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<ProjectFilter>('all')
  const [sortBy, setSortBy] = useState<SortBy>('updated')
  const [viewMode, setViewModeState] = useState<ViewMode>(() => loadViewMode(embedded))
  const [creating, setCreating] = useState(false)
  const [failure, setFailure] = useState('')
  const [failedCovers, setFailedCovers] = useState<Set<string>>(new Set())
  const [states, setStates] = useState<Record<string, Snapshot>>({})
  const ids = projects.map((p) => p.id).join(',')

  const setViewMode = (mode: ViewMode) => {
    setViewModeState(mode)
    try {
      localStorage.setItem(VIEW_MODE_KEY, mode)
    } catch {
      // 存储不可用时仅保留当次会话内的切换
    }
  }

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
  }, [ids])

  const renderedCount = projects.filter((p) => Boolean(states[p.id]?.version) || p.stage === 'done').length
  const draftCount = Math.max(0, projects.length - renderedCount)
  const readError = error === null ? null : error.trim() || '暂时读不到项目，请稍后重试。'
  const countsKnown = projects.length > 0 || (!loading && !readError)
  const countsText = renderedCount > 0 ? `${projects.length} 个项目 · ${renderedCount} 部已出片` : `${projects.length} 个项目`

  const sorted = projects
    .filter((p) => {
      const matchText = `${p.name} ${p.tagline}`.toLowerCase().includes(q.toLowerCase())
      if (!matchText) return false
      const hasRender = Boolean(states[p.id]?.version) || p.stage === 'done'
      if (filter === 'rendered') return hasRender
      if (filter === 'draft') return !hasRender
      return true
    })
    .sort((a, b) => (sortBy === 'name' ? a.name.localeCompare(b.name, 'zh-CN') : b.updatedAt.localeCompare(a.updatedAt)))

  const createProject = () => {
    setCreating(true)
    setFailure('')
    void onCreate()
      .catch((e) => setFailure(e instanceof Error ? e.message : '创建失败'))
      .finally(() => setCreating(false))
  }

  return (
    <section className={`pj-page${embedded ? ' pj-page-embedded' : ''}`} aria-label="我的创作项目">
      <header className="pj-header">
        <div className="pj-header-title">
          <h1>{embedded ? '全部项目' : <>我的<em className="pj-header-accent">创作</em></>}</h1>
          {countsKnown && <span className="pj-count num">{countsText}</span>}
        </div>
        <div className="pj-header-actions">
          <Button variant="outline" size="sm" onClick={onChat}>
            <UiIcon icon={MessageSquare01} size="sm" />
            {embedded ? '返回对话' : '直接进入对话'}
          </Button>
          <Button size="sm" disabled={creating} onClick={createProject}>
            <UiIcon icon={SemIcons.plus} size="sm" />
            {creating ? '正在创建…' : '新建项目'}
          </Button>
        </div>
      </header>

      <div className="pj-tools">
        <div className="pj-filter" role="group" aria-label="按制作阶段筛选">
          <button type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>
            全部 {countsKnown && <span className="num">{projects.length}</span>}
          </button>
          <button type="button" aria-pressed={filter === 'draft'} onClick={() => setFilter('draft')}>
            草稿 {countsKnown && <span className="num">{draftCount}</span>}
          </button>
          <button type="button" aria-pressed={filter === 'rendered'} onClick={() => setFilter('rendered')}>
            时间线 {countsKnown && <span className="num">{renderedCount}</span>}
          </button>
        </div>
        <div className="pj-tools-right">
          <label className="pj-search">
            <UiIcon icon={SemIcons.search} size="sm" />
            <input value={q} onChange={(e) => setQ(e.target.value)} aria-label="搜索项目" placeholder="搜索项目或简介" />
          </label>
          <MenuSelect
            label=""
            value={sortBy}
            onChange={(v) => setSortBy(v === 'name' ? 'name' : 'updated')}
            options={[
              { value: 'updated', label: '最近更新' },
              { value: 'name', label: '名称排序' },
            ]}
            ariaLabel="排序方式"
            quiet
            alwaysShowValue
          />
          <div className="pj-view-toggle" role="group" aria-label="切换视图">
            <button type="button" aria-pressed={viewMode === 'grid'} title="画廊视图" aria-label="画廊视图" onClick={() => setViewMode('grid')}>
              <UiIcon icon={Grid01} size="sm" />
            </button>
            <button type="button" aria-pressed={viewMode === 'list'} title="列表视图" aria-label="列表视图" onClick={() => setViewMode('list')}>
              <UiIcon icon={List} size="sm" />
            </button>
          </div>
          <button type="button" className="pj-refresh" onClick={onRefresh} aria-label="刷新项目" title="刷新项目">
            <UiIcon icon={SemIcons.refresh} size="sm" />
          </button>
        </div>
      </div>

      {(readError || failure) && (
        <p className="pj-alert" role="alert">
          {readError || failure}
          {readError && <Button type="button" variant="ghost" size="sm" onClick={onRefresh}>重试读取</Button>}
        </p>
      )}

      {loading && !projects.length ? (
        viewMode === 'grid' ? (
          <ul className="pj-grid" role="status" aria-label="正在读取项目">
            {Array.from({ length: 8 }, (_, i) => (
              <li key={i} className="pj-entry pj-card pj-card-skel" aria-hidden="true">
                <div className="pj-card-stage">
                  <span className="fm-skeleton-media" />
                </div>
                <div className="pj-card-body">
                  <span className="fm-skeleton-line fm-skeleton-line-wide" />
                  <span className="fm-skeleton-line" />
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <ul className="pj-rows" role="status" aria-label="正在读取项目">
            {Array.from({ length: 5 }, (_, i) => (
              <li key={i} className="pj-entry pj-entry-skel" aria-hidden="true">
                <div className="pj-open">
                  <span className="fm-skeleton-media pj-thumb" />
                  <div className="pj-copy">
                    <span className="fm-skeleton-line fm-skeleton-line-wide" />
                    <span className="fm-skeleton-line" />
                  </div>
                  <div className="pj-status">
                    <span className="fm-skeleton-line" />
                  </div>
                  <span className="fm-skeleton-line" />
                </div>
              </li>
            ))}
          </ul>
        )
      ) : !countsKnown ? null : !sorted.length ? (
        <div className="pj-empty">
          <UiIcon icon={SemIcons.film} size="xl" />
          <h2>{q || filter !== 'all' ? '没有匹配的项目' : '从你的第一个作品开始'}</h2>
          {(q || filter !== 'all') && <p>换个关键词，或切回「全部」查看。</p>}
          <div className="pj-empty-actions">
            {(q || filter !== 'all') && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setQ('')
                  setFilter('all')
                }}
              >
                清空筛选
              </Button>
            )}
            {!projects.length && (
              <Button size="sm" disabled={creating} onClick={createProject}>
                <UiIcon icon={SemIcons.plus} size="sm" />
                {creating ? '正在创建…' : '新建项目'}
              </Button>
            )}
          </div>
        </div>
      ) : viewMode === 'grid' ? (
        <ul className="pj-grid">
          {sorted.map((p) => {
            const { coverKey, coverSrc, hasVersion, status, isFailed, subtitle, updated, version } = buildCardView(p, states[p.id], failedCovers)
            return (
              <li key={p.id} className={`pj-entry pj-card${isFailed ? ' is-failed' : ''}`}>
                <button
                  type="button"
                  className="pj-card-hit"
                  onClick={() => onOpen(p.id, hasVersion ? 'production' : 'conversation')}
                  aria-label={`打开项目：${p.name}（${hasVersion ? '进入工作台' : '进入对话'}）`}
                />
                <div className="pj-card-stage">
                  {coverSrc ? (
                    <img
                      src={coverSrc}
                      alt=""
                      loading="lazy"
                      onError={() => setFailedCovers((prev) => new Set([...prev, coverKey]))}
                    />
                  ) : (
                    <span className="pj-card-slate" aria-hidden="true">
                      <span className="pj-card-slate-corner tl" />
                      <span className="pj-card-slate-corner tr" />
                      <span className="pj-card-slate-corner bl" />
                      <span className="pj-card-slate-corner br" />
                      <UiIcon icon={SemIcons.film} size="lg" className="pj-card-slate-icon" />
                      <span className="pj-card-slate-stage">{STAGE_LABEL[p.stage] ?? '草稿'}</span>
                    </span>
                  )}
                  {version ? <span className="pj-card-badge pj-card-badge-version num">v{version}</span> : null}
                  {p.duration > 0 ? (
                    <span className="pj-card-badge pj-card-badge-duration num">{p.duration.toFixed(1)}s</span>
                  ) : null}
                  <div className="pj-card-hover-bar">
                    <button
                      type="button"
                      className="pj-card-cta"
                      onClick={() => onOpen(p.id, hasVersion ? 'production' : 'conversation')}
                    >
                      {hasVersion ? '进入工作台' : '打开项目'}
                    </button>
                    <button
                      type="button"
                      className="pj-card-chat"
                      title="打开对话"
                      aria-label={`进入 ${p.name} 对话`}
                      onClick={() => onOpen(p.id, 'conversation')}
                    >
                      <UiIcon icon={MessageSquare01} size="sm" />
                    </button>
                  </div>
                </div>
                <div className="pj-card-body">
                  <strong className="pj-card-title" title={p.name}>{p.name}</strong>
                  <span className={`pj-card-desc${isFailed ? ' is-failure' : ''}`} title={subtitle || undefined}>
                    {subtitle}
                  </span>
                  <div className="pj-card-foot">
                    <span className="pj-status" data-tone={status.tone}>
                      <span>
                        <UiIcon
                          icon={STATUS_ICON[status.tone].icon}
                          size="xs"
                          tone={STATUS_ICON[status.tone].tone}
                          className={STATUS_ICON[status.tone].spin ? 'ico-spin' : undefined}
                        />
                        {status.label}
                      </span>
                    </span>
                    {updated ? (
                      <time className="pj-time num" dateTime={p.updatedAt} title={formatProjectDateTitle(p.updatedAt)}>
                        {updated}
                      </time>
                    ) : (
                      <span className="pj-time" aria-hidden="true" />
                    )}
                  </div>
                </div>
              </li>
            )
          })}
        </ul>
      ) : (
        <ul className="pj-rows">
          {sorted.map((p) => {
            const { coverKey, coverSrc, hasVersion, status, isFailed, subtitle, facts, updated } = buildCardView(p, states[p.id], failedCovers)
            return (
              <li key={p.id} className={`pj-entry${isFailed ? ' is-failed' : ''}`}>
                <button
                  type="button"
                  className="pj-open"
                  onClick={() => onOpen(p.id, hasVersion ? 'production' : 'conversation')}
                  aria-label={`打开项目：${p.name}（${hasVersion ? '进入工作台' : '进入对话'}）`}
                >
                  <span className={`pj-thumb${coverSrc ? '' : ' pj-thumb-empty'}`}>
                    {coverSrc ? (
                      <img
                        src={coverSrc}
                        alt=""
                        loading="lazy"
                        onError={() => setFailedCovers((prev) => new Set([...prev, coverKey]))}
                      />
                    ) : (
                      <span className="pj-plain">
                        <UiIcon icon={SemIcons.film} size="md" />
                      </span>
                    )}
                  </span>

                  <span className="pj-copy">
                    <strong title={p.name}>{p.name}</strong>
                    {subtitle && (
                      <span className={isFailed ? 'is-failure' : undefined} title={subtitle}>
                        {subtitle}
                      </span>
                    )}
                  </span>

                  <span className="pj-status" data-tone={status.tone}>
                    <span>
                      <UiIcon
                        icon={STATUS_ICON[status.tone].icon}
                        size="xs"
                        tone={STATUS_ICON[status.tone].tone}
                        className={STATUS_ICON[status.tone].spin ? 'ico-spin' : undefined}
                      />
                      {status.label}
                    </span>
                    {facts && (
                      <small className="num" title={facts}>
                        {facts}
                      </small>
                    )}
                  </span>

                  {updated ? (
                    <time className="pj-updated num" dateTime={p.updatedAt} title={formatProjectDateTitle(p.updatedAt)}>
                      {updated}
                    </time>
                  ) : (
                    <span className="pj-updated" aria-hidden="true" />
                  )}
                </button>

                {hasVersion ? (
                  <button
                    type="button"
                    className="pj-edit"
                    aria-label={`进入 ${p.name} 对话`}
                    title="打开对话"
                    onClick={() => onOpen(p.id, 'conversation')}
                  >
                    <UiIcon icon={MessageSquare01} size="sm" />
                  </button>
                ) : (
                  <span className="pj-edit-slot" aria-hidden="true" />
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
