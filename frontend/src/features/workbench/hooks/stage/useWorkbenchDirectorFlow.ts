import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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
  const [loading, setLoading] = useState(false)
  const [activating, setActivating] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [manualStepId, setManualStepId] = useState<string | null>(null)
  const [manualMode, setManualMode] = useState<DirectorStageViewMode | null>(null)

  const prevRunningRef = useRef(false)
  const autoActivatedProjectRef = useRef<string | null>(null)
  const onWorktreeChangedRef = useRef(onWorktreeChanged)
  onWorktreeChangedRef.current = onWorktreeChanged

  // 切换项目时重置局部视图状态
  useEffect(() => {
    setState(null)
    setCandidate(null)
    setCandidateDismissed(false)
    setManualStepId(null)
    setManualMode(null)
    setError(null)
    prevRunningRef.current = false
    autoActivatedProjectRef.current = null
  }, [projectId])

  const load = useCallback(async (signal?: AbortSignal) => {
    if (!projectId) return
    try {
      const wf = await getSkillWorkflow(projectId, { signal })
      if (signal?.aborted) return
      setState(wf)
      setCandidate(null)
      const isRunningNow = Boolean(wf.activeRequestId) || wf.steps.some((s) => s.status === 'running')
      if (prevRunningRef.current && !isRunningNow) {
        onWorktreeChangedRef.current?.()
      }
      prevRunningRef.current = isRunningNow
    } catch {
      if (signal?.aborted) return
      setState(null)
      prevRunningRef.current = false
      const sessionChoice = boundSessionId ? getSkillChoice(boundSessionId) : 'inherit'
      const skillHint = sessionChoice && sessionChoice !== 'inherit' && sessionChoice !== 'auto' && sessionChoice !== 'none' ? sessionChoice : null
      try {
        const cand = await getSkillWorkflowCandidate(projectId, skillHint, { signal })
        if (signal?.aborted) return
        if (cand && cand.stepCount >= 2 && cand.ready && autoActivatedProjectRef.current !== projectId) {
          autoActivatedProjectRef.current = projectId
          try {
            const activated = await activateSkillWorkflow(projectId, cand.skillId, { signal })
            if (!signal?.aborted) {
              setState(activated)
              setCandidate(null)
              setManualStepId(activeDirectorStepId(activated.steps))
              setManualMode('director')
              return
            }
          } catch {
            // 自动激活失败（例如项目正忙）时回退展示可点激活条，不丢状态
          }
        }
        if (!signal?.aborted) setCandidate(cand && cand.stepCount >= 2 ? cand : null)
      } catch {
        if (!signal?.aborted) setCandidate(null)
      }
    }
  }, [projectId, boundSessionId])

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    void load(controller.signal).finally(() => {
      if (!controller.signal.aborted) setLoading(false)
    })
    return () => controller.abort()
  }, [load])

  // 监听对话页 / 工作台左栏分发的步骤更新事件，第一时间切回导演舞台并同步进度
  useEffect(() => {
    if (typeof window === 'undefined') return
    const onUpdated = (event: Event) => {
      const detail = (event as CustomEvent<{ projectId?: string }>).detail
      if (detail?.projectId && detail.projectId !== projectId) return
      setManualMode('director')
      setManualStepId(null)
      void load()
    }
    window.addEventListener(SKILL_WORKFLOW_UPDATED_EVENT, onUpdated)
    return () => window.removeEventListener(SKILL_WORKFLOW_UPDATED_EVENT, onUpdated)
  }, [projectId, load])

  const hasRunning = Boolean(state?.activeRequestId) || Boolean(state?.steps.some((s) => s.status === 'running'))

  // 仅在有运行中步骤时轮询，空闲零流量
  useEffect(() => {
    if (!hasRunning) return
    const timer = window.setInterval(() => { void load() }, 2500)
    return () => window.clearInterval(timer)
  }, [hasRunning, load])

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

  // 智能决定主舞台模式：待拍板/待补充/尚无实时画面时进入导演审看，全步完成且有画面时进入实时预览
  const stageMode: DirectorStageViewMode = useMemo(() => {
    if (!state) return 'live'
    if (manualMode) {
      if (manualMode === 'live' && !hasLiveOrFilm && !state.canRender) return 'director'
      return manualMode
    }
    const needsAttention = state.steps.some((s) => s.status === 'awaiting_confirmation' || s.status === 'needs_input' || s.status === 'running')
    if (needsAttention) return 'director'
    if (hasLiveOrFilm || state.canRender) return 'live'
    return 'director'
  }, [state, manualMode, hasLiveOrFilm])

  const selectStep = useCallback((stepId: string) => {
    setManualStepId(stepId)
    setManualMode('director')
  }, [])

  const activate = useCallback(async (skillId?: string | null) => {
    setActivating(true)
    setError(null)
    try {
      const next = await activateSkillWorkflow(projectId, skillId ?? candidate?.skillId ?? null)
      setState(next)
      setCandidate(null)
      setManualStepId(activeDirectorStepId(next.steps))
      setManualMode('director')
    } catch (e) {
      setError(e instanceof Error ? e.message : '开启导演分步模式失败')
    } finally {
      setActivating(false)
    }
  }, [projectId, candidate?.skillId])

  const runStep = useCallback(async (stepId: string, instruction: string, references?: AgentReference[]) => {
    if (!state) return false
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
      setState(next)
      setManualStepId(stepId)
      setManualMode('director')
      prevRunningRef.current = true
      return true
    } catch (e) {
      setError(e instanceof Error ? e.message : '启动该步骤失败')
      void load()
      return false
    } finally {
      setBusy(false)
    }
  }, [projectId, state, selection?.harness, selection?.model, selection?.reasoningEffort, load])

  const confirmStep = useCallback(async (stepId: string) => {
    if (!state) return false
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
      setState(next)
      const nextActive = activeDirectorStepId(next.steps)
      setManualStepId(nextActive)
      if (next.canRender && next.steps.every((s) => s.status === 'completed')) {
        onWorktreeChangedRef.current?.()
        setManualMode('live')
      }
      return true
    } catch (e) {
      setError(e instanceof Error ? e.message : '确认步骤失败')
      void load()
      return false
    } finally {
      setBusy(false)
    }
  }, [projectId, state, load])

  const skipStep = useCallback(async (stepId: string, reason?: string) => {
    if (!state) return false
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
      setState(next)
      setManualStepId(activeDirectorStepId(next.steps))
      return true
    } catch (e) {
      setError(e instanceof Error ? e.message : '跳过步骤失败')
      void load()
      return false
    } finally {
      setBusy(false)
    }
  }, [projectId, state, load])

  const cancelRunning = useCallback(async () => {
    if (!state?.activeRequestId) return
    setBusy(true)
    setError(null)
    try {
      await cancelCreationJob(projectId, state.activeRequestId)
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : '停止步骤失败')
    } finally {
      setBusy(false)
    }
  }, [projectId, state?.activeRequestId, load])

  return {
    state,
    candidate,
    candidateDismissed,
    dismissCandidate: () => setCandidateDismissed(true),
    loading,
    activating,
    busy,
    error,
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
