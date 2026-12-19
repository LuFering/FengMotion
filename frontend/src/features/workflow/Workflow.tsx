import '@/features/workflow/styles/workflow-page-chrome.css'
/**
 * 工作流（v5 重构）
 *
 * 内容模型对齐 workflow-v0.1.1：Prompt-first 是默认创作路径（首页主入口），
 * Structured 是按需的阶段+Gate 协议（次级入口）；来源技能步骤流程同步后端台账只读摘要。
 * 数据经 workflowService 与 skillWorkflow.summaries。
 */
import { useEffect, useMemo, useState } from 'react'
import { UiIcon, SemIcons, STATUS_ICON, type StatusIconKey } from '@/shared/icons/UiIcon'
import { Download01, Grid01, List } from '@untitledui/icons'
import { RUN_STATUS_TXT } from './model/editorNodes'
import { SearchField } from '@/shared/components/SearchField'
import { EmptyState } from '@/shared/components/fm/EmptyState'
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
import { MenuSelect } from '@/shared/components/MenuSelect'
import { GithubImportPanel } from './components/import/GithubImportPanel'
import { WorkflowEditor } from './WorkflowEditor'
import './styles/workflow.css'
import './styles/workflow-editor.css'
import './styles/workflow-library.css'
import './styles/workflow-nodes.css'
import './styles/workflow-controls.css'

type Page = { kind: 'home' } | { kind: 'create' } | { kind: 'editor'; id: string }

function displayWorkflowName(name: string): string {
  return name.trim() || '未命名工作流'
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

function summaryBadge(summary: SkillWorkflowSummary): { text: string; s: 'done' | 'running' | 'waiting' | 'failed' | 'idle' } | null {
  const map: Record<SkillWorkflowOverallStatus, { text: string; s: 'done' | 'running' | 'waiting' | 'failed' | 'idle' } | null> = {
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
  const [page, setPage] = useState<Page>({ kind: 'home' })
  const [library, setLibrary] = useState(() => ({ workflows: workflowService.listWorkflows(), runs: workflowService.listRuns() }))
  const [presetStudioOpen, setPresetStudioOpen] = useState(false)
  const [presetsTick, setPresetsTick] = useState(0)
  const refresh = () => setLibrary({ workflows: workflowService.listWorkflows(), runs: workflowService.listRuns() })
  const { workflows, runs } = library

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
        onOpen={(id) => setPage({ kind: 'editor', id })}
        onCreate={() => setPage({ kind: 'create' })}
        onOpenPresets={() => setPresetStudioOpen(true)}
        onChanged={refresh}
      />
      {importPanel}
    </div>
  )
}

function WorkflowHome(props: {
  workflows: WorkflowDef[]
  runs: WorkflowRun[]
  onOpen: (id: string) => void
  onCreate: () => void
  onOpenPresets: () => void
  onChanged: () => void
}) {
  const projects = useProjects()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<'all' | 'skill' | 'used'>('all')
  const [sort, setSort] = useState('updated')
  const [deleting, setDeleting] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const [summaries, setSummaries] = useState<Record<string, SkillWorkflowSummary>>({})
  const [viewMode, setViewMode] = useState<'grid' | 'list'>(() => {
    try {
      return localStorage.getItem('fm-workflow-view-v1') === 'list' ? 'list' : 'grid'
    } catch {
      return 'grid'
    }
  })
  useEffect(() => {
    try { localStorage.setItem('fm-workflow-view-v1', viewMode) } catch { /* 存储不可用时静默降级 */ }
  }, [viewMode])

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

  const q = query.trim().toLocaleLowerCase()
  const filtered = props.workflows.filter((w) => {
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
      : b.updatedAt.localeCompare(a.updatedAt))

  const nameCount = new Map<string, number>()
  for (const w of props.workflows) nameCount.set(displayWorkflowName(w.name), (nameCount.get(displayWorkflowName(w.name)) ?? 0) + 1)
  const stampOf = (w: WorkflowDef) => recentById.get(w.id)?.startedAt ?? w.updatedAt
  const minuteCount = new Map<string, number>()
  for (const w of props.workflows) { const k = `${displayWorkflowName(w.name)}|${fmtTime(stampOf(w))}`; minuteCount.set(k, (minuteCount.get(k) ?? 0) + 1) }

  return (
    <section className="wf-library" aria-label="工作流首页">
      <header className="wf-library-header">
        <div className="wf-library-title">
          <h1>工作流</h1>
          <span className="wf-library-count num">{props.workflows.length} 条</span>
        </div>
        <div className="wf-library-actions">
          <button className="wf-secondary" type="button" onClick={props.onOpenPresets}><UiIcon icon={Download01} size="sm" />从 GitHub 导入</button>
          <button className="wf-primary" type="button" onClick={props.onCreate}><UiIcon icon={SemIcons.plus} size="sm" />新建工作流</button>
        </div>
      </header>
      <div className="wf-library-tools">
        <div className="wf-view-tabs" aria-label="工作流分类">
          <button type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>全部 <span>{props.workflows.length}</span></button>
          {skillCount > 0 && <button type="button" aria-pressed={filter === 'skill'} onClick={() => setFilter('skill')}>技能步骤 <span>{skillCount}</span></button>}
          <button type="button" aria-pressed={filter === 'used'} onClick={() => setFilter('used')}>最近使用</button>
        </div>
        <div className="wf-library-search"><SearchField value={query} onChange={setQuery} onClear={() => setQuery('')} placeholder="搜索名称、需求、项目" ariaLabel="搜索工作流" /></div>
        <div className="wf-view-switch" role="group" aria-label="视图切换">
          <button type="button" aria-pressed={viewMode === 'grid'} title="卡片视图" aria-label="卡片视图" onClick={() => setViewMode('grid')}><UiIcon icon={Grid01} size="sm" /></button>
          <button type="button" aria-pressed={viewMode === 'list'} title="列表视图" aria-label="列表视图" onClick={() => setViewMode('list')}><UiIcon icon={List} size="sm" /></button>
        </div>
        <MenuSelect className="wf-sort" label="" quiet align="end" ariaLabel="排序" value={sort} onChange={setSort}
          options={[{ value: 'updated', label: '最近编辑' }, { value: 'name', label: '名称排序' }]} />
      </div>
      {notice && <p className="wf-inline-notice" role="status">{notice}<button type="button" aria-label="关闭提示" onClick={() => setNotice('')}><UiIcon icon={SemIcons.close} size="sm" /></button></p>}
      {!filtered.length ? (
        <div className="wf-library-empty">
          {q
            ? <EmptyState icon="search" title={`没有找到「${query.trim()}」`} body="按名称、需求或关联项目搜索。" action={{ label: '清除搜索', onClick: () => setQuery('') }} secondary={{ label: '新建工作流', onClick: props.onCreate }} />
            : filter === 'used'
              ? <EmptyState icon="workflow" title="还没有运行记录" action={{ label: '查看全部工作流', onClick: () => setFilter('all') }} />
              : <EmptyState icon="workflow" title="创建你的第一条工作流" action={{ label: '新建工作流', onClick: props.onCreate }} secondary={{ label: '从 GitHub 导入', onClick: props.onOpenPresets }} />}
        </div>
      ) : (
        <ul className={viewMode === 'grid' ? 'wf-library-grid' : 'wf-rows'}>
          {filtered.map((w) => {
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
            const runState = skillBadge
              ? skillBadge.s
              : last ? (last.status === 'completed' ? 'done' : last.status === 'failed' ? 'failed' : last.status === 'running' ? 'running' : last.status === 'awaiting_info' ? 'waiting' : 'idle') : 'idle'
            const runLabel = skillBadge
              ? skillBadge.text
              : last ? `${last.demo ? '演示 · ' : ''}${RUN_STATUS_TXT[last.status] ?? last.status}` : '还没运行'
            const stateSub = isSkillSteps && liveSummary
              ? `${liveSummary.completedCount}/${liveSummary.stepsTotal} 步${checkpointCount > 0 ? ` · ${checkpointCount} 确认点` : ''}`
              : last
                ? (w.projectId ? '查看运行记录' : '演示记录')
                : '未关联也可演示'

            const projectLabel = w.projectId ? workflowProjectLabel(w.projectId, projects.list, projects.loading, Boolean(projects.error)) : '未关联项目'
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
            const progressRatio = liveSummary && liveSummary.stepsTotal > 0 ? liveSummary.completedCount / liveSummary.stepsTotal : 0
            const briefText = brief || (isSkillSteps && checkpointCount > 0 ? `共 ${count} 步，含 ${checkpointCount} 个确认点` : count > 0 ? '还没有填写创作需求' : '还没有节点，打开后从节点库添加')
            const statusIcon = STATUS_ICON[runState as StatusIconKey] ?? STATUS_ICON.idle

            if (viewMode === 'grid') {
              return (
                <li className="wf-library-card" key={w.id} data-kind={isSkillSteps ? 'skill' : w.path} data-poster={poster ? '' : undefined}>
                  <button type="button" className="wf-card-hit wf-row-hit" onClick={() => props.onOpen(w.id)} aria-label={`打开工作流：${displayWorkflowName(w.name)}`} />

                  <div className="wf-card-stage">
                    {poster && (
                      poster.kind === 'image'
                        ? <img className="wf-card-poster" src={poster.url} alt="" loading="lazy" />
                        : <video className="wf-card-poster" src={`${poster.url}#t=0.1`} preload="metadata" muted playsInline tabIndex={-1} />
                    )}
                    <div className="wf-card-graph">
                      {w.nodes.length > 0 ? (
                        <WorkflowGraphPreview nodes={w.nodes} edges={w.edges} stepStatuses={liveSummary?.steps} />
                      ) : (
                        <span className="wf-graph-empty">
                          <svg viewBox="0 0 56 36" fill="none"><rect x="1" y="1" width="54" height="34" rx="6" /><path d="M20 18h16M28 10v16" /></svg>
                          空白画布
                        </span>
                      )}
                    </div>
                    <span className="wf-card-run" data-s={runState}>
                      <UiIcon icon={statusIcon.icon} size="xs" tone={statusIcon.tone} className={statusIcon.spin ? 'ico-spin' : undefined} />{runLabel}
                    </span>
                    <div className="wf-card-actions" data-confirming={deleting === w.id || undefined}>
                      <button type="button" title="复制工作流" aria-label={`复制 ${w.name}`} onClick={() => { try { workflowService.duplicateWorkflow(w.id); props.onChanged(); setNotice(''); toast('已复制工作流') } catch (e) { setNotice(e instanceof Error ? e.message : '复制失败，请重试。') } }}><UiIcon icon={SemIcons.copy} size="sm" /></button>
                      <button type="button" title="删除工作流" aria-label={`删除 ${w.name}`} onClick={() => setDeleting(deleting === w.id ? null : w.id)}><UiIcon icon={SemIcons.trash} size="sm" /></button>
                    </div>
                  </div>

                  <div className="wf-card-body">
                    <div className="wf-card-titlerow">
                      <h3 className="wf-card-name" title={w.name}>{displayWorkflowName(w.name)}</h3>
                      <span className="wf-card-kind" data-skill={isSkillSteps || undefined}>{kind}</span>
                    </div>
                    <p className="wf-card-brief" data-empty={!brief || undefined} title={briefText}>{briefText}</p>
                    {isSkillSteps && (
                      <div className="wf-card-progress">
                        <span className="wf-card-progress-bar">
                          <i style={{ width: `${Math.round(progressRatio * 100)}%` }} data-done={progressRatio === 1 || undefined} />
                        </span>
                        <span className="num">{liveSummary ? `${liveSummary.completedCount}/${liveSummary.stepsTotal} 步` : `${count} 步`}</span>
                      </div>
                    )}
                    <div className="wf-card-foot">
                      <span className="wf-card-project" data-linked={!!w.projectId || undefined} title={projectLabel}>
                        <UiIcon icon={SemIcons.folder} size="xs" /><span>{projectLabel}</span>
                      </span>
                      <span className="wf-card-meta-right num">v{w.revision} <span className="wf-card-sep">·</span> {count} {isSkillSteps ? '步' : '节点'} <span className="wf-card-sep">·</span> {fmtTime(stamp, sameMinute)}</span>
                    </div>
                  </div>

                  {deleting === w.id && (
                    <div className="wf-delete-confirm">
                      <p>删除「{displayWorkflowName(w.name)}」？此操作不可撤销。</p>
                      <div>
                        <button type="button" className="wf-secondary" onClick={() => setDeleting(null)}>取消</button>
                        <button type="button" className="wf-danger" onClick={() => { try { workflowService.deleteWorkflow(w.id); props.onChanged(); setDeleting(null); setNotice(''); toast('已删除工作流') } catch (e) { setNotice(e instanceof Error ? e.message : '删除失败，请重试。') } }}>确认删除</button>
                      </div>
                    </div>
                  )}
                </li>
              )
            }

            return (
              <li className="wf-row" key={w.id} data-kind={isSkillSteps ? 'skill' : w.path}>
                <button type="button" className="wf-row-hit" onClick={() => props.onOpen(w.id)} aria-label={`打开工作流：${displayWorkflowName(w.name)}`} />

                <div className="wf-row-main">
                  <span className="wf-row-kicker" data-skill={isSkillSteps || undefined}>{kind}<span className="wf-row-kicker-proj"> · {projectLabel}</span></span>
                  <h3 className="wf-row-name" title={w.name}>{displayWorkflowName(w.name)}</h3>
                  <p className="wf-row-brief" data-empty={!brief || undefined} title={briefText}>{briefText}</p>
                </div>

                <div className="wf-row-strip" aria-hidden="true">
                  <div className="wf-row-thumb" data-poster={poster ? '' : undefined} data-empty={(!poster && !w.nodes.length) || undefined}>
                    {poster ? (
                      poster.kind === 'image'
                        ? <img className="wf-row-poster" src={poster.url} alt="" loading="lazy" />
                        : <video className="wf-row-poster" src={`${poster.url}#t=0.1`} preload="metadata" muted playsInline tabIndex={-1} />
                    ) : w.nodes.length > 0 ? (
                      <WorkflowGraphPreview nodes={w.nodes} edges={w.edges} stepStatuses={liveSummary?.steps} variant="strip" />
                    ) : (
                      <span className="wf-row-blank">空白画布</span>
                    )}
                  </div>
                  {isSkillSteps && (
                    <span className="wf-row-progress">
                      <span className="wf-card-progress-bar">
                        <i style={{ width: `${Math.round(progressRatio * 100)}%` }} data-done={progressRatio === 1 || undefined} />
                      </span>
                      <span className="num">{liveSummary ? `${liveSummary.completedCount}/${liveSummary.stepsTotal} 步` : `${count} 步`}</span>
                    </span>
                  )}
                </div>

                <div className="wf-row-state" data-s={runState}>
                  <span><UiIcon icon={statusIcon.icon} size="xs" tone={statusIcon.tone} className={statusIcon.spin ? 'ico-spin' : undefined} />{runLabel}</span>
                  <small>{stateSub}</small>
                </div>

                <div className="wf-row-ctx">
                  <span className="wf-row-proj" data-linked={!!w.projectId || undefined} title={projectLabel}>
                    <UiIcon icon={SemIcons.folder} size="xs" /><span>{projectLabel}</span>
                  </span>
                  <small className="num">
                    v{w.revision} · {count} {isSkillSteps ? '步' : '节点'} · {fmtTime(stamp, sameMinute)}
                  </small>
                </div>

                <div className="wf-row-acts" data-confirming={deleting === w.id || undefined}>
                  <button type="button" className="wf-row-open" onClick={() => props.onOpen(w.id)}>打开编辑</button>
                  <button type="button" className="wf-row-ico" title="复制工作流" aria-label={`复制 ${w.name}`} onClick={() => { try { workflowService.duplicateWorkflow(w.id); props.onChanged(); setNotice(''); toast('已复制工作流') } catch (e) { setNotice(e instanceof Error ? e.message : '复制失败，请重试。') } }}><UiIcon icon={SemIcons.copy} size="sm" /></button>
                  <button type="button" className="wf-row-ico" title="删除工作流" aria-label={`删除 ${w.name}`} onClick={() => setDeleting(deleting === w.id ? null : w.id)}><UiIcon icon={SemIcons.trash} size="sm" /></button>
                </div>

                {deleting === w.id && (
                  <div className="wf-delete-confirm">
                    <p>删除「{displayWorkflowName(w.name)}」？此操作不可撤销。</p>
                    <div>
                      <button type="button" className="wf-secondary" onClick={() => setDeleting(null)}>取消</button>
                      <button type="button" className="wf-danger" onClick={() => { try { workflowService.deleteWorkflow(w.id); props.onChanged(); setDeleting(null); setNotice(''); toast('已删除工作流') } catch (e) { setNotice(e instanceof Error ? e.message : '删除失败，请重试。') } }}>确认删除</button>
                    </div>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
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
          <button type="button" className="wf-secondary" onClick={props.onOpenPresets}><UiIcon icon={Download01} size="sm" />从 GitHub 导入</button>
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
      {error && <p className="wf-inline-notice" role="alert">{error}</p>}
    </div>
  </section>
}
