import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { sourceStepTitle } from '@/features/workflow/model/sourceStepPresentation'
import type { WorkbenchDirectorFlow } from '@/features/workbench/hooks/stage/useWorkbenchDirectorFlow'
import '@/features/workbench/styles/workbench-director.css'

/**
 * 工作台顶栏下方的「导演制作阶段条」（单行 38px，Operate 克制层级）：
 *
 * - 未绑定但检测到项目已选多步外部视频技能（如 music-mv）：给出一条简洁可关闭的激活条，一键开启逐关拍板；
 * - 已绑定多步技能工作流：展示真实步骤进度、待确认菱形标、一键在「步骤审看」与「实时画面」之间切换，并保留全景流程图入口。
 */
export function DirectorStepBar({
  flow,
  hasLiveOrFilm,
  onOpenWorkflowPage,
}: {
  flow: WorkbenchDirectorFlow
  hasLiveOrFilm: boolean
  onOpenWorkflowPage: () => void
}) {
  if (!flow.state) {
    if (!flow.candidate || flow.candidateDismissed) return null
    const cand = flow.candidate
    return (
      <div className="wb-director-bar wb-director-bar-invite" role="region" aria-label="开启导演分步制作">
        <div className="wb-director-invite-main">
          <span className="wb-director-skill-tag">{cand.skillName}</span>
          <span className="wb-director-invite-text">
            {cand.ready
              ? `包含 ${cand.stepCount} 个分步制作与审图确认点，可逐关看图拍板后再实时预览`
              : cand.reason || `该技能有 ${cand.stepCount} 个步骤，接入说明尚未通过检查`}
          </span>
        </div>
        <div className="wb-director-actions">
          {cand.ready && (
            <button
              type="button"
              className="wb-director-btn-primary"
              disabled={flow.activating}
              onClick={() => void flow.activate(cand.skillId)}
            >
              {flow.activating ? '正在开启…' : '开启分步审看'}
            </button>
          )}
          <button
            type="button"
            className="wb-director-icon-btn"
            aria-label="收起提示"
            onClick={flow.dismissCandidate}
          >
            <UiIcon icon={SemIcons.close} size="xs" />
          </button>
        </div>
      </div>
    )
  }

  const { state, selectedStepId, stageMode } = flow
  const completedCount = state.steps.filter((s) => s.status === 'completed').length
  const totalCount = state.steps.length
  const awaitingCount = state.steps.filter((s) => s.status === 'awaiting_confirmation').length
  const runningStep = state.steps.find((s) => s.status === 'running')
  const canToggleLive = hasLiveOrFilm || state.canRender

  const statusText = runningStep
    ? '制作中'
    : awaitingCount > 0
      ? '待你拍板'
      : completedCount === totalCount && totalCount > 0
        ? '步骤完成'
        : `${completedCount}/${totalCount}`

  const statusTone = runningStep
    ? 'running'
    : awaitingCount > 0
      ? 'waiting'
      : completedCount === totalCount && totalCount > 0
        ? 'done'
        : 'idle'

  return (
    <div className="wb-director-bar" role="region" aria-label="导演制作阶段">
      <div className="wb-director-summary">
        <span className="wb-director-progress num">{completedCount}/{totalCount}</span>
        <span className="wb-director-badge" data-tone={statusTone}>{statusText}</span>
      </div>

      <div className="wb-director-rail" role="tablist" aria-label="制作步骤">
        {state.steps.map((step, idx) => {
          const active = stageMode === 'director' && selectedStepId === step.id
          const title = sourceStepTitle(step.title)
          return (
            <button
              key={step.id}
              type="button"
              role="tab"
              aria-selected={active}
              className="wb-director-step"
              data-status={step.status}
              data-checkpoint={step.checkpoint || undefined}
              onClick={() => flow.selectStep(step.id)}
              title={`第 ${idx + 1} 步 · ${title}${step.checkpoint ? '（确认点）' : ''}`}
            >
              <span className="wb-director-step-dot" aria-hidden="true" />
              <span className="wb-director-step-num num">{idx + 1}</span>
              <span className="wb-director-step-label">{title}</span>
              {step.checkpoint && <span className="wb-director-cp" aria-hidden="true" />}
            </button>
          )
        })}
      </div>

      <div className="wb-director-actions">
        {canToggleLive && (
          <div className="wb-director-mode" role="radiogroup" aria-label="舞台模式">
            <button
              type="button"
              role="radio"
              aria-checked={stageMode === 'director'}
              onClick={() => flow.setStageMode('director')}
            >
              步骤审看
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={stageMode === 'live'}
              onClick={() => flow.setStageMode('live')}
            >
              实时画面
            </button>
          </div>
        )}
        <button
          type="button"
          className="wb-director-link"
          onClick={onOpenWorkflowPage}
          title="在工作流页查看完整步骤画布"
        >
          流程图
        </button>
      </div>
    </div>
  )
}
