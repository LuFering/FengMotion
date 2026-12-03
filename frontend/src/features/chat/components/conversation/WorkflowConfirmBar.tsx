import { useEffect, useState } from 'react'
import { studioHttpApi } from '@/api'
import {
  createSkillWorkflowResource,
  getSkillWorkflow,
  type SkillWorkflowState,
} from '@/api/skillWorkflow'
import {
  emitSkillWorkflowUpdated,
  SKILL_WORKFLOW_UPDATED_EVENT,
} from '@/features/workbench/services/directorWorkflowDispatch'
import { sourceStepTitle } from '@/features/workflow/model/sourceStepPresentation'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { buildAdvanceInstruction, resolvePendingConfirmation } from './workflowConfirmModel'

function makeConfirmId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16)
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
  })
}

export interface WorkflowConfirmBarProps {
  projectId: string | null | undefined
  /** 当前会话有流式回复或创作任务在跑时隐藏操作按钮，避免并发冲突 */
  busy: boolean
  /** 消息数变化等刷新信号：每轮创作结束自动回查工作流状态 */
  refreshKey: number
  onConfirmAdvance: (instruction: string) => void
  onOpenWorkbench?: () => void
  onError?: (message: string) => void
}

/**
 * 对话页输入区上方的显式步骤确认条：
 * 当绑定的多步技能工作流处于 awaiting_confirmation 时出现，提供「确认并进入下一步」显式按钮，
 * 同时说明「直接输入发送 = 提意见重做当前步」，避免用户发「继续」误把当前步重跑。
 */
export function WorkflowConfirmBar({
  projectId,
  busy,
  refreshKey,
  onConfirmAdvance,
  onOpenWorkbench,
  onError,
}: WorkflowConfirmBarProps) {
  const [loaded, setLoaded] = useState<{ projectId: string; state: SkillWorkflowState | null } | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [reloadTick, setReloadTick] = useState(0)

  useEffect(() => {
    if (!projectId) return
    const ctrl = new AbortController()
    getSkillWorkflow(projectId, { signal: ctrl.signal })
      .then((next) => {
        if (!ctrl.signal.aborted) setLoaded({ projectId, state: next })
      })
      .catch(() => {
        // 项目未绑定多步技能工作流时静默不展示
        if (!ctrl.signal.aborted) setLoaded({ projectId, state: null })
      })
    return () => ctrl.abort()
  }, [projectId, refreshKey, busy, reloadTick])

  useEffect(() => {
    if (!projectId || typeof window === 'undefined') return
    const onUpdated = (ev: Event) => {
      const detail = (ev as CustomEvent<{ projectId?: string }>).detail
      if (!detail?.projectId || detail.projectId === projectId) {
        setReloadTick((n) => n + 1)
      }
    }
    window.addEventListener(SKILL_WORKFLOW_UPDATED_EVENT, onUpdated)
    return () => window.removeEventListener(SKILL_WORKFLOW_UPDATED_EVENT, onUpdated)
  }, [projectId])

  const workflow = projectId && loaded?.projectId === projectId ? loaded.state : null
  const info = busy ? null : resolvePendingConfirmation(workflow)
  if (!projectId || !workflow || !info) return null

  const stepTitle = sourceStepTitle(info.step.title)
  const nextTitle = info.nextStep ? sourceStepTitle(info.nextStep.title) : null
  const primaryLabel = confirming
    ? '正在确认…'
    : info.nextStepIndex !== null
      ? `确认并进入第 ${info.nextStepIndex + 1} 步`
      : '确认本步完成'

  const handleConfirm = async () => {
    if (confirming || busy) return
    setConfirming(true)
    try {
      const confirmed = await createSkillWorkflowResource(studioHttpApi().http).confirm(projectId, {
        requestId: makeConfirmId(),
        expectedRevision: workflow.revision,
        integrationRevision: workflow.integrationRevision,
        stepId: info.step.id,
      })
      setLoaded({ projectId, state: confirmed })
      emitSkillWorkflowUpdated(projectId)
      const advanceText = buildAdvanceInstruction(info)
      if (advanceText) {
        onConfirmAdvance(advanceText)
      }
    } catch (err: unknown) {
      const msg = err instanceof Error && err.message.trim()
        ? err.message
        : '确认这一步失败，请刷新步骤状态后重试。'
      onError?.(msg)
      setReloadTick((n) => n + 1)
    } finally {
      setConfirming(false)
    }
  }

  return (
    <div className="cv3-wf-confirm" role="region" aria-label="步骤成果待确认">
      <div className="cv3-wf-confirm-copy">
        <div className="cv3-wf-confirm-title">
          <UiIcon icon={SemIcons.check} size="sm" className="cv3-wf-confirm-icon" />
          <span>第 {info.stepIndex + 1}/{info.totalSteps} 步「{stepTitle}」已出成果，待确认</span>
        </div>
        <p className="cv3-wf-confirm-hint">
          {nextTitle
            ? `点右侧按钮确认并进入「${nextTitle}」；直接在下方输入发送则按意见重做本步。`
            : '点右侧按钮确认本步完成；直接在下方输入发送则按意见重做本步。'}
        </p>
      </div>
      <div className="cv3-wf-confirm-actions">
        {onOpenWorkbench ? (
          <button
            type="button"
            className="cv3-wf-confirm-link"
            disabled={confirming}
            onClick={onOpenWorkbench}
          >
            看产物
          </button>
        ) : null}
        <button
          type="button"
          className="cv3-wf-confirm-btn"
          disabled={confirming}
          title={nextTitle ? `确认并进入第 ${(info.nextStepIndex ?? 0) + 1} 步「${nextTitle}」` : '确认本步完成'}
          onClick={() => void handleConfirm()}
        >
          {primaryLabel}
        </button>
      </div>
    </div>
  )
}
