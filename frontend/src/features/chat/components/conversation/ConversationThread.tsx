import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type * as React from 'react'
import { Button } from '@/shared/ui/button'
import { studioHttpApi } from '@/api'
import { ChatMessage as ChatBubble, ChatSkeleton } from '@/features/chat/components'
import { LiveRunStatus } from '@/features/chat/components/conversation/LiveRunStatus'
import { clearRoundOutcome, type RoundOutcome } from '@/features/chat/model/roundOutcomes'
import { useCreationTurns } from '@/features/chat/hooks/thread/useCreationTurns'
import { buildThreadItems } from '@/features/chat/model/threadItems'
import { creationLiveAgentPhase, outcomeFromStoredRender, shippedInVersion, type CreationTurn, type RenderOutcome } from '@/features/chat/model/creationTurn'
import { useShippableVersions } from '@/features/chat/hooks/thread/useShippableVersions'
import { REPLY_STOPPED_NOTE } from '@/features/chat/model/conversationFormat'
import type { Session } from '@/features/chat/hooks/useSessions'
import type { ChatMessage } from '@/features/chat/hooks/useChat'
import type { ConversationProps } from '@/features/chat/Conversation'
import type { SessionDraft } from '@/features/chat/hooks/useDraftStore'
import { AiMessageBlock } from '@/features/chat/components/conversation/AiMessageBlock'
import { Notice } from '@/features/chat/components/conversation/Notice'
import { SystemDivider } from '@/features/chat/components/conversation/SystemDivider'
import { CheckpointDrawer } from '@/features/chat/components/CheckpointDrawer'
import { onProjectRendered } from '@/features/project/services/projectRenderEvents'

export interface ConversationThreadProps {
  activeIsServer: boolean
  activeMessagesLoaded: boolean
  activeThread: Session | null
  agentPhase: { phase: string; label?: string; callId?: string; arguments?: string; isError?: boolean } | null
  entryNote: { sessionId: string | null; text: string } | null
  getRoundOutcome: (userMessageId: string | undefined) => RoundOutcome | null
  messages: ChatMessage[]
  pending: boolean
  pendingStartedAt: number | null
  projectPending: boolean
  props: ConversationProps
  replyNote: string | null
  replySaveRetry: { sessionId: string; userMessageId: string; reply: string; localId: string } | null
  retryLastRound: () => void
  retryMessages: () => void
  retrySaveReply: () => Promise<void>
  retrySync: () => void
  send: (text: string) => void
  sessionDraft: { draft: SessionDraft; updateDraft: (updater: Partial<SessionDraft> | ((prev: SessionDraft) => Partial<SessionDraft>)) => SessionDraft; flushText: (text: string) => void; clearDraft: () => void; key: string }
  setEntryNote: React.Dispatch<React.SetStateAction<{ sessionId: string | null; text: string } | null>>
  setReplyNote: React.Dispatch<React.SetStateAction<string | null>>
  startCreationFromEmpty: () => Promise<void>
  startServerReply: (mode?: { attach?: boolean; rerun?: boolean }) => void
  unfinishedReply: boolean
  userMessages: ChatMessage[]
}

/** 独立 memo 化的用户消息行：流式输出期间历史用户消息零重渲染。 */
const UserBubbleRow = memo(function UserBubbleRow({ m }: { m: ChatMessage }) {
  const attachments = useMemo(() => m.attachments?.map((a) => {
    const isImage = a.mimeType?.startsWith('image/') ?? false
    return {
      name: a.name,
      kind: isImage ? 'image' as const : 'file' as const,
      sizeBytes: a.sizeBytes,
      /* 历史消息只带 fileId：图片按 id 从后端读回，才能画缩略图而不是文件卡片 */
      url: isImage && a.fileId ? studioHttpApi().chat.attachmentUrl(a.fileId) : undefined,
    }
  }), [m.attachments])
  return <ChatBubble role="user" text={m.text} at={m.at} attachments={attachments} />
})

/** 对话页的消息线程：历史读取与同步状态、空会话入口、消息列表、回复中的思考态，以及诊断、上下文占用和用量。 */
export function ConversationThread({ activeIsServer, activeMessagesLoaded, activeThread, agentPhase, entryNote, getRoundOutcome, messages, pending, pendingStartedAt, projectPending, props, replyNote, replySaveRetry, retryLastRound, retryMessages, retrySaveReply, retrySync, send, sessionDraft, setEntryNote, setReplyNote, startCreationFromEmpty, unfinishedReply, userMessages }: ConversationThreadProps) {
  /* 创作任务回合与流式回复同一套条目：运行中占位与最终回复同 key，原地过渡 */
  const creation = useCreationTurns(activeThread?.projectId, props.activeSessionId)
  const prevRunningReqRef = useRef<string | null>(null)
  const reloadSessionMessages = props.threads.loadMessages
  useEffect(() => {
    const curReq = creation.running?.requestId ?? null
    const prevReq = prevRunningReqRef.current
    prevRunningReqRef.current = curReq
    // 创作任务从运行态进入终态（包含用户点击停止）：立即强拉服务端消息，确保已落盘的停止/完成过程无缝接管
    if (prevReq && prevReq !== curReq && activeIsServer && props.activeSessionId) {
      void reloadSessionMessages(props.activeSessionId, { force: true })
    }
  }, [creation.running?.requestId, activeIsServer, props.activeSessionId, reloadSessionMessages])
  const items = buildThreadItems(messages, creation.turnOf, (turn, user): ChatMessage => {
    const live = creation.liveProgressOf(turn)
    return {
      id: `turn-${user.id}`,
      role: 'ai',
      /* 运行中、渲染期或刚停止（会话消息尚未拉回前）都保留已产出的过程叙述，绝不让对话变空 */
      text: creation.progressOf(turn) ?? turn.reply ?? turn.narration ?? '',
      ...(live?.toolCalls?.length ? { executedTools: live.toolCalls } : {}),
      ...(live?.reasoningSegments?.length ? { thinkingSegments: live.reasoningSegments } : {}),
      ...(live?.diagnostics?.length ? { diagnostics: live.diagnostics } : {}),
      ...(turn.cancelled ? { stopped: true } : {}),
      taskId: user.id,
      projectId: activeThread?.projectId ?? undefined,
      sessionId: props.activeSessionId ?? undefined,
      at: turn.startedAt ?? undefined,
      streaming: turn.running,
    }
  })
  /* 只提问不会取代最新已改稿轮次的出片入口；有更新的制作结论才收起旧入口。
     这里按已有结果找最后一次实质制作，不从用户文字猜模式。 */
  const latestProductionKey = [...items].reverse().find(item => item.kind === 'ai'
    && (creation.outcomeOf(item.userMessageId ?? undefined) ?? outcomeFromStoredRender(item.m.render)))?.key
  const onOpenWorkbenchProp = props.onOpenWorkbench
  const activeSessionIdProp = props.activeSessionId
  const hasOpenProject = props.openProject !== null
  const openWorkbench = useMemo(
    () => (hasOpenProject ? () => onOpenWorkbenchProp(activeSessionIdProp) : undefined),
    [hasOpenProject, onOpenWorkbenchProp, activeSessionIdProp],
  )
  const retrySaveReplyStable = useCallback(() => { void retrySaveReply() }, [retrySaveReply])
  /* 改动与回退一行挂在线程末尾：一轮结束、项目出了新版本时重读检查点 */
  const [checkpointTick, setCheckpointTick] = useState(0)
  const runningNow = Boolean(creation.running) || pending
  useEffect(() => { if (!runningNow) setCheckpointTick((n) => n + 1) }, [runningNow])
  useEffect(() => onProjectRendered((event) => {
    if (event.projectId === activeThread?.projectId) setCheckpointTick((n) => n + 1)
  }), [activeThread?.projectId])
  /* 历史修改轮「随后已出片 vN」：与工作台左栏同一判定（shippedInVersion）。线程里有修改轮时才读场景版本；
     又一轮结束（条目数 / 运行态变化）或项目出片时重读。 */
  const hasEditedRound = items.some(item => item.kind === 'ai'
    && (creation.outcomeOf(item.userMessageId ?? undefined) ?? outcomeFromStoredRender(item.m.render))?.kind === 'edited')
  const shippable = useShippableVersions(activeThread?.projectId, hasEditedRound, `${items.length}:${creation.running ? 1 : 0}`)
  /* 占位回复（turn-…）的时间是任务开始时间，不是回复时间：不拿来判定，等存下的回复读回 */
  const shippedInFor = (item: { m: ChatMessage; synthetic: boolean; turn: CreationTurn | null }, outcome: RenderOutcome | null | undefined) => outcome?.kind === 'edited'
    ? shippedInVersion({ outcome, repliedAt: item.synthetic ? null : item.m.at, running: item.turn?.running }, shippable)
    : undefined
  // 按 taskId 缓存稳定的 noChange 回调对象，防止流式每帧击穿 AiMessageBlock 的 React.memo
  const noChangeByTaskId = useMemo(() => {
    const map = new Map<string, { onDismiss: () => void }>()
    for (const item of items) {
      if (item.kind !== 'ai' || !item.m.taskId) continue
      const outcome = getRoundOutcome(item.m.taskId)
      if (outcome) {
        map.set(item.m.taskId, {
          onDismiss: () => clearRoundOutcome(activeThread?.projectId, props.activeSessionId, outcome.userMessageId),
        })
      }
    }
    return map
  }, [items, getRoundOutcome, activeThread?.projectId, props.activeSessionId])

  return (
    <div className="cv3-col">
      {/* 服务端会话：历史、发送与 Agent 回复都已接上。
         这里只说明「消息会持久化」这一件用户关心的事实 ——
         之前那句「Agent 回复尚未接入」在接入之后成了错误信息，
         会让人以为发了也没回答（真机截图确认过）。 */}

      {/* 历史读取：加载中 / 失败（可重试）。失败时不清空已读到的部分，
          但必须说明「不是完整历史」—— 空会话与没读到是两件事。 */}
      {/* 一条都还没读到：画消息骨架（形状同真实消息，读完不跳）；
          已有部分消息时仍用一行提示，免得骨架把已显示的内容往下推。 */}
      {activeIsServer && !activeMessagesLoaded && !activeThread?.messagesError && (
        messages.length === 0
          ? <ChatSkeleton rows={4} />
          : <Notice tone="loading">正在读取历史消息…</Notice>
      )}
      {activeIsServer && activeThread?.messagesError && (
        <Notice tone="warn" detail={activeThread.messagesError} action={{ label: '重试', onClick: retryMessages }}>
          历史消息没读全，下面只是已读到的部分
        </Notice>
      )}
      {/* 首条需求没存进服务端：内容是用户刚写的，必须原样留在界面上并说明没存。
          不说的话，读回历史后这条会消失，看起来就像「刚写的话丢了」。 */}
      {activeIsServer && activeThread?.unsavedFirst && (
        <Notice tone="error" detail={activeThread.unsavedFirst.error}>
          第一条需求没存进服务端，只留在本页，可复制后重新发送
        </Notice>
      )}
      {/* 详情读取失败：标题/时间/计数仍来自列表，只是可能不是最新 —— 明说，并给重试 */}
      {activeIsServer && activeThread?.syncError && (
        <Notice tone="warn" detail={activeThread.syncError} action={{ label: '重试', onClick: retrySync }}>
          会话详情没刷新到，显示的可能不是最新
        </Notice>
      )}
      {userMessages.length === 0 && !activeIsServer && sessionDraft.draft.intentAction !== 'query' && (
        <div className="cv3-start-empty">
          <h2>{props.openProject ? '在当前项目开始对话' : '把想法做成视频'}</h2>
          <div>
            <Button disabled={projectPending || props.projectsLoading} onClick={() => void startCreationFromEmpty()}>{projectPending ? '正在准备对话…' : props.openProject ? '新建对话' : '新建项目并创建对话'}</Button>
            <Button variant="outline" disabled={projectPending} onClick={() => { sessionDraft.updateDraft({ intentAction: 'query' }); setEntryNote({ sessionId: props.activeSessionId, text: '先在本页梳理想法，不制作视频；对话刷新后不保留。' }) }}>先聊想法</Button>
          </div>
        </div>
      )}
      {entryNote?.sessionId === props.activeSessionId && userMessages.length === 0 && <Notice>{entryNote.text}</Notice>}
      {/* 本页草稿：明确「不在服务端」。服务端会话已在上面说明，不重复。 */}
      {activeThread?.origin === 'local' && (
        <Notice tone="warn" role="note" detail={activeThread.localNote}>
          {activeThread.projectId
            ? '这条对话还没保存到服务端，这里的回复只用来梳理需求，不会执行'
            : '这条对话不属于任何项目，只存在本页，刷新后不保留'}
        </Notice>
      )}

      {items.map((item, index) => item.kind === 'user' ? (
        <UserBubbleRow key={item.key} m={item.m} />
      ) : (
        <AiMessageBlock key={item.key}
          m={item.m}
          isLast={index === items.length - 1}
          pending={pending}
          allowRenderDraft={item.key === latestProductionKey && !pending && !creation.running}
          shippedIn={shippedInFor(item, creation.outcomeOf(item.userMessageId ?? undefined) ?? outcomeFromStoredRender(item.m.render))}
          projectId={activeThread?.projectId}
          turn={item.turn}
          livePhase={item.turn?.running ? creationLiveAgentPhase(creation.liveProgressOf(item.turn)) : null}
          outcome={creation.outcomeOf(item.userMessageId ?? undefined) ?? outcomeFromStoredRender(item.m.render)}
          noChange={item.m.taskId ? (noChangeByTaskId.get(item.m.taskId) ?? null) : null}
          onOpenWorkbench={openWorkbench}
          onStopCreation={item.turn?.running ? () => void creation.cancel(item.turn as CreationTurn) : undefined}
          saveRetry={replySaveRetry && replySaveRetry.localId === item.m.id ? retrySaveReplyStable : null}
          retryLastRound={retryLastRound}
          send={send}
          /* 紧跟着的用户消息：提问卡 / 样帧卡据此显示「已回答」「已选」，刷新后照样成立 */
          nextUserText={(() => { const next = items[index + 1]; return next?.kind === 'user' ? next.m.text : null })()}
        />
      ))}

      {/* 这一轮改了哪些文件、能否回退：放在线程末尾（一轮结束后的收尾信息），不再挤在输入框上方；运行中不显示 */}
      {activeThread?.projectId && !runningNow && items.length > 0 ? (
        <CheckpointDrawer projectId={activeThread.projectId} refreshSignal={checkpointTick} disabled={runningNow} />
      ) : null}
      {/* 运行中的状态行：整轮在跑就常驻在最底部，正文出来后也不撤（见 LiveRunStatus） */}
      {pending && (
        <LiveRunStatus
          phase={agentPhase}
          startedAt={pendingStartedAt}
          hasText={Boolean(messages[messages.length - 1]?.role === 'ai' && messages[messages.length - 1]?.text)}
          afterUser={messages[messages.length - 1]?.role === 'user'}
        />
      )}
      {/* 工具调用历史：一轮里可能调十几次工具，只显示「当前一个」等于没有记录。
          这里用 TaskList —— 它是 BoardUI 任务列表的 1:1 移植（第 6、7 项），
          按「任务 → 步骤」组织，比一串 <details> 更像「它到底做了什么」。
          revealed 传真实推进单元数：内部计时器完全关掉，
          显示进度等于真实到达的工具调用数，不编造。

          注意这里**不能加 `pending &&`**：真机验收时发现，回复一结束整个列表
          就连同 usage 一起消失，用户再也回看不到「刚才跑了什么」。
          工具调用是这一轮回复的组成部分，属于历史而不是瞬时状态。

          另一个真机发现：一旦消息挂上了 `executedTools`（落库后读回的历史记录），
          这里必须让位 —— 否则同一次调用会在消息块内外各画一遍，界面上出现
          两条「bash 完成」。两者是同一份数据的前后两个阶段，只能显示一个。 */}
      {/* token 用量：回答「这一轮花了多少」。只显示上游真的报了的桶，
          没报的不占位 —— 显示「输入 0」会让人以为完全没消耗。
          缓存命中单独标出：它含在总计里，单看总计容易高估成本。
          同样不能加 `pending &&`：用量是这一轮的结算，结束后才最该看见。 */}
      {/* 过程诊断：压缩 / token 上限 / 重试。
          只在真发生过时出现；不带正文，不看也不影响阅读，
          但它解释「为什么这次答复不对劲」，藏起来等于没有。 */}
      {/* 已挪到每条回复下面（DiagnosticsDivider，见 AiMessageBlock）：只看最后一条的话，前面各轮的诊断一翻回去就没了 */}
      {/* 上下文占用只在输入框的圆环里看（悬停展开分档）；这一轮的用量在回复操作条右侧。
          消息底部不再单独铺一条占用条和一行用量文字。 */}
      {/* 服务端回复的如实说明：能力缺口（Agent 未接入）不是「回复失败」，
          所以用中性说明而不是红色失败块 —— 重试也不会好，别让人白等。 */}
      {/* 「已停止生成」是用户自己点的，属于中性事件，画成分隔线、可关闭；
          停止时不会设 unfinishedReply，所以这里不带「重新执行」。 */}
      {replyNote === REPLY_STOPPED_NOTE && (
        <SystemDivider onDismiss={() => setReplyNote(null)}>已停止生成，已输出的内容已保留</SystemDivider>
      )}
      {replyNote && replyNote !== REPLY_STOPPED_NOTE && (
        <Notice role="note"
          action={unfinishedReply && !pending ? { label: '重新执行', onClick: () => { setReplyNote(null); retryLastRound() } } : undefined}>
          {replyNote}
        </Notice>
      )}
    </div>
  )
}
