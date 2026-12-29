import { RoundCrew } from '@/features/bots/components/CrewCards'
import { MessageFilmstrip, type CurrentFilm } from '@/features/workbench/components/rightpanel/MessageFilmstrip'
import { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { EyeTracker } from '@/features/workbench/components/EyeTracker'
import { LiveRunStatus } from '@/features/chat/components/conversation/LiveRunStatus'
import { useCheckpoints } from '@/features/chat/hooks/thread/useCheckpoints'
import { CheckpointDrawer } from '@/features/chat/components/CheckpointDrawer'
import { stripEchoedRange } from '@/features/chat/model/userBubbleText'
import { parseTimecodeSeconds } from '@/features/chat/model/timecodeTokens'
import { useScrollFollow } from '@/features/chat/hooks/thread/useScrollFollow'
import { TurnApprovals } from '@/features/chat/components/conversation/ApprovalCard'
import { AiMessageBlock } from '@/features/chat/components/conversation/AiMessageBlock'
import { useCreationTurns } from '@/features/chat/hooks/thread/useCreationTurns'
import { buildThreadItems } from '@/features/chat/model/threadItems'
import { creationLiveAgentPhase, creationPhaseLabel, type CreationTurn, type RenderOutcome, outcomeFromStoredRender, shippedInVersion } from '@/features/chat/model/creationTurn'
import { RenderCard } from '@/features/chat/components/RenderCard'
import { onProjectRendered } from '@/features/project/services/projectRenderEvents'
import { HintTooltip } from '@/shared/ui/tooltip'
import { Button } from '@/shared/ui/button'
import type { StageVisual } from '@/features/workbench/model/stageVisual'
import '@/features/workbench/components/console/console.css'
import { ChatMessage, ChatSkeleton } from '@/features/chat/components'
import { TASK_STATUS_LABEL } from '@/shared/lib/status'
import { RequestSnapshot } from '@/features/workbench/components/WorkbenchReview'
import type { TaskRecord } from '@/features/creation/hooks/useAgentTasks'
import type { AgentTask, TaskEvent, TaskRequest } from '@/api/studioApi'
import type { Session } from '@/features/chat/model/sessionMapping'
import type { ChatMessage as ThreadMessage } from '@/features/chat/hooks/useChat'

const BRIEF_EXAMPLE = '清晨，阳光透过咖啡店的玻璃窗落在吧台上。镜头缓缓推近，定格在第一杯拿铁的拉花上。'

type ThreadRef = NonNullable<ThreadMessage['references']>[number]
type FrameFields = { kind?: string; label?: string; timeSeconds?: number; endTimeSeconds?: number; timecode?: string; source?: { revision?: number } }
type FrameChip = { time?: string; startSeconds?: number; version?: number; title: string }

function frameChipOf(ref: unknown): FrameChip | null {
  const r = ref as FrameFields | null
  if (!r) return null
  const title = `引用：${r.label ?? ''}`
  if (r.kind === 'preview') {
    const startSeconds = typeof r.timeSeconds === 'number' && Number.isFinite(r.timeSeconds) ? r.timeSeconds : undefined
    const start = startSeconds !== undefined ? startSeconds.toFixed(2) : undefined
    const time = start && typeof r.endTimeSeconds === 'number' ? `${start}–${r.endTimeSeconds.toFixed(2)}` : start
    const version = typeof r.source?.revision === 'number' ? r.source.revision : undefined
    return time !== undefined || version !== undefined ? { time, startSeconds, version, title } : null
  }
  if (typeof r.timecode === 'string' && r.timecode) {
    const startRaw = r.timecode.split(/[–—~～−-]/)[0] ?? ''
    const parsed = parseTimecodeSeconds(startRaw)
    return { time: r.timecode, startSeconds: parsed ?? undefined, title }
  }
  return null
}

function FrameChips({ chips, onSeekTime }: { chips: FrameChip[]; onSeekTime?: (seconds: number) => void }) {
  return (
    <>
      {chips.map((chip, i) => {
        const key = `${chip.time ?? ''}-${chip.version ?? ''}-${i}`
        const content = (
          <>
            {chip.time !== undefined ? <b>{chip.time}</b> : null}
            {chip.version !== undefined ? <i>v{chip.version}</i> : null}
          </>
        )
        if (chip.startSeconds !== undefined && onSeekTime) {
          const targetSeconds = chip.startSeconds
          const label = chip.time ?? `${targetSeconds.toFixed(2)}s`
          return (
            <Button
              key={key}
              type="button"
              variant="ghost"
              className="wb-ref-chip is-seekable"
              title={`${chip.title}（点击跳转到 ${label}）`}
              aria-label={`跳转到引用时间点 ${label}`}
              onClick={() => onSeekTime(targetSeconds)}
            >
              {content}
            </Button>
          )
        }
        return (
          <span key={key} className="wb-ref-chip" title={chip.title}>
            {content}
          </span>
        )
      })}
    </>
  )
}

function clockOf(at: number): string {
  return new Date(at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
}

const GENERIC_TARGET_LABELS = new Set(['', '工作台创作修改', '整片工程修改'])

/** 泛化的项目级默认目标引用（未指向具体批注、片段或时间段），不在用户气泡上方展示标签。 */
function isGenericTargetReference(ref: Pick<ThreadRef, 'role' | 'kind' | 'label'>): boolean {
  if (ref.role !== 'target' || ref.kind !== 'project') return false
  return GENERIC_TARGET_LABELS.has((ref.label ?? '').trim())
}

/** 独立 memo 化的用户消息行：流式输出期间历史用户消息零重渲染。 */
const UserMessage = memo(function UserMessage({ m, onSeekTime }: { m: ThreadMessage; onSeekTime?: (seconds: number) => void }) {
  const { chips, plain } = useMemo(() => {
    const nextChips: FrameChip[] = []
    const seen = new Set<string>()
    const nextPlain: ThreadRef[] = []
    for (const ref of m.references ?? []) {
      if (isGenericTargetReference(ref)) continue
      const chip = frameChipOf(ref)
      if (!chip) { nextPlain.push(ref); continue }
      const key = ref.id || `${chip.time ?? ''}|${chip.version ?? ''}|${chip.title}`
      if (seen.has(key)) continue
      seen.add(key)
      nextChips.push(chip)
    }
    return { chips: nextChips, plain: nextPlain }
  }, [m.references])
  const referenceSummary = useMemo(
    () => (plain.length ? plain.map((r) => r.label || r.kind) : undefined),
    [plain],
  )
  return (
    <div className="wb-user-turn" data-round-id={m.id} tabIndex={-1}>
      <ChatMessage role="user" text={stripEchoedRange(m.text, m.references)} at={m.at}
        bubbleLead={chips.length ? <FrameChips chips={chips} onSeekTime={onSeekTime} /> : undefined}
        referenceSummary={referenceSummary} />
    </div>
  )
})

export interface RightPanelThreadProps {
  onStartBrief?: (text: string) => void
  starter?: {
    pick: () => void
    discuss?: () => void
    browse?: () => void
    projectHasWorkflow?: boolean
    stepWorkflow?: boolean
  }
  starting?: boolean
  discussing?: boolean
  activeDone: boolean
  activeLive: boolean
  activeRecord: TaskRecord | null
  activeTask: AgentTask | null
  cancelTask: (id: string) => void
  currentSession: Session | null | undefined
  executionPhase: string
  getRoundOutcome: ((userMessageId: string | undefined) => { reply: string; userMessageId: string; requestId?: string } | null) | undefined
  isSessionLoading: boolean | undefined
  latestEvent: TaskEvent | undefined
  messages: ThreadMessage[]
  onCancelQueued: (key: string) => void
  onClearRoundOutcome: ((userMessageId: string) => void) | undefined
  onOpenTask: () => void
  onResumeRequest: (request: TaskRequest) => void
  onRetryMessages: ((sessionId: string) => void) | undefined
  onRetrySaveAllReplies: (() => void) | undefined
  onRetrySaveReply: ((item?: any) => void) | undefined
  onStartQueued: (key: string) => void
  pending: { key: string; messageId: string; prompt: string; status: 'waiting' | 'cancelled' }[]
  projectId: string
  realModifyBusy: boolean
  /** 正在出片时为出片开始时间（毫秒）：底部状态写「正在出片」并从这里计时，不沿用上一条消息的时间 */
  renderStartedAt?: number | null
  records: TaskRecord[]
  unsavedReplies: { userMessageId: string; reply: string; sessionId: string; requestId?: string }[]
  /** 场景版本画面：紧凑成片条「播放此版 / 对比上一版」按版本号找它 */
  versionVisuals?: StageVisual[]
  onShowPreview?: (visual: StageVisual) => void
  onCompareVersions?: (before: StageVisual, after: StageVisual) => void
  /** 点击回复中的时间码胶囊或用户引用筹码时跳转到监看播放头 */
  onSeekTime?: (seconds: number) => void
  /** 工作稿有未出片改动时的出片入口（与顶栏同一份）：只挂在最后一轮 */
  currentFilm?: CurrentFilm
  draftRender?: { dirty: boolean | null; rendering: boolean; renderLabel?: string } | null
  /** 提问卡 / 样帧选择直接回发消息，发出后自动恢复贴底跟随 */
  send?: (text: string) => void
  /** 失败或停止后重试最后一轮 */
  retryLastRound?: () => void
  /** 用户主动发送/插话时递增，强制回到底部恢复跟随 */
  followSignal?: number
  /** 源码检查点回退成功：工作稿已被改写，由工作台刷新画面与工作稿状态 */
  onSourceReverted?: () => void
}

/**
 * 工作台右栏的消息线程：历史加载中/失败/空会话三种状态，用户与 AI 消息及排队请求，
 * 以及本轮结论、执行进度、回复补存、轮次检查点与任务结果等随消息流出现的提示。
 */
export function RightPanelThread(props: RightPanelThreadProps) {
  return <ThreadView {...props} />
}

/** 只挂载会话消息流。工作台的队列、回退检查点和任务管理由原面板持有。 */
export interface ExecutionThreadProps extends Pick<RightPanelThreadProps,
  'projectId' | 'messages' | 'realModifyBusy' | 'executionPhase' | 'onRetryMessages' | 'send' | 'retryLastRound' | 'followSignal'> {
  currentSession: Pick<Session, 'id' | 'origin' | 'messagesLoaded' | 'messagesError'>
  execution: {
    author: string
    face: ReactNode
    readOnly: ReadonlySet<string>
    scrollKey: string
    startedAt?: number
    onCancel?: () => Promise<void>
  }
}

type ThreadViewProps = (RightPanelThreadProps & { execution?: never }) | (ExecutionThreadProps & {
  [K in Exclude<keyof RightPanelThreadProps, keyof ExecutionThreadProps>]?: never
})

export function ExecutionThread(props: ExecutionThreadProps) {
  return <ThreadView {...props} />
}

function ThreadView({ execution, starter, onStartBrief, starting, discussing, activeDone, activeLive, activeRecord, activeTask, cancelTask, currentSession, executionPhase, getRoundOutcome, isSessionLoading, latestEvent, messages, onCancelQueued, onClearRoundOutcome, onOpenTask, onResumeRequest, onRetryMessages, onRetrySaveAllReplies, onRetrySaveReply, onStartQueued, pending = [], projectId, realModifyBusy, renderStartedAt: _renderStartedAt = null, records = [], unsavedReplies = [], versionVisuals = [], onShowPreview, onCompareVersions, onSeekTime, currentFilm, draftRender = null, send, retryLastRound, followSignal = 0, onSourceReverted }: ThreadViewProps) {
  /* 跟随最新内容与「回到最新」：规则与原对话页同一套（useScrollFollow） */
  const scrollRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const { away, toBottom } = useScrollFollow(scrollRef, contentRef, execution?.scrollKey ?? currentSession?.id ?? null, '[data-question-form-interactive="true"]')
  /* 与原对话页同一份创作回合与同一套条目编排 */
  const creation = useCreationTurns(projectId, currentSession?.id)
  const prevRunningReqRef = useRef<string | null>(null)
  useEffect(() => {
    const curReq = creation.running?.requestId ?? null
    const prevReq = prevRunningReqRef.current
    prevRunningReqRef.current = curReq
    if (!execution && prevReq && prevReq !== curReq && currentSession?.origin === 'server' && currentSession.id) {
      onRetryMessages?.(currentSession.id)
    }
  }, [creation.running?.requestId, currentSession?.origin, currentSession?.id, onRetryMessages, execution])
  const items = useMemo(() => buildThreadItems(messages, creation.turnOf, (turn, user): ThreadMessage => {
    const live = creation.liveProgressOf(turn)
    return {
      id: `turn-${user.id}`, role: 'ai', text: creation.progressOf(turn) ?? turn.reply ?? turn.narration ?? '',
      ...(live?.toolCalls?.length ? { executedTools: live.toolCalls } : {}),
      ...(live?.reasoningSegments?.length ? { thinkingSegments: live.reasoningSegments } : {}),
      ...(live?.diagnostics?.length ? { diagnostics: live.diagnostics } : {}),
      ...(turn.cancelled ? { stopped: true } : {}),
      taskId: user.id, projectId, sessionId: currentSession?.id, at: turn.startedAt ?? undefined, streaming: turn.running,
    }
  }), [messages, creation, projectId, currentSession?.id])

  const last = messages[messages.length - 1]
  const replying = last?.role === 'ai' && last.streaming === true
  const running = realModifyBusy || replying || Boolean(creation.running)

  /* 切到原本就在跑的会话时，保留该会话记住的阅读位置不强行拉底；
     在当前会话中新发起一轮（running 从 false → true）或显式发送/插话（followSignal 递增）才回到底部恢复跟随。 */
  const prevSessionForFollowRef = useRef<string | null>(currentSession?.id ?? null)
  const prevRunningForFollowRef = useRef(running)
  const prevFollowSignalRef = useRef(followSignal)
  useEffect(() => {
    const sid = currentSession?.id ?? null
    const switchedSession = prevSessionForFollowRef.current !== sid
    prevSessionForFollowRef.current = sid
    const startedNewRound = !switchedSession && !prevRunningForFollowRef.current && running
    prevRunningForFollowRef.current = running
    const explicitFollow = prevFollowSignalRef.current !== followSignal
    prevFollowSignalRef.current = followSignal
    if (startedNewRound || explicitFollow) toBottom()
  }, [currentSession?.id, running, followSignal, toBottom])

  const sendAndFollow = useMemo(
    () => (send ? (text: string) => { toBottom(); send(text) } : undefined),
    [send, toBottom],
  )

  /* 改动与回退检查点（CheckpointDrawer）：每轮结束或项目出新版本时轻量刷新，运行中不显示。 */
  const [checkpointTick, setCheckpointTick] = useState(0)
  const prevCheckpointRunningRef = useRef(running)
  useEffect(() => {
    const wasRunning = prevCheckpointRunningRef.current
    prevCheckpointRunningRef.current = running
    if (wasRunning && !running) setCheckpointTick((n) => n + 1)
  }, [running])
  useEffect(() => onProjectRendered((event) => {
    if (event.projectId === projectId) setCheckpointTick((n) => n + 1)
  }), [projectId])

  const { data: checkpoints, refresh: refreshCheckpoints } = useCheckpoints(
    !execution && !running && items.length ? projectId : null, checkpointTick)
  const byRound = new Map<string, ReactNode>()
  let unmatched: ReactNode = null
  if (checkpoints?.items.length) {
    const requests = new Map(items.flatMap(item => {
      if (item.kind === 'user') return []
      const id = item.turn?.requestId ?? item.m.render?.requestId
      return id ? [[id, item.key] as const] : []
    }))
    checkpoints.items.forEach((cp, index) => {
      const key = cp.requestId && (!cp.sessionId || cp.sessionId === currentSession?.id) ? requests.get(cp.requestId) : undefined
      if (!key && index !== 0) return
      const drawer = <CheckpointDrawer key={cp.id} projectId={projectId} matched={!!key} latestInProject={index === 0}
        items={index === 0 ? checkpoints.items : [cp]} listError={checkpoints.error}
        refresh={refreshCheckpoints} onReverted={onSourceReverted} />
      if (key) byRound.set(key, drawer)
      else unmatched = drawer
    })
  }

  /* 按 taskId 缓存稳定的 noChange / saveRetry 回调对象，仅随消息列表变化重算，
     流式 SSE 每帧 delta 不重建 Map，确保历史 WorkbenchAiBlock / AiMessageBlock 的 React.memo 零击穿。 */
  const noChangeByTaskId = useMemo(() => {
    const map = new Map<string, { onDismiss: () => void }>()
    if (!getRoundOutcome) return map
    for (const m of messages) {
      if (m.role !== 'ai' || !m.taskId) continue
      const outcome = getRoundOutcome(m.taskId)
      if (outcome) {
        map.set(m.taskId, {
          onDismiss: () => onClearRoundOutcome?.(outcome.userMessageId),
        })
      }
    }
    return map
  }, [messages, getRoundOutcome, onClearRoundOutcome])

  const saveRetryByTaskId = useMemo(() => {
    const map = new Map<string, () => void>()
    if (!onRetrySaveReply || unsavedReplies.length === 0) return map
    for (const entry of unsavedReplies) {
      if (entry.userMessageId) {
        map.set(entry.userMessageId, () => onRetrySaveReply(entry))
      }
    }
    return map
  }, [unsavedReplies, onRetrySaveReply])

  const lastUserAt = useMemo(() => [...messages].reverse().find((x) => x.role === 'user')?.at ?? null, [messages])
  /* 出片的计时从开始出片那一刻算；沿用最后一条用户消息的时间会把几小时前的对话也算进去 */
  const runShown = execution ? items.some((i) => i.kind === 'ai' && i.turn?.running) : !!creation.running
  const runLabel = execution && realModifyBusy && !runShown ? executionPhase || '正在响应'
    : realModifyBusy
      ? executionPhase ? creationPhaseLabel(executionPhase) : '正在执行修改'
      : undefined

  return (
    <div className="fw-scroll open-workbench-thread" ref={scrollRef} role="region" aria-label={execution ? '执行流消息' : '对话消息'} tabIndex={0}>
      <div className="open-workbench-messages" ref={contentRef}>
        {/* 消息：AI 不用气泡，用户用 --soft 底（fm-components §9） */}
        {/* 历史读取中状态 */}
        {currentSession && currentSession.origin === 'server' && (isSessionLoading || (!currentSession.messagesLoaded && !currentSession.messagesError)) ? (
          /* 与对话页同一套消息骨架（原先是居中转圈 + 一行字），读完布局不跳 */
          <div className="wb-chat-status py-4 px-1 select-none">
            <ChatSkeleton rows={3} />
          </div>
        ) : currentSession && currentSession.origin === 'server' && currentSession.messagesError ? (
          /* 历史读取失败状态（带重试按钮，区分于空会话） */
          <div className="wb-chat-status flex flex-col items-center justify-center text-center py-10 px-4 select-none">
            <div className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-[color-mix(in_srgb,var(--bad)_12%,transparent)] text-[var(--bad)] mb-2 border border-[color-mix(in_srgb,var(--bad)_25%,transparent)]">
              <UiIcon icon={SemIcons.error} size="md" />
            </div>
            <div className="text-xs text-[var(--bad)] font-medium mb-1">历史消息读取失败</div>
            <div className="text-[11px] text-[var(--tx3)] max-w-[220px] mb-3 leading-relaxed">
              {currentSession.messagesError}
            </div>
            <Button variant="secondary" size="sm"
              type="button"
              onClick={() => onRetryMessages?.(currentSession.id)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-md bg-[var(--hole)] border border-[var(--line)] text-[var(--tx)] hover:bg-[var(--hover)] transition-colors cursor-pointer"
            >
              <UiIcon icon={SemIcons.refresh} size="xs" /> 重新加载
            </Button>
          </div>
        ) : execution && messages.length === 0 ? (
          running ? null : <p className="wb-chat-status">这段会话还没有消息</p>
        ) : messages.length === 0 ? (
          <div className="wb-chat-empty">
            <img className="wb-starter-mark" src="./assets/brand/fengmotion-mark.png" width="40" height="40" alt="" />
            <h2>{discussing ? '先聊想法，不改工程' : starter?.stepWorkflow ? '继续这个项目' : starting ? '想做一支什么样的视频？' : '从画面开始调整'}</h2>
            <p>{discussing ? '说说你想表达什么，一起梳理脚本、风格和节奏。'
              : starter?.stepWorkflow ? '在这里讨论或修改整片。要继续某一步，请从编排进入工作流。'
              : starting ? '描述主题、画面或风格，先做一版工作稿。'
              : '引用画面或选中时间段，说说想调整的地方。'}</p>
            {starting && !discussing && !starter?.stepWorkflow && onStartBrief && (
              <HintTooltip label="将示例放入草稿，编辑后再发送" side="top">
              <Button type="button" size="sm" variant="outline" className="wb-starter-sample" aria-label="用示例"
                onClick={() => onStartBrief(BRIEF_EXAMPLE)}>
                <span className="wb-sample-label"><UiIcon icon={SemIcons.sparkles} size="sm" />咖啡店短片</span>
                <span className="wb-sample-use">用示例<UiIcon icon={SemIcons.arrowDown} size="xs" /></span>
                <span className="wb-sample-copy">{BRIEF_EXAMPLE}</span>
              </Button>
              </HintTooltip>
            )}
            {starting && !discussing && starter && (
              <div className="wb-starter-actions">
                <Button type="button" size="sm" variant="ghost" onClick={starter.pick} aria-label="添加素材或参考片">
                  <UiIcon icon={SemIcons.library} size="sm" /><span>添加素材<span className="wb-starter-extra">或参考片</span></span>
                </Button>
                {starter.browse && <Button type="button" size="sm" variant="ghost" onClick={starter.browse}>
                  <UiIcon icon={SemIcons.workflow} size="sm" />{starter.projectHasWorkflow ? '查看项目工作流' : '浏览工作流'}
                </Button>}
                {starter.discuss && <Button type="button" size="sm" variant="ghost" onClick={starter.discuss}>
                  <UiIcon icon={SemIcons.chat} size="sm" />先聊想法
                </Button>}
              </div>
            )}
          </div>
        ) : (
          <div className="cv3-col wb-thread-col">
          {messages[0]?.at ? (
            <time className="wb-thread-date" dateTime={new Date(messages[0].at).toISOString()}>
              {new Date(messages[0].at).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' })} {clockOf(messages[0].at)}
            </time>
          ) : null}
          {items.map((item, index) => item.kind === 'user'
            ? (
              <Fragment key={item.key}>
                {/* 用户气泡与对话页同一个组件；引用资源走它自带的引用摘要，不另画一排标签 */}
                {/* 旧消息正文末尾可能拼过与引用标签同一段范围，显示时去重（R5 F4-3） */}
                <UserMessage m={item.m} onSeekTime={onSeekTime} />
                <RoundCrew messageId={item.m.id} sessionId={currentSession?.id} />
                <RequestSnapshot request={records.find((r) => r.task.id === item.m.taskId)?.request}/>
                {pending.filter((p) => p.messageId === item.m.id).map((p) => (
                  p.status === 'waiting' ? (
                    <div key={p.key} className="wb-queue-note">
                      <span>等待处理 · 当前任务结束后处理</span>
                      <Button type="button" variant="ghost" size="xs" className="wb-queue-action" disabled={activeLive} onClick={() => onStartQueued?.(p.key)}>现在开始</Button>
                      <Button type="button" variant="ghost" size="xs" className="wb-queue-action" onClick={() => onCancelQueued?.(p.key)}>取消</Button>
                    </div>
                  ) : (
                    <div key={p.key} className="wb-queue-note"><span>已取消等待</span></div>
                  )
                ))}
              </Fragment>
            )
            : (() => {
              const isLastItem = index === items.length - 1
              const outcome = creation.outcomeOf(item.userMessageId ?? undefined) ?? outcomeFromStoredRender(item.m.render)
              const readOnly = item.userMessageId && execution?.readOnly.has(item.userMessageId)
              const next = items[index + 1]
              const nextUserText = next?.kind === 'user' ? next.m.text : null
              return (
                /* AI 回合与原对话页同一个组件：过程、正文、操作条、成片卡都一样；
                   历史轮次通过 React.memo 隔离，流式增量只重渲染当前活跃轮次。 */
                <Fragment key={item.key}>
                  <WorkbenchAiBlock
                    checkpoint={byRound.get(item.key)}
                    author={execution?.author}
                    face={execution?.face}
                    m={item.m}
                    isLast={isLastItem}
                    /* 与原对话页同一口径：下一条用户消息是表单答案 / 样帧选择 → 提问卡显示「已回答」 */
                    nextUserText={nextUserText}
                    pending={isLastItem ? running : false}
                    projectId={projectId}
                    turn={item.turn}
                    renderOutcome={readOnly && outcome?.kind === 'edited' ? null : outcome}
                    livePhase={item.turn?.running ? creationLiveAgentPhase(creation.liveProgressOf(item.turn)) : null}
                    versionVisuals={versionVisuals}
                    onShowPreview={onShowPreview}
                    onCompareVersions={onCompareVersions}
                    onSeekTime={onSeekTime}
                    currentFilm={isLastItem ? currentFilm : undefined}
                    draftRender={isLastItem ? draftRender : null}
                    noChange={item.m.taskId ? (noChangeByTaskId.get(item.m.taskId) ?? null) : null}
                    saveRetry={item.m.taskId ? (saveRetryByTaskId.get(item.m.taskId) ?? null) : null}
                    retryLastRound={isLastItem ? retryLastRound : undefined}
                    send={sendAndFollow}
                    onCancelCreation={item.turn?.running ? (execution ? execution.onCancel : creation.cancel) : undefined}
                  />
                  {item.turn && <TurnApprovals key={item.turn.requestId}
                    pending={item.turn.running ? creation.liveProgressOf(item.turn)?.pendingApprovals : undefined} />}
                </Fragment>
              )
            })())}
          {unmatched && <div className="wb-round-result">{unmatched}</div>}
          </div>
        )}

        {/* 兜底：本轮还没有 AI 回复（创作回复尚未落库）时也要能显示结论。
            按「该轮对应的用户消息是否在当前会话里」判断，
            不跨会话沿用 —— 切到别的会话时自然查不到。 */}
        {(() => {
          if (!getRoundOutcome) return null
          if (messages.some((m) => m.role === 'ai')) return null
          const lastUser = [...messages].reverse().find((m) => m.role === 'user')
          if (!lastUser) return null
          const outcome = getRoundOutcome(lastUser.id)
          if (!outcome) return null
          return (
            <div className="wb-ai-attached-note mt-2 flex items-center justify-between gap-2.5 px-3 py-1.5 rounded-lg bg-[var(--hole)] border border-[var(--line)] text-xs text-[var(--tx2)] shadow-sm" role="status">
              <span className="truncate">本轮未改动工程 · 没有新版本</span>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                onClick={() => onClearRoundOutcome?.(outcome.userMessageId)}
                aria-label="关闭"
                className="shrink-0 text-[var(--tx3)] hover:text-[var(--tx)]"
              >
                <UiIcon icon={SemIcons.close} size="xs" />
              </Button>
            </div>
          )
        })()}

        {/* 约束 3：真实执行状态展示，按后端真实阶段（analyzing / rendering）展示，不模拟虚构进度 */}
        {/* 约束 1：多条回复补存提示，以服务端任务记录为依据，支持逐条与一键批量保存 */}
        {unsavedReplies && unsavedReplies.length > 0 && (
          <div className="wb-unsaved-reply-alert mt-2 p-3 rounded-lg bg-[color-mix(in_srgb,var(--warn)_10%,transparent)] border border-[color-mix(in_srgb,var(--warn)_25%,transparent)] text-xs text-[var(--warn)] flex flex-col gap-2 shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <UiIcon icon={SemIcons.error} size="sm" className="text-[var(--warn)] shrink-0" />
                <span>
                  {unsavedReplies.length === 1
                    ? '创作已完成，但本轮回复尚未成功同步到服务端会话'
                    : `创作已完成，有 ${unsavedReplies.length} 条回复尚未成功同步到服务端会话`}
                </span>
              </div>
              {unsavedReplies.length > 1 && onRetrySaveAllReplies && (
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() => onRetrySaveAllReplies()}
                  className="gap-1 bg-[color-mix(in_srgb,var(--warn)_18%,transparent)] hover:bg-[color-mix(in_srgb,var(--warn)_28%,transparent)] text-[var(--warn)]"
                >
                  全部补存
                </Button>
              )}
            </div>
            <div className="flex flex-col gap-1.5 max-h-36 overflow-y-auto pr-1">
              {unsavedReplies.map((item) => (
                <div key={item.userMessageId} className="flex items-center justify-between gap-2 p-1.5 rounded bg-[color-mix(in_srgb,var(--warn)_6%,transparent)] border border-[color-mix(in_srgb,var(--warn)_25%,transparent)]">
                  <span className="truncate text-[var(--warn)] text-[11px] max-w-[200px]" title={item.reply}>
                    {item.reply.slice(0, 36)}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() => onRetrySaveReply?.(item)}
                    className="gap-1 bg-[color-mix(in_srgb,var(--warn)_18%,transparent)] hover:bg-[color-mix(in_srgb,var(--warn)_28%,transparent)] text-[var(--warn)] text-[11px] shrink-0"
                  >
                    <UiIcon icon={SemIcons.refresh} size="xs" /> 补存
                  </Button>
                </div>
              ))}
            </div>
          </div>
        )}

        {activeTask && activeLive && (
          <div className="wb-chat-block">
            <div className="wb-chat-task">
              <UiIcon icon={SemIcons.loading} className="size-3 animate-spin" />
              <b className="truncate">{activeTask.title}</b>
              <span className="wb-insp-tag">{TASK_STATUS_LABEL[activeTask.status] ?? activeTask.status}</span>
            </div>
            {latestEvent && <div className="wb-chat-event">{latestEvent.message}</div>}
            <div className="flex gap-1.5">
              <Button className="wb-btn-ghost" type="button" variant="ghost" size="sm" onClick={onOpenTask}>查看执行</Button>
              <Button className="wb-btn-ghost" type="button" variant="ghost" size="sm" onClick={() => cancelTask?.(activeTask.id)}>
                <UiIcon icon={SemIcons.stop} size="xs" />停止
              </Button>
            </div>
          </div>
        )}

        {activeTask && activeDone && (
          <div className="wb-chat-block">
            <div className="wb-chat-task">
              <span className="fm-dot" data-s={activeTask.status === 'completed' ? 'done' : activeTask.status === 'failed' ? 'failed' : 'idle'} />
              <b className="truncate">
                {activeTask.status === 'completed'
                  ? (activeTask.kind === 'render' ? '渲染已完成' : '任务已完成')
                  : activeTask.status === 'failed' ? '任务失败' : '任务已停止'}
              </b>
            </div>
            {latestEvent?.message && <div className="wb-chat-event">{latestEvent.message}</div>}
            <Button className="wb-btn-ghost" type="button" variant="ghost" size="sm" onClick={onOpenTask}>查看执行</Button>
            {(activeTask.status === 'failed' || activeTask.status === 'cancelled') && activeRecord?.request && <Button className="wb-btn-ghost" type="button" variant="ghost" size="sm" onClick={() => onResumeRequest?.(activeRecord.request!)}><UiIcon icon={SemIcons.back} size="xs" />带回对话继续编辑</Button>}
          </div>
        )}

        {/* 这一轮在跑就常驻在最底部：此刻在做什么，加已用时长（从发出这条消息算起） */}
        {(replying || (realModifyBusy && !runShown)) && (
          <LiveRunStatus
            phase={null}
            startedAt={execution?.startedAt ?? lastUserAt}
            hasText={Boolean(last?.role === 'ai' && last.text)}
            afterUser={last?.role === 'user'}
            label={runLabel}
          />
        )}
      </div>
      {away && !creation.liveProgressOf(creation.running)?.pendingApprovals?.length ? (
        <Button variant="secondary" size="sm" type="button" className="cv3-to-bottom wb-to-bottom" aria-label="回到最新" onClick={() => toBottom(window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth')}>
          <UiIcon icon={SemIcons.collapse} size="sm" />回到最新
        </Button>
      ) : null}
    </div>
  )
}

/** 较长的历史回复收起，最新回复完整展示；用户正在读的这一轮不截断。 */
const FOLD_PX = 220
const FOLD_MIN_OVERFLOW = 264

/**
 * 工作台对话里的一轮 AI 回复：与对话页同一个 AiMessageBlock，另加两处工作台专属表现 ——
 * 成片结论用紧凑一行条（播放交给监视器），以及完成后的长回复默认折叠（进行中不折）。
 * 两者都经 AiMessageBlock 的 extra 槽挂进来；左侧头像是跟随鼠标的眼睛机器人（EyeTracker，作者要求保留）。
 */
const WorkbenchAiBlock = memo(function WorkbenchAiBlock({ author, face, checkpoint, renderOutcome, versionVisuals, onShowPreview, onCompareVersions, currentFilm, draftRender = null, onCancelCreation, ...block }: Omit<ComponentProps<typeof AiMessageBlock>, 'outcome' | 'extra' | 'onStopCreation'> & {
  author?: string
  face?: ReactNode
  checkpoint?: ReactNode
  renderOutcome: RenderOutcome | null
  versionVisuals: StageVisual[]
  onShowPreview?: (visual: StageVisual) => void
  onCompareVersions?: (before: StageVisual, after: StageVisual) => void
  currentFilm?: CurrentFilm
  draftRender?: { dirty: boolean | null; rendering: boolean } | null
  onCancelCreation?: (turn: CreationTurn) => Promise<void>
}) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const [overflow, setOverflow] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const live = block.m.streaming === true || block.turn?.running === true
  const collapsible = !live && !block.isLast
  useEffect(() => {
    const bodies = wrapRef.current?.querySelectorAll<HTMLElement>('.ai-answer-body')
    const body = bodies && bodies.length > 0 ? bodies[bodies.length - 1] : null
    if (!body) return
    if (!collapsible || expanded) { body.removeAttribute('data-wb-fold'); return }
    body.style.setProperty('--wb-fold-h', `${FOLD_PX}px`)
    const ro = new ResizeObserver(() => {
      const tall = body.scrollHeight > FOLD_MIN_OVERFLOW
      if (tall) body.setAttribute('data-wb-fold', '')
      else body.removeAttribute('data-wb-fold')
      setOverflow(tall)
    })
    ro.observe(body)
    return () => ro.disconnect()
  }, [collapsible, expanded, block.m.text])

  const version = renderOutcome?.kind === 'rendered' ? renderOutcome.version : null
  const current = version !== null ? versionVisuals.find((v) => v.revision === version) ?? null : null
  const previous = current
    ? versionVisuals.filter((v) => v.revision < current.revision).sort((a, b) => b.revision - a.revision)[0] ?? null
    : null
  /* 修改轮只改工作稿；之后从对话 / 顶栏出片走独立的出片任务，不会回写这一轮的结论，落库的 render 永远停在 edited。
     与对话页同一判定（shippedInVersion）：这一轮之后紧接着的那一版是正常出片，才说「随后已出片 vN」，不担保它含这一轮的全部改动；
     确知之后没出过片才说「还没出片」；紧接着的是回退版本（关联边界，不跳过）、版本没读到或时间不明时不下结论，只说改了工作稿。
     场景版本要另行读回后才并进画面区，空列表分不清「真没有」和「还没读到」，按没读到处理：宁可少说，也不误报「还没出片」。 */
  const shippedIn = shippedInVersion({ outcome: renderOutcome, repliedAt: block.m.at, running: block.turn?.running },
    versionVisuals.length > 0 ? versionVisuals : null)
  const card = renderOutcome && !block.turn?.running ? (
    <RenderCard projectId={block.projectId} outcome={renderOutcome} variant="compact"
      shippedIn={shippedIn ?? (block.isLast && draftRender?.dirty ? null : shippedIn)}
      latest={current ? versionVisuals.every((v) => v.revision <= current.revision) : false}
      allowRenderDraft={false}
      onRetry={renderOutcome.kind === 'failed' && block.isLast && !block.pending && block.retryLastRound ? () => block.retryLastRound?.() : undefined}
      onPlay={shippedIn && onShowPreview ? () => onShowPreview(shippedIn)
        : current && onShowPreview ? () => onShowPreview(current) : undefined}
      onCompare={current && previous && onCompareVersions ? () => onCompareVersions(previous, current) : undefined} />
  ) : null
  const strip = block.isLast && !live && !block.pending && !block.m.failed && !block.m.stopped && !renderOutcome && currentFilm && block.onSeekTime
    ? <MessageFilmstrip {...currentFilm} key={currentFilm.src} text={block.m.text} onSeek={block.onSeekTime} /> : null
  const tail = card || checkpoint ? <div className="wb-round-result">{card}{checkpoint}</div> : strip
  const toggle = collapsible && (overflow || expanded) ? (
    <Button size="xs" variant="ghost" className="wb-fold-toggle" aria-expanded={expanded}
      onClick={() => setExpanded((v) => !v)}>{expanded ? '收起全文' : '展开全文'}</Button>
  ) : null
  const aiMsg = useMemo(
    () => (renderOutcome?.kind === 'failed' && block.m.stopped ? { ...block.m, stopped: false } : block.m),
    [renderOutcome?.kind, block.m],
  )
  const onStopCreation = useCallback(() => {
    if (block.turn?.running && onCancelCreation) return onCancelCreation(block.turn)
    return undefined
  }, [block.turn, onCancelCreation])
  const avatar = useMemo(() => (
    <>
      {face ?? <EyeTracker size={20} shape="Ball" eyeScale={1.7} within=".fw-scroll" extendToViewportOrigin />}
      <span className="wb-ai-who">
        <b>{author ?? 'FengMotion'}</b>
        {block.m.at ? <time dateTime={new Date(block.m.at).toISOString()}>{clockOf(block.m.at)}</time> : null}
      </span>
    </>
  ), [author, face, block.m.at])
  return (
    <div className="wb-fold" ref={wrapRef}>
      <AiMessageBlock {...block} m={aiMsg} outcome={null} runVariant="compact"
        onStopCreation={block.turn?.running && onCancelCreation ? onStopCreation : undefined}
        extra={toggle || tail ? <>{toggle}{tail}</> : undefined}
        avatar={avatar} />
    </div>
  )
})
