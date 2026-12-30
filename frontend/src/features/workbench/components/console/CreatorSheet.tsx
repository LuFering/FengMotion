import { useState } from 'react'
import { useProjectFilePreview } from '@/features/chat/components/FilePreviewContext'
import { useExtractProduction } from '@/features/workflow/hooks/useExtractProduction'
import { KeepNotes } from './BriefDrawer'
import { usePendingBotResults } from '@/features/bots/components/useProjectBots'
import { ProjectBots, ProjectEnvironment } from './ProjectCollaboration'
import type { SkillWorkflowState } from '@/api/skillWorkflow'
import type { WorkflowLaunch } from '@/features/workflow/Workflow'
import type { WorkflowDef, WorkflowRun } from '@/features/workflow/model/workflowTypes'
import { workflowRunStatus } from '@/features/workflow/model/editorNodes'
import { stepViewStatus } from '@/features/workflow/model/sourceSkillWorkflow'
import { sourceOutputLabel } from '@/features/workflow/model/sourceStepPresentation'
import { ArtifactPreview } from '@/features/workflow/components/ArtifactPreview'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { HintTooltip } from '@/shared/ui/tooltip'
import { useProjectBrief } from '../../hooks/rightpanel/useConsoleRecords'
import { stepSummary, type CreatorWorkflow } from '../../model/creatorSheet'
import type { WorkbenchConsoleProps } from './WorkbenchConsole'

type SheetProps = Pick<WorkbenchConsoleProps, 'projectId' | 'projectWorkflows' | 'projectRuns' | 'workflow'
  | 'onOpenBots' | 'onReferenceAdoption' | 'review' | 'projectVersion' | 'draftRender' | 'dirtyDraft' | 'currentSceneState'> & {
  onWorkflow: (target?: WorkflowLaunch) => void
  onFiles: () => void
  onReference: (path: string) => void
  onVersions: (version: number) => void
  onCompose: () => void
  onPick: () => void
  busy: boolean
}

export function CreatorCue({ projectId, workflow, onOpen }: {
  projectId: string; workflow: CreatorWorkflow; onOpen: (section: 'workflow' | 'bots') => void
}) {
  const { ledger, error, binding } = workflow
  const pending = usePendingBotResults(projectId)
  const summary = ledger && stepSummary(ledger)
  const needsStep = !!error || (summary && (summary.current || !ledger?.canRender))
  if (!needsStep && !pending) return null
  const label = needsStep ? error ? '工作流需处理' : summary?.status.label : 'Bot 待看'
  const title = needsStep ? summary?.current?.title || binding?.workflowName || binding?.name : pending + ' 项结果'
  return (
    <Button type="button" variant="ghost" size="sm" className="wb-creator-cue"
      aria-label={[`打开编排，${label}`, title, needsStep ? summary?.progress : null].filter(Boolean).join('，')}
      onClick={() => onOpen(needsStep ? 'workflow' : 'bots')}>
      <span className="fm-dot" data-s={error ? 'failed' : needsStep ? summary?.status.s : 'waiting'} aria-hidden="true" />
      <span className="wb-cue-status">{label}</span>
      <span className="wb-cue-name">{title}</span>
      {needsStep && summary && ledger && <span className="wb-cue-count">{summary.completed} / {ledger.steps.length}</span>}
      <UiIcon icon={SemIcons.chevronRight} size="xs" />
    </Button>
  )
}

function StepProgress({ ledger, onWorkflow, onReference }: Pick<SheetProps, 'onWorkflow' | 'onReference'> & { ledger: SkillWorkflowState }) {
  const openProjectFile = useProjectFilePreview()
  const { projectId, workflowId, skillId, integrationRevision, steps } = ledger
  const { current, progress, artifacts } = stepSummary(ledger)
  const [selected, setSelected] = useState<string | null>(null)
  const openStep = () => onWorkflow({
    projectId, workflowId, step: current ? { id: current.id, skillId, integrationRevision } : undefined,
  })
  return (
    <>
      <div className="wb-sheet-row wb-sheet-progress">
        <span>{progress}</span>
        {!current && <Button variant="ghost" size="xs" type="button" onClick={openStep}>
          查看步骤<UiIcon icon={SemIcons.external} size="xs" />
        </Button>}
      </div>
      <ol className="wb-sheet-steps">
        {steps.map((step, index) => {
          const status = stepViewStatus(step.status)
          const active = current === step
          const skipped = step.skippedReason != null
          return (
            <li key={step.id} aria-current={active ? 'step' : undefined}>
              <span className="wb-step-index" aria-hidden="true">
                {step.status === 'completed' && !skipped ? <UiIcon icon={SemIcons.check} size="xs" /> : index + 1}
              </span>
              <div className="wb-step-content">
                <div className="wb-step-title">
                  <span>{step.title || `第 ${index + 1} 步`}</span>
                  <span className="wb-step-status"><i className="fm-dot" data-s={status.s} aria-hidden="true" />
                    {skipped ? '已跳过' : status.label}</span>
                </div>
                {active && <>
                  {step.message?.trim() && <p className="wb-sheet-message">{step.message}</p>}
                  <Button type="button" size="sm" variant={step.status === 'needs_input' ? 'default' : 'outline'} onClick={openStep}>
                    {step.status === 'needs_input' ? '去补充' : '查看当前步骤'}
                    <UiIcon icon={SemIcons.external} size="xs" />
                  </Button>
                </>}
              </div>
            </li>
          )
        })}
      </ol>
      {!ledger.canRender && (ledger.renderReadyReason?.trim() || !current) && (
        <p className="wb-sheet-message">{ledger.renderReadyReason?.trim() || '暂不能出片，请在工作流中核对步骤。'}</p>
      )}
      {artifacts.length > 0 && (
        <div className="wb-sheet-files">
          <h4>步骤成果 <span>{artifacts.length}</span></h4>
          {artifacts.map(({ step, artifact }) => {
            const id = JSON.stringify([projectId, workflowId, integrationRevision, step.id, artifact.path, artifact.sha256])
            const name = artifact.path.split('/').pop() || artifact.path
            const label = sourceOutputLabel(name) || name
            const detail = [step.title, name].filter(part => part && part !== label).join(' · ')
            const expanded = selected === id
            return (
              <div key={id} className="wb-sheet-output">
                <HintTooltip label={artifact.path} side="top">
                  <Button type="button" variant="ghost" className="wb-sheet-file" aria-expanded={expanded}
                    onClick={() => setSelected(expanded ? null : id)}>
                    <UiIcon icon={SemIcons.fileVerified} size="sm" />
                    <span>{label}{detail && <small>{detail}</small>}</span>
                    <UiIcon icon={expanded ? SemIcons.chevronUp : SemIcons.chevronDown} size="xs" />
                  </Button>
                </HintTooltip>
                {expanded && <><ul className="ssw-artifacts">
                  <ArtifactPreview projectId={projectId} stepId={step.id} artifact={artifact} />
                </ul>
                <div className="wb-sheet-actions">
                  <Button size="xs" variant="ghost" onClick={() => openProjectFile?.(artifact.path)}>在文件中查看</Button>
                  <Button size="xs" variant="ghost" onClick={() => onReference(artifact.path)}>引用到对话</Button>
                </div></>}
              </div>
            )
          })}
        </div>
      )}
    </>
  )
}

/** 画布只表示制作目标。运行记录取自 useStageVisuals 已过滤的真实项目运行，不借用演示或其他项目的状态。 */
function LinkedWorkflows({ projectId, workflows, runs, onWorkflow }: {
  projectId: string; workflows: WorkflowDef[]; runs: WorkflowRun[]; onWorkflow: SheetProps['onWorkflow']
}) {
  if (!workflows.length) return null
  return (
    <div>
      <h4>关联工作流</h4>
      {workflows.map(w => {
        const last = runs.find(run => run.workflowId === w.id)
        const kind = w.sourceIntegrationRevision ? '步骤工作流' : w.definitionKind === 'skill-reference' ? '技能' : '自由画布'
        return (
          <Button key={w.id} type="button" variant="ghost" className="wb-sheet-file"
            onClick={() => onWorkflow({ projectId, workflowId: w.id })}>
            <UiIcon icon={SemIcons.workflow} size="sm" />
            <span>{w.name}<small>{kind}{last && ` · 上次制作 · ${workflowRunStatus(last)}`}</small></span>
            <UiIcon icon={SemIcons.external} size="xs" />
          </Button>
        )
      })}
    </div>
  )
}

function ProjectWorkflow({ projectId, workflow, busy, onWorkflow, onReference, projectVersion, projectWorkflows, projectRuns }: SheetProps) {
  const { saving, save } = useExtractProduction(projectId, onWorkflow)
  const version = projectVersion.authoritative ? projectVersion.version : null
  const linked = projectWorkflows.filter(w => w.projectId === projectId && w.id !== workflow.binding?.workflowId)
  const { binding, ledger, error, loading, refresh } = workflow
  return (
    <section data-section="workflow" tabIndex={-1}>
      <div className="wb-sheet-row">
        <h3><UiIcon icon={SemIcons.workflow} size="sm" />{binding?.workflowId ? '项目工作流' : '制作方式'}</h3>
        {binding?.workflowId && !ledger && !error && !loading ? (
          <Button type="button" variant="ghost" size="xs" onClick={() => onWorkflow({ projectId, workflowId: binding.workflowId })}>
            查看技能<UiIcon icon={SemIcons.external} size="xs" />
          </Button>
        ) : ledger || error ? (
          <HintTooltip label="重新读取" side="left">
            <Button type="button" variant="ghost" size="icon-sm" aria-label="重新读取" onClick={refresh} disabled={loading}>
              <UiIcon icon={SemIcons.refresh} size="sm" />
            </Button>
          </HintTooltip>
        ) : !loading && <Button type="button" variant="ghost" size="xs" onClick={() => onWorkflow()}>
          打开工作流库<UiIcon icon={SemIcons.external} size="xs" />
        </Button>}
      </div>
      {binding?.workflowId && <>
        <h4 className="wb-sheet-name">{binding.workflowName || binding.name}</h4>
        <div className="wb-sheet-skill">默认技能 · {binding.name}</div>
      </>}
      {loading ? <p role="status">{busy ? '本轮结束后更新工作流进度' : '正在读取工作流…'}</p>
        : error ? <div role="alert" className="wb-sheet-error">
          <p className="wb-sheet-message"><i className="fm-dot" data-s="failed" aria-hidden="true" />{error}</p>
          <Button type="button" size="sm" variant="outline" onClick={() => onWorkflow(binding ? { projectId, workflowId: binding.workflowId } : undefined)}>
            {binding ? '查看工作流' : '打开工作流库'}<UiIcon icon={SemIcons.external} size="xs" />
          </Button>
        </div>
        : ledger ? <StepProgress ledger={ledger} onWorkflow={onWorkflow} onReference={onReference} />
        : !binding?.workflowId && <p>直接在对话里创作，按需选用工作流。</p>}
      <LinkedWorkflows projectId={projectId} workflows={linked} runs={projectRuns} onWorkflow={onWorkflow} />
      {version != null && version > 0 && <Button type="button" size="xs" variant="outline" className="wb-sheet-save"
        disabled={busy || saving} onClick={() => void save(version)}>
        <UiIcon icon={SemIcons.workflow} size="xs" />{saving ? '正在提炼…' : '存为工作流（析木）'}
      </Button>}
    </section>
  )
}

function Requirement({ title, text }: { title: string; text: string }) {
  const [expanded, setExpanded] = useState(false)
  return <>
    <Button type="button" variant="ghost" size="xs" className="wb-requirement" aria-expanded={expanded}
      onClick={() => setExpanded(!expanded)}>{title}<UiIcon icon={expanded ? SemIcons.chevronUp : SemIcons.chevronDown} size="xs" /></Button>
    <p className={expanded ? undefined : 'wb-sheet-excerpt'}>{text}</p>
  </>
}

function ProjectRequirements({ brief, review, onRetry }: Pick<SheetProps, 'review'> & {
  brief: ReturnType<typeof useProjectBrief>; onRetry: () => void
}) {
  return <section>
    <h3><UiIcon icon={SemIcons.fileText} size="sm" />项目要求</h3>
    {brief.error ? <div role="alert" className="wb-sheet-row"><p>暂时读不到项目要求</p>
      <Button type="button" size="xs" variant="outline" onClick={onRetry}>重试</Button>
    </div> : !brief.loaded ? <p>正在读取…</p> : <>
      {brief.originalIntegrity === 'suspect' && <p role="alert" className="wb-sheet-message">
        原始需求可能不完整。{brief.originalIntegrityReasons.join('、')}
      </p>}
      {brief.original?.trim() ? <Requirement title="原始需求" text={brief.original} />
        : <p>首次制作后，原始需求会保存在这里。</p>}
      {brief.decisions?.trim() && <Requirement title="已采用决定" text={brief.decisions} />}
    </>}
    <KeepNotes inline review={review} />
  </section>
}

export function CreatorSheet(props: SheetProps) {
  const { projectId, workflow, onVersions, onCompose, onPick, busy, review, projectVersion, draftRender,
    dirtyDraft, currentSceneState, onOpenBots, onReferenceAdoption, onFiles, onReference } = props
  const [retry, setRetry] = useState(0)
  const brief = useProjectBrief(projectId, true, `${busy}:${retry}`)
  const { binding } = workflow
  const version = projectVersion.authoritative ? projectVersion.version : null
  const hasWork = Boolean(draftRender || version || currentSceneState?.initialized || dirtyDraft)
  const draftStatus = draftRender?.rendering ? '正在出片' : busy ? '工程处理中'
    : dirtyDraft ? '工作稿有未出片改动' : null
  const composeLabel = draftStatus || binding || brief.original?.trim() ? '回到对话' : hasWork ? '继续修改' : '描述想法'
  return (
    <div className="fw-scroll wb-side-page wb-creator-sheet" role="tabpanel" aria-label="编排" tabIndex={0}>
      <div className="wb-sheet-body">
        <div>
          <ProjectWorkflow {...props} />
          <ProjectBots projectId={projectId} onOpenBots={onOpenBots} onReferenceAdoption={onReferenceAdoption} />
        </div>
        <div>
          <ProjectRequirements brief={brief} review={review} onRetry={() => setRetry(n => n + 1)} />
          <ProjectEnvironment projectId={projectId} onPick={onPick} onFiles={onFiles} onReference={onReference} />
        </div>
      </div>
      <div className="wb-sheet-footer wb-sheet-row">
        {version ? <Button type="button" size="xs" variant="ghost" onClick={() => onVersions(version)}>工程 v{version}<UiIcon icon={SemIcons.chevronRight} size="xs" /></Button> : null}
        {draftStatus && <span>{draftStatus}</span>}
        <Button type="button" variant="outline" size="sm" onClick={onCompose}>
          <UiIcon icon={SemIcons.chat} size="sm" />{composeLabel}
        </Button>
      </div>
    </div>
  )
}
