import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { studioHttpApi } from '@/api'
import type { AgentReference } from '@/api/studioApi'
import {
  activateSkillWorkflow,
  createSkillWorkflowResource,
  getSkillWorkflow,
  getSkillWorkflowCandidate,
  type SkillWorkflowCandidate,
  type SkillWorkflowState,
  type SkillWorkflowStep,
} from '@/api/skillWorkflow'
import { getSkillChoice } from '@/features/skills/model/skillChoice'
import { cancelCreationJob } from '@/features/creation/services/creationClient'
import { SKILL_WORKFLOW_UPDATED_EVENT } from '@/features/workbench/services/directorWorkflowDispatch'

export type DirectorStageViewMode = 'director' | 'live'

export interface WorkbenchDirectorFlow {
  /** 已绑定的真实多步技能状态；未绑定时为 null */
  state: SkillWorkflowState | null
  /** 未绑定但项目/会话选用了多步外部视频技能时的轻量激活候选 */
  candidate: SkillWorkflowCandidate | null
  /** 用户收起了未激活横幅 */
  candidateDismissed: boolean
  dismissCandidate: () => void
  loading: boolean
  activating: boolean
  busy: boolean
  error: string | null
  refreshError?: string | null
  clearError: () => void
  /** 当前选中的步骤 ID（默认跟随当前活动步） */
  selectedStepId: string | null
  selectedStep: SkillWorkflowStep | null
  selectedIndex: number
  selectStep: (stepId: string) => void
  /** 主舞台视图模式：步骤审看拍板 vs 实时工程预览 */
  stageMode: DirectorStageViewMode
  setStageMode: (mode: DirectorStageViewMode) => void
  /** 一键激活当前多步技能进入导演模式 */
  activate: (skillId?: string | null) => Promise<void>
  runStep: (stepId: string, instruction: string, references?: AgentReference[]) => Promise<boolean>
  confirmStep: (stepId: string) => Promise<boolean>
  skipStep: (stepId: string, reason?: string) => Promise<boolean>
  cancelRunning: () => Promise<void>
  refresh: () => Promise<void>
}

function makeUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16)
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
  })
}

/** 选出当前最值得导演关注的步骤：运行中 > 待拍板 > 待补充 > 失败/待开始 > 最后一步。 */
export function activeDirectorStepId(steps: SkillWorkflowStep[]): string | null {
  if (!steps.length) return null
  const priority = ['running', 'awaiting_confirmation', 'needs_input', 'failed', 'cancelled', 'stale', 'pending'] as const
  for (const status of priority) {
    const found = steps.find((step) => step.status === status)
    if (found) return found.id
  }
  return steps[steps.length - 1]?.id ?? null
}

/**
 * 工作台导演分步工作流 Hook：把外部多步技能（如 music-mv 10 步）无缝融入工作台。
 *
 * - 已绑定项目：读取真实 `/skill-workflow` 台账，仅在有步骤运行时每 2.5 秒轮询，空闲零请求；
 * - 未绑定项目：静默检查 `/skill-workflow/candidate`，命中多步外部技能时提供一键激活，不打扰普通项目；
 * - 阶段完成或有实时画面时可随时在「步骤审看」与「实时画面」之间无损切换。
 */
export function useWorkbenchDirectorFlow(input: {
  projectId: string
  boundSessionId: string | null
  hasLiveOrFilm: boolean
  selection?: { harness?: string; model?: string; reasoningEffort?: string }
  onWorktreeChanged?: () => void
}): WorkbenchDirectorFlow {
  const { projectId, boundSessionId, hasLiveOrFilm, selection, onWorktreeChanged } = input
  const [state, setState] = useState<SkillWorkflowState | null>(null)
  const [candidate, setCandidate] = useState<SkillWorkflowCandidate | null>(null)
  const [candidateDismissed, setCandidateDismissed] = useState(false)
  const [loadedScope, setLoadedScope] = useState<string | null>(null)
  const [refreshError, setRefreshError] = useState<string | null>(null)
  const scope = JSON.stringify([projectId, boundSessionId])
  const loading = !!projectId && loadedScope !== scope
  const [activating, setActivating] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [manualStepId, setManualStepId] = useState<string | null>(null)
  const [manualMode, setManualMode] = useState<DirectorStageViewMode | null>(null)

  const prevRunningRef = useRef(false)
  const onWorktreeChangedRef = useRef(onWorktreeChanged)
  useLayoutEffect(() => { onWorktreeChangedRef.current = onWorktreeChanged }, [onWorktreeChanged])

  // App 以项目 ID 为 Workbench 的 key。会话变化时仅重新核对台账，已有审看选择与输入保留。
  const readRef = useRef<AbortController | null>(null)
  const stopRead = useCallback(() => {
    readRef.current?.abort()
    readRef.current = null
  }, [])
  const load = useCallback((): Promise<void> => {
    if (!projectId) return Promise.resolve()
    stopRead()
    const controller = new AbortController()
    const { signal } = controller
    readRef.current = controller
    return getSkillWorkflow(projectId, { signal }).then((wf) => {
      if (signal.aborted) return
      if (!wf || !Array.isArray(wf.steps)) throw new Error('步骤数据不完整')
      setRefreshError(null)
      setState(wf)
      setCandidate(null)
      const running = Boolean(wf.activeRequestId) || wf.steps.some((s) => s.status === 'running')
      if (prevRunningRef.current && !running) onWorktreeChangedRef.current?.()
      prevRunningRef.current = running
    }).catch(async (cause: unknown) => {
      if (signal.aborted) return
      // 只有明确未绑定才查询候选。断连时保留已知步骤，恢复连接后继续核对。
      const failure = cause as { httpStatus?: number; code?: string; details?: { rawCode?: string } } | null
      const code = failure?.details?.rawCode ?? failure?.code
      if (failure?.httpStatus !== 404 && code !== 'skill_workflow_unavailable') {
        setRefreshError('无法更新步骤，请检查本机服务后重试。')
        return
      }
      setState(null)
      setRefreshError(null)
      prevRunningRef.current = false
      const choice = boundSessionId ? getSkillChoice(boundSessionId) : 'inherit'
      const hint = choice && !['inherit', 'auto', 'none'].includes(choice) ? choice : null
      try {
        const cand = await getSkillWorkflowCandidate(projectId, hint, { signal })
        if (!signal.aborted) setCandidate(cand && cand.stepCount >= 2 ? cand : null)
      } catch {
        if (!signal.aborted) setCandidate(null)
      }
    }).finally(() => {
      if (signal.aborted) return
      readRef.current = null
      setLoadedScope(scope)
    })
  }, [projectId, boundSessionId, scope, stopRead])

  useEffect(() => {
    void load()
    return stopRead
  }, [load, stopRead])

  // 监听对话页 / 工作台左栏分发的技能绑定更新事件，静默刷新状态，不再强行抢走用户当前舞台模式
  useEffect(() => {
    if (typeof window === 'undefined') return
    const onUpdated = (event: Event) => {
      const detail = (event as CustomEvent<{ projectId?: string }>).detail
      if (detail?.projectId && detail.projectId !== projectId) return
      void load()
    }
    window.addEventListener(SKILL_WORKFLOW_UPDATED_EVENT, onUpdated)
    return () => window.removeEventListener(SKILL_WORKFLOW_UPDATED_EVENT, onUpdated)
  }, [projectId, load])

  const hasRunning = Boolean(state?.activeRequestId) || Boolean(state?.steps.some((s) => s.status === 'running'))

  // 仅在有运行中步骤且页面可见时轮询，空闲与后台标签零流量
  useEffect(() => {
    if (!hasRunning || busy || activating) return
    const timer = window.setInterval(() => {
      if (!document.hidden && !readRef.current) void load()
    }, 2500)
    return () => window.clearInterval(timer)
  }, [hasRunning, load, busy, activating])

  const autoStepId = useMemo(() => (state ? activeDirectorStepId(state.steps) : null), [state])
  const selectedStepId = useMemo(() => {
    if (!state) return null
    if (manualStepId && state.steps.some((s) => s.id === manualStepId)) return manualStepId
    return autoStepId
  }, [state, manualStepId, autoStepId])

  const selectedIndex = useMemo(() => {
    if (!state || !selectedStepId) return -1
    return state.steps.findIndex((s) => s.id === selectedStepId)
  }, [state, selectedStepId])

  const selectedStep = selectedIndex >= 0 && state ? state.steps[selectedIndex] : null

  // 默认优先保持实时监看舞台，仅在用户手动切换导演步骤视图或尚无实时画面时进入导演审看
  const stageMode: DirectorStageViewMode = useMemo(() => {
    if (!state) return 'live'
    if (manualMode) {
      if (manualMode === 'live' && !hasLiveOrFilm && !state.canRender) return 'director'
      return manualMode
    }
    if (hasLiveOrFilm || state.canRender) return 'live'
    return 'director'
  }, [state, manualMode, hasLiveOrFilm])

  const selectStep = useCallback((stepId: string) => {
    setManualStepId(stepId)
    setManualMode('director')
  }, [])

  const activate = useCallback(async (skillId?: string | null) => {
    stopRead()
    setActivating(true)
    setError(null)
    try {
      const next = await activateSkillWorkflow(projectId, skillId ?? candidate?.skillId ?? null)
      stopRead()
      setRefreshError(null)
      setState(next)
      setCandidate(null)
      setManualStepId(activeDirectorStepId(next.steps))
      setManualMode('director')
    } catch (e) {
      setError(e instanceof Error && e.message.trim() ? e.message.trim() : '开启导演分步模式失败')
    } finally {
      setActivating(false)
    }
  }, [projectId, candidate, stopRead])

  const runStep = useCallback(async (stepId: string, instruction: string, references?: AgentReference[]) => {
    if (!state) return false
    stopRead()
    setBusy(true)
    setError(null)
    try {
      const api = createSkillWorkflowResource(studioHttpApi().http)
      const next = await api.run(projectId, {
        requestId: makeUuid(),
        expectedRevision: state.revision,
        integrationRevision: state.integrationRevision,
        stepId,
        instruction: instruction.trim(),
        harness: selection?.harness,
        model: selection?.model,
        reasoningEffort: selection?.reasoningEffort,
        ...(references && references.length > 0 ? { references } : {}),
      })
      stopRead()
      setRefreshError(null)
      setState(next)
      setManualStepId(stepId)
      setManualMode('director')
      prevRunningRef.current = true
      return true
    } catch (e) {
      setError(e instanceof Error && e.message.trim() ? e.message.trim() : '启动该步骤失败')
      void load()
      return false
    } finally {
      setBusy(false)
    }
  }, [projectId, state, selection, load, stopRead])

  const confirmStep = useCallback(async (stepId: string) => {
    if (!state) return false
    stopRead()
    setBusy(true)
    setError(null)
    try {
      const api = createSkillWorkflowResource(studioHttpApi().http)
      const next = await api.confirm(projectId, {
        requestId: makeUuid(),
        expectedRevision: state.revision,
        integrationRevision: state.integrationRevision,
        stepId,
      })
      stopRead()
      setRefreshError(null)
      setState(next)
      const nextActive = activeDirectorStepId(next.steps)
      setManualStepId(nextActive)
      if (next.canRender && next.steps.every((s) => s.status === 'completed')) {
        onWorktreeChangedRef.current?.()
        setManualMode('live')
      }
      return true
    } catch (e) {
      setError(e instanceof Error && e.message.trim() ? e.message.trim() : '确认步骤失败')
      void load()
      return false
    } finally {
      setBusy(false)
    }
  }, [projectId, state, load, stopRead])

  const skipStep = useCallback(async (stepId: string, reason?: string) => {
    if (!state) return false
    stopRead()
    setBusy(true)
    setError(null)
    try {
      const api = createSkillWorkflowResource(studioHttpApi().http)
      const next = await api.skip(projectId, {
        requestId: makeUuid(),
        expectedRevision: state.revision,
        integrationRevision: state.integrationRevision,
        stepId,
        reason: reason?.trim() || '本片暂不需要此条件步骤',
      })
      stopRead()
      setRefreshError(null)
      setState(next)
      setManualStepId(activeDirectorStepId(next.steps))
      return true
    } catch (e) {
      setError(e instanceof Error && e.message.trim() ? e.message.trim() : '跳过步骤失败')
      void load()
      return false
    } finally {
      setBusy(false)
    }
  }, [projectId, state, load, stopRead])

  const cancelRunning = useCallback(async () => {
    if (!state?.activeRequestId) return
    stopRead()
    setBusy(true)
    setError(null)
    try {
      await cancelCreationJob(projectId, state.activeRequestId)
      await load()
    } catch (e) {
      setError(e instanceof Error && e.message.trim() ? e.message.trim() : '停止步骤失败')
    } finally {
      setBusy(false)
    }
  }, [projectId, state, load, stopRead])

  return {
    state,
    candidate,
    candidateDismissed,
    dismissCandidate: () => setCandidateDismissed(true),
    loading,
    activating,
    busy,
    error,
    refreshError,
    clearError: () => setError(null),
    selectedStepId,
    selectedStep,
    selectedIndex,
    selectStep,
    stageMode,
    setStageMode: setManualMode,
    activate,
    runStep,
    confirmStep,
    skipStep,
    cancelRunning,
    refresh: () => load(),
  }
}
