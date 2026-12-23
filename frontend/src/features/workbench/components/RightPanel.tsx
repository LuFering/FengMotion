import { canStartBrief } from '../model/briefFormat'
import { FrameShortcut, type FrameAction } from '@/features/workbench/components/rightpanel/FrameShortcut'
import { type CurrentFilm } from '@/features/workbench/components/rightpanel/MessageFilmstrip'
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { chatStreamManager } from '@/features/chat/services/chatStreamManager'
import { compactSession, fetchSessionContextUsage, steerCreationJob, type SessionContextUsageResult } from '@/features/creation/services/creationClient'
import { useCreationTurns } from '@/features/chat/hooks/thread/useCreationTurns'
import { ChecklistDrawer } from '@/features/chat/components/bencho/Checklist'
import { Button } from '@/shared/ui/button'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
/* 下面几个子组件的引入顺序决定它们样式的注入顺序，与拆分前保持一致，不要调换。 */
import { RightPanelThread } from '@/features/workbench/components/rightpanel/RightPanelThread'
import { LeiBoxComposer, type ContextUsageSnapshot } from '@/features/chat/components/LeiBoxComposer'
import { ContextMeter, type Kind } from '@/features/chat/components/bencho/ContextMeter'
import { SkillPicker } from '@/features/skills/components/SkillPicker'
import { composerPlaceholderFor, selectedComposeMode } from '@/features/chat/model/sendPlan'
import { ComposeContextBar } from '@/features/workbench/components/rightpanel/ComposeContextBar'
import { ReferenceChips } from '@/features/workbench/components/rightpanel/ReferenceChips'
import { HistoryVersionNotice } from '@/features/workbench/components/rightpanel/HistoryVersionNotice'
import { ComposeErrorBar } from '@/features/workbench/components/rightpanel/ComposeErrorBar'
import { ModifySettingsPanel } from '@/features/workbench/components/rightpanel/ModifySettingsPanel'
import { TaskPanel } from '@/features/workbench/components/rightpanel/TaskPanel'
import { SceneTargetFacts } from '@/features/workbench/components/rightpanel/SceneTargetFacts'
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
import { useWorkbenchUploads } from '@/features/workbench/hooks/rightpanel/useWorkbenchUploads'
import { HOME_AUTO_SEND_GATE } from '@/features/chat/model/homeAutoSend'
import {
  clearDraftForAutoSendIfUnedited,
  currentFieldVersions,
  hasDraftTextChangedSince,
  noteDraftInput,
  restoreDraftTextIfUnedited,
} from '@/features/chat/model/draft/draftStore'
import type { UploadReferenceScope } from '@/features/workbench/hooks/review/useReviewContext'
import { draftAttachmentToReference } from '@/features/workbench/model/draftReferences'
import type { WorkbenchHomeTransfer } from '@/features/workbench/Workbench'

import { decideWorkbenchHomeAutoSend, type PendingWorkbenchHomeAutoSend } from '@/features/workbench/model/homeTransfer'
import { loadSettings } from '@/features/settings/model/settings-model'
export type { PendingWorkbenchHomeAutoSend }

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
export function RightPanel({ projectId, target, preview, projectVersionNumber, projectVersionAuthoritative, projectVersion, chat, sideTab, setSideTab, focusChatKey, scope,
  onOpenTask, onBackFromTask,
  constraints, setConstraints, activeTask, cancelTask, records, onSubmit, onQuickAction,
  pending, onStartQueued, onCancelQueued,
  onNavigate, references, onRemoveReference,
  onLocateReference, onToggleReferenceRole, onClearReferences, onAddReferences, onUpdateReference, onScopeChange, onOpenResourcePicker,
  onOpenReview, keepNotes, onResumeRequest,
  sourceMode, realModifyBusy, realModifyError, onClearRealModifyError,
  adjustPendingConfirm, canConfirmWholeProject, onConfirmWholeProject,
  executionPhase = '', unsavedReplies = [], onRetrySaveReply, onRetrySaveAllReplies,
  getRoundOutcome, onClearRoundOutcome,
  homeTransfer = null, onHomeTransferConsumed,
  currentSession,
  engineeringBusy = false,
  onNotice,
  onRetryMessages, isSessionLoading,
  messages, onStartBrief, rangeSpan, onCompareVersions, onShowPreview, onSeekTime, versionVisuals = [], currentFilm, frameAction, draftRender = null, onClearRange, onResetScope,
  onRestoreVersion, onViewLead, sessionDraft, onPersistSteerMessage }:
  { projectId: string; target: AgentReference; preview: StageVisual | null; stageLead?: StageVisual | null; projectVersionNumber?: number | null; projectVersionAuthoritative?: boolean; projectVersion?: ProjectVersionInfo; chat: ChatState; sideTab: SideTab; setSideTab: (v: SideTab) => void; focusChatKey: number
    scope: 'project'|'scene'|'selection'
    scopeShort: string
    onOpenTask: () => void
    onBackFromTask: () => void
    constraints: ModificationConstraints
    setConstraints: React.Dispatch<React.SetStateAction<ModificationConstraints>>
    activeTask: AgentTask | null; cancelTask: (id: string) => void; records: TaskRecord[]
    onSubmit: (p: string) => Promise<boolean>; onQuickAction: (a: (typeof quickActions)[number]) => void
    pending: Array<{ key: string; messageId: string; prompt: string; status: 'waiting' | 'cancelled' }>
    onStartQueued: (key: string) => void; onCancelQueued: (key: string) => void
    onNavigate: (v: ViewId) => void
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
    onStartBrief: (text: string) => void
    messages: import('@/features/chat/hooks/useChat').ChatMessage[]
    currentFilm?: CurrentFilm
    frameAction?: FrameAction
    draftRender?: { dirty: boolean; busy: boolean; onRender: () => void } | null
    onClearRange?: () => void
    onResetScope?: () => void
    onRestoreVersion?: (version: number) => void
    onViewLead?: () => void
    sessionDraft: ReturnType<typeof useSessionDraft>
    /** 运行中插话送达后把该条用户消息同步落库，不传时退回仅本地追加 */
    onPersistSteerMessage?: (sessionId: string, text: string, idempotencyKey: string) => Promise<void>
    }) {
  /* ── 输入框里的引擎 / 模型 / 推理强度 ──
     与对话界面同一套派生逻辑：模型列表以**后端目录**为准
     （`/api/harnesses/{id}/models`），本地 harness.models 只是产品侧写的名字，
     与 DSH 实际路由的模型对不上。 */
  const { harnessLoading, backendModels, effectiveModel, composerHarnesses, selectedHarness, setHarnessId, setModel, setWorkbenchEffort, workbenchEffort } = useComposerEngine()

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
  const isTurnRunning = replyStreamActive || Boolean(runningCreation) || engineeringBusy
  const canStopCurrent = replyStreamActive || Boolean(runningCreation)
  const composerHardLocked = (engineeringBusy && !runningCreation) || stopping || creationStopping

  /* 显式发送 / 插话 / 提问卡作答时递增，通知消息线程回到最新并恢复跟随。 */
  const [followSignal, setFollowSignal] = useState(0)

  /* 运行中追问排队（对齐原对话页 ConversationComposerSeat）：
     按会话 id 隔离，切会话即自动归零不串发；点停止时暂停续发，允许用户确认继续或移除。 */
  const activeSidKey = currentSession?.id ?? null
  const [queueState, setQueueState] = useState<{
    sessionId: string | null
    items: Array<{ id: string; text: string }>
    pausedByStop: boolean
  }>({ sessionId: null, items: [], pausedByStop: false })
  const queuedPrompts = useMemo(
    () => (queueState.sessionId === activeSidKey ? queueState.items : []),
    [queueState.sessionId, queueState.items, activeSidKey],
  )
  const queuePausedByStop = queueState.sessionId === activeSidKey ? queueState.pausedByStop : false
  const [steering, setSteering] = useState(false)

  const clearComposerDraftPreservingTarget = useCallback(() => {
    chat.setDraft('')
    const keptTarget = sessionDraft.draft.targetSnapshot
    sessionDraft.clearDraft()
    if (keptTarget) sessionDraft.updateDraft({ targetSnapshot: keptTarget })
  }, [chat, sessionDraft])

  const enqueuePrompt = useCallback((raw: string) => {
    const clean = raw.trim()
    if (!clean) return
    setQueueState((prev) => {
      const base = prev.sessionId === activeSidKey ? prev.items : []
      return {
        sessionId: activeSidKey,
        items: [...base, { id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, text: clean }],
        pausedByStop: false,
      }
    })
    clearComposerDraftPreservingTarget()
  }, [activeSidKey, clearComposerDraftPreservingTarget])

  const removeQueuedPrompt = useCallback((id: string) => {
    setQueueState((prev) => {
      if (prev.sessionId !== activeSidKey) return prev
      return { ...prev, items: prev.items.filter((q) => q.id !== id) }
    })
  }, [activeSidKey])

  const resumeQueuedPrompts = useCallback(() => {
    setQueueState((prev) => (prev.sessionId === activeSidKey ? { ...prev, pausedByStop: false } : prev))
  }, [activeSidKey])

  /* 立即插话（对齐 T3 Code / 原对话页 steer）：直接送进正在执行的引擎回合；未送达或异常时自动退回排队，不丢用户输入。 */
  const steerPrompt = useCallback(async (raw: string) => {
    const clean = raw.trim()
    if (!clean || !runningCreation || runningCreation.queued || steering) return
    setSteering(true)
    try {
      const result = await steerCreationJob(projectId, runningCreation.requestId, clean)
      if (!result.delivered) {
        enqueuePrompt(clean)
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
      enqueuePrompt(clean)
    } finally {
      setSteering(false)
    }
  }, [runningCreation, steering, projectId, activeSidKey, onPersistSteerMessage, chat, clearComposerDraftPreservingTarget, enqueuePrompt, onNotice])

  /* 线程内提问卡作答 / 样帧选择：不污染输入框草稿，直接提交并恢复贴底跟随。 */
  const handleThreadSend = useCallback((text: string) => {
    const clean = text.trim()
    if (!clean || isTurnRunning || stopping || creationStopping) return
    setFollowSignal((n) => n + 1)
    void onSubmit(clean)
  }, [isTurnRunning, stopping, creationStopping, onSubmit])

  /* 失败/停止轮次的一键重试（操作条 & 成片卡）：复用最近一条用户要求重新提交。 */
  const handleRetryLastRound = useCallback(() => {
    if (isTurnRunning || stopping || creationStopping) return
    const lastUser = [...messages].reverse().find((m) => m.role === 'user' && m.text.trim())
    if (!lastUser) return
    setFollowSignal((n) => n + 1)
    void onSubmit(lastUser.text.trim())
  }, [isTurnRunning, stopping, creationStopping, messages, onSubmit])

  const starting = !preview && !draftRender && !activeLive && !engineeringBusy && !runningCreation && messages.length === 0 && !isSessionLoading
  const composeMode = selectedComposeMode(sessionDraft.draft.targetSnapshot, sessionDraft.draft.intentAction)
  const { busy: uploadBusy, pending: uploadPending, inputRef: uploadInputRef, openPicker: openUploadPicker, addFiles: addUploadFiles, addItems: addUploadItems, available: uploadsAvailable } = useWorkbenchUploads({
    projectId,
    sessionId: currentSession?.id ?? null,
    references,
    onAdd: onAddReferences,
    onNotice,
  })
  const drainNextQueued = useEffectEvent(() => {
    if (isTurnRunning || stopping || creationStopping || uploadBusy || queuePausedByStop || queuedPrompts.length === 0) return
    const [next, ...rest] = queuedPrompts
    setQueueState({ sessionId: activeSidKey, items: rest, pausedByStop: false })
    setFollowSignal((n) => n + 1)
    void onSubmit(next.text)
  })
  useEffect(() => {
    if (isTurnRunning || stopping || creationStopping || uploadBusy || queuePausedByStop || queuedPrompts.length === 0) return
    const timer = window.setTimeout(() => { drainNextQueued() }, 0)
    return () => window.clearTimeout(timer)
  }, [isTurnRunning, stopping, creationStopping, uploadBusy, queuePausedByStop, queuedPrompts.length, activeSidKey])

  /* 最新任务清单（todo_write 整表替换）：停靠在输入框正上方，与原对话页一致。 */
  const lastTodos = useMemo(
    () => [...messages].reverse().find((m) => m.todos && m.todos.length > 0)?.todos ?? null,
    [messages],
  )
  const handleUpdateReference = useMemo(
    () => onUpdateReference ? (ref: AgentReference) => onUpdateReference(ref, { projectId, sessionId: currentSession?.id ?? null }) : undefined,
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
  // 交接身份由项目和会话决定；只在处理交接时读取最新的草稿写入器与上传器。
  const acceptTransfer = useEffectEvent(() => {
    if (!homeTransfer || homeTransfer.projectId !== projectId) return
    if (currentSession?.id !== homeTransfer.sessionId) return
    if (consumedTransferRef.current === homeTransfer.sessionId) return
    consumedTransferRef.current = homeTransfer.sessionId
    const transfer = homeTransfer
    sessionDraft.updateDraft({ text: transfer.draft, intentAction: transfer.intent === 'create' ? 'modify' : 'query' })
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
    void addUploadItems(transfer.files.map((item) => ({ file: item.file, purpose: item.purpose }))).then(({ failed, ids }) => {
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
      if (failed > 0 || !text) {
        if (active?.sessionId === transfer.sessionId) activeHomeTransferRef.current = null
        setPendingHomeAutoSend((prev) => (prev?.sessionId === transfer.sessionId ? null : prev))
        return
      }
      setPendingHomeAutoSend({
        sessionId: transfer.sessionId,
        text,
        baselineText,
        baselineTextVersion,
        expectedIds: ids,
      })
    })
  })
  useEffect(() => {
    acceptTransfer()
  }, [homeTransfer, projectId, currentSession?.id])

  useEffect(() => {
    const decision = decideWorkbenchHomeAutoSend({
      pending: pendingHomeAutoSend,
      projectId,
      activeSessionId: currentSession?.id ?? null,
      cancelled: Boolean(activeHomeTransferRef.current?.cancelled),
      uploadBusy,
      engineeringBusy,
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
    const { sessionId, text, baselineText, baselineTextVersion } = pendingHomeAutoSend!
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
    chat.setDraft('')
    const clearedTextVersion = currentFieldVersions(projectId, sessionId).text
    typedSinceSubmit.current = false
    lastSubmitted.current = text
    void onSubmit(text).then((ok) => {
      if (!ok && !typedSinceSubmit.current) {
        restoreDraftTextIfUnedited(projectId, sessionId, text, clearedTextVersion)
      }
    })
  }, [pendingHomeAutoSend, projectId, currentSession?.id, uploadBusy, engineeringBusy, replyStreamActive, stopping, references, sessionDraft.draft.text, chat, onSubmit])

  /* ── 资源库（素材/参考片/特效）投递到草稿的附件同步进工作台引用条 ── */
  useEffect(() => {
    if (!onAddReferences) return
    const items = sessionDraft.draft.attachments ?? []
    if (items.length === 0) return
    const toAdd: AgentReference[] = []
    for (const item of items) {
      const ref = draftAttachmentToReference(item)
      if (!ref) continue
      if (!references.some((existing) => existing.id === ref.id) && !toAdd.some((existing) => existing.id === ref.id)) toAdd.push(ref)
    }
    if (toAdd.length > 0) onAddReferences(toAdd, { projectId, sessionId: currentSession?.id ?? null })
  }, [sessionDraft.draft.attachments, currentSession?.id, projectId, references, onAddReferences])

  /* ── 工作台上下文占用显示 + 手动压缩（与对话页同源，含原生线程历史水位回查） ── */
  const activeSession = useRef(currentSession?.id)
  useLayoutEffect(() => {
    activeSession.current = currentSession?.id
    return () => { activeSession.current = undefined }
  }, [currentSession?.id])
  const [compactingSession, setCompactingSession] = useState<string | null>(null)
  const compacting = !!compactingSession && compactingSession === currentSession?.id
  const [compactedUsage, setCompactedUsage] = useState<{ sessionId: string; promptTokens: number | null; contextWindow: number | null } | null>(null)
  const [sessionUsage, setSessionUsage] = useState<(SessionContextUsageResult & { sessionId: string }) | null>(null)
  if (compactedUsage && compactedUsage.sessionId !== currentSession?.id) setCompactedUsage(null)

  useEffect(() => {
    const sid = currentSession?.id
    if (!projectId || !sid) return
    let alive = true
    void fetchSessionContextUsage(projectId, sid, selectedHarness?.id)
      .then((res) => { if (alive) setSessionUsage({ ...res, sessionId: sid }) })
      .catch(() => {})
    return () => { alive = false }
  }, [projectId, currentSession?.id, selectedHarness?.id, messages.length, compacting])

  const activeSessionUsage = sessionUsage && sessionUsage.sessionId === currentSession?.id ? sessionUsage : null
  const canCompact = Boolean(
    projectId && currentSession?.id && (messages.some((m) => m.role === 'ai') || activeSessionUsage?.hasSession)
    && !isTurnRunning && !stopping && !creationStopping && !compacting,
  )
  const handleCompact = useCallback(() => {
    const sid = currentSession?.id
    if (!projectId || !sid || compacting) return
    setCompactingSession(sid)
    const requestModel = backendModels.some((m) => m.id === effectiveModel) ? effectiveModel : undefined
    void compactSession(projectId, sid, {
      harness: selectedHarness?.id,
      model: requestModel,
      reasoningEffort: workbenchEffort ?? undefined,
    })
      .then((res) => {
        if (activeSession.current !== sid) return
        if ((res.promptTokens && res.promptTokens > 0) || (res.contextWindow && res.contextWindow > 0)) {
          setCompactedUsage({
            sessionId: sid,
            promptTokens: res.promptTokens ?? null,
            contextWindow: res.contextWindow ?? null,
          })
          setSessionUsage((prev) => ({
            sessionId: sid,
            hasSession: true,
            harness: res.harness ?? prev?.harness ?? null,
            promptTokens: res.promptTokens && res.promptTokens > 0 ? res.promptTokens : (prev?.promptTokens ?? null),
            cacheReadTokens: res.promptTokens && res.promptTokens > 0 ? 0 : (prev?.cacheReadTokens ?? null),
            contextWindow: res.contextWindow && res.contextWindow > 0 ? res.contextWindow : (prev?.contextWindow ?? null),
          }))
        }
        const suffix = res.promptTokens && res.promptTokens > 0
          ? `（当前约 ${Math.max(1, Math.round(res.promptTokens / 1000))}K）`
          : ''
        onNotice?.(`${res.message || '上下文已压缩整理'}${suffix}`)
      })
      .catch((err: unknown) => {
        if (activeSession.current === sid) onNotice?.((err instanceof Error && err.message.trim()) || '压缩上下文失败，请稍后重试。')
      })
      .finally(() => setCompactingSession(current => current === sid ? null : current))
  }, [projectId, currentSession?.id, compacting, backendModels, effectiveModel, selectedHarness?.id, workbenchEffort, onNotice])

  const { wbContextUsage, wbPromptTokens, wbMeterPanel } = useMemo(() => {
    const lastUsage = [...messages].reverse().find((m) => m.role === 'ai' && m.usage)?.usage
    const modelWindow = backendModels.find((m) => m.id === effectiveModel)?.contextWindow ?? 0
    const override = compactedUsage && compactedUsage.sessionId === currentSession?.id ? compactedUsage : null
    const promptTokens = override?.promptTokens ?? activeSessionUsage?.promptTokens ?? lastUsage?.promptTokens ?? null
    const windowSize = override?.contextWindow ?? activeSessionUsage?.contextWindow ?? lastUsage?.contextWindow ?? modelWindow
    const breakdown = lastUsage?.breakdown ?? null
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
    const usage: ContextUsageSnapshot | null = windowSize > 0 && promptTokens !== null && promptTokens > 0
      ? { context_window: windowSize, blocks: [], projected_request_tokens: promptTokens }
      : null
    const hasRealTokens = kinds.length > 0 && promptTokens !== null && promptTokens > 0
    const effectiveWindowK = windowSize > 0
      ? Math.round(windowSize / 1000)
      : hasRealTokens
        ? Math.max(1, Math.ceil(promptTokens / 1000))
        : 100
    const panel = hasRealTokens ? (
      <ContextMeter
        kinds={kinds}
        windowK={effectiveWindowK}
        windowKnown={windowSize > 0}
        hasData={hasRealTokens}
        style="Bar"
        onCompact={projectId && currentSession?.id ? handleCompact : undefined}
        compacting={compacting}
        canCompact={canCompact}
      />
    ) : null
    return { wbContextUsage: usage, wbPromptTokens: promptTokens ?? undefined, wbMeterPanel: panel }
  }, [messages, backendModels, effectiveModel, compactedUsage, activeSessionUsage, currentSession?.id, projectId, handleCompact, compacting, canCompact])

  return (
    <aside className="fw-panel" aria-label="AI 对话">
      {/* 标题与页签栏已上移到底座（ConsoleChrome）：三个面板共用同一条页签，
          否则切到「场景版本」时整条页签会跟着旧面板一起消失。 */}

      {sideTab === 'scene' ? (<SceneTargetFacts preview={preview} setSideTab={setSideTab} target={target} />
      ) : sideTab === 'chat' ? (
        <>
          <RightPanelThread
            starting={starting}
            onStartBrief={canStartBrief(sessionDraft.draft.text) && !isTurnRunning && !stopping && !creationStopping ? onStartBrief : undefined}
            onPickResource={onOpenResourcePicker}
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
            records={records}
            unsavedReplies={unsavedReplies}
            versionVisuals={versionVisuals}
            draftRender={draftRender}
            onShowPreview={onShowPreview}
            onSeekTime={onSeekTime}
            onCompareVersions={onCompareVersions}
            send={handleThreadSend}
            retryLastRound={handleRetryLastRound}
            followSignal={followSignal}
          />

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
            {keepNotes && <button type="button" className="wb-keep-summary" onClick={() => onOpenReview('brief')} title={keepNotes}>始终保留：{keepNotes}</button>}
            {adjustPendingConfirm && (
              <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 my-1.5 rounded-lg bg-[color-mix(in_srgb,var(--warn)_10%,transparent)] border border-[color-mix(in_srgb,var(--warn)_25%,transparent)] text-xs text-[var(--warn)]">
                <span>上一轮目标已清除，请选定新目标；或</span>
                <button
                  type="button"
                  className="px-2 py-0.5 rounded bg-[color-mix(in_srgb,var(--warn)_18%,transparent)] hover:bg-[color-mix(in_srgb,var(--warn)_28%,transparent)] font-medium text-[11px] text-[var(--warn)] transition-colors"
                  onClick={onConfirmWholeProject}
                >
                  确认整片修改
                </button>
              </div>
            )}
            {uploadsAvailable && (
              <input ref={uploadInputRef} type="file" multiple hidden
                     accept="image/png,image/jpeg,image/webp,image/gif,video/mp4,video/quicktime,video/webm,audio/mpeg,audio/wav,audio/mp4,audio/x-m4a"
                     onChange={(e) => { addUploadFiles(Array.from(e.target.files ?? [])); e.target.value = '' }} />
            )}
            {lastTodos && (
              <div className="cv3-todo-dock">
                <ChecklistDrawer items={lastTodos} defaultOpen={!isTurnRunning} />
              </div>
            )}
            {(queuedPrompts.length > 0 || (isTurnRunning && canStopCurrent && sessionDraft.draft.text.trim().length > 0)) && (
              <div className="cv3-queue" role="status">
                {isTurnRunning && canStopCurrent && sessionDraft.draft.text.trim().length > 0 && (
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
                      <Button size="xs" variant="ghost" onClick={() => enqueuePrompt(sessionDraft.draft.text)}>排队发送</Button>
                    </span>
                  </div>
                )}
                {queuedPrompts.length > 0 && (
                  <ul className="cv3-queue-list">
                    {queuedPrompts.map((item, idx) => (
                      <li key={item.id} className="cv3-queue-item">
                        <span className="cv3-queue-index num">{idx + 1}</span>
                        <span className="cv3-queue-text" title={item.text}>{item.text}</span>
                        <span className="cv3-queue-meta">{queuePausedByStop ? '已暂停' : '本轮结束后发送'}</span>
                        {queuePausedByStop && idx === 0 && !isTurnRunning && (
                          <Button size="xs" variant="ghost" className="cv3-queue-resume" onClick={resumeQueuedPrompts}>继续发送</Button>
                        )}
                        <button type="button" className="cv3-queue-x" aria-label="移除这条排队消息"
                                onClick={() => removeQueuedPrompt(item.id)}>
                          <UiIcon icon={SemIcons.close} size="xs" />
                        </button>
                      </li>
                    ))}
                  </ul>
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
              <SkillPicker choiceKey={currentSession?.id} projectId={projectId} disabled={isTurnRunning || stopping || creationStopping} />
            </div>
            <LeiBoxComposer
              focusRequestKey={focusChatKey}
              /* 「引用资源 / 清空引用」并进输入框内左下的「+」（R5 F4-1），不再在输入区上方单占一行 */
              addMenu={[
                { id: 'pick', label: '引用资源（素材 / 参考片 / 特效）', onSelect: onOpenResourcePicker },
                ...(uploadsAvailable ? [{ id: 'upload', label: uploadBusy ? `正在上传 ${uploadPending} 个文件…` : '上传图片 / 视频 / 音频', disabled: uploadBusy, onSelect: openUploadPicker }] : []),
                { id: 'clear', label: '清空参考素材', disabled: isTurnRunning || stopping || creationStopping || !references.some((r) => r.role !== 'target'), onSelect: onClearReferences },
                ...(projectId && currentSession?.id ? [{
                  id: 'compact',
                  label: compacting ? '正在压缩上下文…' : '压缩上下文',
                  disabled: !canCompact || compacting,
                  onSelect: handleCompact,
                }] : []),
              ]}
              /* 占位词随模式，与胶囊高亮同一判定（契约 §12.1） */
              placeholder={starting && composeMode === 'modify' ? '想做一支什么样的视频？' : composerPlaceholderFor(composeMode)}
              harnesses={composerHarnesses}
              harnessLoading={harnessLoading}
              harness={selectedHarness?.id}
              onHarnessChange={setHarnessId}
              selectedModel={backendModels.length ? effectiveModel : undefined}
              onModelChange={setModel}
              onThinkingChange={setWorkbenchEffort}
              selectedEffort={workbenchEffort}
              modelTrigger="pill"
              showContextRing={Boolean(wbContextUsage || (typeof wbPromptTokens === 'number' && wbPromptTokens > 0))}
              contextUsage={wbContextUsage}
              contextUsageFallbackTokens={wbPromptTokens}
              contextPanel={wbMeterPanel}
              busy={isTurnRunning || stopping || creationStopping}
              /* 会话回复流或创作回合在跑时都给真实停止键；纯渲染等不可由聊天停止的工程任务仍保持锁定。 */
              canStop={canStopCurrent}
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
                /* 发出后输入框失焦 / 重建时，官方组件会把框里还没来得及清掉的原话 flush 回草稿：这一次不收。 */
                if (isLateEcho(text)) return
                sessionDraft.flushText(text)
              }}
              onSubmit={(payload) => {
                const v = payload.text.trim()
                if (!v) return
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
                clearComposerDraftPreservingTarget()
                const clearedTextVersion = currentFieldVersions(projectId, currentSession?.id ?? null).text
                typedSinceSubmit.current = false
                lastSubmitted.current = v
                setFollowSignal((n) => n + 1)
                void onSubmit(v).then((ok) => {
                  if (!ok && !typedSinceSubmit.current) {
                    restoreDraftTextIfUnedited(projectId, currentSession?.id ?? null, v, clearedTextVersion)
                  }
                })
              }}
            />
            </div>
            {realModifyError ? (
              <ComposeErrorBar adjustPendingConfirm={adjustPendingConfirm} canConfirmWholeProject={canConfirmWholeProject} onClearRealModifyError={onClearRealModifyError} onConfirmWholeProject={onConfirmWholeProject} realModifyError={realModifyError} />
            ) : null}
          </div>
        </>
      ) : sideTab === 'task' ? (
        <TaskPanel activeTask={activeTask} records={records} cancelTask={cancelTask}
                   scope={scope} constraints={constraints}
                   onResumeRequest={onResumeRequest} onBack={onBackFromTask} />
      ) : (
        <ModifySettingsPanel
          constraints={constraints}
          onNavigate={onNavigate}
          onOpenReview={onOpenReview}
          onQuickAction={onQuickAction}
          onScopeChange={onScopeChange}
          preview={preview}
          scope={scope}
          setConstraints={setConstraints}
          setSideTab={setSideTab}
          sourceMode={sourceMode}
        />
      )}
    </aside>
  )
}
