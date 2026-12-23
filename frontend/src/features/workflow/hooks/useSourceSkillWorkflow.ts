/**
 * 技能步骤工作流的状态机（画布与右栏共用一份）。
 *
 * 几条硬约束（都在下面代码里对应实现，改动前先读）：
 * 1. `GET` 只显示与接回，**从不**自动发 `run`：进入、刷新、切回都一样；
 * 2. 运行中（某步 `running` 或后端 `activeRequestId`）按 3s 轮询 `GET` 直到终态；
 * 3. 切项目 / 切工作流：`epoch` 自增，旧的响应一律丢弃（即使晚到）；请求身份按 scope 隔离、**不删除**；
 * 4. `requestId` 连同完整请求体（expectedRevision + 引擎选择 + 本轮原话）持久在 sessionStorage：
 *    丢回执时只按同一身份重新 `GET` / 原样重发，绝不换新 UUID、也不换内容；
 * 5. 409 不覆盖状态：保留用户已写的意见，提示「刷新看最新」并提供刷新；
 * 6. 取消：调用既有 creationJobs 取消接口，只认**明确终态**（不是 running / 不是 awaiting）；
 *    GET 失败一律不当成已取消。
 * 7. 确认：先 `confirm` 拿到回执，再对已就绪的下一步发一次（唯一 requestId 的）`run`。
 */
import { errorMessage } from '@/shared/lib/errorMessage'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { studioHttpApi } from '@/api'
import { ApiError } from '@/api/errors'
import { cancelCreationJob, CANCELLED_REPLY } from '@/features/creation/services/creationClient'
import { readHarnessSelection } from '@/features/harness/hooks/useHarnessSelection'
import { createSkillWorkflowResource, type SkillWorkflowState, type SkillWorkflowStepStatus } from '@/api/skillWorkflow'
import type { AgentReference } from '@/api/studioApi'
import {
  discardSourceRequest,
  isDefiniteRejection,
  newRequestId,
  readSourceRequest,
  shareInFlight,
  writeSourceRequest,
  type SourceRequestRecord,
} from '@/features/workflow/model/sourceSkillRequests'
import {
  buildSourceStepView,
  currentStepIndex,
  planAfterConfirm,
  sourceStepAction,
  type SourceStepStateView,
  type SourceStepView,
} from '@/features/workflow/model/sourceSkillWorkflow'
import type { SkillIntegrationStep } from '@/api/skillIntegrations'

const POLL_MS = 3000

export interface SourceWorkflowNotice {
  kind: 'info' | 'warn' | 'error'
  text: string
}

export type SourceWorkflowActionKind = 'start' | 'continue' | 'retry' | 'confirm' | 'rerun' | 'skip'
export type SourceWorkflowBusy = { kind: SourceWorkflowActionKind; stepId: string } | { kind: 'cancel' }

export interface UseSourceSkillWorkflowInput {
  workflowId: string
  /** 工作流固定的来源技能 id（由调用方给，不能拿返回状态里的值自证） */
  skillId: string
  projectId: string | null
  integrationRevision: number
  steps: SkillIntegrationStep[]
  /** 接入说明本身还没读到：此时不发状态请求 */
  ready: boolean
}

export interface SourceWorkflowApi {
  view: SourceStepStateView
  loading: boolean
  busy: SourceWorkflowBusy | null
  notice: SourceWorkflowNotice | null
  /** 本轮意见（brief / 短意见）：按项目+工作流存，切步骤不串味，409 时保留 */
  draft: string
  setDraft: (text: string) => void
  /** 本轮附带的上传素材、字幕或参考资料 */
  references: AgentReference[]
  addReferences: (items: AgentReference[]) => void
  updateReferencePurpose: (id: string, purpose: 'visual' | 'audio' | 'reference' | 'information', label: string) => void
  removeReference: (id: string) => void
  clearReferences: () => void
  refresh: () => Promise<void>
  /** instruction 省略时：首步必须有，其它步骤默认「继续下一步 / 按这一步的要求重做」 */
  act: (kind: SourceWorkflowActionKind, stepId: string, instruction?: string, references?: AgentReference[]) => Promise<void>
  cancelRunning: () => Promise<void>
  dismissNotice: () => void
}

const readClient = () => createSkillWorkflowResource(studioHttpApi().http)

function explain(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.httpStatus === 409) return '这些步骤已经变化（可能来自另一轮运行），你写的意见已保留。刷新后再继续。'
    if (error.httpStatus === 404) return '后端还没有这个项目的步骤记录。绑定项目并应用工作流后再继续。'
    if (error.code === 'network_error') return '连不上本机服务。恢复连接后刷新即可接回，不要重复点击。'
  }
  return errorMessage(error, '操作没有完成，请稍后再试。')
}

const isRunning = (value: SkillWorkflowState | null) =>
  !!value && (!!value.activeRequestId || value.steps.some((step) => step.status === 'running'))

/** 取消后的明确终态：只有这些才可以说「已停止」 */
const STOPPED: SkillWorkflowStepStatus[] = ['cancelled', 'failed', 'needs_input', 'completed', 'awaiting_confirmation', 'stale']

function stepState(value: SkillWorkflowState | null, stepId: string): SkillWorkflowStepStatus | null {
  return value?.steps.find((step) => step.id === stepId)?.status ?? null
}

/**
 * 没写原话时的默认指令。
 * - 首步必须由用户说明要做什么（start / 首步 retry 返回空，由调用方拦下）；
 * - 后续步骤：confirm 后的下一步用「继续下一步」，needs_input 用「继续这一步」，重试用「按这一步的要求重做」。
 */
export function defaultInstruction(kind: SourceWorkflowActionKind, isFirst: boolean): string {
  if (isFirst) return ''
  if (kind === 'confirm' || kind === 'start' || kind === 'continue') return '继续下一步'
  return '按这一步的要求重做'
}

function readDraft(key: string): string {
  try { return key ? sessionStorage.getItem(key) ?? '' : '' }
  catch { return '' }
}

export function useSourceSkillWorkflow(input: UseSourceSkillWorkflowInput): SourceWorkflowApi {
  const { workflowId, skillId, projectId, integrationRevision, steps, ready } = input
  const [state, setState] = useState<SkillWorkflowState | null>(null)
  const scopeKey = JSON.stringify([projectId, workflowId, skillId, integrationRevision, ready])
  const [scope, setScope] = useState(scopeKey)
  const draftKey = projectId ? 'fengmotion:source-skill-draft:' + projectId + ':' + workflowId : ''
  const [loading, setLoading] = useState(!!projectId && ready)
  const [busy, setBusy] = useState<SourceWorkflowBusy | null>(null)
  const [notice, setNotice] = useState<SourceWorkflowNotice | null>(null)
  const [draft, setDraftState] = useState(() => readDraft(draftKey))
  const draftRef = useRef(draft)
  const [references, setReferences] = useState<AgentReference[]>([])
  const [fetchError, setFetchError] = useState('')
  const epoch = useRef(0)
  const stateRef = useRef<SkillWorkflowState | null>(null)
  const busyRef = useRef(false)
  const pollSeq = useRef(0)

  // 身份变化时先隔离显示。React 会丢弃本次渲染，避免上一项目的意见和步骤闪现。
  if (scope !== scopeKey) {
    setScope(scopeKey)
    setState(null)
    setNotice(null)
    setDraftState(readDraft(draftKey))
    setReferences([])
    setBusy(null)
    setFetchError('')
    setLoading(!!projectId && ready)
  }
  // 只在提交之后切换请求身份，渲染中断时不会提前作废仍在显示的项目。
  useLayoutEffect(() => {
    stateRef.current = null
    busyRef.current = false
    draftRef.current = readDraft(draftKey)
    const generation = epoch.current
    return () => { epoch.current = generation + 1 }
  }, [scopeKey, draftKey])

  // 提交期间可能继续输入，只有仍是提交时的那份意见才可清空。
  const setDraft = useCallback((text: string) => {
    draftRef.current = text
    setDraftState(text)
    if (!draftKey) return
    try {
      if (text) sessionStorage.setItem(draftKey, text)
      else sessionStorage.removeItem(draftKey)
    } catch { /* ignore */ }
  }, [draftKey])
  const clearSentDraft = useCallback(() => {
    if (draftRef.current === draft) setDraft('')
  }, [draft, setDraft])

  const clearSentReferences = useCallback((sent?: AgentReference[]) => {
    if (!sent?.length) return
    const submitted = new Set(sent.map(item => item.id))
    setReferences(current => current.filter(item => !submitted.has(item.id)))
  }, [])

  const view = useMemo(
    () => buildSourceStepView({
      steps,
      state,
      expect: { projectId, workflowId, skillId, integrationRevision },
      reason: !projectId ? 'no-project' : loading && !state ? 'loading' : null,
      error: fetchError,
    }),
    [steps, state, integrationRevision, projectId, workflowId, skillId, fetchError, loading],
  )

  const live = useCallback((at: number) => at === epoch.current, [])

  const applyState = useCallback((value: SkillWorkflowState | null, at: number) => {
    if (!live(at)) return
    pollSeq.current++
    stateRef.current = value
    setState(value)
    setFetchError('')
    setLoading(false)
  }, [live])

  const read = useCallback(() => {
    if (!projectId || !ready) return Promise.resolve()
    const at = epoch.current
    const seq = ++pollSeq.current
    return readClient().get(projectId).then(value => {
      if (!live(at) || seq !== pollSeq.current) return
      applyState(value, at)
    }).catch((error: unknown) => {
      if (!live(at) || seq !== pollSeq.current) return
      const status = (error as { httpStatus?: number }).httpStatus
      if (status === 404) applyState(null, at)
      else if (status === 409) setNotice({ kind: 'warn', text: explain(error) })
      else setFetchError(explain(error))
      setLoading(false)
    })
  }, [projectId, ready, live, applyState])

  const refresh = useCallback(() => {
    if (!projectId || !ready) return Promise.resolve()
    setLoading(true)
    return read()
  }, [projectId, ready, read])

  /* 进入 / 切项目：只 GET。请求身份不删除（按 scope 隔离），旧响应由 epoch 丢弃。 */
  useEffect(() => {
    void read()
  }, [scopeKey, read])

  /* 运行中轮询直到终态。手动刷新、确认和取消都有自己的读取，不并行轮询。 */
  const running = isRunning(state)
  useEffect(() => {
    if (!projectId || !ready || !running || busy || loading) return
    const at = epoch.current
    let stopped = false
    let timer = 0
    const tick = async () => {
      if (stopped || !live(at)) return
      const seq = ++pollSeq.current
      try {
        const value = await readClient().get(projectId)
        if (stopped || !live(at) || seq !== pollSeq.current) return
        applyState(value, at)
      } catch (error) {
        if (!stopped && live(at) && seq === pollSeq.current) setFetchError(explain(error))
      }
      if (!stopped && live(at)) timer = window.setTimeout(() => { void tick() }, POLL_MS)
    }
    timer = window.setTimeout(() => { void tick() }, POLL_MS)
    return () => { stopped = true; window.clearTimeout(timer) }
  }, [projectId, ready, running, busy, loading, live, applyState])

  /**
   * 丢回执兜底：按同一身份去 GET，**不重发**。
   * `match` 说明什么算「这条请求已被服务看到」——run 看步骤的 requestId；
   * confirm 不能拿步骤的 run requestId 冒充，只认确认是否已落地（completed 且 revision 变过）。
   */
  const reconcile = useCallback(async (
    match: (value: SkillWorkflowState) => boolean,
  ) => {
    if (!projectId) return null
    const at = epoch.current
    for (let i = 0; i < 20; i++) {
      try {
        const value = await readClient().get(projectId)
        if (!live(at)) return null
        applyState(value, at)
        if (value && value.workflowId === workflowId && match(value)) return value
      } catch {
        /* 读不到就继续按同一身份重试；绝不改发 */
      }
      await new Promise((resolve) => setTimeout(resolve, 1500 * Math.min(i + 1, 4)))
      if (!live(at)) return null
    }
    return null
  }, [projectId, workflowId, applyState, live])


  /**
   * 发一次 run：身份与完整 payload 一起持久。已有未确认记录时**复用**它（含原 expectedRevision 与引擎），
   * 不新建 UUID、不改内容。
   */
  const submitRun = useCallback(async (
    record: SourceRequestRecord,
    at: number,
    submitText?: string,
  ): Promise<SkillWorkflowState | null> => {
    if (!projectId) return null
    const client = readClient()
    const key = `${projectId}|${workflowId}|${record.integrationRevision}|${record.stepId}|${record.action}`
    const value = await shareInFlight(record.requestId, () => client.run(projectId, {
      requestId: record.requestId,
      expectedRevision: record.expectedRevision,
      integrationRevision: record.integrationRevision,
      stepId: record.stepId,
      instruction: submitText ?? record.instruction,
      ...(record.references?.length ? { references: record.references } : {}),
      ...record.engine,
    }), key)
    if (!live(at)) return null
    if (value && value.workflowId !== workflowId) return null
    if (!value) throw new Error('运行回执为空') // 空体不是成功：交给外层按「结果未知」接回
    applyState(value, at)
    return value
  }, [projectId, workflowId, applyState, live])

  /**
   * run 类动作的公共路径：校验 → 取/建身份 → 发送 → 成功移除 / 结果未知保留。
   * 返回服务回执（成功后），失败时返回 null（notice 已写好）。
   */
  const runAction = useCallback(async (
    stepId: string,
    text: string,
    at: number,
    refs?: AgentReference[],
  ): Promise<SkillWorkflowState | null> => {
    if (!projectId) return null
    const scope = { projectId, workflowId, integrationRevision, stepId, action: 'run' as const }
    /* 已有未确认的身份：原样重发，不重新读状态、不换内容（后端按同一内容回执） */
    const existing = readSourceRequest(scope)
    if (existing) {
      try {
        const value = await submitRun(existing, at)
        if (!live(at) || !value) return null
        discardSourceRequest(scope)
        if (existing.instruction.trim() === draft.trim()) clearSentDraft()
        clearSentReferences(existing.references)
        return value
      } catch (error) {
        if (!live(at)) return null
        if (isDefiniteRejection(error)) {
          discardSourceRequest(scope)
          setNotice({ kind: (error as { httpStatus?: number }).httpStatus === 409 ? 'warn' : 'error', text: explain(error) })
          await refresh().catch(() => undefined)
          return null
        }
        setNotice({ kind: 'info', text: '这一请求是否送达还没确认，正在按原请求接回。不要重复点击。' })
        const recovered = await reconcile((value) => value.steps.some((s) => s.id === stepId && s.requestId === existing.requestId))
        if (!live(at)) return null
        if (recovered) discardSourceRequest(scope)
        else setNotice({ kind: 'error', text: '暂时读不到这一步的状态。请求已保留，稍后点刷新即可接回，不要重新开始。' })
        return null
      }
    }

    const record: SourceRequestRecord = {
      requestId: newRequestId(),
      ...scope,
      instruction: text,
      expectedRevision: view.revision,
      engine: { ...readHarnessSelection() },
      ...(refs?.length ? { references: refs } : {}),
      createdAt: new Date().toISOString(),
    }
    writeSourceRequest(record)
    try {
      const value = await submitRun(record, at)
      if (!live(at) || !value) return null
      discardSourceRequest(scope)
      clearSentDraft()
      clearSentReferences(record.references)
      return value
    } catch (error) {
      if (!live(at)) return null
      if (isDefiniteRejection(error)) {
        discardSourceRequest(scope)
        setNotice({ kind: (error as { httpStatus?: number }).httpStatus === 409 ? 'warn' : 'error', text: explain(error) })
        await refresh().catch(() => undefined)
        return null
      }
      setNotice({ kind: 'info', text: '这一请求是否送达还没确认，正在按原请求接回。不要重复点击。' })
      const recovered = await reconcile((value) => value.steps.some((s) => s.id === stepId && s.requestId === record.requestId))
      if (!live(at)) return null
      if (recovered) discardSourceRequest(scope)
      else setNotice({ kind: 'error', text: '暂时读不到这一步的状态。请求已保留，稍后点刷新即可接回，不要重新开始。' })
      return null
    }
  }, [integrationRevision, projectId, reconcile, refresh, submitRun, view.revision, workflowId, live, draft, clearSentDraft, clearSentReferences])

  /** 确认记录：确认本身的身份 + 下一步要怎么开的完整 payload（连点 / 丢回执重发都按这一份） */
  const buildConfirmRecord = useCallback((step: SourceStepView): SourceRequestRecord => {
    const engine = { ...readHarnessSelection() }
    const plan = planAfterConfirm({
      steps: view.steps,
      index: step.index,
      nextExpectedRevision: view.revision + 1,
      draft,
    })
    return {
      requestId: newRequestId(),
      projectId: projectId ?? '', workflowId, integrationRevision,
      stepId: step.id, action: 'confirm', instruction: '',
      expectedRevision: view.revision,
      engine,
      next: plan ? { ...plan, requestId: newRequestId(), engine } : undefined,
      createdAt: new Date().toISOString(),
    }
  }, [view, draft, projectId, workflowId, integrationRevision])

  const act = useCallback(async (
    kind: SourceWorkflowActionKind,
    stepId: string,
    instruction?: string,
    explicitRefs?: AgentReference[],
  ) => {
    if (!projectId || !ready || busyRef.current) return
    /* 读取还没回来 / 没有记录（404 属项目未绑定或不可用）：revision 还是 0，绝不能拿它发 expectedRevision */
    if (loading || !view.connected || view.error) {
      setNotice({ kind: 'warn', text: loading ? '正在读取步骤状态，稍后再开始。' : view.error || '还没有这个项目的步骤记录：先绑定项目并应用工作流。' })
      return
    }
    /* 运行中的步骤不能重复开；其它前置由下面的动作裁决 */
    const step = view.steps.find((item) => item.id === stepId)
    if (!step) return
    /**
     * 「提出修改」= 在等待确认的一步上带意见重跑同一步。
     * 这是产品明确支持的第二种入口（没有确认过就不会推进后续），所以不按「重做已完成」的后续失效规则拦。
     */
    const revise = kind === 'rerun' && step.status === 'awaiting_confirmation'
    const allowed = sourceStepAction(step, view)
    const allowedKind = allowed.kind === 'wait' ? null : allowed.kind
    const skippable = kind === 'skip' && (allowedKind === 'start' || allowedKind === 'continue' || allowedKind === 'retry')
    if (!revise && !skippable && allowedKind !== kind) {
      setNotice({ kind: 'warn', text: allowed.kind === 'wait' ? allowed.reason : '这一步现在不能这样做。' })
      return
    }
    const isFirst = step.index === 0
    const explicit = (instruction ?? '').trim()
    const refs = explicitRefs ?? references
    /* 确认 / 跳过不需要必填原话；需要「跑一遍」的动作在首步要求写方向或先上传素材 */
    const text = (kind === 'confirm' || kind === 'skip')
      ? explicit
      : explicit || (isFirst && refs.length > 0 ? '按所附素材开始制作' : defaultInstruction(kind, isFirst))
    if (kind !== 'confirm' && kind !== 'skip' && !text) {
      setNotice({ kind: 'warn', text: '先用一句话说说你想怎么做，或先上传素材（第一步需要你来定方向）。' })
      return
    }
    busyRef.current = true
    pollSeq.current++
    const at = epoch.current
    setBusy({ kind, stepId })
    setNotice(null)
    try {
      if (kind === 'skip') {
        const skipScope = { projectId, workflowId, integrationRevision, stepId, action: 'skip' as const }
        const existingSkip = readSourceRequest(skipScope)
        const record: SourceRequestRecord = existingSkip ?? {
          requestId: newRequestId(),
          ...skipScope,
          instruction: explicit,
          expectedRevision: view.revision,
          engine: { ...readHarnessSelection() },
          createdAt: new Date().toISOString(),
        }
        if (!existingSkip) writeSourceRequest(record)
        const requestId = record.requestId
        const expectedRevision = record.expectedRevision
        const client = readClient()
        try {
          const skipped = await shareInFlight(
            requestId,
            () => client.skip(projectId, {
              requestId,
              expectedRevision,
              integrationRevision,
              stepId,
              reason: record.instruction || undefined,
            }),
            `${projectId}|${workflowId}|${integrationRevision}|${stepId}|skip`,
          )
          if (!live(at)) return
          if (!skipped || stepState(skipped, stepId) !== 'completed') {
            if (skipped) applyState(skipped, at)
            setNotice({ kind: 'warn', text: '跳过回执里这一步还不是已完成，先刷新再看。' })
            return
          }
          applyState(skipped, at)
          discardSourceRequest(skipScope)
          setNotice({
            kind: 'info',
            text: skipped.canRender ? '已跳过这一步，现在可以去工作台出片。' : '已跳过这一步，可以继续下一步。',
          })
          return
        } catch (error) {
          if (!live(at)) return
          if (isDefiniteRejection(error)) {
            discardSourceRequest(skipScope)
            setNotice({ kind: (error as { httpStatus?: number }).httpStatus === 409 ? 'warn' : 'error', text: explain(error) })
            await refresh().catch(() => undefined)
            return
          }
          setNotice({ kind: 'info', text: '跳过是否送达还没确定，正在读取最新状态。' })
          const recovered = await reconcile((value) => stepState(value, stepId) === 'completed' && value.revision !== expectedRevision)
          if (!live(at)) return
          if (recovered) {
            applyState(recovered, at)
            discardSourceRequest(skipScope)
            setNotice({ kind: 'info', text: '已跳过这一步，可以继续下一步。' })
          } else {
            setNotice({ kind: 'error', text: '暂时读不到跳过结果。记录已保留，刷新后再继续。' })
          }
          return
        }
      }

      if (kind !== 'confirm') {
        await runAction(stepId, text, at, refs)
        return
      }

      /* confirm：回执必须真的把这一步变成 completed，才允许发下一步的 run。
         记录里同时保存「下一步要怎么开」，连点 / 丢回执重发时两步都按原 payload 原样再来。 */
      const confirmScope = { projectId, workflowId, integrationRevision, stepId, action: 'confirm' as const }
      const existingConfirm = readSourceRequest(confirmScope)
      const record: SourceRequestRecord = existingConfirm ?? buildConfirmRecord(step)
      if (!existingConfirm) writeSourceRequest(record)
      const requestId = record.requestId
      const expectedRevision = record.expectedRevision
      const client = readClient()
      let confirmed: SkillWorkflowState | null = null
      try {
        confirmed = await shareInFlight(requestId, () => client.confirm(projectId, { requestId, expectedRevision, integrationRevision, stepId }), `${projectId}|${workflowId}|${integrationRevision}|${stepId}|confirm`)
        if (!live(at)) return
        if (!confirmed || stepState(confirmed, stepId) !== 'completed') {
          /* 回执不对：不推进下一步，不丢身份除非明确拒绝 */
          if (confirmed) applyState(confirmed, at)
          setNotice({ kind: 'warn', text: '确认回执里这一步还不是已完成，先刷新再看，不会自动继续下一步。' })
          return
        }
        applyState(confirmed, at)
      } catch (error) {
        if (!live(at)) return
        if (isDefiniteRejection(error)) {
          discardSourceRequest(confirmScope)
          setNotice({ kind: (error as { httpStatus?: number }).httpStatus === 409 ? 'warn' : 'error', text: explain(error) })
          await refresh().catch(() => undefined)
          return
        }
        setNotice({ kind: 'info', text: '确认是否送达还没确定，正在读取最新状态。' })
        /* confirm 匹配只认「完成且 revision 前进」，绝不拿步骤的 run requestId 冒充 */
        const recovered = await reconcile((value) => stepState(value, stepId) === 'completed' && value.revision !== expectedRevision)
        if (!live(at)) return
        if (recovered) { confirmed = recovered; applyState(recovered, at) }
        else {
          setNotice({ kind: 'error', text: '暂时读不到确认结果。记录已保留（含下一步要怎么开），刷新后再继续，不会重复确认。' })
          return
        }
      }

      /* 记录里没有下一步（用户在末步确认）就收尾 */
      if (!record.next) {
        setNotice({ kind: 'info', text: confirmed?.canRender ? '这一步已确认，可以去工作台出片。' : '这一步已确认。' })
        discardSourceRequest(confirmScope)
        return
      }
      const confirmedNext = confirmed?.steps.find(step => step.id === record.next?.stepId)
      if (!confirmed || !confirmedNext || !['pending','stale','failed','cancelled'].includes(confirmedNext.status)) {
        discardSourceRequest(confirmScope)
        setNotice({kind:'info',text:'这一步已确认，下一步已有进度，请查看当前状态。'})
        return
      }
      const nextRecord: SourceRequestRecord = {
        requestId: record.next.requestId,
        projectId, workflowId, integrationRevision,
        stepId: record.next.stepId, action: 'run',
        instruction: record.next.instruction,
        expectedRevision: confirmed.revision,
        engine: record.next.engine,
        createdAt: record.createdAt,
      }
      const nextScope = { projectId, workflowId, integrationRevision, stepId: nextRecord.stepId, action: 'run' as const }
      /* 先把下一步身份落盘，再发：即使这一步的回执丢了，重来也是同一个下一步身份、同一份内容 */
      writeSourceRequest(nextRecord)
      discardSourceRequest(confirmScope)
      try {
        const started = await submitRun(nextRecord, at)
        if (!live(at) || !started) return
        discardSourceRequest(nextScope)
        clearSentDraft()
        setNotice({ kind: 'info', text: '已确认上一步，下一步已开始。' })
      } catch (error) {
        if (!live(at)) return
        if (isDefiniteRejection(error)) {
          discardSourceRequest(nextScope)
          setNotice({ kind: (error as { httpStatus?: number }).httpStatus === 409 ? 'warn' : 'error', text: `已确认这一步；下一步没能开始：${explain(error)}` })
          await refresh().catch(() => undefined)
          return
        }
        setNotice({ kind: 'info', text: '已确认这一步；下一步是否送达还没确定，正在按原请求接回。' })
        const recoveredNext = await reconcile((value) => value.steps.some((s) => s.id === nextRecord.stepId && s.requestId === nextRecord.requestId))
        if (!live(at)) return
        if (recoveredNext) discardSourceRequest(nextScope)
        else setNotice({ kind: 'error', text: '暂时读不到下一步的状态。记录已保留，刷新后按原请求接回，不会重复开始。' })
      }
    } finally {
      if (live(at)) { busyRef.current = false; setBusy(null) }
    }
  }, [integrationRevision, projectId, ready, loading, reconcile, references, refresh, runAction, submitRun, view, workflowId,
    live, applyState, buildConfirmRecord, clearSentDraft])

  /** 取消：先确认后端接受，再等读到不再是 running 才说「已停止」。 */
  const cancelRunning = useCallback(async () => {
    const requestId = stateRef.current?.activeRequestId ?? stateRef.current?.steps.find((step) => step.status === 'running')?.requestId
    if (!projectId || !requestId || busyRef.current) return
    busyRef.current = true
    pollSeq.current++
    const at = epoch.current
    setLoading(false)
    setBusy({ kind: 'cancel' })
    setNotice({ kind: 'info', text: '正在请求停止…' })
    try {
      try {
        await cancelCreationJob(projectId, requestId)
      } catch (error) {
        /* 404：后端没有登记这个任务号，只能靠随后 GET 判断它是否已结束 */
        if ((error as { httpStatus?: number }).httpStatus !== 404) throw error
      }
      for (let i = 0; i < 40; i++) {
        if (!live(at)) return
        let value: SkillWorkflowState | null = null
        try {
          value = await readClient().get(projectId)
        } catch {
          /* GET 失败 ≠ 已取消：继续等，最后如实说没确认 */
          value = null
        }
        if (!live(at)) return
        if (value) applyState(value, at)
        const sameRun = value?.steps.find((step) => step.requestId === requestId)?.status ?? null
        const stillRunning = !!value && (value.activeRequestId === requestId || (sameRun === 'running'))
        if (value && !stillRunning && sameRun !== null && STOPPED.includes(sameRun)) {
          setNotice({ kind: 'info', text: sameRun==='cancelled' ? CANCELLED_REPLY : '任务已经结束，请查看实际结果。' })
          return
        }
        await new Promise((resolve) => setTimeout(resolve, 2000))
        if (!live(at)) return
      }
      setNotice({ kind: 'warn', text: '已请求停止，但服务还没确认。稍后刷新即可看到真实状态。' })
    } catch (error) {
      if (!live(at)) return
      setNotice({ kind: 'error', text: `没能请求停止：${explain(error)}` })
    } finally {
      if (live(at)) { busyRef.current = false; setBusy(null) }
    }
  }, [projectId, live, applyState])

  const addReferences = useCallback((items: AgentReference[]) => {
    if (!items.length) return
    setReferences((prev) => {
      const seen = new Set(prev.map((item) => item.id))
      const added = items.filter((item) => !seen.has(item.id))
      return added.length ? [...prev, ...added] : prev
    })
  }, [])
  const updateReferencePurpose = useCallback((id: string, purpose: 'visual' | 'audio' | 'reference' | 'information', label: string) => {
    setReferences((prev) => prev.map((item) => (item.id === id ? { ...item, purpose, label } : item)))
  }, [])
  const removeReference = useCallback((id: string) => {
    setReferences((prev) => prev.filter((item) => item.id !== id))
  }, [])
  const clearReferences = useCallback(() => {
    setReferences([])
  }, [])

  return {
    view,
    loading,
    busy,
    notice,
    draft,
    setDraft,
    references,
    addReferences,
    updateReferencePurpose,
    removeReference,
    clearReferences,
    refresh,
    act,
    cancelRunning,
    dismissNotice: () => setNotice(null),
  }
}

export { currentStepIndex }
