import type { ProjectBotTask } from '@/features/bots/model/projectTasks'
import { verifyDelegation } from '@/features/bots/model/crewDelegation'
import { projectPath } from '@/features/bots/services/projectTasks'
import { readWorktreeState } from './worktreeClient'
import { correctionRecordKey, noteTargetedCorrection } from './correctionRecordGuard'
import { studioHttpApi } from '@/api'
import { formatSelectionRange } from '@/shared/lib/time'
import type { ChatMessage as ContractMessage } from '@/api/contracts'
import { libraryReferences, creationIntent } from '@/features/creation/services/creationResources'
import { submitCreation } from '@/features/creation/services/creationClient'
import { announceRendered, creationSnapshot, refreshCreation, upsertCreationJob } from '@/features/chat/services/creationTurnsStore'
import type { CreationJobLike } from '@/features/chat/model/creationTurn'
import type { ChatMessageRender } from '@/api/types/chat'
import type { ChatMessage as ChatItem } from '@/features/chat/hooks/useChat'
import { recordRoundOutcome } from '@/features/chat/model/roundOutcomes'
import { invalidateBackfill } from '@/features/chat/services/roundOutcomeBackfill'
import type { UseRealModifyArgs, RealModifyInput } from '@/features/workbench/hooks/submit/useRealModify'
import { buildCreationScope, clipTargetLabel, scopeDiffers, SCOPE_MISMATCH_NOTE } from './workbenchTargetEvaluator'
import { withCorrectionClientRequestId, type CreationScope } from '@/api/workflowContext'
import { getSkillChoice, moveSkillChoice, skillRequestField, workbenchProjectSkillKey, type SkillChoice } from '@/features/skills/model/skillChoice'
import { previewReferencesBrief } from '@/features/workbench/model/referenceBrief'
import { getLockedTracks, lockedTracksConstraint } from '@/features/workbench/model/lockedTracks'
import { findStoredReply } from '@/features/chat/services/sendSupport'
import { consumeSessionUploads, filterReferencesForSession } from '@/features/workbench/hooks/review/useReviewContext'
import { isSyntheticReferenceSegment } from '@/features/workbench/model/draftReferences'

const FULL_CORRECTION_STORAGE_PREFIX = 'fm-full-correction-recorded:'
const recordedFullCorrections = new Map<string, Set<string>>()
const inFlightFullCorrections = new Map<string, Promise<void>>()

/** 为同一次全片修改尝试派生稳定的 clientRequestId（重试复用同一 idempotencyKey，新轮次生成新值）。 */
export function fullFilmCorrectionClientRequestId(idempotencyKey: string): string {
  return `corr:${idempotencyKey}`
}

/**
 * 工作台与对话共用同一会话的技能选择。会话里还没显式选过、而工作台项目级选过时，
 * 把项目级选择迁到会话 —— 之后会话里的对话区、回复标注与创作请求说的就是同一个技能。
 */
export function migrateWorkbenchSkillChoice(projectId: string, sessionId: string): SkillChoice {
  const projectKey = workbenchProjectSkillKey(projectId)
  if (getSkillChoice(sessionId) === 'inherit' && projectKey && getSkillChoice(projectKey) !== 'inherit') {
    moveSkillChoice(projectKey, sessionId)
  }
  return getSkillChoice(sessionId)
}

/**
 * 工作台提交该带的技能选择：有会话按会话（会话没选过而项目级选过则先迁过去）；
 * 没有会话时退回工作台项目级选择；都没有就是「沿用」。
 */
export function resolveSubmitSkillChoice(projectId: string, effectiveSid: string | null | undefined): SkillChoice {
  return effectiveSid ? migrateWorkbenchSkillChoice(projectId, effectiveSid) : getSkillChoice(workbenchProjectSkillKey(projectId))
}

function readRecordedCorrectionSet(projectId: string): Set<string> {
  const mem = recordedFullCorrections.get(projectId)
  try {
    const raw = sessionStorage.getItem(`${FULL_CORRECTION_STORAGE_PREFIX}${projectId}`)
    if (!raw) return mem ? new Set(mem) : new Set()
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) {
      const merged = new Set<string>(parsed.filter((item): item is string => typeof item === 'string'))
      if (mem) mem.forEach((id) => merged.add(id))
      return merged
    }
  } catch { /* 存储不可用时退回内存 */ }
  return mem ? new Set(mem) : new Set()
}

export function hasRecordedFullFilmCorrection(projectId: string, clientRequestId: string): boolean {
  return readRecordedCorrectionSet(projectId).has(clientRequestId)
}

function markFullFilmCorrectionRecorded(projectId: string, clientRequestId: string): void {
  const next = readRecordedCorrectionSet(projectId)
  next.add(clientRequestId)
  const trimmed = [...next].slice(-50)
  recordedFullCorrections.set(projectId, new Set(trimmed))
  try {
    sessionStorage.setItem(`${FULL_CORRECTION_STORAGE_PREFIX}${projectId}`, JSON.stringify(trimmed))
  } catch { /* 内存已记录，本页内仍可去重 */ }
}

/**
 * 客户端去重的全片修改意见落盘（#14）：
 * - 同一发送尝试（同一 clientRequestId）已落盘后再次重试：直接跳过，避免重复追加 corrections.md 与 review；
 * - 同一发送尝试在途或上次响应丢失后重试：复用同一 clientRequestId 发往后端（body + Idempotency-Key + X-Client-Request-Id）；
 * - 显式发起的新轮次（哪怕意见文案完全一致）：生成新的 clientRequestId，正常写入。
 */
export async function recordFullFilmCorrectionOnce(args: {
  projectId: string
  correctionText: string
  clientRequestId: string
  recordRemote: () => Promise<unknown>
  recordLocal: () => void
}): Promise<{ skipped: boolean; clientRequestId: string }> {
  const { projectId, clientRequestId, recordRemote, recordLocal } = args
  if (hasRecordedFullFilmCorrection(projectId, clientRequestId)) {
    return { skipped: true, clientRequestId }
  }
  const flightKey = `${projectId}::${clientRequestId}`
  const existingFlight = inFlightFullCorrections.get(flightKey)
  if (existingFlight) {
    await existingFlight
    return { skipped: true, clientRequestId }
  }
  const task = (async () => {
    await withCorrectionClientRequestId(clientRequestId, recordRemote)
    markFullFilmCorrectionRecorded(projectId, clientRequestId)
    recordLocal()
  })()
  inFlightFullCorrections.set(flightKey, task)
  try {
    await task
    return { skipped: false, clientRequestId }
  } finally {
    if (inFlightFullCorrections.get(flightKey) === task) {
      inFlightFullCorrections.delete(flightKey)
    }
  }
}

/** 仅供回归测试清理全片修改去重状态。 */
export function clearFullFilmCorrectionStateForTest(projectId?: string): void {
  if (projectId) {
    recordedFullCorrections.delete(projectId)
    for (const key of [...inFlightFullCorrections.keys()]) {
      if (key.startsWith(`${projectId}::`)) inFlightFullCorrections.delete(key)
    }
    try { sessionStorage.removeItem(`${FULL_CORRECTION_STORAGE_PREFIX}${projectId}`) } catch {}
    return
  }
  recordedFullCorrections.clear()
  inFlightFullCorrections.clear()
}

/** 修改前读到的工程上下文与当前场景（由主流程统一读取一次）。 */
export interface FilmCorrectionBase {
  context: Awaited<ReturnType<ReturnType<typeof studioHttpApi>['workflowContext']['state']>>
  baseline: Awaited<ReturnType<UseRealModifyArgs['tasks']['currentScene']>>
  /** 写进 corrections.md 的修改说明（带时间段时已标出是哪一段） */
  correctionText: string
}

/**
 * Remotion 工程的修改路径：意见写进 corrections.md，由 agent 改工程源码，再渲染出新的版本。
 *
 * <p>从 submitRealModify 原样拆出：每条分支都会返回，异常在这里就地处理。</p>
 */
export async function submitFilmCorrection(args: UseRealModifyArgs, input: RealModifyInput & FilmCorrectionBase): Promise<boolean> {
  const { mentionedBotId, prompt, selection, target, span } = input
  if (!mentionedBotId) return runFilmCorrection(args, input)
  const scope = [selection?.clip && clipTargetLabel(selection.clip.trackName, selection.clip.clipName),
    span && formatSelectionRange(span.start, span.end), target?.annotationLabel].filter(Boolean).join(' · ')
  // 点名先审批，再重新核对工作稿、锁定轨道与会话。审批被拒时不创建会话，不写消息。
  if (!args.delegateMention) throw new Error('无法核对专员授权，未派出任务。')
  return args.delegateMention(mentionedBotId, scope || (input.previewImage ? '画面批注' : '当前工作稿'), prompt, async text => {
    let failure = ''
    const ok = await runFilmCorrection({ ...args, setRealModifyError: message => {
      if (typeof message === 'string') failure = message
      args.setRealModifyError(message)
    } }, input, text)
    if (!ok) throw new Error(failure || '未派出任务，请核对工作台提示。')
    return true
  }, selection?.clip?.trackId ?? input.batch?.scope.items?.[0]?.scope.clip?.trackId, args.submissionEngine?.permissionMode)
}

async function runFilmCorrection(
  { onDraftEdited, buildRequest, capturedPreview, chat, constraints, correctionAttempt, ensureBoundSession, pendingSubmissionRef, projectId, rereadRuns, review, sceneVersions, setAgentReply, setAwaitingActive, setComparison, setCurrentSceneState, setExecutionPhase, setNotice, setPendingPlayback, setRealModifyError, setSelectedVisual, setUnsavedReplies, setUsedResources, submissionEngine, tasks, threads, updatePendingSubmission }: UseRealModifyArgs,
  { prompt, mentionedBotId, span, previewImage, target, selection, batch, scopeHint, context, baseline, correctionText }: RealModifyInput & FilmCorrectionBase,
  mentionText?: string,
): Promise<boolean> {
  try {
    /* R5 F3-4：工作台的所有修改（整片 / 时间段 / 框选 / 引用帧 / 元素）一律先进工作稿：
       outputMode:'draft' + baseVersion + sourceHash。不再直接出片，也就不会把未出片的改动一起打包。 */
    const draftOnly = true
    const state = !target ? await readWorktreeState(projectId) : null
    if (mentionedBotId && state && state.projectId !== projectId) throw new Error('工作稿不属于当前项目，请重新选择。')
    const draftBaseline = target ? { projectId: target.projectId, baseVersion: target.baseVersion, sourceHash: target.sourceHash } : (state ? { projectId, baseVersion: state.version, sourceHash: state.sourceHash } : null)
    if (!draftBaseline) throw new Error('无法读取工作稿状态，未提交修改')
    if (draftBaseline.projectId !== projectId) throw new Error('源码目标不属于当前项目')
    /* 结构化范围（契约 §12.2）：时间段直接由 span 组装；画面目标由 scopeHint 组装。缺字段就拦下，不发残缺范围。 */
    if (selection && (!span || !state || selection.sourceHash !== state.sourceHash || selection.version !== state.version
        || (selection.clip?.origin === 'film' && state.dirty !== false))) {
      throw new Error('工作稿已变化，请在实时预览中重新选择片段或时间范围。')
    }
    const regionBase = scopeHint?.annotationBase
    if (regionBase && (!state || state.version !== regionBase.version || state.sourceHash !== regionBase.sourceHash
        || (!regionBase.live && state.dirty !== false))) {
      throw new Error('工作稿已变化，请重新框选画面区域。')
    }
    if (batch && (!state || state.version !== batch.scope.baseVersion || state.sourceHash !== batch.sourceHash
        || (!batch.live && state.dirty !== false))) {
      throw new Error('工作稿已变化，未提交任何批注。请重新选择。')
    }
    let scope: CreationScope | undefined = batch?.scope
    if (span || scopeHint) {
      const built = buildCreationScope(selection?.clip
        ? { kind: 'trackClip', clip: selection.clip, baseVersion: draftBaseline.baseVersion, span }
        : span
        ? { kind: 'timeRange', baseVersion: draftBaseline.baseVersion, span, liveDurationMs: selection?.liveDurationMs }
        : { ...scopeHint!, baseVersion: draftBaseline.baseVersion })
      if (!built.ok) { setRealModifyError(built.reason); return false }
      scope = built.scope
    }
    if (mentionedBotId && (scope?.items?.length ?? 0) > 1) throw new Error('请逐个选中轨道或片段委托成员')
    if (mentionedBotId && (!threads || prompt.length > 8000)) throw new Error(!threads ? '请先连接项目会话' : '成员委托请控制在 8000 字以内')
    const lockedTracks = getLockedTracks(projectId)
    const targetTrackId = selection?.clip?.trackId ?? scope?.clip?.trackId ?? scope?.items?.[0]?.scope?.clip?.trackId
    if (targetTrackId) {
      const hitLocked = lockedTracks.find((item) => item.id === targetTrackId)
      if (hitLocked) {
        setRealModifyError(`轨道「${hitLocked.name}」已锁定，请先在时间线解锁后再修改。`)
        return false
      }
    }
    const lockGuard = lockedTracksConstraint(lockedTracks)
    const delegatedText = mentionedBotId && lockGuard ? `${mentionText}\n\n${lockGuard}` : mentionText
    if (mentionedBotId && (!delegatedText || delegatedText.length > 8000)) throw new Error('委托和轨道保护要求合计不能超过 8000 字。')
    // 确保有绑定的服务端会话，若无则自动为当前项目创建；失败则明确报错阻断
    const sessionResult = await ensureBoundSession(prompt)
    if (sessionResult.error || !sessionResult.sessionId) {
      setRealModifyError(`会话未保存：${sessionResult.error || '未能创建项目会话'}。输入已保留，未提交创作修改。`)
      return false
    }
    const effectiveSid = sessionResult.sessionId
    /* 「定点」指有局部目标（时间段 / 画面 / 元素），不等于草稿模式：整片修改仍照常写进 corrections.md。 */
    const targetedCorrection = Boolean(span || previewImage || target || batch)
    /* R5 F4-3：消息正文只存用户原话。范围由结构化 scope（契约 §12.2）与引用标签表达，
       原先在正文末尾再拼「（00:01.039–00:02.113）」，气泡里就和上方「引用：时间段修改（…）」重复。 */
    const userPromptText = prompt

    /* 提前构建请求引用，确保服务端持久化明确的创作目标引用与 workflow_modify 类型标记，
       彻底防止切回对话区时被误判为未回复的普通聊天而自动二次起流；
       #05：按 (projectId, effectiveSid) 二次过滤上传引用，确保其他会话的未发送附件永不混入。 */
    const request = buildRequest(prompt, 'modify', constraints)
    /* 旧草稿里的参考片没有真实切片段 id，只有按起止秒数拼出的位置（ref:视频:起-止）：
       后端与 agent 都认不出这种片段，带上去只会让 agent 凭空猜素材。这里一律不发，
       界面在同步引用时已提示用户到资源库重新选段。 */
    const scopedRequestReferences = filterReferencesForSession(request.references ?? [], projectId, effectiveSid)
      .filter((ref) => !(ref.kind === 'reference' && isSyntheticReferenceSegment(ref.segmentId)))
    const sentUploadIds = scopedRequestReferences.filter((ref) => ref.kind === 'upload').map((ref) => ref.id)
    const targetLabel = batch
      ? `${batch.scope.items?.length} 处${previewImage ? '' : '轨道'}批注`
      : selection?.clip && span
        ? `${clipTargetLabel(selection.clip.trackName, selection.clip.clipName)}（${formatSelectionRange(span.start, span.end)}）`
        : span
          ? `时间段修改（${formatSelectionRange(span.start, span.end)}）`
          : target?.annotationLabel ?? (previewImage ? scopedRequestReferences.find(ref => ref.role === 'target')?.label : null) ?? ''
    const targetRef: NonNullable<ContractMessage['references']>[number] = {
      id: `ref-target-${projectId}`,
      role: 'target',
      kind: 'project',
      projectId,
      /* 工作台统一读数 m:ss.s（R5 F4-2）；精确毫秒在结构化 scope.timeRange 里；无具体局部目标时留空字符串（气泡侧隐藏） */
      label: targetLabel,
      action: 'workflow_modify',
    }
    const creationReferences: NonNullable<ContractMessage['references']> = [targetRef,...libraryReferences(scopedRequestReferences)] as NonNullable<ContractMessage['references']>

    // 核心点 1 & 2：真实持久化写入服务端会话，解耦幂等键与任务状态，重试时复用已落库消息
    // 幂等键会暂存到本地，只保留位置与指纹，避免把 JSX 存入草稿。
    const targetKey = (target?.sourceTargets?.map(note => note.target) ?? (target?.target ? [target.target] : []))
      .map(({ file, line, column, fileHash }) => [file, line, column, fileHash])
    const promptKey = JSON.stringify([effectiveSid,projectId,userPromptText,scopedRequestReferences,request.constraints,previewImage,baseline.scene?.version,submissionEngine,draftOnly,draftBaseline,targetKey,scope,...(mentionedBotId ? [mentionedBotId, delegatedText] : [])])
    const isRetrySamePrompt = pendingSubmissionRef.current?.promptKey === promptKey
    let userMessageId = isRetrySamePrompt && pendingSubmissionRef.current?.userMessageId ? pendingSubmissionRef.current.userMessageId : null
    const idempotencyKey = isRetrySamePrompt && pendingSubmissionRef.current?.idempotencyKey ? pendingSubmissionRef.current.idempotencyKey : crypto.randomUUID()
    const correctionClientRequestId = fullFilmCorrectionClientRequestId(idempotencyKey)

    if (!userMessageId) {
      const nextPending = {
        promptKey,
        idempotencyKey,
        sessionId: effectiveSid,
        createdAt: Date.now(),
      }
      updatePendingSubmission(nextPending)

      if (threads) {
        try {
          const savedMsg = await threads.sendMessage(effectiveSid, userPromptText, {
            idempotencyKey,
            references: creationReferences,
          })
          userMessageId = savedMsg.id
          updatePendingSubmission({ ...nextPending, userMessageId })
        } catch (sendErr: unknown) {
          const msg = sendErr instanceof Error ? sendErr.message : String(sendErr)
          setRealModifyError(`会话消息未能写入服务端：${msg}。输入内容已保留，未提交创作修改。`)
          return false
        }
      } else {
        userMessageId = `m-wb-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
        updatePendingSubmission({ ...nextPending, userMessageId })
      }

      // 单一稳定 ID 写入前端 chat，消除多处各造 ID 导致的重复显示
      chat.appendMessage({
        id: userMessageId,
        role: 'user',
        text: userPromptText,
        projectId,
        sessionId: effectiveSid,
        references: creationReferences,
        at: Date.now(),
      })
    }

    // 显式 @ 走同一派单器，保留回合归属与已核验选区。避免再启动一次主创、写入整片修改意见。
    if (mentionedBotId) {
      const selected = scope?.items?.[0]?.scope ?? scope
      const result = await studioHttpApi().http.post<ProjectBotTask>(projectPath(projectId), {
        key: idempotencyKey, botId: mentionedBotId, mentionedBotId, sessionId: effectiveSid, userMessageId, text: delegatedText,
        harness: submissionEngine?.harness, model: submissionEngine?.model, reasoningEffort: submissionEngine?.reasoningEffort,
        trackId: selected?.clip?.trackId,
        selection: { sourceHash: draftBaseline.sourceHash, clipId: selected?.clip?.clipId, timeRange: selected?.timeRange,
          atSeconds: selected?.atMs == null ? undefined : selected.atMs / 1000,
          advisory: target || previewImage ? true : undefined },
      })
      verifyDelegation(result, projectId, { botId: mentionedBotId, trackId: mentionedBotId === 'environment' ? undefined : selected?.clip?.trackId })
      if (result.sessionId !== effectiveSid || result.userMessageId !== userMessageId)
        throw new Error('未收到对应成员的委托回执，请在顶栏核对后重试')
      updatePendingSubmission(null)
      setNotice('已委托' + (result.botName || '成员') + '，可在本轮消息和顶栏查看进度。')
      return true
    }

    /* 先落盘再让 agent 改：意见写进 corrections.md 是持久依据，
       agent 下一轮（甚至换个会话）都能读到。只发对话不落盘，
       刷新一次就没了，而用户以为已经提了。
       #14：全片修改按每次发送尝试生成稳定 clientRequestId 并在客户端去重，
       同一尝试失败/响应丢失后的重试不重复追加，而显式新轮次仍正常写入。 */
    if (context.initialized && !targetedCorrection) {
      await recordFullFilmCorrectionOnce({
        projectId,
        correctionText,
        clientRequestId: correctionClientRequestId,
        recordRemote: () => studioHttpApi().workflowContext.recordCorrection(projectId, correctionText),
        recordLocal: () => review.addCorrection(correctionText),
      })
    } else if (!context.initialized) {
      await studioHttpApi().workflowContext.init(projectId, review.brief.original || prompt)
      if (!targetedCorrection && review.brief.original && review.brief.original !== prompt) {
        await recordFullFilmCorrectionOnce({
          projectId,
          correctionText,
          clientRequestId: correctionClientRequestId,
          recordRemote: () => studioHttpApi().workflowContext.recordCorrection(projectId, correctionText),
          recordLocal: () => review.addCorrection(correctionText),
        })
      }
    }
    if (targetedCorrection) setNotice('正在核对修改目标…')

    /* 只传三库资源：project/scene/frame 这些由原有链路处理，
       agent 侧只认「用户明确交给它的素材/参考片/特效」。
       R5 F4-3：时间段不再以文字追加到意图末尾 —— 后端把结构化 scope 写进 Agent 提示（契约 §12.2），
       两份说法并存反而可能对不上；落盘所需的定位说明只放在 correction 字段。 */
    /* N-FE-B（RC4/RC5）：画面引用（选帧 / 选段）不再原样 JSON 化进意图 —— 实时画面引用 id 带帧号
       （preview:scene:2:live:20067），Agent 曾把它读成目标时长。改成白话「用户指着第 N 秒这一帧」，
       并写明「不是目标时长」；精确毫秒在结构化 scope 里。其余定位引用照旧。 */
    const allRefs = scopedRequestReferences
    const referenceBrief = previewReferencesBrief(selection || target || batch ? allRefs.filter(ref => ref.role !== 'target') : allRefs)
    const baseIntent = [
      creationIntent(prompt, allRefs.filter((ref) => ref.kind !== 'preview'), constraints, review.keepNotes),
      lockGuard,
      target?.sourceTargets ? '按编号逐项调整已选元素，保留其他代码。' :
      target?.annotationLabel ? '画面批注目标「' + target.annotationLabel + '」。只调整该处，保留其他实例。' : referenceBrief,
    ].filter(Boolean).join('\n\n')
    const intent = !batch && !span && previewImage
      ? `${baseIntent}\n\n随本次请求附带的是用户选择时的完整画面；如目标包含 bbox，请按归一化坐标定位该区域，无法识别时先询问。`
      : baseIntent
    const attemptKey = JSON.stringify([projectId, baseline.scene?.version, intent, capturedPreview.current?.id, scopedRequestReferences, constraints, submissionEngine,draftBaseline,targetKey,scope])
    // 断线时保留原请求以接回任务。列表确认该请求已失败或中断后，重试须换任务 ID，
    // 否则服务端幂等命中旧终态，用户点一次“重试”只会再次看到同一条错误。
    const pendingTask = isRetrySamePrompt ? pendingSubmissionRef.current?.taskId : undefined
    const previousId = targetedCorrection
      ? (correctionAttempt.current?.key === attemptKey ? correctionAttempt.current.id : undefined)
      : pendingTask ?? userMessageId
    const retryFinished = previousId && creationSnapshot(projectId).jobs.some(job =>
      job.requestId === previousId && job.sessionId === effectiveSid && job.userMessageId === userMessageId
      && ['failed', 'interrupted', 'cancelled'].includes(job.state))
    if (targetedCorrection && (!previousId || retryFinished)) {
      correctionAttempt.current = { key: attemptKey, id: crypto.randomUUID() }
      try { sessionStorage.setItem(`fm-correction-attempt:${projectId}`, JSON.stringify(correctionAttempt.current)) } catch { /* 保留本页的重试标识 */ }
    }
    const currentTaskId = targetedCorrection ? correctionAttempt.current?.id : retryFinished ? crypto.randomUUID() : previousId
    updatePendingSubmission({
      promptKey,
      idempotencyKey,
      sessionId: effectiveSid,
      userMessageId,
      taskId: currentTaskId,
      createdAt: Date.now(),
    })
    setExecutionPhase('analyzing')
    /* 工作台项目级选了技能而会话里还没选过：先迁到会话，下面的请求字段与会话里的显示才一致 */
    migrateWorkbenchSkillChoice(projectId, effectiveSid)
    let lastJobState = ''
    let result
    try {
      result = await submitCreation({
        projectId, intent, references:libraryReferences(scopedRequestReferences), previewImage,
        baseVersion:draftBaseline?.baseVersion ?? (targetedCorrection ? baseline.scene?.version : undefined),
        correction:targetedCorrection ? correctionText : undefined,
        requestId:currentTaskId!, sessionId:effectiveSid, userMessageId,
        selection:submissionEngine,
        ...(draftOnly ? { botDispatch: true } : {}),
        ...(draftOnly ? { outputMode: 'draft' as const } : {}),
        ...(draftBaseline ? { sourceHash:draftBaseline.sourceHash } : {}),
        ...(target?.sourceTargets ? { sourceTargets:target.sourceTargets } : target ? { target:target.target } : {}),
        ...(scope ? { scope } : {}),
        /* 工作台与对话共用同一会话的技能选择；自动不带字段（后端沿用项目已选用的技能）。 */
        ...skillRequestField(getSkillChoice(effectiveSid)),
      }, (job) => {
        lastJobState = job.state
        upsertCreationJob(projectId, job as CreationJobLike)
        setExecutionPhase(job.phase)
      })
    } finally {
      setExecutionPhase('')
      refreshCreation(projectId)
    }
    if (targetedCorrection) {
      correctionAttempt.current = null
      try { sessionStorage.removeItem(`fm-correction-attempt:${projectId}`) } catch { /* 存储不可用时无需清理 */ }
      /* 失败也记一次，让用户看得到这条意见提过；但同一请求失败后重发（新 requestId）
         不再重复追加，否则审阅文档里会出现两条一样的补充并随 creativeBrief 进入后续提交。 */
      noteTargetedCorrection(projectId, correctionRecordKey(baseline.scene?.version, correctionText), result.state === 'failed', () => review.addCorrection(correctionText))
    }
    if (lastJobState === 'cancelled') {
      /* 用户主动停止这一轮：属于中性停止，不报红错，不把已发出的原话回填进草稿；拉回已落盘的过程与回复。 */
      setAwaitingActive(false)
      setRealModifyError('')
      setNotice('已停止这一轮制作，已输出的内容已保留。')
      updatePendingSubmission(null)
      if (threads) void threads.loadMessages(effectiveSid, { force: true })
      rereadRuns()
      return true
    }
    if (result.state === 'failed') {
      setAwaitingActive(false)
      const errorMsg = result.reply || '创作任务执行失败，工程代码未产生新版本。'
      setRealModifyError(errorMsg)
      setNotice(`创作未成功：${errorMsg}`)
      updatePendingSubmission(null)
      return false
    }

    if (result.state === 'rendered' && currentTaskId) {
      announceRendered(projectId, currentTaskId, result.version)
    }

    const liveRender: ChatMessageRender | undefined = (
      result.state === 'rendered' && result.artifactPath
    ) || result.state === 'edited' || result.skill || result.sketches?.length
      ? {
          state: result.state === 'rendered' && result.artifactPath ? 'rendered' : result.state === 'edited' ? 'edited' : 'asked',
          ...(result.state === 'rendered' && result.artifactPath ? { version: result.version ?? undefined, artifactPath: result.artifactPath } : {}),
          ...(result.skill ? { skill: result.skill } : {}),
          ...(result.sketches?.length ? { sketches: result.sketches, requestId: currentTaskId ?? undefined } : {}),
        }
      : undefined

    setAgentReply(result.reply)
    if (result.reply) {
      // 单一写作者：后端创作完成时已原子落库助手回复（含完整思考段与工具调用轨迹），
      // 前端优先读取服务端权威消息并展示，不再无条件 POST role:'assistant' 抢写或塞 localStorage 补丁。
      let serverAiId = result.assistantMessageId ?? `m-ai-${userMessageId}`
      let replyText = result.reply
      let executedTools: ChatItem['executedTools']
      let thinking: string | undefined
      let thinkingSegments: ChatItem['thinkingSegments']
      if (threads) {
        try {
          const stored = await findStoredReply(effectiveSid, userMessageId, result.reply, result.assistantMessageId)
          if (stored.kind === 'found') {
            serverAiId = stored.messageId
            replyText = stored.text
            executedTools = stored.toolCalls
            thinking = stored.reasoning
            thinkingSegments = stored.reasoningSegments
          } else if (result.assistantMessageId) {
            serverAiId = result.assistantMessageId
          } else {
            const savedAi = await threads.sendMessage(effectiveSid, result.reply, {
              role: 'assistant',
              taskId: userMessageId,
              idempotencyKey: `idem-reply-${userMessageId}`,
            })
            serverAiId = savedAi.id
          }
          setUnsavedReplies(prev => prev.filter(r => r.userMessageId !== userMessageId))
        } catch (aiSaveErr) {
          console.warn('[Workbench] 读取/兜底保存助手回复失败:', aiSaveErr)
          if (!result.assistantMessageId) {
            const item = {
              userMessageId: userMessageId ?? '',
              reply: result.reply,
              sessionId: effectiveSid,
              requestId: currentTaskId ?? '',
            }
            setUnsavedReplies(prev => [...prev.filter(r => r.userMessageId !== item.userMessageId), item])
          }
        }
      }
      const aiItem: ChatItem = {
        id: serverAiId,
        role: 'ai',
        text: replyText,
        projectId,
        sessionId: effectiveSid,
        ...(userMessageId ? { taskId: userMessageId } : {}),
        ...(executedTools?.length ? { executedTools } : {}),
        ...(thinking ? { thinking } : {}),
        ...(thinkingSegments?.length ? { thinkingSegments } : {}),
        ...(liveRender ? { render: liveRender } : {}),
        at: Date.now(),
      }
      chat.appendMessage(aiItem)
      threads?.appendExtraMessage(effectiveSid, aiItem)
    }
    setUsedResources(result.resources ?? [])
    /* F3-7：后端回显的实际范围与发送时不一致时，在结论旁如实提示（旧后端不回显则不判） */
    const scopeNote = scopeDiffers(scope, result.scope) ? `；${SCOPE_MISMATCH_NOTE}，请核对改动` : ''

    if (result.state === 'edited') {
      onDraftEdited?.()
      if (sentUploadIds.length > 0) consumeSessionUploads(projectId, effectiveSid, sentUploadIds)
      setAwaitingActive(false)
      setRealModifyError('')
      setNotice(`工作稿已修改，实时画面将自动更新；满意后点击出片${scopeNote}。`)
      invalidateBackfill(projectId, effectiveSid)
      updatePendingSubmission(null)
      rereadRuns()
      return true
    }

    /* agent 只提问、没有改动工程：没有产物也没有新版本。
       这时绝不能提示「已渲染出版本 vN」—— 旧工程本来就能渲，
       渲出来的还是上一版画面，用户会误以为改动生效了。
       界面上给出「等待补充信息」，并把 agent 的问题留在对话里，同时如实记入审阅记录。 */
    if (result.state === 'awaiting_info') {
      if (sentUploadIds.length > 0) consumeSessionUploads(projectId, effectiveSid, sentUploadIds)
      /* 按**轮次**记进共享 store：项目 + 会话 + 用户消息 id。
         拿不到 userMessageId 时不写（不猜），界面上就不显示。 */
      const recorded = recordRoundOutcome(projectId, effectiveSid, {
        reply: result.reply,
        ...(result.userMessageId ? { userMessageId: result.userMessageId } : {}),
        ...(result.requestId ? { requestId: result.requestId } : {}),
      })
      /* 本页产生了新轮次 → 回填缓存立刻失效（否则切走再回来不再拉取） */
      invalidateBackfill(projectId, effectiveSid)
      setAwaitingActive(recorded)
      rereadRuns()
      setRealModifyError('')
      setNotice('Agent 本轮没有改动工程，因此没有渲染新片。')
      updatePendingSubmission(null)
      return true
    }

    if (sentUploadIds.length > 0) consumeSessionUploads(projectId, effectiveSid, sentUploadIds)
    setAwaitingActive(false)
    if (span && result.version !== null) setPendingPlayback({ version: result.version, start: span.start })
    setSelectedVisual(null); setComparison(null)
    setNotice(result.version !== null
      ? `Agent 已完成修改，渲染出版本 v${result.version}${scopeNote}。`
      : `Agent 已返回渲染结果，正在更新版本列表${scopeNote}。`)
    /* 刷新版本与画面：让用户立刻看到新一版，并能与上一版对比。 */
    void sceneVersions.refresh(true)
    const probe = await tasks.currentScene(projectId)
    if (probe.scene) setCurrentSceneState(probe.scene)
    rereadRuns()
    setRealModifyError('')
    updatePendingSubmission(null)
    return true
  } catch (error) {
    /* 失败必须说清是「意见没记下」还是「agent 没改出来」——
       两者下一步完全不同。 */
    const message = error instanceof Error ? error.message : String(error)
    if (mentionedBotId) {
      setRealModifyError('成员委托未完成，输入已保留。' + message)
      return false
    }
    setRealModifyError(`Agent 修改未完成：${message}。意见可能已写入项目，重试前请先检查执行记录与项目状态。`)
    setNotice(`修改未完成：${message.slice(0, 120)}`)
    return false
  }
}
