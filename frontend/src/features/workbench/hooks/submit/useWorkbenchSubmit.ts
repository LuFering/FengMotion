import type * as React from 'react'
import type { SourceTargetContext } from '@/api/sourceRender'
import { messageModeFor, resolveSendPlanFromDraft } from '@/features/chat/model/sendPlan'
import { submitCreation } from '@/features/creation/services/creationClient'
import { refreshCreation, upsertCreationJob } from '@/features/chat/services/creationTurnsStore'
import type { CreationJobLike } from '@/features/chat/model/creationTurn'
import { MODULE_SERVED_IDS } from '@/features/chat/model/conversationSession'
import type { MessageReferences } from '@/features/chat/model/sendRequest'
import { queryReferencesFor } from '@/features/workbench/model/queryReferences'
import { useEffect, useEffectEvent, useLayoutEffect, useRef } from 'react'
import { useStageTimeRange } from '@/features/workbench/hooks/stage/useStageTimeRange'
import { useSessionDraft } from '@/features/chat/hooks/useDraftStore'
import type { CapabilityResult } from '@/features/workbench/services/workbenchCapabilityEvaluator'
import type { WorkbenchProps } from '@/features/workbench/Workbench'
import type { AgentReference, AgentTask, ModificationConstraints, TaskRequest } from '@/api/studioApi'
import type { Session } from '@/features/chat/hooks/useSessions'
import type { PendingSubmit } from '@/features/workbench/model/workbenchSession'
import type { TimeSpan } from '@/features/workbench/model/timeRange'
import { isLocalTargetSnapshot, type ExecutableLocalTargetResult, type ScopeInput } from '@/features/workbench/services/workbenchTargetEvaluator'
import { frameCaptureFor } from '@/features/workbench/model/frameCapture'
import { getSkillChoice } from '@/features/skills/model/skillChoice'
import { dispatchToMultiStepWorkflow } from '@/features/workbench/services/directorWorkflowDispatch'

export interface UseWorkbenchSubmitArgs {
  adjustPendingConfirm: boolean
  aiModifyTargetCapability: CapabilityResult
  boundSessionId: string | null
  capturedPreview: React.RefObject<{ id: string; image: string; sessionId?: string | null; targetEpoch?: number } | null>
  chat: WorkbenchProps['chat']
  currentProjectRef: AgentReference
  currentSession: Session | null
  holdQueue: boolean
  isLiveTask: (task: AgentTask | null | undefined) => boolean
  /** 切换/清空目标时递增单调代际，作废在途截帧（#06） */
  onTargetEpochBump?: () => void
  pendingSubmits: PendingSubmit[]
  projectId: WorkbenchProps['projectId']
  range: ReturnType<typeof useStageTimeRange>
  references: AgentReference[]
  sessionDraft: ReturnType<typeof useSessionDraft>
  setConstraints: React.Dispatch<React.SetStateAction<ModificationConstraints>>
  setHoldQueue: React.Dispatch<React.SetStateAction<boolean>>
  setLoopSpan: React.Dispatch<React.SetStateAction<boolean>>
  setNotice: React.Dispatch<React.SetStateAction<string>>
  setPendingSubmits: React.Dispatch<React.SetStateAction<PendingSubmit[]>>
  setPreviewLocation: React.Dispatch<React.SetStateAction<{ visualId: string; timeSeconds?: number; bbox?: { x: number; y: number; w: number; h: number } } | null>>
  setRealModifyError: React.Dispatch<React.SetStateAction<string>>
  setReferences: React.Dispatch<React.SetStateAction<AgentReference[]>>
  setScope: React.Dispatch<React.SetStateAction<'project' | 'scene' | 'selection'>>
  spanModifyCapability: CapabilityResult
  startNow: (item: { prompt: string; request: TaskRequest; messageId?: string }) => string
  submissionEngine: { model: string; harness: string; reasoningEffort?: string }
  submitRealModify: (prompt: string, span?: TimeSpan, previewImage?: string, target?: SourceTargetContext, scopeHint?: Omit<ScopeInput, 'baseVersion'>) => Promise<boolean>
  submitTimeSpan: (span: TimeSpan, requirement: string) => Promise<boolean>
  targetEpochRef?: React.RefObject<number>
  targetEvaluation: ExecutableLocalTargetResult
  tasks: WorkbenchProps['tasks']
  threads: WorkbenchProps['threads']
}

/**
 * 执行工作台意见提交的核心实现（供 useWorkbenchSubmit 与单测共用，不依赖 React Hook）。
 */
export async function executeWorkbenchSubmit(
  args: UseWorkbenchSubmitArgs & { activeSessionRef?: React.RefObject<string | null> },
  prompt: string,
  sourceTarget?: SourceTargetContext,
): Promise<boolean> {
  const { adjustPendingConfirm, aiModifyTargetCapability, boundSessionId, capturedPreview, chat, currentSession, projectId, references, sessionDraft, setRealModifyError, spanModifyCapability, submissionEngine, submitRealModify, submitTimeSpan, targetEpochRef, targetEvaluation, threads, activeSessionRef } = args
  /* 去向由唯一判定函数决定 —— 与对话区发送、与胶囊显示共用同一份结果。
     这里不再自己读一遍意图：两套顺序一旦分叉，界面就会说谎。 */
  const plan = resolveSendPlanFromDraft(sessionDraft.draft, Boolean(projectId))

  /* 拦截态按真实原因说：缺目标（继续调整保护模式）与缺项目是两回事。 */
  if (plan.kind === 'blocked') {
    setRealModifyError(plan.reason === 'missing_target'
      ? '继续调整已清空上一轮目标。请在播放器中框选画面或选择时间段；若确需调整整片工程，请点击【确认整片修改】后再提交。'
      : '当前工作台没有可修改的项目，无法发起工程修改。')
    return false
  }

  if (sourceTarget) {
    if (sourceTarget.projectId !== projectId) { setRealModifyError('源码目标不属于当前项目，请重新选择'); return false }
    return submitRealModify(prompt, undefined, undefined, sourceTarget)
  }

  /* 历史草稿中若仍残留 query 意图，同样收编到统一 CreationJobs 单轨（outputMode='ask'），绝不再走旧普通对话流。 */
  if (plan.kind === 'ask') {
    const effectiveSid = boundSessionId || currentSession?.id || null
    if (!effectiveSid) {
      setRealModifyError('当前项目尚未绑定或选择会话，无法发起会话提问。请先在对话区选择会话。')
      return false
    }
    const queryReferences = queryReferencesFor(references, projectId, sessionDraft.draft.targetSnapshot?.label)
    try {
      let savedMsgId: string
      if (threads) {
        const savedMsg = await threads.sendMessage(effectiveSid, prompt, {
          idempotencyKey: crypto.randomUUID(),
          references: queryReferences as unknown as MessageReferences,
          mode: messageModeFor(plan),
        })
        savedMsgId = savedMsg.id
        chat.appendMessage(savedMsg)
      } else {
        savedMsgId = chat.addUserMessage(prompt, undefined, projectId, effectiveSid)
      }
      MODULE_SERVED_IDS.add(savedMsgId)
      const requestId = crypto.randomUUID()
      void submitCreation({
        projectId,
        intent: prompt.trim(),
        references: queryReferences,
        requestId,
        sessionId: effectiveSid,
        userMessageId: savedMsgId,
        outputMode: 'ask',
        selection: submissionEngine,
      }, (job) => upsertCreationJob(projectId, job as CreationJobLike))
        .then((outcome) => {
          refreshCreation(projectId)
          if ((activeSessionRef ? activeSessionRef.current : effectiveSid) === effectiveSid && threads) {
            void threads.loadMessages(effectiveSid, { force: true })
          }
          if (outcome.state === 'failed' && outcome.reply) {
            setRealModifyError(outcome.reply)
          }
        })
        .catch((err: unknown) => {
          setRealModifyError(err instanceof Error ? err.message : '提问执行失败')
        })
      return true
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      setRealModifyError(`提问发送失败：${msg}`)
      return false
    }
  }

  /* 真实路径是默认。失败已由 submitRealModify 写好错误并保留输入；
     这里**不回退演示** —— 静默换成假执行会让用户以为改动生效了。 */
  // 1. 若处于继续调整保护模式且没有有效可执行局部目标，严格拦截！
  if (adjustPendingConfirm) {
    setRealModifyError('继续调整已清空上一轮目标。请在播放器中框选画面或选择时间段；若确需调整整片工程，请点击【确认整片修改】后再提交。')
    return false
  }

  /* R5 F3-2 + #07 单一目标源：胶囊只显示目标快照，所以提交也只认快照 —— 没有快照就是整片；
     但如果草稿里明确存在局部目标快照，却找不到对应可执行引用，必须明确拦下提示重新选择，
     绝不悄悄降级为整片 submitRealModify(prompt)！ */
  const localSnapshot = isLocalTargetSnapshot(sessionDraft.draft.targetSnapshot)
  const evaluation: ExecutableLocalTargetResult = sessionDraft.draft.targetSnapshot ? targetEvaluation : { status: 'none' }

  // 2. 检查选中的目标是否属于不支持局部修改的类型，明确报错拦截，绝不放行滑入无范围整片修改！
  if (evaluation.status === 'unsupported_target') {
    setRealModifyError(evaluation.reason)
    return false
  }
  if (localSnapshot && evaluation.status === 'none') {
    setRealModifyError('当前局部修改目标的引用已缺失或失效，请重新在画面或时间线中选择目标；若需修改整片，请先切换为整片修改。')
    return false
  }

  // 3. 严格按支持的局部修改能力分发执行：
  if (evaluation.status === 'valid_frame') {
    /* 提交前再核一次能力与会话归属（#06）：界面状态可能因服务变化或切会话而滞后，真正发请求时必须以当下为准。 */
    const activeSid = boundSessionId || currentSession?.id || null
    if (
      capturedPreview.current &&
      capturedPreview.current.id === evaluation.target.id &&
      capturedPreview.current.sessionId !== undefined &&
      capturedPreview.current.sessionId !== activeSid
    ) {
      setRealModifyError('当前引用的画面帧来自其他会话，请在当前会话重新引用画面后再提交。')
      return false
    }
    if (
      targetEpochRef &&
      capturedPreview.current &&
      capturedPreview.current.id === evaluation.target.id &&
      typeof capturedPreview.current.targetEpoch === 'number' &&
      capturedPreview.current.targetEpoch > targetEpochRef.current
    ) {
      setRealModifyError('当前引用的画面帧状态已过期，请重新引用画面后再提交。')
      return false
    }
    if (!aiModifyTargetCapability.allowed) {
      setRealModifyError(aiModifyTargetCapability.reason || '当前无法提交画面修改')
      return false
    }
    /* 结构化范围线索（契约 §12.2）：atMs = 引用时的播放头（引用里的 timeSeconds 就是截帧时 media.currentTime），
       bbox 为相对画面内容区的 0～1 归一化值（§6.2）；画面像素尺寸由 useRealModify 从同一视频元素读出。 */
    const t = evaluation.target
    /* valid_frame 只会由 kind=preview 的引用产生（见 evaluateExecutableLocalTarget），这里收窄联合类型 */
    const pv = t.kind === 'preview' ? t : null
    /* 优先用 F2 截帧登记的数据（与 previewImage 是同一帧：atMs、视频像素区域、画面尺寸）；
       旧路径截的帧查不到登记时，退回引用里的秒数与归一化 bbox，由 useRealModify 补画面尺寸。 */
    const cap = evaluation.capture ?? frameCaptureFor(t.id)
    const scopeHint: Omit<ScopeInput, 'baseVersion'> = cap
      ? { kind: cap.region ? 'region' : 'frame', atSeconds: cap.atMs / 1000, regionPx: cap.region ?? null, frameWidth: cap.frameWidth, frameHeight: cap.frameHeight }
      : {
          kind: pv?.bbox ? 'region' : 'frame',
          atSeconds: typeof pv?.timeSeconds === 'number' ? pv.timeSeconds : null,
          bboxNorm: pv?.bbox ?? null,
        }
    return submitRealModify(prompt, undefined, evaluation.image, undefined, scopeHint)
  }
  if (evaluation.status === 'valid_span') {
    if (!spanModifyCapability.allowed) {
      setRealModifyError(spanModifyCapability.reason || '当前无法提交时间段修改')
      return false
    }
    // 时间段范围已通过结构化 scope 传给后端，直接原样传用户意图，不再硬拼模板前缀
    return submitTimeSpan(evaluation.span, prompt)
  }

  // 4. 同步当前会话选中的技能工作流绑定，随后直接交由自然持久会话执行（不再劫持聊天）
  const effectiveSid = boundSessionId || currentSession?.id || null
  const workflowRefs = references.filter((ref) => ref.kind === 'upload')
  try {
    await dispatchToMultiStepWorkflow({
      projectId,
      text: prompt,
      references: workflowRefs,
      skillChoice: effectiveSid ? getSkillChoice(effectiveSid) : null,
      selection: submissionEngine,
      hasLocalTarget: false,
      ...(effectiveSid ? { sessionId: effectiveSid } : {}),
    })
  } catch (wfErr: unknown) {
    setRealModifyError(wfErr instanceof Error ? wfErr.message : String(wfErr))
    return false
  }

  // 5. 提交整片修改
  return submitRealModify(prompt)
}

/**
 * 工作台意见的发送：按草稿判定去向，提问走会话回复流，修改按目标分到画面、时间段或整片修改；
 * 另含确认整片修改、任务结束后自动启动排队意见、停止任务时按住队列。
 */
export function useWorkbenchSubmit(args: UseWorkbenchSubmitArgs) {
  const { boundSessionId, capturedPreview: capturedPreviewRef, currentProjectRef, currentSession, holdQueue, isLiveTask, onTargetEpochBump, pendingSubmits, range, sessionDraft, setConstraints, setHoldQueue, setLoopSpan, setNotice, setPendingSubmits, setPreviewLocation, setRealModifyError, setReferences, setScope, startNow, tasks } = args
  const activeSessionRef = useRef<string | null>(boundSessionId || currentSession?.id || null)
  useLayoutEffect(() => {
    activeSessionRef.current = boundSessionId || currentSession?.id || null
    return () => { activeSessionRef.current = null }
  }, [boundSessionId, currentSession?.id])
  const submit = (prompt: string, sourceTarget?: SourceTargetContext): Promise<boolean> =>
    executeWorkbenchSubmit({ ...args, activeSessionRef }, prompt, sourceTarget)

  const handleConfirmWholeProject = () => {
    onTargetEpochBump?.()
    // 1. 显式设置项目目标，并将原本的局部 target 降级为 context 作为参考，杜绝 buildRequest 回退到当前画面
    setReferences((old) => [
      currentProjectRef,
      ...old
        .filter((ref) => ref.id !== currentProjectRef.id)
        .map((ref) => (ref.role === 'target' && ref.kind !== 'project' ? { ...ref, role: 'context' as const } : ref)),
    ])
    // 2. 清除局部范围约束（重置 limitToSelection 为 false）
    setConstraints((old) => ({
      ...old,
      limitToSelection: false,
    }))
    // 3. 清理局部选区与画面抓取
    range.reset()
    setLoopSpan(false)
    capturedPreviewRef.current = null
    setPreviewLocation(null)
    // 4. 明确修改范围为整片工程
    setScope('project')
    setRealModifyError('')
    // 5. 同步更新共享草稿：确认整片模式，清空局部目标快照
    sessionDraft.updateDraft({
      continuationScopeMode: 'whole_confirmed',
      targetSnapshot: null,
    })
    setNotice('已确认本轮修改范围为整片工程，已设置项目目标并清除局部选区约束。')
  }
  // 仅任务转为空闲或用户解除暂停时推进一次，队列本身的变化不能并发启动第二条。
  const lastStarted = useRef<string | null>(null)
  const startNext = useEffectEvent(() => {
    if (isLiveTask(tasks.active?.task)) return
    const head = pendingSubmits.find((p) => p.status === 'waiting')
    if (!head || lastStarted.current === head.key) return
    lastStarted.current = head.key
    setPendingSubmits((old) => old.filter((p) => p.key !== head.key))
    startNow(head)
  })
  useEffect(() => {
    if (!holdQueue) startNext()
  }, [tasks.active?.task.status, holdQueue])
  /* 右栏（对话流 / 任务记录）里点停止：中止任务，并按住排队 —— 别在用户刚叫停时
     就把排队的下一条悄悄启动。底部托盘的停止走同一处理。 */
  const cancelTaskAndHold = (taskId: string) => {
    tasks.cancel(taskId)
    setHoldQueue(true)
  }
  return { cancelTaskAndHold, handleConfirmWholeProject, submit }
}
