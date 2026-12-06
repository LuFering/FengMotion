import { messageFingerprint, creationFingerprint } from '@/features/chat/model/sendFingerprint'
import { markDraftSent, clearSentPartsOnly } from '@/features/chat/hooks/useDraftStore'
import { studioHttpApi } from '@/api'
import { submitCreation } from '@/features/creation/services/creationClient'
import { ensureCreationContext } from '@/features/creation/services/creationEntry'
import { resolveReplySaveState, replySaveNotice } from '@/features/chat/model/roundRestoreRules'
import { recordRoundOutcome } from '@/features/chat/model/roundOutcomes'
import { invalidateBackfill } from '@/features/chat/services/roundOutcomeBackfill'
import { correctionTextFor, previewImageOf, requestIdFor, withProjectTarget } from '@/features/chat/model/sendRequest'
import { findStoredReply } from '@/features/chat/services/sendSupport'
import { announceRendered, refreshCreation, upsertCreationJob } from '@/features/chat/services/creationTurnsStore'
import { isRunningState, type CreationJobLike } from '@/features/chat/model/creationTurn'
import type { SessionDraft } from '@/features/chat/hooks/useDraftStore'
import type { MessageReferences } from '@/features/chat/model/sendRequest'
import type { ChatMessage } from '@/features/chat/hooks/useChat'
import type { ConversationProps } from '@/features/chat/Conversation'
import type { UseSendMessageArgs } from '@/features/chat/hooks/reply/useSendMessage'
import { getSkillChoice, skillRequestField } from '@/features/skills/model/skillChoice'
import { dispatchToMultiStepWorkflow, emitSkillWorkflowUpdated } from '@/features/workbench/services/directorWorkflowDispatch'
import type { AgentReference } from '@/api/studioApi'
import type { ChatMessageRender } from '@/api/types/chat'

/* sendToServer 里的两个阶段，从原函数原样拆出。
   原来在阶段里直接 return 结束整次发送；拆出后改成返回布尔值，由调用方照旧 return，控制流不变。 */

export interface BaseVersionCheck {
  isModifyIntent: boolean
  targetSnapshot: SessionDraft['targetSnapshot']
  isSubmissionVisible: () => boolean
  showSubmissionError: (message: string) => void
}

/** 修改意图带基准版本时，保存用户消息之前先核对工程当前版本。返回 false 表示已拦下，本次发送到此为止。 */
export async function confirmBaseVersion(
  { activeThread, setStageLeadVersion }: UseSendMessageArgs,
  { isModifyIntent, targetSnapshot, isSubmissionVisible, showSubmissionError }: BaseVersionCheck,
): Promise<boolean> {
  // 1. 若是修改意图且带有明确基准版本，必须在保存用户消息之前严格核对工程当前最新版本！
  // 绝不先存消息再报错，杜绝在会话历史中留下未执行修改的孤立消息
  if (isModifyIntent && targetSnapshot && activeThread?.projectId) {
    if (targetSnapshot.version !== null && targetSnapshot.version !== undefined) {
      const targetVer = Number(targetSnapshot.version)
      try {
        /* 【基准必须与显示同源】提交前的「工程当前版本」以**当前场景版本**为准。
           原实现先用 creation().version —— 那是「上一轮创作产出的版本」，
           工程可能又往前走了；它甚至可能落后于场景版本，导致
           「界面显示 v18、校验按 v17 比」，两边结论不一致。

           顺序：当前场景版本（权威）→ 场景版本历史最大值（兜底）→ 不猜。 */
        let confirmedVer: number | null = null
        try {
          const scene = await studioHttpApi().task.currentScene(activeThread.projectId)
          if (scene?.initialized && typeof scene.version === 'number') {
            confirmedVer = Number(scene.version)
          }
        } catch { /* 读不到就走下一步 */ }

        /* 【不得用历史最大值完成确认】场景版本列表里最高的一版**不等于**
           当前工程版本：工程可能已经改到 v17，而这一版还没渲出片，
           列表最高仍是 v16。拿它当「当前工程版本」会让提交前校验
           放行一个其实已过期的基准。
           所以这里**只**认 currentScene 的权威值；读不到就保持 null，
           由下面分支明确阻止并说明原因。 */
        if (confirmedVer !== null) {
          if (isSubmissionVisible()) setStageLeadVersion(confirmedVer)
          if (targetVer < confirmedVer) {
            showSubmissionError(`目标引用的基准版本（v${targetVer}）已过期，工程当前最新版本为 v${confirmedVer}。新版画面与时间轴可能已变动，请点击输入框上方胶囊核对后再提交。`)
            return false
          }
        } else {
          showSubmissionError(`未能确认工程当前版本（目标引用基准版本为 v${targetVer}）。为防止基于错误基准进行修改，请检查网络或重新选择画面目标后再提交。`)
          return false
        }
      } catch (verErr: unknown) {
        const msg = verErr instanceof Error ? verErr.message : String(verErr)
        showSubmissionError(`未能确认工程当前版本（${msg}）。为防止基于错误基准进行修改，请稍后重试。`)
        return false
      }
    }
  }
  return true
}

export interface CreationRound {
  isModifyIntent: boolean
  text: string
  sessionId: string
  targetSnapshot: SessionDraft['targetSnapshot']
  creationReferences: MessageReferences
  messageIdFp: ReturnType<typeof messageFingerprint>
  key: string
  saved: Awaited<ReturnType<ConversationProps['threads']['sendMessage']>>
  isRetryOfPending: boolean
  sentSnapshot: Parameters<typeof clearSentPartsOnly>[2]
  isSubmissionVisible: () => boolean
  showSubmissionError: (message: string) => void
  /** 重试已失败的上一轮：强制生成新 requestId，避免命中旧失败记录的幂等缓存。 */
  forceNewRequestId?: boolean
  /** 复用已落库用户消息重跑时不再重复 append 用户气泡或清空当前草稿。 */
  skipUserMessageAppend?: boolean
}

/**
 * 项目会话统一 Turn 入口（对标 T3 Code 单轨模型）：
 * 无论「修改工程」（outputMode='draft'）还是「只提问 / Plan」（outputMode='ask'），
 * 只要会话绑定了项目，全部走同一条 CreationJobs + /creation-progress/stream 持久引擎。
 * 返回 true 表示本次发送已由统一引擎接管。
 */
export async function runCreationRound(
  { activeThread, chat, effectiveEffort, effectiveModel, harnessId, idemKeyRef, idemTextRef, props, selectedHarness, sessionDraft, setReplySaveRetry }: UseSendMessageArgs,
  { isModifyIntent, text, sessionId, targetSnapshot, creationReferences, messageIdFp, key, saved, isRetryOfPending, sentSnapshot, isSubmissionVisible, showSubmissionError, forceNewRequestId = false, skipUserMessageAppend = false }: CreationRound,
): Promise<boolean> {
  if (activeThread?.projectId) {
    const outputMode: 'draft' | 'ask' = isModifyIntent ? 'draft' : 'ask'
    const correctionText = isModifyIntent ? correctionTextFor(text, targetSnapshot?.rangeSpan) : undefined
    const validPreviewImg = isModifyIntent ? previewImageOf(targetSnapshot?.previewImage) : undefined
    const skillField = isModifyIntent ? skillRequestField(getSkillChoice(sessionId)) : {}

    /* 【关键】只有「同一份内容的原样重试」才能复用 requestId（显式失败重试则强制换新 requestId）。 */
    const creationIdFp = creationFingerprint({
      projectId: activeThread.projectId,
      intent: text.trim(),
      references: creationReferences,
      previewImage: validPreviewImg ?? null,
      baseVersion: isModifyIntent ? (targetSnapshot?.version ?? null) : null,
      correction: correctionText ?? null,
      outputMode,
      selection: { harness: selectedHarness?.id ?? harnessId, model: effectiveModel, reasoningEffort: effectiveEffort ?? undefined },
      /* 换了技能就是另一份请求，不复用旧任务 */
      ...skillField,
    })
    const recordedCreationFp = sessionDraft.draft.pendingSubmission?.creationFingerprint
    const oldReqId = (!forceNewRequestId && isRetryOfPending && recordedCreationFp !== undefined
      && recordedCreationFp === creationIdFp)
      ? sessionDraft.draft.pendingSubmission?.requestId
      : null
    const reqId = requestIdFor(oldReqId)

    sessionDraft.updateDraft({
      pendingSubmission: {
        requestId: reqId,
        promptKey: messageIdFp,
        messageFingerprint: messageIdFp,
        creationFingerprint: creationIdFp,
        idempotencyKey: key,
        sessionId,
        userMessageId: saved.id,
        createdAt: Date.now(),
        targetSnapshot: isModifyIntent ? targetSnapshot : null,
      },
    })

    // 重试前置幂等检查：若服务端已有该请求且正在运行或已完成，直接复用状态，不重复调用 create
    if (oldReqId) {
      try {
        const existing = await studioHttpApi().workflowContext.creation(activeThread.projectId, reqId)
        if (existing && (existing.state === 'running' || existing.state === 'rendered')) {
          idemKeyRef.current = null
          idemTextRef.current = null
          if (!skipUserMessageAppend) {
            if (isSubmissionVisible()) chat.setDraft('')
            markDraftSent(activeThread.projectId, sessionId, text)
            clearSentPartsOnly(activeThread.projectId, sessionId, sentSnapshot)
            if (isSubmissionVisible()) chat.appendMessage(saved)
          }
          return true
        }
      } catch {
        // 未找到历史任务，继续执行发起
      }
    }

    const projectId = activeThread.projectId
    let accepted = false
    const onAccepted = (job: CreationJobLike) => {
      upsertCreationJob(projectId, job)
      if (accepted || !isRunningState(job.state)) return
      accepted = true
      idemKeyRef.current = null
      idemTextRef.current = null
      if (!skipUserMessageAppend) {
        if (isSubmissionVisible()) chat.setDraft('')
        markDraftSent(projectId, sessionId, text)
        clearSentPartsOnly(projectId, sessionId, sentSnapshot)
        if (isSubmissionVisible()) chat.appendMessage(saved)
      }
    }
    try {
      let boundWorkflow: { id: string; revision: number; nodeId: string; runId: string } | undefined
      if (isModifyIntent && !targetSnapshot) {
        const skillChoice = getSkillChoice(sessionId)
        const workflowRefs: AgentReference[] = Array.isArray(creationReferences)
          ? (creationReferences as unknown as AgentReference[])
          : []
        const dispatched = await dispatchToMultiStepWorkflow({
          projectId,
          text,
          references: workflowRefs,
          skillChoice,
          selection: {
            harness: selectedHarness?.id ?? harnessId,
            model: effectiveModel,
            reasoningEffort: effectiveEffort ?? undefined,
          },
          hasLocalTarget: false,
          sessionId,
          userMessageId: saved.id,
        })
        boundWorkflow = dispatched.workflow
      }
      const outcome = await submitCreation({
        projectId: activeThread.projectId, intent:text.trim(), references:creationReferences as any,
        previewImage:validPreviewImg, baseVersion:isModifyIntent ? (targetSnapshot?.version ?? undefined) : undefined,
        correction:correctionText, requestId:reqId, sessionId, userMessageId:saved.id,
        ...(boundWorkflow ? { workflow: boundWorkflow } : {}),
        /* 统一单轨：修改轮走 draft（实时预览工作稿），只提问轮走 ask（只读 Plan 模式）。 */
        outputMode,
        selection:{harness:selectedHarness?.id ?? harnessId,model:effectiveModel,reasoningEffort:effectiveEffort ?? undefined},
        /* 技能选择按会话记（输入框旁的「技能」下拉；首页选的已转到这个会话）。自动或只提问不带字段。 */
        ...skillField,
      }, (job) => onAccepted(job as CreationJobLike))
      refreshCreation(projectId)
      if (outcome.skill || boundWorkflow) emitSkillWorkflowUpdated(projectId)
      if (outcome.state === 'rendered') announceRendered(projectId, reqId, outcome.version)
      const liveRender: ChatMessageRender | undefined = outcome.skill || outcome.sketches?.length ? {
        state: outcome.state === 'rendered' && outcome.artifactPath ? 'rendered' : outcome.state === 'edited' ? 'edited' : 'asked',
        ...(outcome.state === 'rendered' && outcome.artifactPath ? { version: outcome.version ?? undefined, artifactPath: outcome.artifactPath } : {}),
        ...(outcome.skill ? { skill: outcome.skill } : {}),
        ...(outcome.sketches?.length ? { sketches: outcome.sketches, requestId: reqId } : {}),
      } : undefined
      if (outcome.reply && outcome.state !== 'failed') {
        try {
          const stored = await findStoredReply(sessionId, saved.id, outcome.reply, outcome.assistantMessageId)
          const savedAi = stored.kind === 'found'
            ? { id: stored.messageId }
            : outcome.assistantMessageId
              ? { id: outcome.assistantMessageId }
              : await props.threads.sendMessage(sessionId, outcome.reply, {
                role: 'assistant',
                taskId: saved.id,
                idempotencyKey: `idem-reply-${reqId}`,
              })
          const replyText = stored.kind === 'found' ? stored.text : outcome.reply
          if (isSubmissionVisible()) chat.appendMessage({
            id: savedAi.id,
            role: 'ai',
            text: replyText,
            projectId: activeThread.projectId,
            sessionId,
            taskId: saved.id,
            at: Date.now(),
            ...(stored.kind === 'found' && stored.toolCalls?.length ? { executedTools: stored.toolCalls } : {}),
            ...(stored.kind === 'found' && stored.reasoning ? { thinking: stored.reasoning } : {}),
            ...(stored.kind === 'found' && stored.reasoningSegments?.length ? { thinkingSegments: stored.reasoningSegments } : {}),
            ...(liveRender ? { render: liveRender } : {}),
          })
        } catch (replyErr) {
          const cause = replyErr instanceof Error ? replyErr.message : String(replyErr)
          const lookup = await findStoredReply(sessionId, saved.id, outcome.reply, outcome.assistantMessageId)
          const saveState = resolveReplySaveState(lookup)
          if (saveState === 'saved' && lookup.kind === 'found') {
            if (isSubmissionVisible()) chat.appendMessage({
              id: lookup.messageId,
              role: 'ai',
              text: lookup.text,
              projectId: activeThread.projectId,
              sessionId,
              taskId: saved.id,
              at: Date.now(),
              ...(lookup.toolCalls?.length ? { executedTools: lookup.toolCalls } : {}),
              ...(lookup.reasoning ? { thinking: lookup.reasoning } : {}),
              ...(lookup.reasoningSegments?.length ? { thinkingSegments: lookup.reasoningSegments } : {}),
              ...(liveRender ? { render: liveRender } : {}),
            })
          } else {
            const localId = `m-ai-${saved.id}`
            console.warn(`[Conversation] 创作回复保存状态=${saveState}:`, cause)
            if (isSubmissionVisible()) chat.appendMessage({
              id: localId,
              role: 'ai',
              text: outcome.reply,
              projectId: activeThread.projectId,
              sessionId,
              taskId: saved.id,
              at: Date.now(),
              failed: replySaveNotice(saveState, cause.slice(0, 80)) ?? undefined,
            })
            if (isSubmissionVisible()) setReplySaveRetry({
              sessionId,
              userMessageId: saved.id,
              reply: outcome.reply,
              localId,
            })
          }
        }
      }
      if (isModifyIntent && outcome.state === 'awaiting_info' && outcome.userMessageId
          && outcome.userMessageId === saved.id) {
        recordRoundOutcome(activeThread.projectId, sessionId, {
          reply: outcome.reply ?? '',
          userMessageId: outcome.userMessageId,
          ...(outcome.requestId ? { requestId: outcome.requestId } : {}),
        })
        invalidateBackfill(activeThread.projectId, sessionId)
      }
      if (outcome.state === 'failed') {
        const errText = outcome.reply || '视频修改任务未能成功执行'
        if (outcome.userMessageId && outcome.userMessageId === saved.id) refreshCreation(activeThread.projectId)
        else showSubmissionError(errText)
        sessionDraft.updateDraft({
          pendingSubmission: {
            requestId: reqId,
            promptKey: messageIdFp,
            messageFingerprint: messageIdFp,
            creationFingerprint: creationIdFp,
            idempotencyKey: key,
            sessionId,
            userMessageId: saved.id,
            createdAt: Date.now(),
            error: errText,
            targetSnapshot: isModifyIntent ? targetSnapshot : null,
          }
        })
        return true
      }
      if (!accepted) {
        idemKeyRef.current = null
        idemTextRef.current = null
        if (!skipUserMessageAppend) {
          if (isSubmissionVisible()) chat.setDraft('')
          markDraftSent(projectId, sessionId, text)
          clearSentPartsOnly(projectId, sessionId, sentSnapshot)
          if (isSubmissionVisible()) chat.appendMessage(saved)
        }
      }
      sessionDraft.updateDraft({ pendingSubmission: null })
      return true
    } catch (taskErr: unknown) {
      const msg = taskErr instanceof Error ? taskErr.message : String(taskErr)
      showSubmissionError(`消息已送达会话，制作结果尚未完成确认：${msg}`)
      sessionDraft.updateDraft({
        pendingSubmission: {
          requestId: reqId,
          promptKey: messageIdFp,
          messageFingerprint: messageIdFp,
          creationFingerprint: creationIdFp,
          idempotencyKey: key,
          sessionId,
          userMessageId: saved.id,
          createdAt: Date.now(),
          error: msg,
          targetSnapshot: isModifyIntent ? targetSnapshot : null,
        }
      })
      return true
    }
  }
  return false
}

/**
 * 重试项目会话里的上一轮（复用已落库用户消息，不重复写 /messages，但生成新 requestId 走同一条统一 Turn 引擎）。
 */
export async function retryCreationRound(args: UseSendMessageArgs, lastUser: ChatMessage): Promise<void> {
  const sessionId = args.props.activeSessionId
  const projectId = args.activeThread?.projectId
  if (!sessionId || !projectId || args.submissionInFlight.current) return
  const isSubmissionVisible = () => args.mountedRef.current && args.activeSessionRef.current === sessionId
  const showSubmissionError = (message: string) => {
    if (isSubmissionVisible()) args.setSendError(message)
  }
  const refs = (Array.isArray(lastUser.references) ? lastUser.references : []) as unknown as MessageReferences
  const hasQueryAction = refs.some((r) => (r as unknown as { action?: string }).action === 'workflow_query')
  const hasModifyAction = refs.some((r) => (r as unknown as { action?: string }).action === 'workflow_modify')
  const isModifyIntent = !(hasQueryAction && !hasModifyAction)
  const creationReferences = refs.length > 0
    ? refs
    : withProjectTarget([], { projectId, targetSnapshot: null, isModifyIntent, isWholeConfirmedContinuation: false })
  const text = lastUser.text ?? ''
  const messageIdFp = messageFingerprint({
    sessionId,
    text: text.trim(),
    references: creationReferences.length > 0 ? creationReferences : null,
    attachments: lastUser.attachments?.length ? lastUser.attachments : null,
  })
  const emptySnapshot = {
    text: '',
    attachments: [],
    targetSnapshot: null,
    continuationScopeMode: null,
    intentAction: undefined,
    versions: { text: 0, attachments: 0, targetSnapshot: 0, continuationScopeMode: 0, intentAction: 0 },
    idempotencyKey: `retry-${lastUser.id}`,
  }
  args.submissionInFlight.current = true
  args.setSubmitting(true)
  args.setSendError(null)
  try {
    if (isModifyIntent) {
      await ensureCreationContext(projectId, text.trim(), studioHttpApi().workflowContext)
    }
    await runCreationRound(args, {
      isModifyIntent,
      text,
      sessionId,
      targetSnapshot: null,
      creationReferences,
      messageIdFp,
      key: `retry-${lastUser.id}`,
      saved: lastUser as unknown as Awaited<ReturnType<ConversationProps['threads']['sendMessage']>>,
      isRetryOfPending: false,
      sentSnapshot: emptySnapshot,
      isSubmissionVisible,
      showSubmissionError,
      forceNewRequestId: true,
      skipUserMessageAppend: true,
    })
  } catch (err: unknown) {
    showSubmissionError(err instanceof Error ? err.message : '重试失败，请稍后再试。')
  } finally {
    args.submissionInFlight.current = false
    if (args.mountedRef.current) args.setSubmitting(false)
  }
}
