import { useCrew } from '@/features/bots/components/crewContext'
import { isLocalTargetSnapshot } from '@/features/workbench/services/workbenchTargetEvaluator'
import { CrewMention } from '@/features/bots/components/CrewCards'
import { isRestoringDraftImages } from '@/features/chat/model/draft/draftImages'
import { canStartBrief, withExample } from '../model/briefFormat'
import { FrameShortcut, type FrameAction } from '@/features/workbench/components/rightpanel/FrameShortcut'
import { type CurrentFilm } from '@/features/workbench/components/rightpanel/MessageFilmstrip'
import { AnnotationItemsContext } from '../hooks/modify-target/useAnnotationItems'
import { useCallback, useContext, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { chatStreamManager } from '@/features/chat/services/chatStreamManager'
import { compactSession, fetchSessionContextUsage, steerCreationJob, type SessionContextUsageResult } from '@/features/creation/services/creationClient'
import { isApiError, userMessageForError } from '@/api/errors'
import { useCreationTurns } from '@/features/chat/hooks/thread/useCreationTurns'
import { outcomeFromStoredRender } from '@/features/chat/model/creationTurn'
import { ChecklistDrawer } from '@/features/chat/components/motion-blocks/Checklist'
import { Button } from '@/shared/ui/button'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
/* 下面几个子组件的引入顺序决定它们样式的注入顺序，与拆分前保持一致，不要调换。 */
import { RightPanelThread } from '@/features/workbench/components/rightpanel/RightPanelThread'
import { WorkbenchComposer } from './rightpanel/WorkbenchComposer'
import { ContextMeter, type Kind } from '@/features/chat/components/motion-blocks/ContextMeter'
import { SkillPicker } from '@/features/skills/components/SkillPicker'
import { getSkillChoice, moveSkillChoice, workbenchProjectSkillKey } from '@/features/skills/model/skillChoice'
import { composerPlaceholderFor, selectedComposeMode } from '@/features/chat/model/sendPlan'
import { ComposeContextBar } from '@/features/workbench/components/rightpanel/ComposeContextBar'
import { ReferenceChips } from '@/features/workbench/components/rightpanel/ReferenceChips'
import { HistoryVersionNotice } from '@/features/workbench/components/rightpanel/HistoryVersionNotice'
import { dismissToast, toast } from '@/shared/lib/toast'
import { type TaskRecord } from '@/features/creation/hooks/useAgentTasks'
import type { AgentReference, AgentTask, ModificationConstraints, TaskRequest } from '@/api/studioApi'
import { type StageVisual } from '@/features/workbench/model/stageVisual'
import { versionSeriesOf, type ProjectVersionInfo } from '@/features/workbench/model/versionIdentity'
import type { ChatState } from '@/features/chat/hooks/useChat'
import { useSessionDraft } from '@/features/chat/hooks/useDraftStore'
import type { ViewId } from '@/shared/navigation/views'
import type { Session } from '@/features/chat/hooks/useSessions'
import { type TimeSpan } from '@/features/workbench/model/timeRange'
import { type SideTab, quickActions } from '@/features/workbench/model/workbenchConsole'
import { useReplyStop } from '@/features/workbench/hooks/rightpanel/useReplyStop'
import { useComposerEngine } from '@/features/workbench/hooks/rightpanel/useComposerEngine'
import { ModelCapsule } from '@/features/harness/components/ModelCapsule'
import type { HarnessSelection } from '@/features/harness/hooks/useHarnessSelection'
import { isHarnessPlaceholder, isSameHarnessId, resolveHarnessBrand, formatEffortLabel } from '@/features/harness/model/harnesses'
import type { WorkbenchSubmitOptions } from '@/features/workbench/hooks/submit/useWorkbenchSubmit'
import { useWorkbenchUploads } from '@/features/workbench/hooks/rightpanel/useWorkbenchUploads'
import { HOME_AUTO_SEND_GATE } from '@/features/chat/model/homeAutoSend'
import {
  clearDraftForAutoSendIfUnedited,
  currentFieldVersions,
  draftKey,
  getSessionDraft,
  hasDraftTextChangedSince,
  markDraftSent,
  noteDraftInput,
  restoreDraftTextIfUnedited,
  setSessionDraft,
  takeRetryDraftText,
} from '@/features/chat/model/draft/draftStore'
import type { UploadReferenceScope } from '@/features/workbench/hooks/review/useReviewContext'
import {
  consumeSessionLibraryReferences,
  consumeSessionUploads,
  restoreSessionLibraryReferences,
} from '@/features/workbench/hooks/review/useReviewContext'
import { draftAttachmentToReference, isSyntheticReferenceSegment } from '@/features/workbench/model/draftReferences'
import type { DraftAttachment } from '@/features/chat/model/draft/draftTypes'
import type { WorkbenchHomeTransfer } from '@/features/workbench/Workbench'

import { decideWorkbenchHomeAutoSend, type PendingWorkbenchHomeAutoSend } from '@/features/workbench/model/homeTransfer'
import { loadSettings } from '@/features/settings/model/settings-model'
export type { PendingWorkbenchHomeAutoSend }

/** 引用条里由草稿附件表达的字段：附件与引用只要在这些字段上一致就算同步过，标签等展示文案不触发回写。 */
const ATTACHMENT_REF_FIELDS = ['purpose', 'note', 'wants', 'avoid', 'version', 'intent', 'assetId', 'segmentId', 'techniqueId', 'fileId', 'mimeType']

function sameAttachmentRef(a: AgentReference, b: AgentReference): boolean {
  if (a.kind !== b.kind || a.role !== b.role) return false
  const left = a as unknown as Record<string, unknown>
  const right = b as unknown as Record<string, unknown>
  return ATTACHMENT_REF_FIELDS.every((field) => left[field] === right[field])
}

/**
 * 原样写入整份附件列表。
 *
 * 草稿库对附件的脏检查只比较名称与文件 id：只改用途、借鉴点这类字段时会被判成「没有变化」而整次丢弃。
 * 形状相同的情况下先追加一个空占位让下一次写入确实不同，再写成目标列表 —— 两步同步完成，界面只会看到最终结果。
 */
function commitAttachments(projectId: string, sessionId: string | null, next: DraftAttachment[]) {
  const current = getSessionDraft(projectId, sessionId).attachments
  const sameShape = current.length === next.length
    && current.every((item, i) => item.name === next[i].name && item.fileId === next[i].fileId && item.uploadId === next[i].uploadId)
  if (sameShape) setSessionDraft(projectId, sessionId, { attachments: [...current, { name: '', size: 0, kind: 'file' }] })
  setSessionDraft(projectId, sessionId, { attachments: next })
}

/* ── 右栏：对话 / 修改设置 ──────────────────────────────────── */
/* 注：scopeShort 曾是输入框占位文案的一部分，官方输入框的占位文案由它自己给，
   这个参数已无消费方，不再从 props 解构。 */
/**
 * 「本轮未改动工程」这条结论是否属于**当前这条 AI 回复**。
 *
 * <p>判据是消息身份，不是顺序：找到该回复之前最近的一条用户消息，
 * 它必须与结论记录的 `userMessageId` 一致。</p>
 *
 * <p>拿不到 `userMessageId`（例如从服务端状态恢复、后端未回显）时返回 false ——
 * **明确降级**：宁可不显示，也不把结论贴到可能错误的轮次上。
 * 这正是此前「上一轮结果贴到下一轮」的根因。</p>
 */
export function RightPanel({ sideTab, onBrowseWorkflows, projectHasWorkflow, stepWorkflow, projectId, preview, projectVersionNumber, projectVersionAuthoritative, projectVersion, chat, focusChatKey, scope,
  onOpenTask,
  activeTask, cancelTask, records, onSubmit: submitWorkbench,
  pending, onStartQueued, onCancelQueued,
  onOpenSettings, references, onRemoveReference,
  onLocateReference, onToggleReferenceRole, onClearReferences, onAddReferences, onUpdateReference, onOpenResourcePicker,
  onOpenReview, keepNotes, onResumeRequest,
  realModifyBusy, renderStartedAt = null, realModifyError: _realModifyError, onClearRealModifyError,
  adjustPendingConfirm, canConfirmWholeProject: _canConfirmWholeProject, onConfirmWholeProject,
  executionPhase = '', unsavedReplies = [], onRetrySaveReply, onRetrySaveAllReplies,
  getRoundOutcome, onClearRoundOutcome,
  homeTransfer = null, onHomeTransferConsumed,
  currentSession,
  engineeringBusy = false,
  onNotice,
  onRetryMessages, isSessionLoading,
  messages, onStartBrief, onResumeDraft, rangeSpan, onCompareVersions, onShowPreview, onSeekTime, versionVisuals = [], currentFilm, frameAction, draftRender = null, onClearRange, onResetScope,
  onRestoreVersion, onViewLead, sessionDraft, onPersistSteerMessage, onSourceReverted }:
  { projectId: string; target: AgentReference; preview: StageVisual | null; stageLead?: StageVisual | null; projectVersionNumber?: number | null; projectVersionAuthoritative?: boolean; projectVersion?: ProjectVersionInfo; chat: ChatState; sideTab: SideTab; setSideTab: (v: SideTab) => void; focusChatKey: number
    onBrowseWorkflows?: () => void
    projectHasWorkflow?: boolean
    stepWorkflow?: boolean
    scope: 'project'|'scene'|'selection'
    scopeShort: string
    onOpenTask: () => void
    constraints: ModificationConstraints
    setConstraints: React.Dispatch<React.SetStateAction<ModificationConstraints>>
    activeTask: AgentTask | null; cancelTask: (id: string) => void; records: TaskRecord[]
    onSubmit: (p: string, options?: WorkbenchSubmitOptions) => Promise<boolean>; onQuickAction: (a: (typeof quickActions)[number]) => void
    pending: Array<{ key: string; messageId: string; prompt: string; status: 'waiting' | 'cancelled' }>
    onStartQueued: (key: string) => void; onCancelQueued: (key: string) => void
    onNavigate: (v: ViewId) => void
    onOpenSettings?: () => void
    references: AgentReference[]; onRemoveReference: (id: string) => void
    onLocateReference: (ref: AgentReference) => void; onToggleReferenceRole: (id: string) => void
    onClearReferences: () => void; onScopeChange: (next: 'project'|'scene'|'selection') => void
    /** 加入上传文件引用（kind=upload，可带发起时的会话作用域）；不传时「+」里不出现上传入口 */
    onAddReferences?: (refs: AgentReference[], scope?: UploadReferenceScope) => void
    /** 原地替换一条引用（上传文件改用途 · J1-5）；不传时引用条不显示用途切换 */
    onUpdateReference?: (ref: AgentReference, scope?: UploadReferenceScope) => void
    onOpenResourcePicker: () => void
    onOpenReview: (tab: any) => void; keepNotes: string; onResumeRequest: (request: TaskRequest) => void
    realModifyBusy: boolean
    /** 正在出片时为出片开始时间（毫秒） */
    renderStartedAt?: number | null
    executionPhase?: string
    unsavedReplies?: Array<{ userMessageId: string; reply: string; sessionId: string; requestId?: string }>
    onRetrySaveReply?: (item?: any) => void
    onRetrySaveAllReplies?: () => void
    sourceMode: boolean
    realModifyError: string
    onClearRealModifyError: () => void
    adjustPendingConfirm?: boolean
    canConfirmWholeProject?: boolean
    onConfirmWholeProject?: () => void
    /** 按用户消息 id 取该轮结论；取不到返回 null（不猜） */
    getRoundOutcome?: (userMessageId: string | undefined) => { reply: string; userMessageId: string; requestId?: string } | null
    /** 用户关闭某轮结论 */
    onClearRoundOutcome?: (userMessageId: string) => void
    onClearAwaitingInfo?: () => void
    /** 首页「开始」带过来的草稿与附件 */
    homeTransfer?: WorkbenchHomeTransfer | null
    onHomeTransferConsumed?: () => void
    currentSession?: Session | null
    /** 工程侧是否正在跑真实任务（改工程 / 渲染 / 工作流）。这类任务不能用会话流停止。 */
    engineeringBusy?: boolean
    /** 显示一条提示（停止失败等需要用户知道的实情） */
    onNotice?: (message: string) => void
    onRetryMessages?: (sessionId: string) => void
    isSessionLoading?: boolean
    rangeSpan?: TimeSpan | null
    onCompareVersions?: (before: StageVisual, after: StageVisual) => void
    onShowPreview?: (visual: StageVisual) => void
    onSeekTime?: (seconds: number) => void
    /** 场景版本画面：对话里紧凑成片条「在右侧播放 / 对比上一版」用 */
    versionVisuals?: StageVisual[]
    onResumeDraft?: () => Promise<void>
    onStartBrief: (text: string) => void
    messages: import('@/features/chat/hooks/useChat').ChatMessage[]
    currentFilm?: CurrentFilm
    frameAction?: FrameAction
    draftRender?: { dirty: boolean | null; rendering: boolean; renderLabel?: string } | null
    onClearRange?: () => void
    onResetScope?: () => void
    onRestoreVersion?: (version: number) => void
    onViewLead?: () => void
    sessionDraft: ReturnType<typeof useSessionDraft>
    /** 运行中插话送达后把该条用户消息同步落库，不传时退回仅本地追加 */
    onPersistSteerMessage?: (sessionId: string, text: string, idempotencyKey: string) => Promise<void>
    /** 源码检查点回退成功：工作稿已被改写，由工作台刷新画面与工作稿状态 */
    onSourceReverted?: () => void
    }) {
  /* ── 输入框里的引擎 / 模型 / 推理强度 ──
     与对话界面同一套派生逻辑：模型列表以**后端目录**为准
     （`/api/harnesses/{id}/models`），本地 harness.models 只是产品侧写的名字，
     与 DSH 实际路由的模型对不上。 */
  const { probe, resolved, engineUnavailable, engineStatusLabel, backendModels, effectiveModel, setSelection, setMode } =
    useComposerEngine(projectId, currentSession?.id, sessionDraft.draft.permissionMode)

  // 排队保留入队时的权限。重试沿用原模型，权限取当前输入框，避免沿用旧的完全访问。
  const onSubmit = useCallback((text: string, options?: WorkbenchSubmitOptions) => {
    // 失效模型不会出现在规范载荷里，线程提问也须在覆盖全局选择前拦截。
    if (!options?.engine && resolved.blockReason) {
      onNotice?.(resolved.blockReason)
      return Promise.resolve(false)
    }
    const selected = options?.engine ?? resolved.submission
    const engine = { ...selected, permissionMode: selected.permissionMode ?? resolved.submission.permissionMode }
    return submitWorkbench(text, { ...options, engine })
  }, [submitWorkbench, resolved.blockReason, resolved.submission, onNotice])

  /* 引擎恢复或离开对话后撤回本条通知，不影响后来出现的其他操作。 */
  const onOpenSettingsRef = useRef(onOpenSettings)
  useEffect(() => { onOpenSettingsRef.current = onOpenSettings })
  useEffect(() => {
    if (!engineUnavailable) return
    const notice = toast('AI 引擎尚未就绪，请先检查引擎与模型配置。', {
      placement: 'bottom-right',
      duration: 9000,
      ...(onOpenSettingsRef.current
        ? { action: { label: '前往设置', run: () => onOpenSettingsRef.current?.() } }
        : {}),
    })
    return () => dismissToast(notice)
  }, [engineUnavailable])

  /* 草稿发出即清空；没发出去时放回原话（onSubmit 返回是否成功），除非用户已经在输入新内容。 */
  const typedSinceSubmit = useRef(false)
  const lastSubmitted = useRef<string | null>(null)
  /** 发出后、用户还没再输入时，回到草稿的「刚发出的原话」都是迟来的回写，不收。 */
  const isLateEcho = (text: string) => !typedSinceSubmit.current && lastSubmitted.current !== null && text.trim() === lastSubmitted.current
  const activeRecord = activeTask ? records.find((r) => r.task.id === activeTask.id) ?? null : null
  const activeLive = !!activeTask && (activeTask.status === 'queued' || activeTask.status === 'running' || activeTask.status === 'building')
  const activeDone = !!activeTask && (activeTask.status === 'completed' || activeTask.status === 'failed' || activeTask.status === 'cancelled')
  const latestEvent = activeRecord?.events.at(-1)

  /**
   * 两条独立的执行通道，必须分开判断，否则停止按钮会「能点但停不了」。
   *
   * <p>工作台里同时存在两类正在跑的事：</p>
   * <ul>
   *   <li><strong>会话回复流</strong>：纯提问（query 意图）走这条，能停；</li>
   *   <li><strong>工程任务</strong>：真实改工程 / 渲染 / 工作流，走后端任务通道，
   *       只能用任务面板的取消，会话流停止对它无效。</li>
   * </ul>
   *
   * <p>之前把两者揉成一个 busy 传给输入框，于是工程任务运行时也会出现停止键，
   * 用户点了却什么都没停 —— 按钮在说谎。现在只在「确实能停」时给停止键。</p>
   */
  const { replyStreamActive, stopping, setStopping } = useReplyStop({ chat, currentSession, engineeringBusy, onNotice })
  /* 订阅当前会话的实时创作回合：输入框据此提供「停止」「立即插话（steer）」与「排队追问」，与原对话页能力完全对齐。 */
  const creation = useCreationTurns(projectId, currentSession?.id)
  const runningCreation = creation.running
  const [creationStoppingId, setCreationStoppingId] = useState<string | null>(null)
  const creationStopping = Boolean(runningCreation && creationStoppingId === runningCreation.requestId)
  const [compactingKey, setCompactingKey] = useState<string | null>(null)
  const usageKey = JSON.stringify([projectId, currentSession?.id, resolved.harnessId, messages.length])
  /* 压缩状态只属于发起它的那个会话 / 引擎 / 消息数：切换后不再沿用，否则别的会话会出现「正在压缩」的假状态。 */
  const compacting = compactingKey === usageKey
  // 后端压缩期间持有项目操作锁。切换会话时仍需等它释放，但不展示其他会话的结果。
  const [compactStartedAt, setCompactStartedAt] = useState(0)
  const compactLock = useRef(false)
  const activeUsageKey = useRef(usageKey)
  useLayoutEffect(() => {
    activeUsageKey.current = usageKey
    return () => { activeUsageKey.current = '' }
  }, [usageKey])
  const projectCompacting = compactingKey !== null
  const isTurnRunning = replyStreamActive || Boolean(runningCreation) || engineeringBusy || projectCompacting
  const canStopCurrent = replyStreamActive || Boolean(runningCreation)
  const composerHardLocked = (engineeringBusy && !runningCreation) || stopping || creationStopping

  /* 显式发送 / 插话 / 提问卡作答时递增，通知消息线程回到最新并恢复跟随。 */
  const [followSignal, setFollowSignal] = useState(0)
  const activeSidKey = currentSession?.id ?? null
  const [sendingQuestionState, setSendingQuestionState] = useState<{ sessionId: string | null; active: boolean }>({
    sessionId: null,
    active: false,
  })
  /* 按当前会话派生提问发送锁：切会话当帧立即归零，无需在 effect 里同步 setState。 */
  const sendingQuestion = sendingQuestionState.active && sendingQuestionState.sessionId === activeSidKey
  const sendingQuestionRef = useRef(false)
  const activeSession = useRef(currentSession?.id)
  useLayoutEffect(() => {
    activeSession.current = currentSession?.id
    return () => { activeSession.current = undefined }
  }, [currentSession?.id])

  /* 切会话时清空上一会话残留的输入回写与提问发送引用锁，避免跨会话串味。 */
  useEffect(() => {
    lastSubmitted.current = null
    typedSinceSubmit.current = false
    sendingQuestionRef.current = false
  }, [activeSidKey])

  /* 运行中追问排队（对齐原对话页 ConversationComposerSeat）：
     按会话 id 隔离，切会话即自动归零不串发；点停止时暂停续发，允许用户确认继续或移除。 */
  const [queueState, setQueueState] = useState<{
    sessionId: string | null
    /** mode 是入队时的发送意图：ask = 只讨论，create = 制作 */
    items: Array<{ id: string; text: string; mode: 'ask' | 'create'; engine: HarnessSelection }>
    pausedByStop: boolean
  }>({ sessionId: null, items: [], pausedByStop: false })
  const queuedPrompts = useMemo(
    () => (queueState.sessionId === activeSidKey ? queueState.items : []),
    [queueState.sessionId, queueState.items, activeSidKey],
  )
  const queuePausedByStop = queueState.sessionId === activeSidKey ? queueState.pausedByStop : false
  const [steering, setSteering] = useState(false)

  /* 发送意图：目标快照里的优先，其次草稿级（判定函数是显示与提交的唯一来源）。 */
  const composeMode = sessionDraft.draft.permissionMode === 'plan' ? 'ask' : selectedComposeMode(sessionDraft.draft.targetSnapshot, sessionDraft.draft.intentAction)
  const discussing = composeMode === 'ask'
  const [mention, setMention] = useState<{ key: string; id: string }>()
  const mentionedBotId = !discussing && mention?.key === sessionDraft.key ? mention.id : undefined
  const crew = useCrew()
  const mentionedClip = isLocalTargetSnapshot(sessionDraft.draft.targetSnapshot) ? undefined : crew?.picked
  const mentionTarget = mentionedClip?.clip.clipName ?? sessionDraft.draft.targetSnapshot?.references?.find(ref => ref.role === 'target')?.label
    ?? sessionDraft.draft.targetSnapshot?.label

  const clearComposerDraftPreservingTarget = useCallback(() => {
    chat.setDraft('')
    // 发送失败仍要复用截图。清空正文时不经过一次空目标，避免先删图再重写。
    if (sessionDraft.draft.targetSnapshot || sessionDraft.draft.intentAction === 'query') {
      sessionDraft.updateDraft({ text: '', attachments: [], continuationScopeMode: null, pendingSubmission: null })
    } else sessionDraft.clearDraft()
  }, [chat, sessionDraft])

  const enqueuePrompt = useCallback((raw: string) => {
    const clean = raw.trim()
    if (!clean || !activeSidKey || activeSession.current !== activeSidKey) return false
    const block = resolved.blockReason || (sessionDraft.draft.intentAction === 'query' ? resolved.readOnlyPlanReason : null)
    if (block) {
      onNotice?.(block)
      return false
    }
    setQueueState((prev) => {
      const base = prev.sessionId === activeSidKey ? prev.items : []
      return {
        sessionId: activeSidKey,
        /* 排队那一刻是「只讨论」还是「制作」随这条一起记下：轮次结束前用户可能切换模式，
           到时按入队时的意图发送，而不是碰巧赶上的新模式。 */
        items: [...base, { id: crypto.randomUUID(), text: clean, mode: discussing ? 'ask' as const : 'create' as const, engine: { ...resolved.submission } }],
        pausedByStop: prev.sessionId === activeSidKey && prev.pausedByStop,
      }
    })
    clearComposerDraftPreservingTarget()
    return true
  }, [activeSidKey, clearComposerDraftPreservingTarget, resolved, sessionDraft.draft.intentAction, discussing, onNotice])

  const removeQueuedPrompt = useCallback((id: string) => {
    setQueueState((prev) => {
      if (prev.sessionId !== activeSidKey) return prev
      return { ...prev, items: prev.items.filter((q) => q.id !== id) }
    })
  }, [activeSidKey])

  const resumeQueuedPrompts = useCallback(() => {
    setQueueState((prev) => (prev.sessionId === activeSidKey ? { ...prev, pausedByStop: false } : prev))
  }, [activeSidKey])

  /* 立即插话（steer）：直接送进正在执行的引擎回合；未送达或异常时自动退回排队，不丢用户输入。 */
  const steerPrompt = useCallback(async (raw: string) => {
    const clean = raw.trim()
    if (!clean || !runningCreation || runningCreation.queued || steering) return
    setSteering(true)
    try {
      const result = await steerCreationJob(projectId, runningCreation.requestId, clean)
      if (!result.delivered) {
        if (enqueuePrompt(clean)) onNotice?.('插话未直接送达，已转为排队发送。')
        return
      }
      const sid = activeSidKey
      if (sid && onPersistSteerMessage) {
        try {
          await onPersistSteerMessage(sid, clean, `steer-${runningCreation.requestId}-${Date.now()}`)
        } catch {
          chat.addUserMessage(clean, undefined, projectId, sid)
        }
      } else if (sid) {
        chat.addUserMessage(clean, undefined, projectId, sid)
      }
      clearComposerDraftPreservingTarget()
      setFollowSignal((n) => n + 1)
      onNotice?.('已将补充说明发送给当前制作轮次。')
    } catch {
      if (enqueuePrompt(clean)) onNotice?.('插话请求未能送达，已保留在排队列表。')
    } finally {
      setSteering(false)
    }
  }, [runningCreation, steering, projectId, activeSidKey, onPersistSteerMessage, chat, clearComposerDraftPreservingTarget, enqueuePrompt, onNotice])

  const { busy: uploadBusy, pending: uploadPending, inputRef: uploadInputRef, openPicker: openUploadPicker, addFiles: addUploadFiles, addItems: addUploadItems, available: uploadsAvailable } = useWorkbenchUploads({
    projectId,
    sessionId: currentSession?.id ?? null,
    references,
    onAdd: onAddReferences,
    onNotice,
  })

  /* 线程内提问卡作答 / 样帧选择：复用 sendingQuestion 与 uploadBusy 防重复点击，
     并跳过草稿残留的多元素/轨道批注格式校验，不污染输入框草稿。 */
  const handleThreadSend = useCallback((text: string) => {
    const clean = text.trim()
    if (!clean || sendingQuestion || sendingQuestionRef.current || isTurnRunning || stopping || creationStopping) return
    if (uploadBusy) {
      onNotice?.('附件还在上传，请等上传完成后再发送。')
      return
    }
    /* 线程内提问同样是只读请求：引擎不支持只读模式时不能悄悄改成修改工程发送。 */
    if (discussing && !resolved.readOnlyPlan) {
      onNotice?.(resolved.readOnlyPlanReason || '当前引擎暂不支持只读模式（只讨论 / ask），请切换到制作或改用其他引擎。')
      return
    }
    const sid = currentSession?.id ?? null
    sendingQuestionRef.current = true
    setSendingQuestionState({ sessionId: sid, active: true })
    setFollowSignal((n) => n + 1)
    void Promise.resolve(onSubmit(clean, { skipTargetValidation: true })).finally(() => {
      if ((activeSession.current ?? null) === sid) {
        sendingQuestionRef.current = false
      }
      setSendingQuestionState((cur) => (cur.sessionId === sid ? { sessionId: null, active: false } : cur))
    })
  }, [sendingQuestion, isTurnRunning, stopping, creationStopping, uploadBusy, discussing, resolved.readOnlyPlan, resolved.readOnlyPlanReason, onNotice, currentSession?.id, onSubmit])

  const { turnOf } = creation
  /* 失败/停止轮次的一键重试（操作条 & 成片卡）：复用最近一条用户要求重新提交。 */
  const handleRetryLastRound = useCallback(() => {
    if (isTurnRunning || stopping || creationStopping) return
    const lastUser = [...messages].reverse().find((m) => m.role === 'user' && m.text.trim())
    if (!lastUser) return
    if ((lastUser.mode === 'ask') !== discussing) {
      onNotice?.(discussing ? '请先切换到制作再重试。' : '请先切换到只讨论再重试。')
      return
    }
    setFollowSignal((n) => n + 1)
    const previous = turnOf(lastUser.id)?.selection
    if (!previous) {
      onNotice?.('这轮没有可恢复的模型记录。请复制原话，确认当前模型后发送新一轮。')
      return
    }
    const engine = { ...previous, permissionMode: resolved.submission.permissionMode }
    const prompt = lastUser.text.trim()
    const restore = activeSidKey ? takeRetryDraftText(projectId, activeSidKey, prompt) : null
    if (restore) {
      typedSinceSubmit.current = false
      lastSubmitted.current = prompt
      chat.setDraft('')
    }
    void Promise.resolve().then(() => onSubmit(prompt, { engine })).catch(() => false).then(ok => {
      if (!ok) restore?.()
    })
  }, [isTurnRunning, stopping, creationStopping, messages, onSubmit, discussing, onNotice, turnOf, activeSidKey, projectId, chat, resolved.submission.permissionMode])

  const starting = !preview && !draftRender && !activeLive && !engineeringBusy && !runningCreation && messages.length === 0 && !isSessionLoading
  const drainingQueueRef = useRef(false)
  const [queueDrainTick, setQueueDrainTick] = useState(0)
  /* 把输入框切到某条排队消息入队时的意图。提交读取的是渲染后的草稿，所以切换后要等下一次渲染再发。 */
  const applyQueuedMode = useCallback((mode: 'ask' | 'create') => {
    const intentAction = mode === 'ask' ? 'query' : 'modify'
    const target = sessionDraft.draft.targetSnapshot
    sessionDraft.updateDraft({ intentAction, targetSnapshot: target ? { ...target, intentAction } : null })
  }, [sessionDraft])
  const drainNextQueued = useEffectEvent(() => {
    if (drainingQueueRef.current || isTurnRunning || stopping || creationStopping || uploadBusy || queuePausedByStop || queuedPrompts.length === 0) return
    const [next] = queuedPrompts
    if ((next.mode === 'ask') !== discussing) {
      applyQueuedMode(next.mode)
      return
    }
    setFollowSignal((n) => n + 1)
    drainingQueueRef.current = true
    void Promise.resolve().then(() => onSubmit(next.text, { engine: next.engine }))
      .catch(() => false)
      .then((ok) => {
        setQueueState((prev) => prev.sessionId !== activeSidKey || !prev.items.some((item) => item.id === next.id)
          ? prev
          : ok ? { ...prev, items: prev.items.filter((item) => item.id !== next.id) }
            : { ...prev, pausedByStop: true })
      }).finally(() => {
        drainingQueueRef.current = false
        setQueueDrainTick((n) => n + 1)
      })
  })
  useEffect(() => {
    if (drainingQueueRef.current || isTurnRunning || stopping || creationStopping || uploadBusy || queuePausedByStop || queuedPrompts.length === 0) return
    const timer = window.setTimeout(() => { drainNextQueued() }, 0)
    return () => window.clearTimeout(timer)
  }, [isTurnRunning, stopping, creationStopping, uploadBusy, queuePausedByStop, queuedPrompts.length, discussing, activeSidKey, queueDrainTick])

  /* 最新任务清单（todo_write 整表替换）：停靠在输入框正上方，与原对话页一致。 */
  const lastTodos = useMemo(
    () => [...messages].reverse().find((m) => m.todos && m.todos.length > 0)?.todos ?? null,
    [messages],
  )
  const handleUpdateReference = useMemo(
    () => onUpdateReference ? (ref: AgentReference) => {
      const sid = currentSession?.id ?? null
      /* 引用条上改的用途 / 借鉴点要写回草稿附件：附件是刷新后仍在的持久来源，
         不回写的话下次加载又会按旧用途把它同步回引用条。 */
      const attachments = getSessionDraft(projectId, sid).attachments
      const index = attachments.findIndex((item) => draftAttachmentToReference(item)?.id === ref.id)
      if (index >= 0) {
        const item = attachments[index]
        let next = item
        if (ref.kind === 'upload' || ref.kind === 'asset') {
          if (ref.purpose !== undefined && ref.purpose !== item.purpose) next = { ...next, purpose: ref.purpose }
        }
        if (ref.kind === 'reference') {
          if (ref.wants !== undefined && ref.wants !== item.refWants) next = { ...next, refWants: ref.wants }
          if (ref.avoid !== undefined && ref.avoid !== item.refAvoid) next = { ...next, refAvoid: ref.avoid }
        }
        if (next !== item) commitAttachments(projectId, sid, attachments.map((entry, i) => (i === index ? next : entry)))
      }
      onUpdateReference(ref, { projectId, sessionId: sid })
    } : undefined,
    [onUpdateReference, projectId, currentSession?.id],
  )

  /* ── 首页「开始」交接：写入草稿、上传附件，就绪后自动发送一次（与原对话页同一闸门）
     #09：慢上传期间若用户在工作台输入框编辑了新文本 B，立即取消自动发送，
     绝不让提示 A 的完成或失败覆盖/清空文本 B；上传失败时保留完整文本可重试。 ── */
  const consumedTransferRef = useRef<string | null>(null)
  const activeHomeTransferRef = useRef<{
    sessionId: string
    baselineText: string
    baselineTextVersion: number
    cancelled: boolean
  } | null>(null)
  const [pendingHomeAutoSend, setPendingHomeAutoSend] = useState<PendingWorkbenchHomeAutoSend | null>(null)
  /* 最近一轮已停止或失败且当前空闲时，在输入框原发送按钮位置直接显示重试图标。 */
  const retryKind = useMemo(() => {
    if (isTurnRunning || sendingQuestion || stopping || creationStopping || pendingHomeAutoSend) return false
    const lastMsg = messages[messages.length - 1]
    if (!lastMsg || lastMsg.role !== 'ai') return false
    const prevUser = [...messages].slice(0, -1).reverse().find((m) => m.role === 'user' && m.text.trim())
    if (!prevUser) return false
    const lastOutcome = creation.outcomeOf(prevUser.id)
      ?? (lastMsg.taskId ? creation.outcomeOf(lastMsg.taskId) : null)
      ?? outcomeFromStoredRender(lastMsg.render)
    if (lastOutcome?.kind === 'failed' && lastOutcome.errorCode === 'payload_too_large') return 'payload'
    return lastMsg.stopped || lastMsg.failed || lastOutcome?.kind === 'failed' ? 'retry' : false
  }, [messages, isTurnRunning, sendingQuestion, stopping, creationStopping, pendingHomeAutoSend, creation])
  const [resuming, setResuming] = useState(false)
  const pickingNote = useContext(AnnotationItemsContext)?.picking
  const canChangeMode = !sendingQuestion && !queuedPrompts.length && !isTurnRunning && !stopping && !creationStopping && !uploadBusy && !pendingHomeAutoSend && !homeTransfer
  const changeMode = (intentAction: 'modify' | 'query', text: string, permissionMode: import('@/api/harnesses').PermissionMode = 'plan') => {
    if (intentAction === 'query') setMention(undefined)
    if (!canChangeMode) return
    if (activeHomeTransferRef.current) activeHomeTransferRef.current.cancelled = true
    onClearRealModifyError()
    const target = sessionDraft.draft.targetSnapshot
    sessionDraft.updateDraft({ intentAction, permissionMode, targetSnapshot: target ? { ...target, intentAction } : null })
    onStartBrief(text)
  }
  // 交接身份由项目和会话决定；只在处理交接时读取最新的草稿写入器与上传器。
  const acceptTransfer = useEffectEvent(() => {
    if (!homeTransfer || homeTransfer.projectId !== projectId) return
    if (currentSession?.id !== homeTransfer.sessionId || sessionDraft.key !== draftKey(projectId, homeTransfer.sessionId)) return
    if (consumedTransferRef.current === homeTransfer.sessionId) return
    consumedTransferRef.current = homeTransfer.sessionId
    const transfer = homeTransfer
    if (transfer.agentTextVersion != null) {
      if (currentSession.origin !== 'server' || sessionDraft.draft.permissionMode !== 'approval_required' ||
        hasDraftTextChangedSince(projectId, transfer.sessionId, { text: transfer.draft, textVersion: transfer.agentTextVersion })) {
        onHomeTransferConsumed?.()
        onNotice?.('会话、审批权限或草稿已变化，未自动发送。')
        return
      }
    } else {
      sessionDraft.updateDraft({ text: transfer.draft, intentAction: transfer.intent === 'create' ? 'modify' : 'query' })
    }
    const baselineText = transfer.draft
    const baselineTextVersion = currentFieldVersions(projectId, transfer.sessionId).text
    activeHomeTransferRef.current = {
      sessionId: transfer.sessionId,
      baselineText,
      baselineTextVersion,
      cancelled: false,
    }
    onHomeTransferConsumed?.()
    const text = transfer.draft.trim()
    void addUploadItems(transfer.files.map((item) => ({ file: item.file, purpose: item.purpose }))).then(({ failed, dropped, ids }) => {
      const active = activeHomeTransferRef.current
      const edited = !active
        || active.sessionId !== transfer.sessionId
        || active.cancelled
        || hasDraftTextChangedSince(projectId, transfer.sessionId, { text: baselineText, textVersion: baselineTextVersion })
      if (edited) {
        if (active?.sessionId === transfer.sessionId) activeHomeTransferRef.current = null
        setPendingHomeAutoSend((prev) => (prev?.sessionId === transfer.sessionId ? null : prev))
        return
      }
      if (failed > 0 || dropped > 0) {
        if (active?.sessionId === transfer.sessionId) activeHomeTransferRef.current = null
        setPendingHomeAutoSend((prev) => (prev?.sessionId === transfer.sessionId ? null : prev))
        onNotice?.('部分附件未成功添加，已保留草稿，请确认后手动发送。')
        return
      }
      if (!text) {
        if (active?.sessionId === transfer.sessionId) activeHomeTransferRef.current = null
        setPendingHomeAutoSend((prev) => (prev?.sessionId === transfer.sessionId ? null : prev))
        if (transfer.files.length > 0) {
          onNotice?.('附件已上传，请补充制作要求后发送。')
        }
        return
      }
      setPendingHomeAutoSend({
        sessionId: transfer.sessionId,
        text,
        baselineText,
        baselineTextVersion,
        expectedIds: ids,
        engine: transfer.engine,
        cancelOnSwitch: transfer.agentTextVersion != null,
      })
    }).catch(() => {
      if (activeHomeTransferRef.current?.sessionId === transfer.sessionId) {
        activeHomeTransferRef.current = null
      }
      setPendingHomeAutoSend((prev) => (prev?.sessionId === transfer.sessionId ? null : prev))
      onNotice?.('附件上传异常，已保留草稿，请重试或手动发送。')
    })
  })
  useEffect(() => {
    acceptTransfer()
  }, [homeTransfer, projectId, currentSession?.id, sessionDraft.key])

  useEffect(() => {
    const decision = decideWorkbenchHomeAutoSend({
      pending: pendingHomeAutoSend,
      projectId,
      activeSessionId: currentSession?.id ?? null,
      cancelled: Boolean(activeHomeTransferRef.current?.cancelled),
      uploadBusy,
      engineeringBusy: engineeringBusy || projectCompacting,
      replyStreamActive,
      stopping,
      references,
    })
    if (decision === 'idle' || decision === 'wait') return
    if (decision === 'cancel') {
      setPendingHomeAutoSend(null)
      if (activeHomeTransferRef.current?.sessionId === pendingHomeAutoSend?.sessionId) {
        activeHomeTransferRef.current = null
      }
      return
    }
    const { sessionId, text, baselineText, baselineTextVersion, engine } = pendingHomeAutoSend!
    setPendingHomeAutoSend(null)
    if (activeHomeTransferRef.current?.sessionId === sessionId) {
      activeHomeTransferRef.current = null
    }
    if (!HOME_AUTO_SEND_GATE.claim(sessionId)) return
    const cleared = clearDraftForAutoSendIfUnedited(
      projectId,
      sessionId,
      { text: baselineText, textVersion: baselineTextVersion },
      { keepTargetSnapshot: true },
    )
    if (!cleared) return
    if (discussing) sessionDraft.updateDraft({ intentAction: 'query' })
    chat.setDraft('')
    const clearedTextVersion = currentFieldVersions(projectId, sessionId).text
    typedSinceSubmit.current = false
    lastSubmitted.current = text
    void onSubmit(text, { engine }).catch(() => false).then((ok) => {
      if (!ok && !typedSinceSubmit.current) {
        restoreDraftTextIfUnedited(projectId, sessionId, text, clearedTextVersion)
      }
    })
  }, [pendingHomeAutoSend, projectId, currentSession?.id, uploadBusy, engineeringBusy, projectCompacting, replyStreamActive, stopping, references, sessionDraft, discussing, chat, onSubmit])

  /* ── 资源库（素材 / 参考片 / 特效）投递到草稿的附件 ⇄ 工作台引用条：按 id 对齐 ──
     附件是这些资源在本会话里的持久来源（刷新后仍在），引用条是提交时真正带上的东西：
       附件新增 → 加进引用条；附件的用途 / 借鉴点变了 → 原地更新引用；
       附件被移除 → 只撤下此前由附件同步上去的引用（从资源选择器直接加入的引用不动）。
     发送进行中不做「移除」：附件在发送那一刻已清空，撤与不撤要等发送结果再定。 */
  const syncedFromDraftRef = useRef<{ key: string; ids: Set<string> }>({ key: '', ids: new Set() })
  const inFlightSendRef = useRef(false)
  const legacyRefNotifiedRef = useRef<Set<string>>(new Set())
  useEffect(() => {
    if (!onAddReferences) return
    const scope = { projectId, sessionId: currentSession?.id ?? null }
    const mapped = new Map<string, AgentReference>()
    for (const item of sessionDraft.draft.attachments ?? []) {
      const ref = draftAttachmentToReference(item)
      if (ref) mapped.set(ref.id, ref)
    }
    const toAdd: AgentReference[] = []
    const toUpdate: AgentReference[] = []
    for (const [id, ref] of mapped) {
      const existing = references.find((entry) => entry.id === id)
      if (!existing) {
        /* 旧草稿的参考片没有真实切片段 id：不上引用条，发出去 agent 也认不出，提示重新选段。 */
        if (ref.kind === 'reference' && isSyntheticReferenceSegment(ref.segmentId)) {
          const noticeKey = `${sessionDraft.key}:${id}`
          if (!legacyRefNotifiedRef.current.has(noticeKey)) {
            legacyRefNotifiedRef.current.add(noticeKey)
            onNotice?.('有一条参考片没有关联到真实切片段，发送时不会带上它。请在资源库里重新选择参考片段。')
          }
          continue
        }
        toAdd.push(ref)
      } else if (!sameAttachmentRef(existing, ref)) {
        toUpdate.push(ref)
      }
    }
    /* 切换草稿键（换会话/首次绑定）时清空旧键记录，绝不能按上一会话的附件清单去删新会话的默认工作流引用。 */
    const sameDraftKey = syncedFromDraftRef.current.key === sessionDraft.key
    const prevSynced = sameDraftKey ? syncedFromDraftRef.current.ids : new Set<string>()
    const removed = inFlightSendRef.current || !sameDraftKey ? [] : [...prevSynced]
      .filter((id) => !mapped.has(id) && references.some((entry) => entry.id === id))
    syncedFromDraftRef.current = { key: sessionDraft.key, ids: new Set(mapped.keys()) }
    if (toAdd.length > 0) onAddReferences(toAdd, scope)
    if (toUpdate.length > 0 && onUpdateReference) {
      for (const ref of toUpdate) onUpdateReference(ref, scope)
    }
    for (const id of removed) onRemoveReference(id)
  }, [sessionDraft.draft.attachments, sessionDraft.key, currentSession?.id, projectId, references, onAddReferences, onUpdateReference, onRemoveReference, onNotice])

  /* ── 空白项目期间在工作台选好的技能，新会话就绪时平滑迁移过去（不覆盖既有会话选择） ── */
  const projectSkillKey = workbenchProjectSkillKey(projectId)
  useEffect(() => {
    const sid = currentSession?.id
    if (!sid || !projectSkillKey) return
    if (getSkillChoice(projectSkillKey) === 'inherit') return
    if (getSkillChoice(sid) !== 'inherit') return
    moveSkillChoice(projectSkillKey, sid)
  }, [projectSkillKey, currentSession?.id])

  /* ── 工作台上下文占用显示 + 手动压缩（与对话页同源，含原生线程历史水位回查） ── */
  const supportsCompact = resolved.harnessId === 'codex' || resolved.harnessId === 'claude'
  const [sessionUsage, setSessionUsage] = useState<(SessionContextUsageResult & { key: string }) | null>(null)
  const [usageFailure, setUsageFailure] = useState<string | null>(null)
  const [reloadUsage, setReloadUsage] = useState(0)
  const [compactResult, setCompactResult] = useState<{ key: string; success: boolean; message: string } | null>(null)
  const result = compactResult?.key === usageKey ? compactResult : null
  useEffect(() => {
    const sid = currentSession?.id
    if (!projectId || !sid || compacting || isHarnessPlaceholder(resolved.harnessId)) return
    let alive = true
    void fetchSessionContextUsage(projectId, sid, resolved.harnessId)
      .then((res) => {
        if (!alive) return
        const matches = !res.hasSession || isSameHarnessId(res.harness, resolved.harnessId)
        setSessionUsage({ ...(matches ? res : { hasSession: false }), key: usageKey })
        setUsageFailure(null)
      })
      .catch(() => { if (alive) setUsageFailure(usageKey) })
    return () => { alive = false }
  }, [projectId, currentSession?.id, resolved.harnessId, usageKey, compacting, reloadUsage])

  const activeSessionUsage = sessionUsage?.key === usageKey ? sessionUsage : null
  const usageFailed = usageFailure === usageKey && !activeSessionUsage
  const blockedReason = resolved.blockReason
    || (projectCompacting ? '请等待项目中的压缩完成。'
      : isTurnRunning || sendingQuestion || stopping || creationStopping || pendingHomeAutoSend
        ? '本轮任务结束后可以压缩。'
        : usageFailed ? '无法读取会话用量，请重新加载。'
        : !activeSessionUsage ? '正在读取会话用量…'
        : !activeSessionUsage.hasSession ? '当前引擎还没有可压缩的对话。' : '')
  const canCompact = supportsCompact && !blockedReason
  const handleCompact = useCallback((resume = false) => {
    const sid = currentSession?.id
    if (!projectId || !sid || !canCompact || compactLock.current || sendingQuestionRef.current || inFlightSendRef.current) return
    compactLock.current = true
    setCompactStartedAt(Date.now())
    setCompactingKey(usageKey)
    setCompactResult(null)
    const finish = (success: boolean, message: string) => {
      if (activeUsageKey.current !== usageKey) return
      setCompactResult({ key: usageKey, success, message })
      onNotice?.(message)
    }
    void compactSession(projectId, sid, resolved.submission)
      .then((res) => {
        if (activeUsageKey.current !== usageKey) return
        if (!isSameHarnessId(res.harness, resolved.harnessId)) {
          finish(false, '返回的引擎与当前会话不一致，请重试。')
          return
        }
        if (!res.compacted) {
          finish(false, res.message || '上下文未压缩，请重试。')
          return
        }
        setSessionUsage({ key: usageKey, hasSession: true, harness: res.harness,
          promptTokens: res.promptTokens, contextWindow: res.contextWindow, cacheReadTokens: 0 })
        const before = activeSessionUsage?.promptTokens
        const after = res.promptTokens
        const saved = before && after && after > 0 ? before - after : 0
        if (resume) {
          finish(true, '上下文已压缩，正在继续这一轮。')
          handleRetryLastRound()
          return
        }
        finish(true, saved > 0 ? `已压缩，释放 ${saved.toLocaleString('zh-CN')} 个 token。` : '上下文已压缩。')
      })
      .catch((err: unknown) => {
        finish(false, isApiError(err) ? userMessageForError(err)
          : (err instanceof Error && err.message.trim()) || '压缩失败，请稍后重试。')
      })
      .finally(() => {
        compactLock.current = false
        setCompactingKey(current => current === usageKey ? null : current)
      })
  }, [projectId, currentSession?.id, canCompact, usageKey, resolved.submission, resolved.harnessId, activeSessionUsage, onNotice, handleRetryLastRound])

  const retryLastRound = useCallback(() => {
    if (retryKind !== 'payload') return handleRetryLastRound()
    const user = [...messages].reverse().find(m => m.role === 'user')
    const previous = user && turnOf(user.id)?.selection
    if (!previous || !isSameHarnessId(previous.harness, resolved.harnessId)) {
      onNotice?.('请先切回本轮使用的引擎，再压缩上下文。')
      return
    }
    if (!canCompact) {
      onNotice?.(blockedReason || '当前引擎不支持手动压缩，请新建会话继续。')
      return
    }
    handleCompact(true)
  }, [retryKind, handleRetryLastRound, messages, turnOf, resolved.harnessId, canCompact, blockedReason, onNotice, handleCompact])

  const { wbWindowSize, wbPromptTokens, wbMeterPanel } = useMemo(() => {
    const lastUsage = [...messages].reverse().find((m) => {
      if (m.role !== 'ai' || !m.usage || !m.taskId) return false
      return isSameHarnessId(turnOf(m.taskId)?.selection?.harness, resolved.harnessId)
    })?.usage
    const modelWindow = backendModels.find((m) => m.id === effectiveModel)?.contextWindow ?? 0
    const promptTokens = activeSessionUsage?.promptTokens ?? (result?.success ? null : lastUsage?.promptTokens ?? null)
    const windowSize = activeSessionUsage?.contextWindow ?? lastUsage?.contextWindow ?? modelWindow
    const breakdown = activeSessionUsage?.promptTokens != null ? null : (lastUsage?.breakdown ?? null)
    const cacheRead = activeSessionUsage?.cacheReadTokens ?? lastUsage?.cacheReadTokens ?? 0
    const kinds: Kind[] = breakdown
      ? [
          { id: 'sys', name: '系统', k: breakdown.systemTokens / 1000 },
          { id: 'tools', name: '工具', k: breakdown.resultsTokens / 1000 },
          { id: 'files', name: '文件', k: breakdown.filesTokens / 1000 },
          { id: 'chat', name: '对话', k: breakdown.chatTokens / 1000 },
          { id: 'mem', name: '记忆', k: breakdown.memoryTokens / 1000 },
        ]
      : promptTokens !== null && promptTokens > 0
        ? (cacheRead > 0 && cacheRead < promptTokens
            ? [
                { id: 'files', name: '缓存上下文', k: cacheRead / 1000 },
                { id: 'chat', name: '当前输入', k: (promptTokens - cacheRead) / 1000 },
              ]
            : [{ id: 'chat', name: '当前上下文', k: promptTokens / 1000 }])
        : []
    const hasRealTokens = kinds.length > 0 && promptTokens !== null && promptTokens > 0
    const effectiveWindowK = windowSize / 1000
    const panel = hasRealTokens || (projectId && currentSession?.id && supportsCompact) ? (
      <ContextMeter
        kinds={hasRealTokens ? kinds : []}
        windowK={effectiveWindowK}
        windowKnown={windowSize > 0}
        hasData={hasRealTokens}
        style="Bar"
        onCompact={supportsCompact ? () => handleCompact() : undefined}
        compacting={compacting}
        startedAt={compactStartedAt}
        canCompact={canCompact}
        blockedReason={blockedReason}
        result={result}
        onReload={usageFailed ? () => { setUsageFailure(null); setReloadUsage(i => i + 1) } : undefined}
      />
    ) : null
    return { wbWindowSize: windowSize, wbPromptTokens: promptTokens ?? undefined, wbMeterPanel: panel }
  }, [messages, backendModels, effectiveModel, activeSessionUsage, turnOf, resolved.harnessId, supportsCompact, handleCompact, compacting, compactStartedAt, canCompact, blockedReason, result, projectId, currentSession?.id, usageFailed])

  return (
    <aside className="fw-panel" aria-label="AI 对话" data-session-id={currentSession?.id} hidden={sideTab === 'sheet' || sideTab === 'files' || sideTab === 'versions' || sideTab === 'task' || sideTab === 'review'}>
      {/* 标题与页签栏已上移到底座（ConsoleChrome）：资料页打开时保留对话、草稿和追问队列，
          否则切到「场景版本」时整条页签会跟着旧面板一起消失。
          打开「项目要求」弹窗（brief / settings / scene）时弹窗浮在上方，对话区与输入框始终保持挂载不卸载。 */}
      <RightPanelThread
            starting={starting}
            discussing={discussing}
            starter={canChangeMode ? {
              pick: onOpenResourcePicker, browse: onBrowseWorkflows, projectHasWorkflow, stepWorkflow,
              discuss: resolved.readOnlyPlan && !resolved.blockReason ? () => changeMode('query', sessionDraft.draft.text) : undefined,
            } : undefined}
            onStartBrief={canChangeMode && canStartBrief(sessionDraft.draft.text)
              ? text => onStartBrief(withExample(sessionDraft.draft.text, text)) : undefined}
            currentFilm={currentFilm}
            activeDone={activeDone}
            activeLive={activeLive}
            activeRecord={activeRecord}
            activeTask={activeTask}
            cancelTask={cancelTask}
            currentSession={currentSession}
            executionPhase={executionPhase}
            getRoundOutcome={getRoundOutcome}
            isSessionLoading={isSessionLoading}
            latestEvent={latestEvent}
            messages={messages}
            onCancelQueued={onCancelQueued}
            onClearRoundOutcome={onClearRoundOutcome}
            onOpenTask={onOpenTask}
            onResumeRequest={onResumeRequest}
            onRetryMessages={onRetryMessages}
            onRetrySaveAllReplies={onRetrySaveAllReplies}
            onRetrySaveReply={onRetrySaveReply}
            onStartQueued={onStartQueued}
            pending={pending}
            projectId={projectId}
            realModifyBusy={realModifyBusy}
            renderStartedAt={renderStartedAt}
            records={records}
            unsavedReplies={unsavedReplies}
            versionVisuals={versionVisuals}
            draftRender={draftRender}
            onShowPreview={onShowPreview}
            onSeekTime={onSeekTime}
            onCompareVersions={onCompareVersions}
            send={handleThreadSend}
            retryLastRound={retryLastRound}
            followSignal={followSignal}
            onSourceReverted={onSourceReverted}
          />

          {retryKind && onResumeDraft && !discussing && (
            <div className="wb-resume-draft">
              <Button type="button" size="xs" variant="ghost" disabled={resuming || projectCompacting}
                onClick={() => {
                  setResuming(true)
                  void onResumeDraft().catch(() => onNotice?.('未能建立新会话，请稍后重试。')).finally(() => setResuming(false))
                }}>{resuming ? '正在整理续做草稿…' : '在新会话续做'}</Button>
              <span>可换引擎，确认后发送</span>
            </div>
          )}

          {/* 只有无法通过聊天停止的工程任务（如独立出片渲染）或正在停止中时才锁死整个输入区；
              正在跑创作回合时保留输入框可输入（支持立即插话 / 排队追问）并提供停止键。 */}
          <div className="fw-compose" data-locked={composerHardLocked || undefined}>
            {/* 只在**同一条版本序列**内才提示「历史」。
                原先 `preview.revision !== stageLead.revision` 跨来源比较：
                看着场景 v4、而列表首项是试片 v2 时也会报「正在查看历史 v4」，
                完全是假警告。跨序列时这里不提示 —— 那不是「旧版本」，
                只是另一个来源的画面。 */}
            {/* 可信度要传下来：后端版本读不到时，只能说「有更新的已知画面」，
                不能说「修改将基于最新工程 vN」—— 那个数字没被确认过。 */}
            {preview && versionSeriesOf(preview) === 'scene'
              && typeof preview.revision === 'number'
              && typeof projectVersionNumber === 'number'
              && preview.revision < projectVersionNumber && (
              <HistoryVersionNotice onRestoreVersion={onRestoreVersion} onViewLead={onViewLead} preview={preview} projectVersionAuthoritative={projectVersionAuthoritative} projectVersionNumber={projectVersionNumber} />
            )}
            {keepNotes && <Button type="button" variant="ghost" size="xs" className="wb-keep-summary" onClick={() => onOpenReview('brief')}>始终保留：{keepNotes}</Button>}
            {adjustPendingConfirm && (
              <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 my-1.5 rounded-lg bg-[color-mix(in_srgb,var(--warn)_10%,transparent)] border border-[color-mix(in_srgb,var(--warn)_25%,transparent)] text-xs text-[var(--warn)]">
                <span>上一轮目标已清除，请选定新目标；或</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  className="px-2 rounded bg-[color-mix(in_srgb,var(--warn)_18%,transparent)] hover:bg-[color-mix(in_srgb,var(--warn)_28%,transparent)] font-medium text-[11px] text-[var(--warn)]"
                  onClick={onConfirmWholeProject}
                >
                  确认整片修改
                </Button>
              </div>
            )}
            {uploadsAvailable && (
              <input ref={uploadInputRef} type="file" multiple hidden
                     accept="image/png,image/jpeg,image/webp,image/gif,video/mp4,video/quicktime,video/webm,audio/mpeg,audio/wav,audio/mp4,audio/x-m4a,audio/flac,audio/ogg,audio/aac,.flac,.ogg,.aac,.srt,.lrc,.md,.txt"
                     onChange={(e) => { addUploadFiles(Array.from(e.target.files ?? [])); e.target.value = '' }} />
            )}
            {lastTodos && (
              <div className="cv3-todo-dock">
                <ChecklistDrawer items={lastTodos} defaultOpen={!isTurnRunning} />
              </div>
            )}
            {(queuedPrompts.length > 0 || (isTurnRunning && canStopCurrent && sessionDraft.draft.text.trim().length > 0)) && (
              <div className="cv3-queue" role="status">
                {!mentionedBotId && isTurnRunning && canStopCurrent && sessionDraft.draft.text.trim().length > 0 && (
                  <div className="cv3-queue-line">
                    <span className="cv3-queue-hint">
                      {runningCreation && !runningCreation.queued
                        ? 'AI 正在制作：这句话可以立即插进当前这一轮，或等它结束后再发'
                        : '当前轮次进行中：这句话可以先排队，等本轮结束后自动发送'}
                    </span>
                    <span className="cv3-queue-actions">
                      {runningCreation && !runningCreation.queued && (
                        <Button size="xs" variant="secondary" disabled={steering} onClick={() => { void steerPrompt(sessionDraft.draft.text) }}>
                          {steering ? '插话中…' : '立即插话'}
                        </Button>
                      )}
<Button size="xs" variant="ghost" disabled={Boolean(resolved.blockReason || (discussing && !resolved.readOnlyPlan))} onClick={() => enqueuePrompt(sessionDraft.draft.text)}>排队发送</Button>
                    </span>
                  </div>
                )}
                {queuedPrompts.length > 0 && (
                  <div className="cv3-queue-card">
                    <div className="cv3-queue-card-head">
                      <span className="cv3-queue-card-title">待发送 · {queuedPrompts.length}</span>
                      <span className="cv3-queue-card-status">
                        {queuePausedByStop ? '已暂停' : '本轮结束后发送'}
                        {queuePausedByStop && !isTurnRunning && (
                          <Button size="xs" variant="ghost" className="cv3-queue-resume" onClick={resumeQueuedPrompts}>继续</Button>
                        )}
                      </span>
                    </div>
                    <ul className="cv3-queue-list">
                      {queuedPrompts.map((item, idx) => (
                        <li key={item.id} className="cv3-queue-item">
                          <span className="cv3-queue-index num">{idx + 1}</span>
                          <span className="cv3-queue-text">{item.text}<small className="ml-2 text-muted-foreground">{[resolveHarnessBrand(item.engine.harness).short, item.engine.model, formatEffortLabel(item.engine.reasoningEffort), item.engine.executionMode === 'fast' ? '快速' : item.engine.executionMode === 'ultracode' ? 'Ultracode' : ''].filter(Boolean).join(' · ')}</small></span>
                          <Button type="button" variant="ghost" size="icon-xs" className="cv3-queue-x" aria-label="移除这条排队消息"
                                  onClick={() => removeQueuedPrompt(item.id)}>
                            <UiIcon icon={SemIcons.close} size="xs" />
                          </Button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
            <div className="wb-compose-box">
            <ComposeContextBar
              onClearRange={onClearRange}
              onClearReferences={onClearReferences}
              onLocateReference={onLocateReference}
              onOpenResourcePicker={onOpenResourcePicker}
              onRemoveReference={onRemoveReference}
              onResetScope={onResetScope}
              onRestoreVersion={onRestoreVersion}
              onToggleReferenceRole={onToggleReferenceRole}
              onUpdateReference={handleUpdateReference}
              onViewLead={onViewLead}
              preview={preview}
              projectId={projectId}
              projectVersion={projectVersion}
              projectVersionNumber={projectVersionNumber}
              rangeSpan={rangeSpan}
              references={references}
              scope={scope}
              sessionDraft={sessionDraft}
              locked={isTurnRunning || stopping || creationStopping}
            />
            {frameAction && !sessionDraft.draft.targetSnapshot && !isTurnRunning && !stopping && !creationStopping && (
              <FrameShortcut {...frameAction} />
            )}
            <div className="wb-compose-tools">
              <ReferenceChips references={references} locked={isTurnRunning || stopping || creationStopping}
                onRemoveReference={onRemoveReference} onLocateReference={onLocateReference}
                onToggleReferenceRole={onToggleReferenceRole} onUpdateReference={handleUpdateReference} />
            </div>
            {discussing && !resolved.readOnlyPlan && (
              <div className="wb-discussion-mode" role="status">
                {resolved.brand.short} 不支持只读讨论，请切换模型或选择可用权限。
              </div>
            )}
            {!discussing && <CrewMention draft={sessionDraft.draft.text} change={text => sessionDraft.updateDraft({ text })}
              mentionedBotId={mentionedBotId} target={mentionTarget}
              onChoose={id => setMention(id ? { key: sessionDraft.key, id } : undefined)} />}
            <WorkbenchComposer
              key={sessionDraft.key}
              projectId={projectId}
              skillPicker={<SkillPicker choiceKey={currentSession?.id ?? workbenchProjectSkillKey(projectId)} projectId={projectId} compact disabled={isTurnRunning || stopping || creationStopping} />}
              uploading={uploadBusy}
              locked={composerHardLocked}
              onFiles={uploadsAvailable ? addUploadFiles : undefined}
              blockReason={resolved.blockReason || (discussing ? resolved.readOnlyPlanReason : null)}
              discussing={discussing}
              canChangeMode={canChangeMode && !compacting}
              permissionMode={runningCreation?.selection?.permissionMode ?? sessionDraft.draft.permissionMode}
              permissionModes={resolved.permissionModes}
              onMode={mode => changeMode(mode === 'plan' ? 'query' : 'modify', sessionDraft.draft.text, mode)}
              focusRequestKey={focusChatKey}
              addMenu={[
                {
                  id: 'pick',
                  label: '从资源库引用',
                  hint: '素材、参考片或特效技法',
                  icon: SemIcons.library,
                  onSelect: onOpenResourcePicker,
                },
                ...(uploadsAvailable ? [{
                  id: 'upload',
                  label: uploadBusy ? `正在上传 ${uploadPending} 个文件…` : '上传本地文件',
                  hint: '可拖入或粘贴，支持影音、图片、字幕和文本',
                  icon: SemIcons.upload,
                  disabled: uploadBusy,
                  onSelect: openUploadPicker,
                }] : []),
                ...(!discussing ? [{
                  id: 'discuss',
                  label: '规划（只读）',
                  hint: resolved.readOnlyPlan ? '询问或规划，不修改工程' : `${resolved.brand.short} 暂不支持只读模式`,
                  icon: SemIcons.chat,
                  disabled: !canChangeMode || compacting || !resolved.readOnlyPlan,
                  onSelect: () => changeMode('query', sessionDraft.draft.text),
                }] : []),
                {
                  id: 'clear',
                  label: '清空参考素材',
                  hint: '移除本轮已挂接的参考附件',
                  icon: SemIcons.trash,
                  tone: 'danger' as const,
                  separatorBefore: true,
                  disabled: isTurnRunning || stopping || creationStopping || !references.some((r) => r.role !== 'target'),
                  onSelect: onClearReferences,
                },
              ]}
              /* 占位词随模式，与胶囊高亮同一判定（契约 §12.1） */
              placeholder={starting && composeMode === 'modify' ? '描述主题、画面或风格…' : composerPlaceholderFor(composeMode)}
              engineStatusLabel={engineStatusLabel}
              modelPicker={
                <ModelCapsule
                  probe={probe}
                  resolved={resolved}
                  onSelect={setSelection}
                  onModeChange={setMode}
                  disabled={composerHardLocked || projectCompacting}
                  onOpenSettings={onOpenSettings}
                />
              }
              tokens={wbPromptTokens}
              windowSize={wbWindowSize}
              supportsCompact={supportsCompact}
              canCompact={canCompact}
              compacting={compacting}
              onCompact={() => handleCompact()}
              contextPanel={wbMeterPanel}
              busy={sendingQuestion || isTurnRunning || stopping || creationStopping}
              /* 会话回复流或创作回合在跑时都给真实停止键；纯渲染等不可由聊天停止的工程任务仍保持锁定。 */
              canStop={canStopCurrent}
              canRetry={Boolean(retryKind)}
              onRetry={retryLastRound}
              retryLabel={retryKind === 'payload' ? '压缩上下文并继续' : '继续这一轮'}
              stopping={stopping || creationStopping}
              onStop={() => {
                if (queuedPrompts.length > 0) {
                  setQueueState((prev) => (prev.sessionId === activeSidKey ? { ...prev, pausedByStop: true } : prev))
                }
                if (runningCreation) {
                  const target = runningCreation
                  setCreationStoppingId(target.requestId)
                  void creation.cancel(target)
                    .catch((err: unknown) => {
                      const msg = err instanceof Error && err.message.trim() ? err.message.trim() : '停止请求未确认，请重试。'
                      onNotice?.(`未能停止当前制作：${msg}`)
                    })
                    .finally(() => {
                      setCreationStoppingId((cur) => (cur === target.requestId ? null : cur))
                    })
                  return
                }
                const sid = currentSession?.id
                if (!sid) return
                /* 停止必须打到后端：只断本地 SSE 的话，后端进程会继续跑完并落库。
                   失败时如实说明「已停止等待，但后端可能仍在执行」，不谎报停掉。 */
                setStopping(true)
                void chatStreamManager.stop(sid).then((outcome) => {
                  setStopping(false)
                  /* 按后端真实答复分开说，绝不把「没停到」说成「已停止」。
                     supersededRound：后端停掉了，但那条回复已经不在了
                     （刚跑完或已换新一轮），本地没有需要收尾的东西。 */
                  if (outcome.supersededRound) {
                    onNotice?.('这次停止针对的回复已经结束了；如果还有新的回复在生成，请再点一次停止。')
                  } else if (outcome.status === 'not_running') {
                    onNotice?.('这次没有停止到正在运行的回复；回复可能继续，也可能已经结束。请以会话历史里的最新回复为准。')
                  } else if (outcome.status === 'failed') {
                    onNotice?.(`停止请求没有送达（${(outcome.error ?? '').slice(0, 60)}）。回复可能继续，请再点一次停止或查看执行记录。`)
                  }
                })
              }}
              draft={sessionDraft.draft.text}
              /* 「用户在输入」只认真实键入/粘贴：清空、回填、重建这些程序化写入也会派发 input 事件，
                 原先在 onDraftChange 里置真，于是一次程序化写回就把下面的守卫作废，原话被写回草稿（实测间歇复现）。
                 #09：用户一旦键入，立即推进草稿文本版本并取消尚未触发的首页自动发送。 */
              onUserInput={() => {
                typedSinceSubmit.current = true
                noteDraftInput(projectId, currentSession?.id ?? null)
                if (activeHomeTransferRef.current && activeHomeTransferRef.current.sessionId === currentSession?.id) {
                  activeHomeTransferRef.current.cancelled = true
                  setPendingHomeAutoSend(null)
                }
              }}
              onDraftChange={(text) => {
                if (isLateEcho(text)) return
                if (
                  activeHomeTransferRef.current &&
                  activeHomeTransferRef.current.sessionId === currentSession?.id &&
                  text !== activeHomeTransferRef.current.baselineText
                ) {
                  activeHomeTransferRef.current.cancelled = true
                  setPendingHomeAutoSend(null)
                }
                sessionDraft.updateDraft({ text })
              }}
              onFlush={(text) => {
                /* 不把发出前的文本重新写回当前草稿。 */
                if (isLateEcho(text)) return
                sessionDraft.flushText(text)
              }}
              onSubmit={(payload) => {
                const v = payload.text.trim()
                if (!v || sendingQuestion || sendingQuestionRef.current) return
                if (isRestoringDraftImages(sessionDraft.key)) {
                  onNotice?.('正在恢复批注截图，请稍后再发送。')
                  return
                }
                if (pickingNote) {
                  onNotice?.(`请先确认第 ${pickingNote.index + 1} 条批注的新目标，或按 Esc 取消重选。`)
                  return
                }
                if (mentionedBotId && (isTurnRunning || inFlightSendRef.current)) {
                  onNotice?.('请等当前回合完成再委托成员，选区与指派已保留。')
                  return
                }
                if (mentionedBotId && (sessionDraft.draft.attachments.length || references.some(r => r.kind === 'upload'))) {
                  onNotice?.('成员委托使用当前工作稿和选区。请先移除附件或取消指定成员。')
                  return
                }
                if (!mentionedBotId && canStartBrief(v)) {
                  onNotice?.('请补充视频内容或制作要求。')
                  return
                }
                if (resolved.blockReason) {
                  onNotice?.(resolved.blockReason)
                  return
                }
                if (discussing && !resolved.readOnlyPlan) {
                  onNotice?.(resolved.readOnlyPlanReason || '当前引擎暂不支持只读模式（只讨论 / ask），请切换到制作或改用其他引擎。')
                  return
                }
                /* 运行中提交遵循设置里的默认策略：立即插话（失败自动入队）或直接进入追问队列 */
                if (isTurnRunning) {
                  if (canStopCurrent) {
                    if (loadSettings().followUpBehavior === 'steer' && runningCreation && !runningCreation.queued && !steering) {
                      void steerPrompt(v)
                    } else {
                      enqueuePrompt(v)
                    }
                  }
                  return
                }
                /* 上传还没完成就发，文件不会进这次修改：拦住并说明，原话留在输入框 */
                if (uploadBusy) { onNotice?.('附件还在上传，请等上传完成后再发送。'); return }
                /* 用户主动手动发送时取消未触发的首页自动发送 */
                if (activeHomeTransferRef.current) {
                  activeHomeTransferRef.current.cancelled = true
                  setPendingHomeAutoSend(null)
                }
                /* 发出即清空（与原对话页一致）：这一轮可能要跑几分钟，原话一直留在输入框里会被当成没发出去。
                   没发出去时放回原话，用户改一个字就能重发；用户已经开始输入新内容则不覆盖。 */
                /* 发送前记下这次真正要带上的东西：文字、附件、由附件同步上去的三库引用与上传引用。
                   发送成功 → 从引用条撤下已发出的三库引用；发送失败 → 全部放回草稿与引用条。 */
                const submitSid = currentSession?.id ?? null
                const sentAttachments = [...(sessionDraft.draft.attachments ?? [])]
                const sentRefIds = new Set<string>()
                for (const item of sentAttachments) {
                  const ref = draftAttachmentToReference(item)
                  if (ref) sentRefIds.add(ref.id)
                }
                const sentLibraryIds: string[] = []
                const sentUploadIds: string[] = []
                for (const ref of references) {
                  if (ref.kind === 'upload') {
                    /* `+` 按钮直接上传的附件不一定在 sessionDraft.attachments 里，成功发送后也应按上传引用一并撤下 */
                    sentUploadIds.push(ref.id)
                    continue
                  }
                  if (!sentRefIds.has(ref.id)) continue
                  if (ref.role !== 'target') sentLibraryIds.push(ref.id)
                }
                const sentLibraryRefs = references.filter((ref) => ref.kind !== 'upload' && ref.role !== 'target' && sentLibraryIds.includes(ref.id))
                const sentAsk = discussing
                clearComposerDraftPreservingTarget()
                markDraftSent(projectId, submitSid, v)
                const clearedTextVersion = currentFieldVersions(projectId, submitSid).text
                typedSinceSubmit.current = false
                lastSubmitted.current = v
                setFollowSignal((n) => n + 1)
                if (discussing) {
                  sendingQuestionRef.current = true
                  setSendingQuestionState({ sessionId: submitSid, active: true })
                }
                inFlightSendRef.current = true
                void Promise.resolve().then(() => mentionedBotId ? onSubmit(v, { mentionedBotId, mentionedClip }) : onSubmit(v)).catch(() => false).then((ok) => {
                  inFlightSendRef.current = false
                  /* 首次发送会自动建会话，草稿与引用已随之迁到新会话：收尾按新会话算。 */
                  const doneSid = submitSid ?? activeSession.current ?? null
                  if (ok) {
                    if (mentionedBotId) setMention(current => current === mention ? undefined : current)
                    if (sentLibraryIds.length > 0) consumeSessionLibraryReferences(projectId, doneSid, sentLibraryIds)
                    /* 只提问不经过修改提交，已发出的上传引用在这里撤下，避免重复出现在下一轮。 */
                    if (sentAsk && sentUploadIds.length > 0) consumeSessionUploads(projectId, doneSid, sentUploadIds)
                    return
                  }
                  restoreSessionLibraryReferences(projectId, doneSid, sentLibraryRefs)
                  if (typedSinceSubmit.current) return
                  const current = getSessionDraft(projectId, doneSid)
                  if (current.text === '') restoreDraftTextIfUnedited(projectId, doneSid, v, doneSid === submitSid
                    ? clearedTextVersion : currentFieldVersions(projectId, doneSid).text)
                  if (current.attachments.length === 0 && sentAttachments.length > 0) {
                    commitAttachments(projectId, doneSid, sentAttachments)
                  }
                }).finally(() => {
                  if (discussing) {
                    if ((activeSession.current ?? null) === submitSid) {
                      sendingQuestionRef.current = false
                    }
                    setSendingQuestionState((cur) => (cur.sessionId === submitSid ? { sessionId: null, active: false } : cur))
                  }
                })
              }}
            />
            </div>
          </div>
    </aside>
  )
}
