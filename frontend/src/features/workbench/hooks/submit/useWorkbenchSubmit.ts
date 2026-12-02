import type * as React from 'react'
import type { SourceTargetContext } from '@/api/sourceRender'
import { messageModeFor, resolveSendPlanFromDraft } from '@/features/chat/model/sendPlan'
import { startReplyStream } from '@/features/chat/services/serverReplyStream'
import { MODULE_SERVED_IDS } from '@/features/chat/model/conversationSession'
import type { MessageReferences } from '@/features/chat/model/sendRequest'
import { queryReferencesFor } from '@/features/workbench/model/queryReferences'
import { useEffect } from 'react'
import { useStageTimeRange } from '@/features/workbench/components/StageTimeRange'
import { useSessionDraft } from '@/features/chat/hooks/useDraftStore'
import type { CapabilityResult } from '@/features/workbench/services/workbenchCapabilityEvaluator'
import type { WorkbenchProps } from '@/features/workbench/Workbench'
import type { AgentReference, AgentTask, ModificationConstraints, TaskRequest } from '@/api/studioApi'
import type { Session } from '@/features/chat/hooks/useSessions'
import type { PendingSubmit } from '@/features/workbench/model/workbenchSession'
import type { TimeSpan } from '@/features/workbench/model/timeRange'
import type { ExecutableLocalTargetResult, ScopeInput } from '@/features/workbench/services/workbenchTargetEvaluator'
import { frameCaptureFor } from '@/features/workbench/model/frameCapture'
import { getSkillChoice } from '@/features/skills/model/skillChoice'
import { pollCreationJob } from '@/features/creation/services/creationClient'
import { refreshCreation, upsertCreationJob } from '@/features/chat/services/creationTurnsStore'
import type { CreationJobLike } from '@/features/chat/model/creationTurn'
import { findStoredReply } from '@/features/chat/services/sendSupport'
import { dispatchToMultiStepWorkflow, emitSkillWorkflowUpdated } from '@/features/workbench/services/directorWorkflowDispatch'

export interface UseWorkbenchSubmitArgs {
  adjustPendingConfirm: boolean
  aiModifyTargetCapability: CapabilityResult
  boundSessionId: string | null
  capturedPreview: React.RefObject<{ id: string; image: string } | null>
  chat: WorkbenchProps['chat']
  currentProjectRef: AgentReference
  currentSession: Session | null
  holdQueue: boolean
  isLiveTask: (task: AgentTask | null | undefined) => boolean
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
  targetEvaluation: ExecutableLocalTargetResult
  tasks: WorkbenchProps['tasks']
  threads: WorkbenchProps['threads']
}

/**
 * 工作台意见的发送：按草稿判定去向，提问走会话回复流，修改按目标分到画面、时间段或整片修改；
 * 另含确认整片修改、任务结束后自动启动排队意见、停止任务时按住队列。
 */
export function useWorkbenchSubmit({ adjustPendingConfirm, aiModifyTargetCapability, boundSessionId, capturedPreview, chat, currentProjectRef, currentSession, holdQueue, isLiveTask, pendingSubmits, projectId, range, references, sessionDraft, setConstraints, setHoldQueue, setLoopSpan, setNotice, setPendingSubmits, setPreviewLocation, setRealModifyError, setReferences, setScope, spanModifyCapability, startNow, submissionEngine, submitRealModify, submitTimeSpan, targetEvaluation, tasks, threads }: UseWorkbenchSubmitArgs) {
  /**
   * 提交修改：优先真实后端，只有用户显式选择演示才走 Mock。
   *
   * <p>此前所有提交都进演示路径，界面看起来「能用」，实际什么都没改。
   * 现在默认打真实接口；演示入口保留为独立按钮，标注清楚。</p>
   */
  const submit = async (prompt: string, sourceTarget?: SourceTargetContext): Promise<boolean> => {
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

    /* 只提问（用户显式选择）：作为会话消息发送并带 mode:'ask'（契约 §12.1，后端强制只读），
       启动真实 AI 回复，绝不触发视频修改。
       回复流与对话页是同一份实现（startReplyStream）：流式过程、出片结论 → 成片卡、停止、完成后重读历史都一致。
       工作台特有的只有引用：选中的资源 / 目标一律作为上下文带上（见 queryReferencesFor）。
       发出后不另发「已就……发起提问」的提示：消息本身已出现在对话里，同一信息只在一处。 */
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
        /* 与对话页同口径登记「这条已起过流」：切到对话页时它的自动续流不会再为同一条起第二条流 */
        MODULE_SERVED_IDS.add(savedMsgId)
        startReplyStream({
          sessionId: effectiveSid,
          projectId,
          userMessageId: savedMsgId,
          chat,
          threads,
          loadMessages: (sid, options) => threads?.loadMessages(sid, options),
          engine: submissionEngine,
          /* 工作台没有对话页那套阶段 / 用量状态：只接中性说明（能力缺口、转后台等） */
          sinks: { setReplyNote: (note) => { if (note) setNotice(note) } },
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

    /* R5 F3-2 单一目标源：胶囊只显示目标快照，所以提交也只认快照 —— 没有快照就是整片，
       不让一条只存在于引用列表里的旧目标（场景引用、发送后残留等）悄悄成为实际提交范围。 */
    const evaluation: ExecutableLocalTargetResult = sessionDraft.draft.targetSnapshot ? targetEvaluation : { status: 'none' }

    // 2. 检查选中的目标是否属于不支持局部修改的类型，明确报错拦截，绝不放行滑入无范围整片修改！
    if (evaluation.status === 'unsupported_target') {
      setRealModifyError(evaluation.reason)
      return false
    }

    // 3. 严格按支持的局部修改能力分发执行：
    if (evaluation.status === 'valid_frame') {
      /* 提交前再核一次能力：界面状态可能因服务变化而滞后，真正发请求时必须以当下为准。 */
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
      const requirement = evaluation.target.id.startsWith('clip:')
        ? `修改目标：${evaluation.target.label}。\n${prompt}`
        : prompt
      return submitTimeSpan(evaluation.span, requirement)
    }

    // 4. 若当前项目处于多步外部技能工作流（或选用了就绪的多步外部视频技能）且尚有未完成步骤，
    // 整片消息统一路由到强制步骤工作流引擎，并挂回真实流式任务（不写前端硬编码假回复）。
    const effectiveSid = boundSessionId || currentSession?.id || null
    const workflowRefs = references.filter((ref) => ref.kind === 'upload')
    let savedUserMsg: { id: string } | null = null
    try {
      const dispatched = await dispatchToMultiStepWorkflow({
        projectId,
        text: prompt,
        references: workflowRefs,
        skillChoice: effectiveSid ? getSkillChoice(effectiveSid) : null,
        selection: submissionEngine,
        hasLocalTarget: false,
        ...(effectiveSid ? { sessionId: effectiveSid } : {}),
      })
      if (dispatched.routed) {
        if (dispatched.kind === 'already_running') {
          setRealModifyError(dispatched.notice)
          return false
        }
        if (effectiveSid && threads) {
          try {
            const savedUser = await threads.sendMessage(effectiveSid, prompt, { idempotencyKey: crypto.randomUUID() })
            savedUserMsg = savedUser
            chat.appendMessage(savedUser)
          } catch {
            // 会话消息保存失败不影响步骤运行
          }
        }
        if (dispatched.activeRequestId) {
          const runReqId = dispatched.activeRequestId
          upsertCreationJob(projectId, {
            projectId,
            requestId: runReqId,
            sessionId: effectiveSid,
            userMessageId: savedUserMsg?.id ?? null,
            state: 'running',
            phase: 'analyzing',
            result: null,
            error: null,
            createdAt: new Date().toISOString(),
          } as CreationJobLike)
          refreshCreation(projectId)
          void pollCreationJob(
            { projectId, requestId: runReqId, ...(effectiveSid ? { sessionId: effectiveSid } : {}) },
            (job) => upsertCreationJob(projectId, job as CreationJobLike),
          ).then(async (outcome) => {
            refreshCreation(projectId)
            emitSkillWorkflowUpdated(projectId)
            if (effectiveSid && threads && savedUserMsg && outcome.reply && outcome.state !== 'failed') {
              try {
                const stored = await findStoredReply(effectiveSid, savedUserMsg.id, outcome.reply)
                const savedAi = stored.kind === 'found'
                  ? { id: stored.messageId }
                  : await threads.sendMessage(effectiveSid, outcome.reply, {
                      role: 'assistant',
                      taskId: savedUserMsg.id,
                      idempotencyKey: `idem-reply-${savedUserMsg.id}`,
                    })
                chat.appendMessage({
                  id: savedAi.id,
                  role: 'ai',
                  text: stored.kind === 'found' ? stored.text : outcome.reply,
                  projectId,
                  sessionId: effectiveSid,
                  taskId: savedUserMsg.id,
                  at: Date.now(),
                })
              } catch { /* ignore */ }
            }
          }).catch(() => {
            refreshCreation(projectId)
            emitSkillWorkflowUpdated(projectId)
          })
        } else {
          setNotice(dispatched.notice)
        }
        return true
      }
    } catch (wfErr: unknown) {
      setRealModifyError(wfErr instanceof Error ? wfErr.message : String(wfErr))
      return false
    }

    // 5. 只有当明确没有任何局部目标且不处于未完成多步工作流时，才调用整片修改
    return submitRealModify(prompt)
  }

  const handleConfirmWholeProject = () => {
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
    capturedPreview.current = null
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
  useEffect(() => {
    if (holdQueue) return
    const active = tasks.active?.task
    if (isLiveTask(active)) return
    const head = pendingSubmits.find((p) => p.status === 'waiting')
    if (!head) return
    setPendingSubmits((old) => old.filter((p) => p.key !== head.key))
    startNow(head)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks.active?.task.status, holdQueue])
  /* 右栏（对话流 / 任务记录）里点停止：中止任务，并按住排队 —— 别在用户刚叫停时
     就把排队的下一条悄悄启动。底部托盘的停止走同一处理。 */
  const cancelTaskAndHold = (taskId: string) => {
    tasks.cancel(taskId)
    setHoldQueue(true)
  }
  return { cancelTaskAndHold, handleConfirmWholeProject, submit }
}
