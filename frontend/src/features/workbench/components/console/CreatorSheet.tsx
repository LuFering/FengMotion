import { useState } from 'react'
import type { AgentReference } from '@/api/studioApi'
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
  | 'references' | 'projectVersion' | 'draftRender' | 'dirtyDraft' | 'currentSceneState'> & {
  onWorkflow: (target?: WorkflowLaunch) => void
  onBrief: () => void
  onVersions: (version: number) => void
  onCompose: () => void
  onPick: () => void
  busy: boolean
  keepNotes: string
}

/** 普通对话不占一行。只在有步骤或确有异常时提示，详情留在创作单。 */
export function CreatorCue({ workflow, onOpen }: { workflow: CreatorWorkflow; onOpen: () => void }) {
  const { ledger, error, binding } = workflow
  if (!ledger && !error) return null
  const summary = ledger && stepSummary(ledger)
  const label = error ? '工作流需处理' : summary?.status.label
  const title = summary?.current?.title || binding?.workflowName || binding?.name
  return (
    <Button type="button" variant="ghost" size="sm" className="wb-creator-cue"
      aria-label={[`打开创作单，${label}`, title, summary?.progress].filter(Boolean).join('，')} onClick={onOpen}>
      <span className="fm-dot" data-s={error ? 'failed' : summary?.status.s} aria-hidden="true" />
      <span className="wb-cue-status">{label}</span>
      <span className="wb-cue-name">{title}</span>
      {summary && ledger && <span className="wb-cue-count">{summary.completed} / {ledger.steps.length}</span>}
      <UiIcon icon={SemIcons.chevronRight} size="xs" />
    </Button>
  )
}

function StepProgress({ ledger, onWorkflow }: { ledger: SkillWorkflowState; onWorkflow: SheetProps['onWorkflow'] }) {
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
                {expanded && <ul className="ssw-artifacts">
                  <ArtifactPreview projectId={projectId} stepId={step.id} artifact={artifact} />
                </ul>}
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
    <section>
      <h3><UiIcon icon={SemIcons.workflow} size="sm" />关联工作流</h3>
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
    </section>
  )
}

function DraftReferences({ references, onPick }: { references: AgentReference[]; onPick: () => void }) {
  const items = references.filter(ref => ref.role !== 'target')
  return (
    <section>
      <div className="wb-sheet-row">
        <h3><UiIcon icon={SemIcons.attach} size="sm" />本轮引用</h3>
        <Button type="button" variant="ghost" size="xs" onClick={onPick}><UiIcon icon={SemIcons.plus} size="xs" />从资源库添加</Button>
      </div>
      {items.length ? <ul className="wb-sheet-refs">{items.map(ref => (
        <li key={ref.id}><UiIcon icon={SemIcons.attach} size="xs" />{ref.label}</li>
      ))}</ul> : <p>可添加素材、参考片或特效。</p>}
    </section>
  )
}

function ProjectWorkflow({ projectId, workflow, busy, onWorkflow }: Pick<SheetProps, 'projectId' | 'workflow' | 'busy' | 'onWorkflow'>) {
  const { binding, ledger, error, loading, refresh } = workflow
  return (
    <section>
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
          工作流库<UiIcon icon={SemIcons.external} size="xs" />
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
        : ledger ? <StepProgress ledger={ledger} onWorkflow={onWorkflow} />
        : !binding?.workflowId && <p>直接在对话里创作，按需选用工作流。</p>}
    </section>
  )
}

function ProjectRequirements({ brief, keepNotes, onBrief, onRetry }: Pick<SheetProps, 'keepNotes' | 'onBrief'> & {
  brief: ReturnType<typeof useProjectBrief>
  onRetry: () => void
}) {
  return (
    <section>
      <h3 className="wb-sheet-brief">
        <Button type="button" variant="ghost" size="sm" onClick={onBrief}>
          <UiIcon icon={SemIcons.fileText} size="sm" />项目要求<UiIcon icon={SemIcons.chevronRight} size="xs" />
        </Button>
      </h3>
      {brief.error ? <div role="alert" className="wb-sheet-row"><p>暂时读不到项目要求</p>
        <Button type="button" size="xs" variant="outline" onClick={onRetry}>重试</Button>
      </div> : !brief.loaded ? <p>正在读取…</p> : <>
        {brief.originalIntegrity === 'suspect' && <p className="wb-sheet-message">原始需求可能不完整，请在项目要求中核对。</p>}
        {brief.original?.trim() ? <p className="wb-sheet-excerpt">{brief.original.trim()}</p>
          : <p>首次制作后，原始需求会保存在这里。</p>}
        {brief.decisions?.trim() && <><h4>已采用决定</h4><p className="wb-sheet-excerpt">{brief.decisions.trim()}</p></>}
      </>}
      {keepNotes && <><h4>始终保留</h4><p className="wb-sheet-excerpt">{keepNotes}</p></>}
    </section>
  )
}

export function CreatorSheet({ projectId, workflow, projectWorkflows, projectRuns, references, onWorkflow,
  onBrief, onVersions, onCompose, onPick, busy, keepNotes, projectVersion, draftRender, dirtyDraft, currentSceneState }: SheetProps) {
  const [retry, setRetry] = useState(0)
  const brief = useProjectBrief(projectId, true, `${busy}:${retry}`)
  const { binding } = workflow
  const linked = projectWorkflows.filter(w => w.projectId === projectId && w.id !== binding?.workflowId)
  const version = projectVersion.authoritative ? projectVersion.version : null
  const hasWork = Boolean(draftRender || version || currentSceneState?.initialized || dirtyDraft)
  const draftStatus = draftRender?.rendering ? '正在出片' : busy ? '工程处理中'
    : dirtyDraft ? '工作稿有未出片改动' : null
  const composeLabel = draftStatus || binding || brief.original?.trim() ? '回到对话' : hasWork ? '继续修改' : '描述想法'
  return (
    <div className="fw-scroll wb-side-page wb-creator-sheet" role="tabpanel" aria-label="创作单" tabIndex={0}>
      <div className="wb-sheet-body" data-steps={Boolean(workflow.ledger) || undefined}>
        <div>
          <ProjectWorkflow projectId={projectId} workflow={workflow} busy={busy} onWorkflow={onWorkflow} />
          <LinkedWorkflows projectId={projectId} workflows={linked} runs={projectRuns} onWorkflow={onWorkflow} />
        </div>
        <div>
          <ProjectRequirements brief={brief} keepNotes={keepNotes} onBrief={onBrief} onRetry={() => setRetry(n => n + 1)} />
          <DraftReferences references={references} onPick={onPick} />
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
