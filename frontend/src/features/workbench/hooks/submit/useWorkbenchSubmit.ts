import { currentFieldVersions, getSessionDraft, setSessionDraft, type useSessionDraft } from '@/features/chat/hooks/useDraftStore'
import { restoreDraftTextIfUnedited } from '@/features/chat/model/draft/draftStore'
import type * as React from 'react'
import type { HarnessSelection } from '@/features/harness/hooks/useHarnessSelection'
import { prepareEngineSelection } from '@/features/harness/model/selection'
import { readWorktreeState, resolveSourceTarget } from '@/features/workbench/services/worktreeClient'
import { matchesAnnotationSource } from '@/features/workbench/model/annotation'
import type { SourceModification, SourceNote, SourceTargetContext } from '@/api/sourceRender'
import { messageModeFor, resolveSendPlanFromDraft } from '@/features/chat/model/sendPlan'
import { submitCreation } from '@/features/creation/services/creationClient'
import { refreshCreation, upsertCreationJob } from '@/features/chat/services/creationTurnsStore'
import type { CreationJobLike } from '@/features/chat/model/creationTurn'
import { MODULE_SERVED_IDS } from '@/features/chat/model/conversationSession'
import type { MessageReferences } from '@/features/chat/model/sendRequest'
import { queryReferencesFor } from '@/features/workbench/model/queryReferences'
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { useStageTimeRange } from '@/features/workbench/hooks/stage/useStageTimeRange'
import type { CapabilityResult } from '@/features/workbench/services/workbenchCapabilityEvaluator'
import type { WorkbenchProps } from '@/features/workbench/Workbench'
import type { AgentReference, AgentTask, ModificationConstraints, TaskRequest } from '@/api/studioApi'
import type { Session } from '@/features/chat/hooks/useSessions'
import type { PendingSubmit } from '@/features/workbench/model/workbenchSession'
import type { TimeSpan } from '@/features/workbench/model/timeRange'
import { buildAnnotationSheet } from '../../model/annotationSheet'
import { parseTimelineNoteText } from '../../model/timelineNoteText'
import { NOTE_FORMAT_ERROR } from '../../model/timelineNotes'
import { isLocalTargetSnapshot, type TimelineBatch, type ExecutableLocalTargetResult, type ScopeInput, type TimelineSelection } from '@/features/workbench/services/workbenchTargetEvaluator'
import { frameCaptureFor } from '@/features/workbench/model/frameCapture'
import { resolveSubmitSkillChoice } from '@/features/workbench/services/submitFilmCorrection'
import { dispatchToMultiStepWorkflow } from '@/features/workbench/services/directorWorkflowDispatch'

export interface UseWorkbenchSubmitArgs {
  adjustPendingConfirm: boolean
  aiModifyTargetCapability: CapabilityResult
  boundSessionId: string | null
  ensureBoundSession: (text: string) => Promise<{ sessionId: string | null; error?: string }>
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
  /** 兼容旧签名，已不再调用：排队续发一律走真实提交（submit），不经过演示适配器 */
  startNow?: (item: { prompt: string; request: TaskRequest; messageId?: string }) => string
  submissionEngine: HarnessSelection
  /** 引擎不可用或显式模型失效时的阻断原因；有值时拦下提交并保留草稿 */
  engineBlockReason?: string | null
  /** 当前引擎是否支持只读计划 / 只讨论模式（false 时禁用 ask 并提示） */
  readOnlyPlan?: boolean
  readOnlyPlanReason?: string | null
  submitRealModify: (prompt: string, range?: TimeSpan | TimelineBatch, previewImage?: string, target?: SourceModification, scopeHint?: Omit<ScopeInput, 'baseVersion'>, selection?: TimelineSelection, engine?: HarnessSelection, mentionedBotId?: string) => Promise<boolean>
  submitTimeSpan: (span: TimeSpan, requirement: string, selection?: TimelineSelection, engine?: HarnessSelection, mentionedBotId?: string) => Promise<boolean>
  targetEpochRef?: React.RefObject<number>
  targetEvaluation: ExecutableLocalTargetResult
  tasks: WorkbenchProps['tasks']
  threads: WorkbenchProps['threads']
}

export interface WorkbenchSubmitOptions {
  mentionedBotId?: string
  mentionedClip?: import('@/features/bots/components/crewContext').CrewClip
  /** 提问卡/线程作答等直接回复场景：跳过草稿残留的多元素/轨道批注与局部目标格式校验。 */
  skipTargetValidation?: boolean
  /** 排队、首页交接或重试时保存的原始请求选择。 */
  engine?: HarnessSelection
}

function isSourceTargetContext(
  value: SourceTargetContext | WorkbenchSubmitOptions | undefined,
): value is SourceTargetContext {
  return Boolean(value && typeof value === 'object' && 'target' in value && 'projectId' in value)
}

/**
 * 执行工作台意见提交的核心实现（供 useWorkbenchSubmit 与单测共用，不依赖 React Hook）。
 */
export async function executeWorkbenchSubmit(
  args: UseWorkbenchSubmitArgs & { activeSessionRef?: React.RefObject<string | null> },
  prompt: string,
  sourceTargetOrOptions?: SourceTargetContext | WorkbenchSubmitOptions,
  explicitOptions?: WorkbenchSubmitOptions,
): Promise<boolean> {
  const sourceTarget = isSourceTargetContext(sourceTargetOrOptions) ? sourceTargetOrOptions : undefined
  const options = explicitOptions ?? (!isSourceTargetContext(sourceTargetOrOptions) ? sourceTargetOrOptions : undefined)
  const skipTargetValidation = Boolean(options?.skipTargetValidation)
  const { adjustPendingConfirm, aiModifyTargetCapability, boundSessionId, capturedPreview, chat, currentSession, projectId, references, sessionDraft, setRealModifyError, spanModifyCapability, submissionEngine: currentEngine, submitRealModify: modify, submitTimeSpan: modifySpan, targetEpochRef, targetEvaluation, threads, activeSessionRef } = args
  /* 去向由唯一判定函数决定 —— 与对话区发送、与胶囊显示共用同一份结果。
     这里不再自己读一遍意图：两套顺序一旦分叉，界面就会说谎。 */
  const plan = resolveSendPlanFromDraft(sessionDraft.draft, Boolean(projectId))

  /* 引擎不可用或显式模型已失效时中止，不静默换引擎或第一项模型，保留草稿。 */
  const hasSourceTarget = sourceTargetOrOptions && ('projectId' in sourceTargetOrOptions || 'target' in sourceTargetOrOptions)
  if (hasSourceTarget && (plan.kind === 'ask' || !sourceTarget)) {
    setRealModifyError(plan.kind === 'ask' ? '只讨论期间不会修改画面。请先切换到制作。' : '源码目标不完整，请重新选择。')
    return false
  }
  const initialSid = boundSessionId || currentSession?.id || null
  const resolvedOverride = options?.engine ? await prepareEngineSelection(options.engine) : null
  if (activeSessionRef && activeSessionRef.current !== initialSid) return false
  const blockReason = options?.engine ? resolvedOverride?.blockReason : args.engineBlockReason
  if (blockReason || (options?.engine && !resolvedOverride)) {
    setRealModifyError(blockReason || '无法确认原选引擎与模型，请重新检测。')
    return false
  }
  const submissionEngine = resolvedOverride?.submission ?? currentEngine
  const mentionedBotId = options?.mentionedBotId
  const submitRealModify: UseWorkbenchSubmitArgs['submitRealModify'] = mentionedBotId
    ? (text, range, image, target, scope, selection) => modify(text, range, image, target, scope, selection, submissionEngine, mentionedBotId)
    : resolvedOverride
    ? (text, range, image, target, scope, selection) => modify(text, range, image, target, scope, selection, submissionEngine)
    : modify
  const submitTimeSpan: UseWorkbenchSubmitArgs['submitTimeSpan'] = mentionedBotId
    ? (span, text, selection) => modifySpan(span, text, selection, submissionEngine, mentionedBotId)
    : resolvedOverride
    ? (span, text, selection) => modifySpan(span, text, selection, submissionEngine)
    : modifySpan

  /* 后端显式声明不支持只读计划（capabilities.readOnlyPlan === false）时禁用 ask 并提示。 */
  if (plan.kind === 'ask' && (resolvedOverride?.readOnlyPlan ?? args.readOnlyPlan) === false) {
    setRealModifyError(resolvedOverride?.readOnlyPlanReason || args.readOnlyPlanReason || '当前执行引擎不支持只读模式（只讨论 / ask），请切换到制作或改用其他引擎。')
    return false
  }

  /* 拦截态按真实原因说：缺目标（继续调整保护模式）与缺项目是两回事。 */
  if (plan.kind === 'blocked' && !(skipTargetValidation && plan.reason === 'missing_target')) {
    setRealModifyError(plan.reason === 'missing_target'
      ? '继续调整已清空上一轮目标。请在播放器中框选画面或选择时间段；若确需调整整片工程，请点击【确认整片修改】后再提交。'
      : '当前工作台没有可修改的项目，无法发起工程修改。')
    return false
  }

  /* 技能工作流绑定同步：整片修改与所有局部修改（截帧、时间段、元素批注）共用，放在分支之前统一做一次。
     以前只有整片修改同步，局部修改直接跳过 —— 会话里选的技能落不到项目绑定上，下一次又弹回旧技能。
     同步失败不阻断提交：创作请求体本身携带技能，由后端按请求体执行。 */
  if (plan.kind === 'modify' && !mentionedBotId) {
    const effectiveSid = boundSessionId || currentSession?.id || null
    try {
      const synced = await dispatchToMultiStepWorkflow({
        projectId,
        text: prompt,
        references: references.filter((ref) => ref.kind === 'upload'),
        skillChoice: resolveSubmitSkillChoice(projectId, effectiveSid),
        selection: submissionEngine,
        ...(effectiveSid ? { sessionId: effectiveSid } : {}),
      })
      if (synced.bindingSyncFailed) console.warn('[Workbench] 技能工作流绑定未能同步，按创作请求里的技能继续提交。')
    } catch {
      /* 同步只是附带动作：任何失败都不改变这次提交的去向 */
    }
  }

  const annotation = sessionDraft.draft.targetSnapshot?.annotation
  const notes = sessionDraft.draft.targetSnapshot?.sourceNotes
  if (!skipTargetValidation && notes && plan.kind === 'modify' && !sourceTarget && notes.entries?.length !== 1) {
    const epoch = targetEpochRef?.current
    const sessionChanged = () => activeSessionRef && activeSessionRef.current !== (boundSessionId || currentSession?.id || null)
    const checkCurrent = () => {
      if (sessionChanged() || epoch !== targetEpochRef?.current) throw new Error('画面目标已变化，请确认后再发送。')
    }
    try {
      const entries = notes.entries
      const parsed = parseTimelineNoteText(prompt, entries?.length)
      if (!parsed) throw new Error(NOTE_FORMAT_ERROR)
      const { sourceHash, baseVersion } = entries[0]
      if (new Set(entries.map(item => item.src)).size !== entries.length ||
          entries.some(item => !item.src || !item.fileHash || item.projectId !== projectId ||
            item.sourceHash !== sourceHash || item.baseVersion !== baseVersion)) {
        throw new Error('元素重复或不属于同一工作稿，请重新点选。')
      }
      const state = await readWorktreeState(projectId)
      checkCurrent()
      if (!state.sourceTargetBatch) throw new Error('当前后端不支持多元素精确修改，请更新并重启后再发送。')
      if (state.projectId !== projectId || state.sourceHash !== sourceHash || state.version !== baseVersion) {
        throw new Error('批注后工作稿已变化，请重新点选元素。')
      }
      // 每次解析会启动源码检查，逐项执行以限制并发。整个列表通过后才创建一条消息。
      const sourceTargets: SourceNote[] = []
      for (const [i, saved] of entries.entries()) {
        const resolved = await resolveSourceTarget(projectId, saved.src, saved.fileHash)
        checkCurrent()
        const target = resolved.target
        if (!matchesAnnotationSource(saved, resolved) || saved.src !== `${target.file}:${target.line}:${target.column}`) {
          throw new Error(`第 ${i + 1} 处元素已变化，请重新点选。`)
        }
        sourceTargets.push({ instruction: parsed.instructions[i], target })
      }
      return submitRealModify(prompt, undefined, undefined, {
        projectId, baseVersion, sourceHash, sourceTargets, annotationLabel: `${entries.length} 处元素批注`,
      })
    } catch (error) {
      if (!sessionChanged()) setRealModifyError(error instanceof Error ? error.message : '无法确认批注目标，请重新点选。')
      return false
    }
  }
  if (!skipTargetValidation && annotation?.source && plan.kind === 'modify' && !sourceTarget) {
    const saved = annotation.source
    const epoch = targetEpochRef?.current
    const sessionChanged = () => activeSessionRef && activeSessionRef.current !== (boundSessionId || currentSession?.id || null)
    try {
      if (saved.projectId !== projectId) throw new Error('画面批注不属于当前工程，请重新点选。')
      const resolved = await resolveSourceTarget(projectId, saved.src, saved.fileHash)
      if (!matchesAnnotationSource(saved, resolved)) throw new Error('批注后工作稿已变化，请重新点选元素。')
      if (sessionChanged()) return false
      if (epoch !== targetEpochRef?.current) throw new Error('画面目标已变化，请确认后再发送。')
      const selected = { ...resolved, annotationLabel: saved.description }
      return submitRealModify(prompt, undefined, undefined, selected)
    } catch (error) {
      if (!sessionChanged()) setRealModifyError(error instanceof Error ? error.message : '无法确认批注目标，请重新点选。')
      return false
    }
  }

  if (sourceTarget) {
    if (sourceTarget.projectId !== projectId) { setRealModifyError('源码目标不属于当前项目，请重新选择'); return false }
    return submitRealModify(prompt, undefined, undefined, sourceTarget)
  }

  // 只读请求先绑定服务端会话，任何失败都不得降级到工程修改。
  if (plan.kind === 'ask') {
    let effectiveSid = boundSessionId || currentSession?.id || null
    let newSessionVersion: number | undefined
    setRealModifyError('')
    if (!effectiveSid || currentSession?.origin === 'local') {
      const result = await args.ensureBoundSession(prompt)
      if (!result.sessionId || result.error) {
        setRealModifyError(result.error || '会话未保存，未发起讨论。')
        return false
      }
      effectiveSid = result.sessionId
      const next = getSessionDraft(projectId, effectiveSid)
      if (!next.text && !next.targetSnapshot) {
        setSessionDraft(projectId, effectiveSid, { intentAction: 'query' })
        newSessionVersion = currentFieldVersions(projectId, effectiveSid).text
      }
    }
    if (!effectiveSid) {
      setRealModifyError('当前项目尚未绑定会话，未发起讨论。')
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
      let acceptedSettled = false
      let resolveAccepted!: (accepted: boolean) => void
      const acceptedPromise = new Promise<boolean>((resolve) => {
        resolveAccepted = resolve
      })
      const markAccepted = (accepted: boolean) => {
        if (acceptedSettled) return
        acceptedSettled = true
        resolveAccepted(accepted)
      }
      /* 等待 submitCreation 被后端受理并写入 creationTurnsStore 运行态后再解除提交锁，
         消除 ask 首句发出与进入运行态之间的空窗，防止连发第二句撞 409 project_busy。 */
      void submitCreation({
        projectId,
        intent: prompt.trim(),
        references: queryReferences,
        requestId,
        sessionId: effectiveSid,
        userMessageId: savedMsgId,
        outputMode: 'ask',
        selection: submissionEngine,
      }, (job) => {
        upsertCreationJob(projectId, job as CreationJobLike)
        markAccepted(true)
      })
        .then((outcome) => {
          markAccepted(true)
          refreshCreation(projectId)
          if ((activeSessionRef ? activeSessionRef.current : effectiveSid) === effectiveSid && threads) {
            void threads.loadMessages(effectiveSid, { force: true })
          }
          if (outcome.state === 'failed' && outcome.reply && (!activeSessionRef || activeSessionRef.current === effectiveSid)) {
            setRealModifyError(outcome.reply)
          }
        })
        .catch((err: unknown) => {
          markAccepted(false)
          if (!activeSessionRef || activeSessionRef.current === effectiveSid) {
            setRealModifyError(err instanceof Error ? err.message : '提问执行失败')
          }
        })
      return await acceptedPromise
    } catch (e) {
      if (newSessionVersion !== undefined && getSessionDraft(projectId, effectiveSid).intentAction === 'query') {
        restoreDraftTextIfUnedited(projectId, effectiveSid, prompt, newSessionVersion)
      }
      const msg = e instanceof Error ? e.message : String(e)
      const failure = `提问发送失败：${msg}`
      setRealModifyError(failure)
      // 写入失败时还没有对话回合，无法通过回合结果卡提示用户。
      args.setNotice(failure)
      return false
    }
  }

  /* 真实路径是默认。失败已由 submitRealModify 写好错误并保留输入；
     这里**不回退演示** —— 静默换成假执行会让用户以为改动生效了。 */
  // 1. 若处于继续调整保护模式且没有有效可执行局部目标，严格拦截！
  if (!skipTargetValidation && adjustPendingConfirm) {
    setRealModifyError('继续调整已清空上一轮目标。请在播放器中框选画面或选择时间段；若确需调整整片工程，请点击【确认整片修改】后再提交。')
    return false
  }

  /* R5 F3-2 + #07 单一目标源：胶囊只显示目标快照，所以提交也只认快照 —— 没有快照就是整片；
     但如果草稿里明确存在局部目标快照，却找不到对应可执行引用，必须明确拦下提示重新选择，
     绝不悄悄降级为整片 submitRealModify(prompt)！ */
  const localSnapshot = !skipTargetValidation && isLocalTargetSnapshot(sessionDraft.draft.targetSnapshot)
  const evaluation: ExecutableLocalTargetResult = !skipTargetValidation && sessionDraft.draft.targetSnapshot ? targetEvaluation : { status: 'none' }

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
    /* 提交前再核一次能力与会话归属（#06）：界面状态可能因服务变化或切会话而滞后，真正发请求时必须以当下为准。
       sessionId 为 null 表示截帧时项目还没建会话，不算「来自其他会话」，放行重试。 */
    const activeSid = boundSessionId || currentSession?.id || null
    const capturedSid = capturedPreview.current?.sessionId
    if (
      capturedPreview.current &&
      capturedPreview.current.id === evaluation.target.id &&
      capturedSid != null &&
      capturedSid !== activeSid
    ) {
      setRealModifyError('当前引用的画面帧来自其他会话，请在当前会话重新引用画面后再提交。')
      return false
    }
    if (
      targetEpochRef &&
      capturedPreview.current &&
      capturedPreview.current.id === evaluation.target.id &&
      typeof capturedPreview.current.targetEpoch === 'number' &&
      capturedPreview.current.targetEpoch !== targetEpochRef.current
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
    if (evaluation.annotationBase) scopeHint.annotationBase = evaluation.annotationBase
    return submitRealModify(prompt, undefined, evaluation.image, undefined, scopeHint)
  }
  if (evaluation.status === 'valid_annotations') {
    if (evaluation.frames.length && !aiModifyTargetCapability.allowed) {
      setRealModifyError(aiModifyTargetCapability.reason || '当前无法提交画面批注')
      return false
    }
    if (!evaluation.live && evaluation.frames.length < evaluation.scopes.length && !spanModifyCapability.allowed) {
      setRealModifyError(spanModifyCapability.reason || '当前无法提交轨道批注')
      return false
    }
    const parsed = parseTimelineNoteText(prompt, evaluation.scopes.length)
    if (!parsed) { setRealModifyError(NOTE_FORMAT_ERROR); return false }
    const items = evaluation.scopes.map((scope, i) => ({ scope, instruction: parsed.instructions[i] }))
    let image: string | undefined
    if (evaluation.frames.length) {
      const epoch = targetEpochRef?.current
      const sessionChanged = () => activeSessionRef && activeSessionRef.current !== (boundSessionId || currentSession?.id || null)
      try {
        image = await buildAnnotationSheet(evaluation.frames)
        if (sessionChanged()) return false
        if (epoch !== targetEpochRef?.current) throw new Error('生成参考图期间修改目标已变化，请确认后再发送。')
      } catch (error) {
        if (!sessionChanged()) setRealModifyError(error instanceof Error ? error.message : '无法生成批注参考图，请重新选择。')
        return false
      }
    }
    return submitRealModify(prompt, {
      live: evaluation.live, sourceHash: evaluation.sourceHash,
      scope: { kind: 'annotations', baseVersion: items[0].scope.baseVersion, items },
    }, image)
  }
  if (evaluation.status === 'valid_span') {
    if ((!evaluation.selection || evaluation.selection.clip?.origin === 'film') && !spanModifyCapability.allowed) {
      setRealModifyError(spanModifyCapability.reason || '当前无法提交时间段修改')
      return false
    }
    // 时间段范围已通过结构化 scope 传给后端，直接原样传用户意图，不再硬拼模板前缀
    return evaluation.selection ? submitTimeSpan(evaluation.span, prompt, evaluation.selection) : submitTimeSpan(evaluation.span, prompt)
  }

  if (mentionedBotId && options?.mentionedClip && !localSnapshot) {
    const { span, ...selection } = options.mentionedClip
    return submitTimeSpan(span, prompt, selection)
  }

  /* 4. 提交整片修改（技能工作流绑定已在进入分支前同步过了） */
  return submitRealModify(prompt)
}

/**
 * 工作台意见的发送：按草稿判定去向，提问走会话回复流，修改按目标分到画面、时间段或整片修改；
 * 另含确认整片修改、任务结束后自动启动排队意见、停止任务时按住队列。
 */
export function useWorkbenchSubmit(args: UseWorkbenchSubmitArgs) {
  const { boundSessionId, capturedPreview: capturedPreviewRef, currentProjectRef, currentSession, holdQueue, isLiveTask, onTargetEpochBump, pendingSubmits, range, sessionDraft, setConstraints, setHoldQueue, setLoopSpan, setNotice, setPendingSubmits, setPreviewLocation, setRealModifyError, setReferences, setScope, tasks } = args
  const activeSessionRef = useRef<string | null>(boundSessionId || currentSession?.id || null)
  useLayoutEffect(() => {
    activeSessionRef.current = boundSessionId || currentSession?.id || null
    return () => { activeSessionRef.current = null }
  }, [boundSessionId, currentSession?.id])
  const submit = (
    prompt: string,
    sourceTarget?: SourceTargetContext | WorkbenchSubmitOptions,
    options?: WorkbenchSubmitOptions,
  ): Promise<boolean> =>
    executeWorkbenchSubmit({ ...args, activeSessionRef }, prompt, sourceTarget, options)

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
  /* 提交在途（请求已发出、创作任务可能还没进快照）：自动续发与手动「现在开始」共用同一把锁 */
  const submitting = useRef(false)
  /* 一次真实提交收尾后再推进一次：任务从快照里消失可能早于 submit 返回 */
  const [resumeTick, setResumeTick] = useState(0)
  const dispatchQueued = (head: PendingSubmit) => {
    lastStarted.current = head.key
    setPendingSubmits((old) => old.filter((p) => p.key !== head.key))
    submitting.current = true
    /* 排队意见按原话走真实创作提交；若提交被拦截或失败，回填队头并暂停队列，不连环清空。 */
    void submit(head.prompt)
      .catch(() => false)
      .then((ok) => {
        if (!ok) {
          lastStarted.current = null
          setPendingSubmits((old) => (old.some((p) => p.key === head.key) ? old : [head, ...old]))
          setHoldQueue(true)
          return
        }
        setResumeTick((n) => n + 1)
      })
      .finally(() => { submitting.current = false })
  }
  const startNext = useEffectEvent(() => {
    if (submitting.current || isLiveTask(tasks.active?.task)) return
    const head = pendingSubmits.find((p) => p.status === 'waiting')
    if (!head || lastStarted.current === head.key) return
    dispatchQueued(head)
  })
  const startQueued = (key: string) => {
    if (submitting.current || isLiveTask(tasks.active?.task)) return
    const item = pendingSubmits.find((p) => p.key === key && p.status === 'waiting')
    if (!item) return
    setHoldQueue(false)
    dispatchQueued(item)
  }
  /* 后端创作任务的开始 / 结束会让 queueBusy 变化，驱动下一条启动 */
  const queueBusy = isLiveTask(tasks.active?.task)
  useEffect(() => {
    if (!holdQueue && !queueBusy) startNext()
  }, [tasks.active?.task.status, holdQueue, queueBusy, resumeTick])
  /* 右栏（对话流 / 任务记录）里点停止：中止任务，并按住排队 —— 别在用户刚叫停时
     就把排队的下一条悄悄启动。底部托盘的停止走同一处理。 */
  const cancelTaskAndHold = (taskId: string) => {
    tasks.cancel(taskId)
    setHoldQueue(true)
  }
  return { cancelTaskAndHold, handleConfirmWholeProject, startQueued, submit }
}
