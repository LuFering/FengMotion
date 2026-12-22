import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import '@/features/workflow/styles/workflow-page-chrome.css'
/**
 * 工作流（v5 重构 · 活体蓝图展台 + 配方匣）
 *
 * 内容模型对齐 workflow-v0.1.1：Prompt-first 是默认创作路径（首页主入口），
 * Structured 是按需的阶段+Gate 协议（次级入口）；来源技能步骤流程同步后端台账只读摘要。
 * 数据经 workflowService 与 skillWorkflow.summaries。
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { UiIcon, SemIcons, STATUS_ICONS } from '@/shared/icons/UiIcon'
import { RUN_STATUS_TXT } from './model/editorNodes'
import { EmptyState } from '@/shared/components/fm/EmptyState'
import { ErrorState } from '@/shared/components/fm/ErrorState'
import { documentsStatus, initializeDocuments, subscribeDocuments } from '@/shared/local-documents/localDocuments'
import { toast } from '@/shared/lib/toast'
import { WF_PRESETS, promptFirstGraph, structuredGraph, type WfPath } from './model/workflowTemplates'
import { workflowService, type WorkflowDef, type WorkflowRun } from './services/workflowService'
import { buildGraphFromSkillPreset } from './services/workflowPresetBinding'
import { workflowArtifactMedia } from './services/workflowGraph'
import { studioHttpApi } from '@/api'
import type { WorkflowPreset } from '@/api/skillPresets'
import type { AvailableSkill } from '@/api/skills'
import { getSkillIntegration } from '@/api/skillIntegrations'
import {
  listSkillWorkflowSummaries,
  skillWorkflowArtifactUrl,
  type SkillWorkflowOverallStatus,
  type SkillWorkflowSummary,
} from '@/api/skillWorkflow'
import { useProjects } from '@/features/project/hooks/useProjects'
import { workflowBrief, workflowProjectLabel } from './services/workflowPresentation'
import { WorkflowGraphPreview } from './components/WorkflowGraphPreview'
import {
  WorkflowArchetypeGlyph,
  WorkflowBlueprintStage,
  type BlueprintStateKey,
} from './components/WorkflowBlueprintStage'
import { MenuSelect } from '@/shared/components/MenuSelect'
import { GithubImportPanel } from './components/import/GithubImportPanel'
import { WorkflowEditor } from './WorkflowEditor'
import './styles/workflow.css'
import './styles/workflow-editor.css'
import './styles/workflow-library.css'
import './styles/workflow-nodes.css'
import './styles/workflow-controls.css'

type Page = { kind: 'home' } | { kind: 'create' } | { kind: 'editor'; id: string }
type QuickStartKind = 'prompt-first' | 'structured' | 'blank'

function displayWorkflowName(name: string): string {
  return name.trim() || '未命名工作流'
}

/**
 * 删除工作流的确认文案：绑定项目或来源技能步骤流程时，必须明确说明删除后会解除哪些关联，
 * 而不是只给一句通用删除提示（#23）。
 */
export function workflowDeleteWarning(
  workflow: Pick<WorkflowDef, 'name' | 'projectId' | 'sourceSkillId' | 'sourceGraphMode'>,
  projectLabel: string,
): string {
  const name = displayWorkflowName(workflow.name)
  const isSkill = workflow.sourceGraphMode === 'steps-v1' || !!workflow.sourceSkillId
  if (workflow.projectId) {
    const project = projectLabel.trim() || workflow.projectId
    const impact = isSkill
      ? `该工作流已关联项目「${project}」并绑定来源技能步骤流程，删除后将解除项目关联与技能工作流绑定。`
      : `该工作流已关联项目「${project}」，删除后将解除项目关联。`
    return `删除「${name}」？${impact}此操作不可撤销。`
  }
  if (isSkill) return `删除「${name}」？该工作流绑定了来源技能步骤流程，删除后将解除技能工作流绑定。此操作不可撤销。`
  return `删除「${name}」？此操作不可撤销。`
}

function fmtTime(iso: string, withSeconds = false): string {
  const d = new Date(iso)
  const now = new Date()
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  const ss = withSeconds ? `:${String(d.getSeconds()).padStart(2, '0')}` : ''
  if (d.toDateString() === now.toDateString()) return `今天 ${hh}:${mm}${ss}`
  return `${d.getMonth() + 1}月${d.getDate()}日 ${hh}:${mm}${ss}`
}

function summaryBadge(summary: SkillWorkflowSummary): { text: string; s: BlueprintStateKey } | null {
  const map: Record<SkillWorkflowOverallStatus, { text: string; s: BlueprintStateKey } | null> = {
    running: { text: summary.currentStepIndex != null ? `进行中 · 第 ${summary.currentStepIndex + 1} 步` : '进行中', s: 'running' },
    awaiting_confirmation: { text: '等你确认', s: 'waiting' },
    needs_input: { text: '等你补充', s: 'waiting' },
    failed: { text: '步骤失败', s: 'failed' },
    cancelled: { text: '已停止', s: 'failed' },
    completed: { text: summary.canRender ? '可去出片' : '步骤已完成', s: 'done' },
    idle: null,
  }
  return map[summary.overallStatus]
}

export interface WorkflowProps { onOpenProject?: (projectId: string) => void; onOpenWorkbench?: (projectId: string) => void }

export function Workflow({ onOpenProject, onOpenWorkbench }: WorkflowProps = {}) {
  const docState = useSyncExternalStore(subscribeDocuments, documentsStatus, documentsStatus)
  const [page, setPage] = useState<Page>({ kind: 'home' })
  const [library, setLibrary] = useState(() => ({ workflows: workflowService.listWorkflows(), runs: workflowService.listRuns() }))
  const [presetStudioOpen, setPresetStudioOpen] = useState(false)
  const [presetsTick, setPresetsTick] = useState(0)
  const refresh = useCallback(() => setLibrary({ workflows: workflowService.listWorkflows(), runs: workflowService.listRuns() }), [])
  const { workflows, runs } = library

  useEffect(() => {
    refresh()
  }, [docState.ready, docState.epoch, docState.error, refresh])

  const usePreset = (preset: WorkflowPreset) => {
    try {
      const wf = workflowService.createFromSkillPreset(preset, `${preset.name || preset.mapping.name}工作流`)
      setPresetStudioOpen(false)
      setPage({ kind: 'editor', id: wf.id })
    } catch (error) { toast(error instanceof Error ? error.message : '工作流创建失败，请重试。') }
  }

  const createFromSkill = async (skill: AvailableSkill) => {
    try {
      const integration = skill.builtin ? null : await getSkillIntegration(skill.id)
      if (integration?.spec.purpose === 'helper') {
        toast('这项技能用于辅助制作，可在已选工作流中通过检索使用。原文件已保留，无需另建出片工作流。')
        return
      }
      const wf = workflowService.createFromSourceSkill(skill, undefined, {
        integrationRevision: integration?.revision || undefined,
        ...(integration && integration.revision > 0 && integration.spec.purpose === 'video' ? { integration } : {}),
      })
      setPresetStudioOpen(false)
      setPage({ kind: 'editor', id: wf.id })
    } catch (error) { toast(error instanceof Error ? error.message : '工作流创建失败，请重试。') }
  }

  const quickCreate = useCallback((kind: QuickStartKind) => {
    try {
      const wf = kind === 'blank'
        ? workflowService.createEmpty('未命名工作流')
        : kind === 'structured'
          ? workflowService.createFromPath('structured', 'general', '分阶段工作流')
          : workflowService.createFromPath('prompt-first', 'general', '未命名工作流')
      refresh()
      setPage({ kind: 'editor', id: wf.id })
    } catch (error) {
      toast(error instanceof Error ? error.message : '工作流创建失败，请重试。')
    }
  }, [refresh])

  const importPanel = presetStudioOpen && (
    <GithubImportPanel
      open={presetStudioOpen}
      onClose={() => setPresetStudioOpen(false)}
      onPresetsChanged={() => setPresetsTick((n) => n + 1)}
      onUsePreset={usePreset}
      onCreateWorkflow={createFromSkill}
    />
  )

  if (page.kind === 'editor') {
    return (
      <div className="wfl">
        <WorkflowEditor workflowId={page.id} onBack={() => { setPage({ kind: 'home' }); refresh() }} onOpenProject={onOpenProject} onOpenWorkbench={onOpenWorkbench} />
      </div>
    )
  }

  if (page.kind === 'create') {
    return (
      <div className="wfl">
        <CreatePage
          presetsTick={presetsTick}
          onBack={() => setPage({ kind: 'home' })}
          onOpenPresets={() => setPresetStudioOpen(true)}
          onCreated={(id) => setPage({ kind: 'editor', id })}
        />
        {importPanel}
      </div>
    )
  }

  return (
    <div className="wfl">
      <WorkflowHome
        workflows={workflows}
        runs={runs}
        backendReady={docState.ready}
        docError={docState.error}
        onOpen={(id) => setPage({ kind: 'editor', id })}
        onCreate={() => setPage({ kind: 'create' })}
        onQuickCreate={quickCreate}
        onOpenPresets={() => setPresetStudioOpen(true)}
        onChanged={refresh}
      />
      {importPanel}
    </div>
  )
}

interface EnrichedWorkflow {
  w: WorkflowDef
  isSkillSteps: boolean
  liveSummary?: SkillWorkflowSummary
  count: number
  checkpointCount: number
  stateKey: BlueprintStateKey
  runLabel: string
  shortStatus: string
  stateSub: string
  projectLabel: string
  poster: { url: string; kind: 'image' | 'video' } | null
  kind: string
  stamp: string
  sameMinute: boolean
  briefText: string
  hasBrief: boolean
}

function WorkflowHome(props: {
  workflows: WorkflowDef[]
  runs: WorkflowRun[]
  backendReady: boolean
  docError: string
  onOpen: (id: string) => void
  onCreate: () => void
  onQuickCreate: (kind: QuickStartKind) => void
  onOpenPresets: () => void
  onChanged: () => void
}) {
  const projects = useProjects()
  const [query, setQuery] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const [filter, setFilter] = useState<'all' | 'skill' | 'used'>('all')
  const [sort, setSort] = useState('updated')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [moreOpen, setMoreOpen] = useState(false)
  const [deleting, setDeleting] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const [summaries, setSummaries] = useState<Record<string, SkillWorkflowSummary>>({})
  const searchInputRef = useRef<HTMLInputElement | null>(null)
  const moreRef = useRef<HTMLDivElement | null>(null)

  /* 批量只读同步来源技能工作流的真实步骤进度（不自动 run，接口不可用时静默降级） */
  const skillProjectKey = useMemo(() => {
    const ids = props.workflows
      .filter((w) => w.sourceSkillId && w.projectId)
      .map((w) => w.projectId!)
    return Array.from(new Set(ids)).sort().join(',')
  }, [props.workflows])

  useEffect(() => {
    if (!skillProjectKey) { setSummaries({}); return }
    const controller = new AbortController()
    void listSkillWorkflowSummaries(skillProjectKey.split(','), { signal: controller.signal })
      .then((res) => {
        const next: Record<string, SkillWorkflowSummary> = {}
        for (const item of res.items) next[item.projectId] = item
        setSummaries(next)
      })
      .catch(() => { /* 后端未启或旧版无此接口时静默降级，不阻塞列表浏览 */ })
    return () => controller.abort()
  }, [skillProjectKey])

  /* 快捷键：/ 打开检索，Escape 收起检索或关闭操作菜单 */
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.defaultPrevented) return
      const target = e.target as HTMLElement | null
      const inInput = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      if (e.key === '/' && !inInput && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault()
        setSearchOpen(true)
        requestAnimationFrame(() => searchInputRef.current?.focus())
      } else if (e.key === 'Escape') {
        if (moreOpen) {
          setMoreOpen(false)
          moreRef.current?.querySelector('button')?.focus()
        } else if (deleting) setDeleting(null)
        else if (searchOpen && query) {
          e.preventDefault()
          setQuery('')
          searchInputRef.current?.focus()
        } else if (searchOpen) {
          setSearchOpen(false)
          searchInputRef.current?.blur()
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [deleting, moreOpen, query, searchOpen])

  /* 点击外部关闭更多操作浮层 */
  useEffect(() => {
    if (!moreOpen) return
    const onPointerDown = (e: PointerEvent) => {
      if (moreRef.current && !moreRef.current.contains(e.target as Node)) setMoreOpen(false)
    }
    window.addEventListener('pointerdown', onPointerDown)
    return () => window.removeEventListener('pointerdown', onPointerDown)
  }, [moreOpen])

  const recentById = useMemo(() => {
    const map = new Map<string, WorkflowRun>()
    for (const run of props.runs) if (!map.has(run.workflowId)) map.set(run.workflowId, run)
    return map
  }, [props.runs])

  const posterById = useMemo(() => {
    const map = new Map<string, { url: string; kind: 'image' | 'video' }>()
    for (const run of props.runs) {
      if (run.demo || map.has(run.workflowId)) continue
      for (const artifact of run.artifacts) {
        const file = workflowArtifactMedia(artifact)
        if (file) { map.set(run.workflowId, { url: file, kind: 'video' }); break }
      }
    }
    return map
  }, [props.runs])

  const skillCount = useMemo(
    () => props.workflows.filter((w) => w.sourceGraphMode === 'steps-v1' || !!w.sourceSkillId).length,
    [props.workflows],
  )

  const usedCount = useMemo(
    () => props.workflows.filter((w) => {
      const sum = w.projectId ? summaries[w.projectId] : undefined
      const matchedSum = sum && sum.workflowId === w.id && (sum.completedCount > 0 || sum.overallStatus !== 'idle')
      return recentById.has(w.id) || !!matchedSum
    }).length,
    [props.workflows, recentById, summaries],
  )

  const q = query.trim().toLocaleLowerCase()
  const filtered = useMemo(() => props.workflows.filter((w) => {
    const isSkill = w.sourceGraphMode === 'steps-v1' || !!w.sourceSkillId
    const searchHaystack = `${w.name} ${isSkill ? '技能流程' : w.path === 'structured' ? '分阶段评估' : '自由创作'} ${workflowBrief(w)} ${projects.list.find((p) => p.id === w.projectId)?.name ?? ''}`.toLocaleLowerCase()
    if (!searchHaystack.includes(q)) return false
    if (filter === 'skill') return isSkill
    if (filter === 'used') {
      const sum = w.projectId ? summaries[w.projectId] : undefined
      const matchedSum = sum && sum.workflowId === w.id && (sum.completedCount > 0 || sum.overallStatus !== 'idle')
      return recentById.has(w.id) || !!matchedSum
    }
    return true
  }).sort((a, b) => sort === 'name'
    ? a.name.localeCompare(b.name, 'zh-CN')
    : filter === 'used'
      ? (recentById.get(b.id)?.startedAt ?? b.updatedAt).localeCompare(recentById.get(a.id)?.startedAt ?? a.updatedAt)
      : b.updatedAt.localeCompare(a.updatedAt)), [filter, projects.list, props.workflows, q, recentById, sort, summaries])

  const enriched = useMemo<EnrichedWorkflow[]>(() => {
    const stampOf = (w: WorkflowDef) => recentById.get(w.id)?.startedAt ?? w.updatedAt
    const minuteCount = new Map<string, number>()
    for (const w of props.workflows) {
      const k = `${displayWorkflowName(w.name)}|${fmtTime(stampOf(w))}`
      minuteCount.set(k, (minuteCount.get(k) ?? 0) + 1)
    }

    return filtered.map((w) => {
      const last = recentById.get(w.id)
      const isSkillSteps = w.sourceGraphMode === 'steps-v1'
      const rawSummary = w.projectId ? summaries[w.projectId] : undefined
      const liveSummary = rawSummary && rawSummary.workflowId === w.id
        && (w.sourceIntegrationRevision == null || rawSummary.integrationRevision === w.sourceIntegrationRevision)
        ? rawSummary : undefined

      const count = liveSummary ? liveSummary.stepsTotal : w.nodes.filter((n) => n.type !== 'lane').length
      const checkpointCount = liveSummary
        ? liveSummary.checkpointCount
        : isSkillSteps ? w.nodes.filter((n) => Boolean(n.params.checkpoint)).length : 0
      const brief = workflowBrief(w)

      const skillBadge = liveSummary ? summaryBadge(liveSummary) : null
      const stateKey: BlueprintStateKey = skillBadge
        ? skillBadge.s
        : last ? (last.status === 'completed' ? 'done' : last.status === 'failed' ? 'failed' : last.status === 'running' ? 'running' : last.status === 'awaiting_info' ? 'waiting' : 'idle') : 'idle'
      const runLabel = skillBadge
        ? skillBadge.text
        : last ? `${last.demo ? '演示 · ' : ''}${RUN_STATUS_TXT[last.status] ?? last.status}` : '待启动'
      const shortStatus = isSkillSteps && liveSummary
        ? `${liveSummary.completedCount}/${liveSummary.stepsTotal} 步`
        : stateKey === 'running'
          ? '制作中'
          : stateKey === 'waiting'
            ? '待确认'
            : stateKey === 'done'
              ? '已完成'
              : stateKey === 'failed'
                ? '异常'
                : '待启动'
      const stateSub = isSkillSteps && liveSummary
        ? `${liveSummary.completedCount}/${liveSummary.stepsTotal} 步${checkpointCount > 0 ? ` · ${checkpointCount} 确认点` : ''}`
        : last
          ? (w.projectId ? '已有真实运行记录' : '演示运行记录')
          : '未关联项目也可直接演示'

      const projectLabel = w.projectId
        ? workflowProjectLabel(w.projectId, projects.list, projects.loading, Boolean(projects.error))
        : '未关联项目'
      const livePreview = liveSummary?.latestPreviewArtifact
        ? {
            url: skillWorkflowArtifactUrl(liveSummary.projectId, liveSummary.latestPreviewArtifact.stepId, liveSummary.latestPreviewArtifact.path),
            kind: liveSummary.latestPreviewArtifact.kind,
          }
        : null
      const poster = livePreview ?? posterById.get(w.id) ?? null
      const kind = isSkillSteps
        ? `技能步骤${w.sourceSkillId ? ` · ${w.sourceSkillId}` : ''}`
        : w.path === 'structured'
          ? '分阶段评估'
          : w.skillPresetMeta?.sourceRepo
            ? `自由创作 · ${w.skillPresetMeta.sourceRepo}`
            : '自由创作'
      const stamp = stampOf(w)
      const sameMinute = (minuteCount.get(`${displayWorkflowName(w.name)}|${fmtTime(stamp)}`) ?? 0) > 1
      const briefText = brief || (isSkillSteps && checkpointCount > 0
        ? `共 ${count} 步，含 ${checkpointCount} 个确认点`
        : count > 0
          ? '还没有填写创作需求，进入画布即可编辑节点与提示词'
          : '空白画布，进入后从底部节点库或双击空白处添加节点')

      return {
        w,
        isSkillSteps,
        liveSummary,
        count,
        checkpointCount,
        stateKey,
        runLabel,
        shortStatus,
        stateSub,
        projectLabel,
        poster,
        kind,
        stamp,
        sameMinute,
        briefText,
        hasBrief: Boolean(brief),
      }
    })
  }, [filtered, posterById, projects.error, projects.list, projects.loading, props.workflows, recentById, summaries])

  const runningCount = useMemo(
    () => enriched.filter((e) => e.stateKey === 'running' || e.stateKey === 'waiting').length,
    [enriched],
  )

  const activeItem = useMemo(() => {
    if (!enriched.length) return null
    if (selectedId) {
      const hit = enriched.find((e) => e.w.id === selectedId)
      if (hit) return hit
    }
    return enriched.find((e) => e.stateKey === 'running' || e.stateKey === 'waiting') ?? enriched[0]
  }, [enriched, selectedId])

  const handleDuplicate = (wf: WorkflowDef) => {
    try {
      const copy = workflowService.duplicateWorkflow(wf.id)
      props.onChanged()
      if (copy) setSelectedId(copy.id)
      setMoreOpen(false)
      setNotice('')
      toast('已复制工作流')
    } catch (e) {
      setNotice(e instanceof Error ? e.message : '复制失败，请重试。')
    }
  }

  const handleDeleteConfirm = (wf: WorkflowDef) => {
    try {
      workflowService.deleteWorkflow(wf.id)
      props.onChanged()
      setDeleting(null)
      setMoreOpen(false)
      if (selectedId === wf.id) setSelectedId(null)
      setNotice('')
      toast('已删除工作流')
    } catch (e) {
      setNotice(e instanceof Error ? e.message : '删除失败，请重试。')
    }
  }

  const isSearchExpanded = searchOpen || Boolean(query)

  return (
    <section className="wf-library wfh" aria-label="工作流首页">
      <div className="wfh-shell">
        {/* 1. Quiet Floating Studio Header */}
        <header className="wfh-head">
          <div className="wfh-head-left">
            <h1>工作流</h1>
            <span className="wfh-whisper num">
              {props.workflows.length || props.backendReady ? props.workflows.length : '—'} 条制片线
              {runningCount > 0 ? ` · ${runningCount} 条运转中` : ''}
            </span>
          </div>
          <div className="wfh-head-actions">
            <div
              className="wfh-search"
              data-open={isSearchExpanded || undefined}
              onClick={() => {
                if (!isSearchExpanded) {
                  setSearchOpen(true)
                  requestAnimationFrame(() => searchInputRef.current?.focus())
                }
              }}
            >
              <UiIcon icon={SemIcons.search} size="xs" />
              {!isSearchExpanded && (
                <span className="wfh-search-hint">
                  检索 <kbd className="wfh-kbd">/</kbd>
                </span>
              )}
              <input
                ref={searchInputRef}
                className="wfh-search-input"
                type="search"
                value={query}
                aria-label="搜索工作流"
                placeholder="名称、需求、项目..."
                onChange={(e) => setQuery(e.target.value)}
                onFocus={() => setSearchOpen(true)}
                onBlur={() => { if (!query.trim()) setSearchOpen(false) }}
              />
              {query && (
                <button
                  type="button"
                  className="wfh-search-clear"
                  aria-label="清除搜索"
                  onClick={(e) => {
                    e.stopPropagation()
                    setQuery('')
                    searchInputRef.current?.focus()
                  }}
                >
                  <UiIcon icon={SemIcons.close} size="xs" />
                </button>
              )}
            </div>
            <button className="wfh-pill" type="button" onClick={props.onOpenPresets}>
              <UiIcon icon={SemIcons.download} size="xs" />
              <span>导入技能</span>
            </button>
            <button className="wfh-pill is-primary" type="button" onClick={props.onCreate}>
              <UiIcon icon={SemIcons.plus} size="xs" />
              <span>新建</span>
            </button>
          </div>
        </header>

        {notice && (
          <NoticeBanner
            className="wf-inline-notice"
            tone="error"
            title="工作流操作失败"
            body={notice}
            dismiss={{ label: '关闭提示', onClick: () => setNotice('') }}
          />
        )}

        {!activeItem ? (
          <div className="wf-library-empty">
            {q
              ? <EmptyState icon="search" title={`没有找到「${query.trim()}」`} body="按名称、需求或关联项目搜索。" action={{ label: '清除搜索', onClick: () => { setQuery(''); setSearchOpen(false) } }} secondary={{ label: '新建工作流', onClick: props.onCreate }} />
              : !props.workflows.length && !props.backendReady && (props.docError || projects.error)
                ? <ErrorState
                    title="工作流读取失败"
                    body={props.docError || projects.error || '连不上本地服务，请确认后端已启动且地址正确。'}
                    retryLabel="重试读取"
                    onRetry={() => {
                      void initializeDocuments().catch(() => {})
                      void projects.refresh()
                      props.onChanged()
                    }}
                  />
              : filter === 'used'
                ? <EmptyState icon="workflow" title="还没有运行记录" action={{ label: '查看全部工作流', onClick: () => setFilter('all') }} />
                : <EmptyState icon="workflow" title="创建你的第一条工作流" action={{ label: '新建工作流', onClick: props.onCreate }} secondary={{ label: '从 GitHub 导入', onClick: props.onOpenPresets }} />}
          </div>
        ) : (
          <>
            {/* 2. Centerpiece: Live Architectural Blueprint Stage */}
            <article className="wfh-stage" aria-label={`当前检视工作流：${displayWorkflowName(activeItem.w.name)}`}>
              <div
                className="wfh-stage-canvas"
                role="button"
                tabIndex={0}
                aria-label={`进入「${displayWorkflowName(activeItem.w.name)}」无界画布`}
                onClick={() => props.onOpen(activeItem.w.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    props.onOpen(activeItem.w.id)
                  }
                }}
              >
                <div className="wfh-stage-hud">
                  <span className="wfh-hud-pill">
                    <span>{activeItem.kind}</span>
                    <span className="wfh-hud-sep">·</span>
                    <span className="wfh-hud-proj">{activeItem.projectLabel}</span>
                  </span>
                  <span className="wfh-hud-pill" data-s={activeItem.stateKey}>
                    <UiIcon
                      icon={STATUS_ICONS[activeItem.stateKey]}
                      size="xs"
                      className={activeItem.stateKey === 'running' ? 'ico-spin' : undefined}
                    />
                    <span>{activeItem.runLabel}</span>
                  </span>
                </div>

                <div className="wfh-stage-visual" key={activeItem.w.id}>
                  <WorkflowBlueprintStage
                    workflow={activeItem.w}
                    liveSummary={activeItem.liveSummary}
                    stateKey={activeItem.stateKey}
                  />
                </div>

                {activeItem.poster && (
                  <div className="wfh-stage-poster" aria-hidden="true">
                    {activeItem.poster.kind === 'image'
                      ? <img src={activeItem.poster.url} alt="" loading="lazy" />
                      : <video src={`${activeItem.poster.url}#t=0.1`} preload="metadata" muted playsInline tabIndex={-1} />}
                    <span>最新成片帧</span>
                  </div>
                )}

                <span className="wfh-stage-enter-hint" aria-hidden="true">打开画布 ↗</span>
              </div>

              {deleting === activeItem.w.id ? (
                <div className="wfh-stage-confirm" role="alertdialog" aria-label="确认删除工作流">
                  <p>{workflowDeleteWarning(activeItem.w, activeItem.projectLabel)}</p>
                  <div className="wfh-stage-confirm-acts">
                    <button type="button" className="wfh-pill" onClick={() => setDeleting(null)}>取消</button>
                    <button type="button" className="wfh-pill is-danger" onClick={() => handleDeleteConfirm(activeItem.w)}>确认删除</button>
                  </div>
                </div>
              ) : (
                <div className="wfh-stage-caption">
                  <div className="wfh-stage-meta">
                    <div className="wfh-stage-title-row">
                      <h2 className="wfh-stage-title" title={activeItem.w.name}>
                        {displayWorkflowName(activeItem.w.name)}
                      </h2>
                      <span className="wfh-stage-rev num">
                        v{activeItem.w.revision} · {activeItem.count} {activeItem.isSkillSteps ? '步' : '节点'} · {fmtTime(activeItem.stamp, activeItem.sameMinute)}
                      </span>
                    </div>
                    <p className="wfh-stage-desc" data-empty={!activeItem.hasBrief || undefined} title={activeItem.briefText}>
                      {activeItem.briefText}
                    </p>
                  </div>

                  <div className="wfh-stage-acts" ref={moreRef}>
                    <button
                      type="button"
                      className="wfh-icon-pill"
                      aria-label="更多操作"
                      aria-expanded={moreOpen}
                      title="更多操作"
                      onClick={() => setMoreOpen((v) => !v)}
                    >
                      <UiIcon icon={SemIcons.more} size="sm" />
                    </button>

                    {moreOpen && (
                      <div className="wfh-more-menu" role="menu">
                        <button
                          type="button"
                          role="menuitem"
                          className="wfh-more-item"
                          onClick={() => handleDuplicate(activeItem.w)}
                        >
                          <UiIcon icon={SemIcons.copy} size="xs" />
                          <span>复制一条</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          className="wfh-more-item is-danger"
                          onClick={() => { setMoreOpen(false); setDeleting(activeItem.w.id) }}
                        >
                          <UiIcon icon={SemIcons.trash} size="xs" />
                          <span>彻底删除</span>
                        </button>
                      </div>
                    )}

                    <button
                      type="button"
                      className="wfh-pill is-primary"
                      onClick={() => props.onOpen(activeItem.w.id)}
                    >
                      <span>进入画布</span>
                      <UiIcon icon={SemIcons.forward} size="xs" />
                    </button>
                  </div>
                </div>
              )}
            </article>

            {/* 3. Tactile Cartridge Bench (配方匣切换带) */}
            <div className="wfh-bench">
              <div className="wfh-bench-bar">
                <div className="wfh-filter-tabs" role="tablist" aria-label="工作流分类">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={filter === 'all'}
                    onClick={() => setFilter('all')}
                  >
                    全部 <span className="num">{props.workflows.length}</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={filter === 'used'}
                    onClick={() => setFilter('used')}
                  >
                    运转与近用{usedCount > 0 ? <span className="num"> {usedCount}</span> : null}
                  </button>
                  {skillCount > 0 && (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={filter === 'skill'}
                      onClick={() => setFilter('skill')}
                    >
                      技能步骤 <span className="num">{skillCount}</span>
                    </button>
                  )}
                </div>

                <MenuSelect
                  className="wf-sort"
                  label=""
                  quiet
                  align="end"
                  ariaLabel="排序"
                  value={sort}
                  onChange={setSort}
                  options={[
                    { value: 'updated', label: '最近编辑' },
                    { value: 'name', label: '名称排序' },
                  ]}
                />
              </div>

              <ul
                className="wfh-cart-grid"
                data-count={enriched.length <= 2 || enriched.length === 4 ? String(enriched.length) : undefined}
                aria-label="工作流配方匣"
              >
                {enriched.map((item) => {
                  const isSelected = item.w.id === activeItem.w.id
                  return (
                    <li key={item.w.id}>
                      <button
                        type="button"
                        className="wfh-cart"
                        data-selected={isSelected || undefined}
                        aria-pressed={isSelected}
                        onClick={() => {
                          if (isSelected) {
                            props.onOpen(item.w.id)
                          } else {
                            setSelectedId(item.w.id)
                            setDeleting(null)
                            setMoreOpen(false)
                          }
                        }}
                        onDoubleClick={() => props.onOpen(item.w.id)}
                      >
                        <span className="wfh-cart-glyph">
                          <WorkflowArchetypeGlyph workflow={item.w} />
                        </span>
                        <span className="wfh-cart-body">
                          <span className="wfh-cart-name-row">
                            <span className="wfh-status-dot" data-s={item.stateKey} aria-hidden="true" />
                            <span className="wfh-cart-name" title={item.w.name}>
                              {displayWorkflowName(item.w.name)}
                            </span>
                          </span>
                          <span className="wfh-cart-sub num">
                            {item.kind} · {item.count} {item.isSkillSteps ? '步' : '节点'} · {item.projectLabel} · {fmtTime(item.stamp, item.sameMinute)}
                          </span>
                        </span>
                        <span className="wfh-cart-tag" data-s={isSelected ? undefined : item.stateKey}>
                          {isSelected ? '检视中' : item.shortStatus}
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            </div>

            {/* 4. Footer Whisper Strip: Quick Craft Starters */}
            <footer className="wfh-starters" aria-label="快速起手式">
              <span className="wfh-starters-label">快速起手式</span>
              <div className="wfh-starters-chips">
                <button type="button" className="wfh-starter-chip" onClick={() => props.onQuickCreate('prompt-first')}>
                  <WorkflowArchetypeGlyph workflow={{ nodes: [{ id: '1', type: 'create', position: { x: 0, y: 0 }, params: {} }], edges: [], path: 'prompt-first' }} />
                  <span>自由创作主干</span>
                </button>
                <button type="button" className="wfh-starter-chip" onClick={() => props.onQuickCreate('structured')}>
                  <WorkflowArchetypeGlyph workflow={{ nodes: [{ id: '1', type: 'gate', position: { x: 0, y: 0 }, params: {} }], edges: [], path: 'structured' }} />
                  <span>分阶段评估</span>
                </button>
                <button type="button" className="wfh-starter-chip" onClick={() => props.onQuickCreate('blank')}>
                  <WorkflowArchetypeGlyph workflow={{ nodes: [], edges: [], path: 'prompt-first' }} />
                  <span>空白画布</span>
                </button>
              </div>
            </footer>
          </>
        )}
      </div>
    </section>
  )
}

function CreatePage(props: { presetsTick: number; onBack: () => void; onOpenPresets: () => void; onCreated: (id: string) => void }) {
  const [name, setName] = useState('')
  const [path, setPath] = useState<WfPath>('prompt-first')
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState('')
  const [skillPresets, setSkillPresets] = useState<WorkflowPreset[]>([])
  const [presetLoadWarn, setPresetLoadWarn] = useState('')

  useEffect(() => {
    let alive = true
    setPresetLoadWarn('')
    void studioHttpApi().skillPresets.listPresets('active')
      .then((list) => { if (alive) setSkillPresets(list) })
      .catch(() => { if (alive) setPresetLoadWarn('来自 GitHub 的预设暂时读不到，内置预设仍可使用') })
    return () => { alive = false }
  }, [props.presetsTick])

  const ready = WF_PRESETS.filter((p) => p.status === 'ready')
  const create = (presetId: string | null) => {
    if (creating) return
    setCreating(true)
    try {
      const wf = presetId === null ? workflowService.createEmpty(name.trim() || '未命名工作流')
        : workflowService.createFromPath(path, presetId, name.trim() || (path === 'structured' ? '分阶段工作流' : `${WF_PRESETS.find((p) => p.id === presetId)?.name ?? '新建'}工作流`))
      props.onCreated(wf.id)
    } catch (e) { setError(e instanceof Error ? e.message : '创建失败，请重试。'); setCreating(false) }
  }
  const createFromSkill = (preset: WorkflowPreset) => {
    if (creating) return
    setCreating(true)
    try {
      const wf = workflowService.createFromSkillPreset(preset, name.trim() || `${preset.name || preset.mapping.name}工作流`)
      props.onCreated(wf.id)
    } catch (e) { setError(e instanceof Error ? e.message : '创建失败，请重试。'); setCreating(false) }
  }
  return <section className="wf-new" aria-label="新建工作流">
    <header className="wf-new-header"><button type="button" className="wf-secondary" onClick={props.onBack}><UiIcon icon={SemIcons.back} size="sm" />工作流</button><span>新建工作流</span></header>
    <div className="wf-new-body">
      <div className="wf-new-heading"><h1>从你的制作方式开始</h1></div>
      <label className="wf-new-name">工作流名称<input value={name} onChange={(e) => setName(e.target.value)} placeholder="未命名工作流" maxLength={120} /></label>
      <button type="button" className="wf-blank-start" disabled={creating} onClick={() => create(null)}><span className="wf-blank-icon"><UiIcon icon={SemIcons.plus} size="xl" /></span><span><b>空白工作流</b></span><UiIcon icon={SemIcons.forward} size="md" /></button>
      <div className="wf-preset-heading">
        <h2>从预设开始</h2>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <button type="button" className="wf-secondary" onClick={props.onOpenPresets}><UiIcon icon={SemIcons.download} size="sm" />从 GitHub 导入</button>
          <div className="wf-view-tabs" aria-label="预设类型"><button type="button" aria-pressed={path === 'prompt-first'} onClick={() => setPath('prompt-first')}>自由创作</button><button type="button" aria-pressed={path === 'structured'} onClick={() => setPath('structured')}>分阶段评估</button></div>
        </div>
      </div>
      {path === 'structured' && <p className="wf-preset-note">仅评估阶段产物与检查点，不会自动制作视频。</p>}
      {presetLoadWarn && path === 'prompt-first' && <p className="wf-preset-note">{presetLoadWarn}</p>}
      <div className="wf-preset-grid">
        {(path === 'structured' ? ready.slice(0, 1) : ready).map((preset) => {
          const graph = path === 'prompt-first' ? promptFirstGraph(preset.id) : structuredGraph()
          return <button type="button" className="wf-preset" key={preset.id} disabled={creating} onClick={() => create(preset.id)}><div className="wf-preset-preview"><WorkflowGraphPreview nodes={graph.nodes} edges={graph.edges} /></div><div className="wf-preset-copy"><h3>{path === 'structured' ? '阶段检查流程' : preset.name}</h3><p>{path === 'structured' ? '按阶段核对已有产物，不会自动制作视频。' : preset.id === 'general' ? '不限定题材，直接填写你的创作需求。' : '带入已有口播科普的初始要求，所有节点均可继续修改。'}</p><span>使用预设 <UiIcon icon={SemIcons.forward} size="sm" /></span></div></button>
        })}
        {path === 'prompt-first' && skillPresets.map((preset) => {
          const graph = buildGraphFromSkillPreset(preset)
          const title = preset.name || preset.mapping.name
          return (
            <button type="button" className="wf-preset" key={preset.id} disabled={creating} onClick={() => createFromSkill(preset)}>
              <div className="wf-preset-preview"><WorkflowGraphPreview nodes={graph.nodes} edges={graph.edges} /></div>
              <div className="wf-preset-copy">
                <h3>{title}<span className="wf-preset-tag" title={`${preset.sourceRepo}@${preset.commitSha.slice(0, 7)}`}>来自 GitHub</span></h3>
                <p>{preset.description || preset.mapping.description || `来自 ${preset.skillPath}`}</p>
                <span>使用预设 <UiIcon icon={SemIcons.forward} size="sm" /></span>
              </div>
            </button>
          )
        })}
      </div>
      {error && <NoticeBanner className="wf-inline-notice" tone="error" title="工作流创建失败" body={error} />}
    </div>
  </section>
}
