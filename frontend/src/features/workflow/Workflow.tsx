import { useSlidingIndicator } from '@/shared/hooks/useSlidingIndicator'
import { reportWorkflow } from './services/workflowSignals'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import { LoadingState } from '@/shared/components/fm/LoadingState'
import { lazyView } from '@/shared/components/lazyView'
import { documentsStatus, subscribeDocuments, loadMissingProjectWorkflow, initializeDocuments, flushLocalDocuments } from '@/shared/local-documents/localDocuments'
import { errorMessage } from '@/shared/lib/errorMessage'
import { toast } from '@/shared/lib/toast'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/shared/ui/dialog'
import { MenuSelect } from '@/shared/components/MenuSelect'
import { getProjectWorkflowBinding } from '@/api/projectWorkflowBindings'
import { listSkillWorkflowSummaries, skillWorkflowArtifactUrl, type SkillWorkflowSummary } from '@/api/skillWorkflow'
import { posterUrl } from '@/api/projectClient'
import type { WorkflowPreset } from '@/api/skillPresets'
import type { AvailableSkill } from '@/api/skills'
import type { SkillIntegration } from '@/api/skillIntegrations'
import type { useProjects } from '@/features/project/hooks/useProjects'
import type { ProjectSummary } from '@/features/project/model/projects'
import { workflowService, type WorkflowDef, type WorkflowRun } from './services/workflowService'
import { displayWorkflowName, workflowDeleteWarning, workflowBrief, workflowProjectLabel, workflowUpdatedAt } from './services/workflowPresentation'
import { promptFirstGraph, WF_PRESETS } from './model/workflowTemplates'
import { refreshSkills } from '@/features/skills/model/skillChoice'
import { ProductionFace } from './model/productionMembers'
import { useAgents } from '@/features/bots/agents/context'
import { LibraryAgent } from '@/features/bots/components/LibraryAgent'
import { WorkflowSpecialist } from './components/WorkflowSpecialist'
import { WorkflowOverview } from './components/WorkflowOverview'
import { canvasDefinition, productionMember } from './model/production'
import { navigateTabs } from './components/tabNavigation'
import { SkillImportCenter } from './components/import/SkillImportCenter'
import { GithubImportPanel } from './components/import/GithubImportPanel'
import './styles/workflow-page-chrome.css'
import './styles/workflow.css'
import './styles/workflow-editor.css'
import './styles/workflow-library.css'
import './styles/workflow-nodes.css'
import './styles/workflow-controls.css'

// 列表只绘制缩略图，进入编辑时再加载画布。
const WorkflowEditor = lazyView('工作流画布', async () => (await import('./WorkflowEditor')).WorkflowEditor,
  <LoadingState variant="list" rows={3} label="正在打开工作流" />)

type Page = { kind: 'home' } | { kind: 'editor'; id: string; step?: WorkflowLaunch['step']; nodeId?: string }

export interface WorkflowLaunch {
  skills?: boolean
  packageId?: string
  repository?: string
  projectId: string
  templateId?: string
  nodeId?: string
  workflowId?: string
  step?: { id: string; skillId: string; integrationRevision: number }
}

// oxlint-disable-next-line react/only-export-components
export function resolveWorkflowLaunchId(
  launch: WorkflowLaunch | null | undefined,
  workflows: readonly Pick<WorkflowDef, 'id' | 'projectId'>[],
  bindingWorkflowId?: string | null,
): string | null {
  if (!launch) return null
  if (launch.templateId) return workflows.some(w => w.id === launch.templateId && !w.projectId) ? launch.templateId : null
  const matches = workflows.filter(w => w.projectId === launch.projectId)
  const target = launch.workflowId || bindingWorkflowId
  if (target) return matches.some(w => w.id === target) ? target : null
  return matches.length === 1 ? matches[0].id : null
}

export interface WorkflowProps {
  projects: Pick<ReturnType<typeof useProjects>, 'list' | 'loading' | 'error' | 'refresh'>
  onOpenProject?: (projectId: string) => void
  onOpenWorkbench?: (projectId: string) => void
  launch?: WorkflowLaunch | null
  onLaunchConsumed?: () => void
}

export function Workflow({ projects, onOpenProject, onOpenWorkbench, launch = null, onLaunchConsumed }: WorkflowProps) {
  const docState = useSyncExternalStore(subscribeDocuments, documentsStatus, documentsStatus)
  const [page, setPage] = useState<Page>({ kind: 'home' })
  const [failedLaunch, setFailedLaunch] = useState<WorkflowLaunch | null>(null)
  const [retryLaunch, setRetryLaunch] = useState<WorkflowLaunch | null>(null)
  const [revision, setRevision] = useState(0)
  const [review, setReview] = useState<{ packageId?: string; repository?: string } | null>(null)
  const [skillsTick, setSkillsTick] = useState(0)
  const [creating, setCreating] = useState(false)
  const [tab, setTab] = useState<'library' | 'skills'>('library')
  const tabsRef = useSlidingIndicator({ activeKey: tab })
  const { focusDomain } = useAgents()
  const [previousFocus, setPreviousFocus] = useState(focusDomain)
  if (previousFocus !== focusDomain) {
    setPreviousFocus(focusDomain)
    if (focusDomain === 'workflow') setTab('library')
  }
  const refresh = useCallback(() => setRevision(value => value + 1), [])
  const library = useMemo(() => ({
    ready: docState.ready,
    error: docState.error || docState.initError,
    revision: docState.epoch + '/' + revision,
    workflows: workflowService.listWorkflows(),
    runs: workflowService.listRuns(),
  }), [docState.ready, docState.epoch, docState.error, docState.initError, revision])

  const handledLaunchRef = useRef<WorkflowLaunch | null>(null)
  const onLaunchConsumedRef = useRef(onLaunchConsumed)
  useEffect(() => { onLaunchConsumedRef.current = onLaunchConsumed })

  useEffect(() => {
    const request = launch ?? retryLaunch
    if (!request || handledLaunchRef.current === request || !library.ready) return
    let alive = true
    const lookup = async () => {
      if (request.skills) return null
      if (request.templateId) return resolveWorkflowLaunchId(request, workflowService.listWorkflows())
      const target = request.workflowId || (await getProjectWorkflowBinding(request.projectId))?.workflowId
      if (!alive) return null
      if (target && !workflowService.getWorkflow(target)) await loadMissingProjectWorkflow(request.projectId, target)
      return resolveWorkflowLaunchId(request, workflowService.listWorkflows(), target)
    }
    void lookup().catch(() => null).then(targetId => {
      if (!alive) return
      handledLaunchRef.current = request
      setRetryLaunch(null)
      setFailedLaunch(targetId || request.skills ? null : request)
      if (request.skills) {
        setPage({ kind: 'home' })
        setTab('skills')
        if (request.packageId || request.repository) setReview({ packageId: request.packageId, repository: request.repository })
      } else if (targetId) setPage({ kind: 'editor', id: targetId, step: request.step, nodeId: request.nodeId })
      if (launch) onLaunchConsumedRef.current?.()
    })
    return () => { alive = false }
  }, [launch, retryLaunch, library.ready])

  const [picked, setPicked] = useState<string>()
  const open = (id: string, nodeId?: string) => {
    const wf = workflowService.getWorkflow(id)
    const step = nodeId?.startsWith('skill-step:') && wf?.sourceSkillId && wf.sourceIntegrationRevision
      ? { id: nodeId.slice('skill-step:'.length), skillId: wf.sourceSkillId, integrationRevision: wf.sourceIntegrationRevision } : undefined
    setPicked(id)
    setReview(null)
    setCreating(false)
    setPage({ kind: 'editor', id, nodeId, step })
  }
  const createFromSkill = async (skill: AvailableSkill, integration: SkillIntegration, enter = false) => {
    const existing = workflowService.listWorkflows().find(w => !w.projectId && !w.production?.extracted && !w.production?.templateId && w.sourceSkillId === skill.id && w.sourceIntegrationRevision === integration.revision)
    const wf = existing ?? workflowService.createFromSourceSkill(skill, undefined, { integration })
    await flushLocalDocuments()
    refresh()
    if (!existing) toast('已加入制片工作流库')
    if (enter) { setTab('library'); open(wf.id) }
  }
  const usePreset = (preset: WorkflowPreset) => {
    try { open(workflowService.createFromSkillPreset(preset).id) }
    catch (cause) { toast(errorMessage(cause, '历史预设暂时不能使用。')) }
  }
  if (page.kind === 'editor') return <div className="wfl">
    <WorkflowEditor workflowId={page.id} initialStep={page.step} initialNodeId={page.nodeId} onOpenCanvas={open}
      onBack={() => { setPage({ kind: 'home' }); refresh() }} onOpenProject={onOpenProject} onOpenWorkbench={onOpenWorkbench} />
  </div>

  return <div className="wfl">
    <section className="production-library" aria-label="制片线工作室">
      <header className="production-library-header">
        <h1>工作流</h1>
        <div ref={tabsRef} className="production-tabs fm-slide fm-slide-track" role="tablist" onKeyDown={navigateTabs} aria-label="制片线工作室">
          <Button variant="ghost" type="button" role="tab" id="production-tab-library" aria-controls="production-library-panel" aria-selected={tab === 'library'} tabIndex={tab === 'library' ? 0 : -1}
            onClick={() => setTab('library')}>我的工作流 <small>{library.workflows.filter(w => w.path !== 'structured').length}</small></Button>
          <span className="fm-slide-thumb" aria-hidden="true" />
          <Button variant="ghost" type="button" role="tab" id="production-tab-skills" aria-controls="production-skills-panel" aria-selected={tab === 'skills'} tabIndex={tab === 'skills' ? 0 : -1}
            onClick={() => setTab('skills')}><UiIcon icon={SemIcons.github} size="sm" />技能与导入</Button>
        </div>
        <Button className="wf-primary" disabled={!library.ready} onClick={() => setCreating(true)}><UiIcon icon={SemIcons.plus} size="sm" />新建工作流</Button>
      </header>
      {failedLaunch && <NoticeBanner tone="warn" title="暂时找不到这条制片线" body="可重新读取，或从工作流库选择一条流程。"
        action={{ label: '重新读取', onClick: () => { setRetryLaunch({ ...failedLaunch }); setFailedLaunch(null) } }}
        dismiss={{ label: '关闭提示', onClick: () => setFailedLaunch(null) }} />}
      {projects.error && <NoticeBanner tone="warn" title="关联项目暂时读不到" body="仍可浏览工作流库和技能包。" action={{ label: '重试读取', onClick: () => void projects.refresh() }} />}
      <div id="production-library-panel" role="tabpanel" aria-labelledby="production-tab-library" hidden={tab !== 'library'}>
        {!library.ready && !library.workflows.length ? (library.error ? <NoticeBanner tone="error" title="工作流库暂时读不到" body={library.error}
          action={{ label: '重新读取', onClick: () => { void initializeDocuments().catch(() => {}); refresh() } }} /> : <LoadingState variant="list" label="正在读取工作流库" rows={3} />)
          : <WorkflowLibrary active={tab === 'library'} workflows={library.workflows} projects={projects} onOpen={open} onChanged={refresh}
              picked={picked} onPick={setPicked} onWorkbench={onOpenWorkbench ?? onOpenProject} onImport={() => setTab('skills')}>
              <ActiveProductions workflows={library.workflows} runs={library.runs} projects={projects.list} revision={library.revision}
                onOpen={open} onWorkbench={onOpenWorkbench ?? onOpenProject} />
            </WorkflowLibrary>}
      </div>
      <div id="production-skills-panel" role="tabpanel" aria-labelledby="production-tab-skills" hidden={tab !== 'skills'}>
        <SkillImportCenter workflows={library.workflows} revision={skillsTick} onOpen={packageId => setReview({ packageId })} onImported={() => setSkillsTick(n => n + 1)} />
      </div>
    </section>
    {creating && <NewProductionDialog onClose={() => setCreating(false)} onCreated={open} />}
    {review && <GithubImportPanel open initialRepository={review.repository} initialPackageId={review.packageId} projects={projects.list} onClose={() => setReview(null)}
      onSkillsChanged={() => { setSkillsTick(n => n + 1); void refreshSkills() }} onUsePreset={usePreset} onCreateWorkflow={createFromSkill} />}
  </div>
}

function Faces({ workflow }: { workflow?: WorkflowDef }) {
  if (!workflow) return null
  const members = [
    ...workflow.nodes.filter(n => !n.hidden).map(n => productionMember(workflow.production, n.id, n.type)),
    ...(workflow.production?.stations ?? []).map(s => s.member),
  ].filter(m => !!m)
  const unique = [...new Map(members.map(m => [m.botId, m])).values()]
  return <span className="production-faces">{unique.length ? unique.slice(0, 6).map(m =>
    <ProductionFace key={m.botId} role={m.role} name={m.name} />) : '未分配'}
    {unique.length > 6 && <small>+{unique.length - 6}</small>}
  </span>
}

function ProductionThumbnail({ project, workflow, preview }: {
  project?: ProjectSummary; workflow?: WorkflowDef; preview?: SkillWorkflowSummary['latestPreviewArtifact']
}) {
  const version = project?.workState?.latestRenderVersion
  const still = project && (project.cover || (version ? posterUrl(project.id, version) : null))
  const url = still || (preview?.kind === 'image' && project ? skillWorkflowArtifactUrl(project.id, preview.stepId, preview.path) : '')
  const [failed, setFailed] = useState('')
  return <div className="production-thumbnail" aria-hidden="true">
    {url && url !== failed ? <img src={url} alt="" loading="lazy" onError={() => setFailed(url)} />
      : workflow?.nodes.length ? <UiIcon icon={SemIcons.workflow} size="lg" />
        : <span className="production-thumbnail-empty"><UiIcon icon={SemIcons.aiSpark} size="lg" /></span>}
  </div>
}

const PHASES = ['需求', '制作', '待确认', '出片']

function ActiveProductions({ projects, workflows, runs, revision, onOpen, onWorkbench }: {
  projects: ProjectSummary[]; workflows: WorkflowDef[]; runs: WorkflowRun[]; revision: string
  onOpen: (id: string) => void; onWorkbench?: (id: string) => void
}) {
  const ids = JSON.stringify([...new Set(workflows.flatMap(w => w.sourceIntegrationRevision && w.projectId ? [w.projectId] : []))].sort())
  const [summaries, setSummaries] = useState<SkillWorkflowSummary[]>([])
  useEffect(() => {
    if (ids === '[]') return
    const controller = new AbortController()
    let reading = false
    const read = () => {
      if (reading || document.hidden || controller.signal.aborted) return
      reading = true
      void listSkillWorkflowSummaries(JSON.parse(ids), { signal: controller.signal }).then(result => {
        if (controller.signal.aborted) return
        setSummaries(result.items)
        for (const item of result.items) {
          if (workflows.some(w => w.id === item.workflowId && w.projectId === item.projectId && w.sourceSkillId === item.skillId
            && w.sourceIntegrationRevision === item.integrationRevision)) reportWorkflow(item)
        }
      }).catch(() => {}).finally(() => { reading = false })
    }
    read()
    const timer = window.setInterval(read, 5000)
    return () => { controller.abort(); window.clearInterval(timer) }
  }, [ids, revision, workflows])
  const active = projects.flatMap(project => {
    const candidates = workflows.filter(w => w.projectId === project.id && w.path !== 'structured')
    const summary = ids !== '[]' ? summaries.find(s => s.projectId === project.id && candidates.some(w => w.id === s.workflowId && w.sourceIntegrationRevision === s.integrationRevision)) : undefined
    const run = runs.find(r => !r.demo && r.projectId === project.id && candidates.some(w => w.id === r.workflowId))
    const workflow = candidates.find(w => w.id === (summary?.workflowId ?? run?.workflowId)) ?? (candidates.length === 1 ? candidates[0] : undefined)
    const state = project.workState?.state
    const waiting = state === 'awaiting_info' || state === 'preview_ready' || summary?.overallStatus === 'needs_input' || run?.status === 'awaiting_info'
    const working = state === 'creating' || state === 'rendering' || state === 'draft_dirty' || summary?.overallStatus === 'running' || run?.status === 'running'
    if (!waiting && !working) return []
    return [{ project, workflow, summary, phase: state === 'rendering' ? 3 : waiting ? 2 : 1 }]
  })
  if (!active.length) return null
  return <section className="production-active" aria-label="活跃制片线"><h2>活跃制片线 <small>{active.length}</small></h2>
    <div className="production-active-row">{active.map(({ project, workflow, summary, phase }) => <article className="production-active-card" key={project.id}>
      <ProductionThumbnail project={project} workflow={workflow} preview={summary?.latestPreviewArtifact} />
      <div className="production-active-copy">
        <div className="production-active-title"><h3>{project.name}</h3><Faces workflow={workflow} /></div>
        <ol className="production-phases" aria-label="当前制作阶段">{PHASES.map((label, i) => <li key={label} aria-current={i === phase ? 'step' : undefined} data-state={i < phase ? 'done' : i === phase ? 'now' : 'next'}>{label}</li>)}</ol>
        {summary && <small>{summary.completedCount} / {summary.stepsTotal} 步已交付</small>}
        <div className="production-active-actions">
          {onWorkbench && <Button size="xs" variant="outline" onClick={() => onWorkbench(project.id)}>进入工作台</Button>}
          {workflow && <Button size="xs" variant="ghost" onClick={() => onOpen(workflow.id)}>打开画布</Button>}
        </div>
      </div>
    </article>)}</div>
  </section>
}

const category = (wf: WorkflowDef) => wf.production?.extracted ? 'personal' : wf.sourceSkillId || wf.skillPresetId ? 'skill' : 'native'
const CATEGORY_NAME = { personal: '个人模板', skill: '技能流程', native: '自由创作' }
const shortDate = (iso: string) => iso ? new Date(iso).toLocaleString('zh-CN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '尚无更新记录'

const starters = WF_PRESETS.filter(p => p.status === 'ready')
const starterText = (id: string) => id === 'general' ? '从一句创作需求开始，制作、审片并交付视频。' : '使用示例文稿和参考素材制作口播视频，可在画布中修改。'
function WorkflowLibrary({ active, workflows, projects, onOpen, onChanged, onImport, picked, onPick, onWorkbench, children }: {
  active: boolean; workflows: WorkflowDef[]; projects: WorkflowProps['projects']; onOpen: (id: string, nodeId?: string) => void
  onChanged: () => void; onImport: () => void; picked?: string; onPick: (id: string) => void
  onWorkbench?: (id: string) => void; children: React.ReactNode
}) {
  const [starterId, setStarterId] = useState<string>()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const [sort, setSort] = useState('recent')
  const [deleting, setDeleting] = useState<WorkflowDef | null>(null)
  const [removing, setRemoving] = useState(false)
  const [error, setError] = useState('')
  const search = useRef<HTMLInputElement>(null)
  const deleteOrigin = useRef<HTMLButtonElement | null>(null)
  const projectLabel = (w: WorkflowDef) => workflowProjectLabel(w.projectId, projects.list, projects.loading, !!projects.error)
  const ordered = workflows.filter(w => [w.name, workflowBrief(w), projectLabel(w), w.sourceSkillMeta?.source, w.skillPresetMeta?.sourceRepo]
    .join(' ').toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
    .sort((a, b) => sort === 'name' ? a.name.localeCompare(b.name, 'zh-CN') : workflowUpdatedAt(b).localeCompare(workflowUpdatedAt(a)))
  const visible = ordered.filter(w => w.path !== 'structured' && (filter === 'all' || category(w) === filter))
  const history = ordered.filter(w => w.path === 'structured')
  const projectCount = (w: WorkflowDef) => new Set(workflows.filter(item => item.projectId &&
    (item.id === w.id || item.production?.templateId === w.id || (w.sourceSkillId && item.sourceSkillId === w.sourceSkillId && item.sourceIntegrationRevision === w.sourceIntegrationRevision)))
    .map(item => item.projectId)).size
  const handleDelete = async () => {
    if (!deleting || removing) return
    setRemoving(true)
    setError('')
    try {
      await flushLocalDocuments()
      if (deleting.projectId && deleting.sourceSkillId && (await getProjectWorkflowBinding(deleting.projectId))?.workflowId === deleting.id) {
        await workflowService.unbindProjectWorkflow(deleting.projectId, deleting.id)
        if ((await getProjectWorkflowBinding(deleting.projectId))?.workflowId === deleting.id) throw new Error('项目默认技能尚未解除。')
      }
      workflowService.deleteWorkflow(deleting.id)
      await flushLocalDocuments()
      setDeleting(null)
      onChanged()
      toast('已删除工作流')
    } catch (cause) { setError(errorMessage(cause, '删除未完成，请重新核对。')) }
    finally { setRemoving(false) }
  }
  useEffect(() => {
    const listen = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.isComposing || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || !search.current?.getClientRects().length) return
      if (e.target instanceof HTMLElement && e.target.closest('input,textarea,[contenteditable=true],[role=dialog],[role=listbox]')) return
      e.preventDefault()
      search.current.focus()
    }
    window.addEventListener('keydown', listen)
    return () => window.removeEventListener('keydown', listen)
  }, [])
  const filtered = !!query.trim() || filter !== 'all'
  const w = starterId && !filtered ? undefined : visible.find(row => row.id === picked) ?? visible[0]
  const preset = starters.find(p => p.id === starterId) ?? starters[0]
  const project = projects.list.find(p => p.id === w?.projectId)
  const choicesRef = useSlidingIndicator({ activeKey: w?.id, deps: [query, filter, sort, workflows] })
  const startersRef = useSlidingIndicator({ activeKey: w ? undefined : preset.id })
  const pick = (id: string) => { setStarterId(undefined); onPick(id) }
  const reset = () => { setFilter('all'); setQuery(''); setStarterId(undefined) }
  const duplicate = (item: WorkflowDef, enter: boolean) => {
    try {
      const copy = workflowService.duplicateWorkflow(item.id)
      if (!copy) throw new Error('工作流已移除，请重新选择。')
      if (enter) onOpen(copy.id)
      else { reset(); pick(copy.id); onChanged(); toast('已复制工作流') }
    } catch (cause) { toast(errorMessage(cause, '暂时不能复制工作流。')) }
  }
  const title = w && displayWorkflowName(w.name)
  const graph = w && canvasDefinition(w)
  return <div className="production-library-body">
    <div className="flow-index">
      <div className="production-tools">
        <div className="flow-search"><UiIcon icon={SemIcons.search} size="sm" />
          <Input onKeyDown={e => {
            if (e.key === 'ArrowDown') { e.preventDefault(); e.currentTarget.closest('.flow-index')?.querySelector<HTMLElement>('.flow-choice')?.focus() }
            if (e.key === 'Escape') setQuery('')
          }} ref={search} type="search" aria-label="查找工作流" placeholder="搜索工作流或项目" value={query} onChange={e => { setStarterId(undefined); setQuery(e.target.value) }} />
          {!query && <kbd>/</kbd>}
        </div>
        <div className="flow-filters">
          <MenuSelect quiet ariaLabel="筛选类别" label="" value={filter} onChange={value => { setStarterId(undefined); setFilter(value) }}
            options={[{ value: 'all', label: '全部类别' }, ...Object.entries(CATEGORY_NAME).map(([value, label]) => ({ value, label }))]} />
          <MenuSelect quiet align="end" ariaLabel="排序方式" label="" icon={<UiIcon icon={SemIcons.sort} size="sm" />} value={sort} onChange={setSort}
            options={[{ value: 'recent', label: '最近更新' }, { value: 'name', label: '按名称' }]} />
        </div>
      </div>
      <div ref={choicesRef} className="flow-choices fm-slide" aria-label="工作流列表">
        <span className="fm-slide-thumb" aria-hidden="true" />
        {visible.map(row => <Button variant="ghost" key={row.id} className="flow-choice" data-kind={category(row)} aria-pressed={w?.id === row.id}
          onClick={() => pick(row.id)} onDoubleClick={() => onOpen(row.id)} onKeyDown={e => {
            if (e.key === 'Enter' && w?.id === row.id) { e.preventDefault(); onOpen(row.id) }
            if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return
            e.preventDefault()
            const next = e.key === 'ArrowDown' ? e.currentTarget.nextElementSibling : e.currentTarget.previousElementSibling
            if (next instanceof HTMLButtonElement) { next.focus(); next.click() }
          }}>
          <span className="flow-choice-icon"><UiIcon icon={row.production?.extracted ? SemIcons.layers : category(row) === 'skill' ? SemIcons.puzzle : SemIcons.workflow} size="md" /></span>
          <span><b>{displayWorkflowName(row.name)}</b><small>{CATEGORY_NAME[category(row)]} · {shortDate(workflowUpdatedAt(row))}</small></span>
          {w?.id === row.id && <UiIcon icon={SemIcons.chevronRight} size="sm" />}
        </Button>)}
        {!visible.length && <p className="flow-no-items">{filtered ? '没有匹配项' : '工作流库还空着'}</p>}
      </div>
      {!filtered && <section ref={startersRef} className="flow-starters fm-slide"><h2>从模板开始</h2>
        <span className="fm-slide-thumb" aria-hidden="true" />
        {starters.map(p => <Button key={p.id} variant="ghost" aria-pressed={!w && preset.id === p.id} onClick={() => setStarterId(p.id)}>
          <UiIcon icon={p.id === 'general' ? SemIcons.creations : SemIcons.waveform} size="md" />{p.name}<UiIcon icon={SemIcons.chevronRight} size="sm" />
        </Button>)}
        <Button variant="ghost" onClick={onImport}><UiIcon icon={SemIcons.github} size="md" />从 GitHub 导入<UiIcon icon={SemIcons.forward} size="sm" /></Button>
      </section>}
      {!!history.length && <details className="production-history"><summary>历史 · 分阶段评估 <small>{history.length}</small></summary>
        <p>这些流程用于回看阶段和检查点，只读查看，不会制作视频。</p>
        {history.map(w => <div className="production-history-item" key={w.id}><span>{displayWorkflowName(w.name)} · {shortDate(workflowUpdatedAt(w))}</span>
          <Button size="sm" variant="outline" onClick={() => onOpen(w.id)}>查看</Button>
          <Button size="icon-xs" variant="ghost" aria-label={'删除 ' + displayWorkflowName(w.name)} onClick={event => { deleteOrigin.current = event.currentTarget; setError(''); setDeleting(w) }}><UiIcon icon={SemIcons.trash} size="sm" /></Button>
        </div>)}
      </details>}
    </div>
    <div className="flow-detail">
      {children}
      {w && graph ? <article key={w.id} data-agent-view="">
        <div className="flow-heading">
          <span className="flow-kind" data-kind={category(w)}>{CATEGORY_NAME[category(w)]}</span>
          <div className="flow-actions">
            {active && <WorkflowSpecialist name={w.name} scope={w} read={() => graph} skillRevision={w.sourceIntegrationRevision}
              onLocate={nodeId => onOpen(w.id, nodeId)} />}
            <Button size="icon-sm" variant="ghost" title="复制工作流" aria-label={'复制 ' + title} onClick={() => duplicate(w, false)}><UiIcon icon={SemIcons.copy} size="sm" /></Button>
            <Button size="icon-sm" variant="ghost" title="删除工作流" aria-label={'删除 ' + title} onClick={event => { deleteOrigin.current = event.currentTarget; setError(''); setDeleting(w) }}><UiIcon icon={SemIcons.trash} size="sm" /></Button>
            <Button size="sm" className="wf-primary" aria-label={'打开 ' + title} onClick={() => onOpen(w.id)}>打开画布<UiIcon icon={SemIcons.forward} size="sm" /></Button>
          </div>
        </div>
        <h2>{title}</h2>
        <p className="flow-brief">{workflowBrief(w) || (w.sourceSkillId ? '使用技能提供的制作步骤。' : '打开画布，编辑创作需求和制作节点。')}</p>
        <div data-agent-strip="" />
        <WorkflowOverview graph={graph} plan={w.production} onLocate={nodeId => onOpen(w.id, nodeId)} />
        <div className="flow-attributes">
          <div><small>关联项目</small><b>{projectLabel(w)}</b></div>
          <div><small>制作成员</small><Faces workflow={graph} /></div>
          <div><small>最近更新</small><b>{shortDate(workflowUpdatedAt(w))}</b></div>
          {project && onWorkbench && <Button variant="outline" size="sm" onClick={() => onWorkbench(project.id)}>进入工作台<UiIcon icon={SemIcons.external} size="sm" /></Button>}
          {!w.projectId && <small>{projectCount(w)} 个项目使用</small>}
          {!w.projectId && !w.production?.templateId && (w.production?.extracted || w.sourceIntegrationRevision) &&
            <Button size="sm" variant="outline" onClick={() => duplicate(w, true)}>用副本制作</Button>}
        </div>
      </article> : filtered ? <div className="production-empty">
        <UiIcon icon={SemIcons.search} size="lg" /><b>没有找到符合条件的工作流</b>
        {active && <LibraryAgent domain="workflow" scope={[filter, query]} target="当前筛选 · 0 项"
          unavailable="清除筛选，选择一份工作流或模板再检查。" />}
        <Button size="sm" variant="outline" onClick={reset}>清除筛选</Button>
      </div> : <article key={preset.id} data-agent-view="">
        <div className="flow-heading"><span className="flow-kind">内置模板</span>
          <div className="flow-actions">
            {active && <WorkflowSpecialist name={preset.name} scope={preset.id} read={() => promptFirstGraph(preset.id)} />}
            <Button className="wf-primary" onClick={() => {
              try { onOpen(workflowService.createFromPath('prompt-first', preset.id).id) }
              catch (cause) { toast(errorMessage(cause, '无法从模板新建工作流。')) }
            }}>使用模板<UiIcon icon={SemIcons.forward} size="sm" /></Button>
          </div>
        </div>
        <h2>{preset.name}</h2><p className="flow-brief">{starterText(preset.id)}</p>
        <div data-agent-strip="" />
        <WorkflowOverview graph={promptFirstGraph(preset.id)} />
      </article>}
    </div>
    <Dialog open={!!deleting} onOpenChange={open => { if (!open && !removing) setDeleting(null) }}>
      <DialogContent showCloseButton={!removing} onCloseAutoFocus={event => {
          event.preventDefault()
          if (deleteOrigin.current?.isConnected) deleteOrigin.current.focus()
          else search.current?.focus()
        }}>
        <DialogTitle>删除工作流</DialogTitle><DialogDescription>{deleting && workflowDeleteWarning(deleting, projectLabel(deleting))}</DialogDescription>
        {error && <NoticeBanner tone="error" title="删除未完成" body={error} />}
        <div className="production-dialog-actions"><Button variant="outline" onClick={() => setDeleting(null)} disabled={removing}>取消</Button>
          <Button variant="destructive" disabled={removing} onClick={() => void handleDelete()}>{removing ? '正在删除…' : '删除工作流'}</Button></div>
      </DialogContent>
    </Dialog>
  </div>
}

function NewProductionDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const create = (preset?: string) => {
    try {
      const wf = preset ? workflowService.createFromPath('prompt-first', preset, name.trim() || undefined) : workflowService.createEmpty(name.trim() || undefined)
      onCreated(wf.id)
    } catch (cause) { setError(errorMessage(cause, '暂时不能创建工作流。')) }
  }
  return <Dialog open onOpenChange={open => { if (!open) onClose() }}>
    <DialogContent className="production-new-dialog">
      <DialogTitle>新建工作流</DialogTitle><DialogDescription>选一个可制作视频的模板，或从空白画布开始。</DialogDescription>
      <Input aria-label="工作流名称" placeholder="工作流名称（可选）" value={name} maxLength={120} onChange={e => setName(e.target.value)} />
      <div className="production-template-grid">
        {starters.map(p => <Button variant="ghost" type="button" key={p.id} className="production-template" onClick={() => create(p.id)}>
          <UiIcon icon={p.id === 'general' ? SemIcons.creations : SemIcons.waveform} size="lg" />
          <span><b>{p.name}</b><small>{starterText(p.id)}</small></span><UiIcon icon={SemIcons.forward} size="sm" />
        </Button>)}
        <Button variant="ghost" type="button" className="production-template" onClick={() => create()}><UiIcon icon={SemIcons.plus} size="lg" /><span><b>空白画布</b><small>自行组合制作节点。</small></span><UiIcon icon={SemIcons.forward} size="sm" /></Button>
      </div>
      {error && <NoticeBanner tone="error" title="新建未完成" body={error} />}
    </DialogContent>
  </Dialog>
}
