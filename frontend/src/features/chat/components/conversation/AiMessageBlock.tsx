import { loadSettings, subscribeSettings } from '@/features/settings/model/settings-model'
import { errorMessage } from '@/shared/lib/errorMessage'
import { useSyncExternalStore, memo, useMemo, useState, type ReactNode } from 'react'
import { splitAssistantTurn } from '@/features/chat/model/assistantTurn'
import { TaskList, AnswerBody, MarkdownText, AnswerActions, MessageActions } from '@/features/chat/components'
import { StreamingReasoningBlock } from '@/features/chat/components/StreamingReasoningBlock'
import { ProcessToggle } from '@/features/chat/components/conversation/ProcessToggle'
import { processSummary } from '@/features/chat/model/processSummary'
import { AssistantTurnContent } from '@/features/chat/components/AssistantTurnContent'
import { StreamedText } from '@/features/chat/components/StreamedText'
import { WebSearchTrace } from '@/features/chat/components/WebSearchTrace'
import { activeToolAction, groupToolTraces, toolCallsToTasks, toolCallsRevealed } from '@/features/chat/components/toolDisplay'
import {
  extractStructuredToolForms,
  recommendedQuestions,
  isFormAnswersMessage,
  isQuestionToolName,
  splitQuestionForms,
  stripQuestionForms,
} from '@/features/chat/model/questionForm'
import { QuestionFormCard } from '@/features/chat/components/QuestionFormCard'
import { collectFileChanges } from '@/features/chat/model/fileChangesModel'
import { FileChanges } from '@/features/chat/components/FileChanges'
import { Deliverables } from '@/features/chat/components/Deliverables'
import { Notice } from '@/features/chat/components/conversation/Notice'
import { SystemDivider } from '@/features/chat/components/conversation/SystemDivider'
import { DiagnosticsDivider } from '@/features/chat/components/conversation/DiagnosticsDivider'
import { LiveRunStatus, type AgentPhase } from '@/features/chat/components/conversation/LiveRunStatus'
import { RenderCard } from '@/features/chat/components/RenderCard'
import { SketchCards } from '@/features/chat/components/SketchCards'
import { chosenSketchId } from '@/features/chat/model/sketchChoice'
import '@/features/chat/styles/components/sketch-cards.css'

/** 「本轮按『xxx』技能制作」里的来由说明。 */
const SKILL_MODE_LABEL: Record<string, string> = { forced: '你指定', kept: '沿用本项目', default: '默认工作流', auto: '自动匹配' }
import { Button } from '@/shared/ui/button'
import { creationRunLabel, creationTimerStart, narrationWithoutReply, type CreationTurn, type RenderOutcome } from '@/features/chat/model/creationTurn'
import { CreationRunPanel } from '@/features/chat/components/CreationRunPanel'
import type { ChatMessageToolCall } from '@/api/contracts'
import type { ChatMessage } from '@/features/chat/hooks/useChat'
import '@/features/chat/styles/components/thread-shared.css'

export interface AiMessageBlockProps {
  /** 执行过程由独立窗口呈现时，主对话仍保留交付、错误和可交互提问。 */
  answerOnly?: boolean
  /** 让执行中的工具树随调用展开。单轮手动开合优先，结束后回到用户偏好。 */
  expandLiveTools?: boolean
  /** 宿主可为完整的最终正文提供专用阅读器，不替换过程片段、提问或样帧。 */
  finalContent?: ReactNode
  /** 同一操作行中排在复制、朗读之前的宿主操作。 */
  actions?: ReactNode
  m: ChatMessage
  /** 是不是线程里最后一条（操作条常显、提问表单可交互） */
  isLast: boolean
  /** 整轮回复流在跑：提问表单此时不可交互 */
  pending: boolean
  projectId: string | null | undefined
  /** 这一轮的创作任务回合（普通对话轮为 null） */
  turn?: CreationTurn | null
  /** 这一轮的出片结论：挂成片卡 */
  outcome?: RenderOutcome | null
  /** 「本轮没有改动工程」：有就显示，onDismiss 关掉 */
  noChange?: { onDismiss: () => void } | null
  /** 有项目工作台可去时传入（成片卡、交付卡用） */
  onOpenWorkbench?: () => void
  allowRenderDraft?: boolean
  /** 修改轮之后紧接着出的那一版（shippedInVersion 的结果）：null = 确知还没出片；不传 = 无从判断，不下结论 */
  shippedIn?: { revision: number } | null
  /** 停止正在跑的创作任务 */
  onStopCreation?: () => void | Promise<void>
  /** 回复没存进会话时的补存入口 */
  saveRetry?: (() => void) | null
  retryLastRound?: () => void
  /** 提问表单的作答出口；不传时表单只读（工作台对话） */
  send?: (text: string) => void
  /**
   * 紧跟在这条回复后面的用户消息原文；没有为 null。
   * 用来判定提问卡 / 样帧卡「已回答」：答案就是那条消息，刷新后从历史里照样推得出来。
   */
  nextUserText?: string | null
  /** 宿主在回复下方追加的内容（工作台的执行记录等） */
  extra?: ReactNode
  /** 回复左侧的头像（工作台用 EyeTracker；对话页不传） */
  avatar?: ReactNode
  /** 运行中过程画面的尺寸：对话页 full，工作台对话 compact */
  runVariant?: 'full' | 'compact'
  /** 创作任务实时活跃动作（正在思考 / 正在调用工具）；排队或渲染阶段优先显示后端粗阶段 */
  livePhase?: AgentPhase | null
  /** 点击回复中的时间码胶囊时跳转到监看播放头 */
  onSeekTime?: (seconds: number) => void
}

/** 分段会生成新数组。正文增量不改变调用对象，跳过整棵旧树的参数解析和渲染。 */
const ToolTrace = memo(function ToolTrace({ calls, live, last, restored, stopped, failed }: {
  calls: ChatMessageToolCall[]
  live: boolean
  last: boolean
  restored: boolean
  stopped: boolean
  failed: boolean
}) {
  const traces = groupToolTraces(calls.filter(call => !isQuestionToolName(call.name)))
  return traces.map(({ search, calls: group }, i) => {
    const tail = last && i === traces.length - 1
    const key = group[0].callId ?? i
    return search
      ? <WebSearchTrace key={key} calls={group} live={live} revealed={group.length} animate={tail && !restored} />
      : <TaskList key={key} tasks={toolCallsToTasks(group, live, stopped, failed)}
          revealed={toolCallsRevealed(group)} run={false} working={false}
          live={live && tail} skipInitial={restored} />
  })
}, (a, b) => a.live === b.live && a.last === b.last && a.restored === b.restored &&
  a.stopped === b.stopped && a.failed === b.failed && a.calls.length === b.calls.length &&
  a.calls.every((call, i) => call === b.calls[i]))

function readExpand() { return loadSettings().autoExpandThinking }

/** 对话线程里的一条 AI 回复：过程区（思考、工具调用）、正文与提问表单、失败提示、操作条，以及文件改动和交付产物。 */
export const AiMessageBlock = memo(function AiMessageBlock({ answerOnly = false, expandLiveTools, finalContent, actions, m, isLast, pending, projectId, turn = null, outcome = null, noChange = null, onOpenWorkbench, onStopCreation, saveRetry = null, retryLastRound, send, extra, avatar, runVariant = 'full', nextUserText = null, allowRenderDraft, shippedIn, livePhase = null, onSeekTime }: AiMessageBlockProps) {
  /* 提问卡 / 样帧卡已答：下一条用户消息是表单答案或样帧选择 */
  const formAnswered = Boolean(nextUserText && isFormAnswersMessage(nextUserText))
  const chosenSketch = chosenSketchId(nextUserText)
  /* 回复还没从会话读回时，这一轮显示的是按任务合成的消息（没有 render）：技能标注退到任务结果里的 skill，
     不然提问轮 / 出片轮结束那一刻看不到「本轮按哪个技能」，要刷新才出现 */
  const usedSkill = m.render?.skill ?? turn?.skill ?? null
  /* 这一轮在等用户回答（有提问卡或方向样帧）：没改工程是预期的，不挂「本轮没有改动工程」那条提示 */
  /* 方向样帧同理：回复读回前从任务结果取，图片地址要用这一轮任务的 requestId */
  const sketchList = m.render?.sketches?.length ? m.render.sketches : (turn?.sketches ?? null)
  const sketchRequestId = m.render?.sketches?.length ? m.render.requestId : (turn?.requestId ?? null)
  /* 结构化工具提问卡片（AskUserQuestion / request_user_input）：独立于正文，永不被 Markdown 分块或偏移劈断 */
  const structuredToolForms = useMemo(
    () => (m.streaming === true ? [] : extractStructuredToolForms(m.executedTools)),
    [m.streaming, m.executedTools],
  )
  const hasForm = structuredToolForms.length > 0 || /<(question-form|ask-question)\b/i.test(m.text ?? '')
  const choices = useMemo(() => {
    if (!turn?.awaitingInfo || m.streaming || hasForm || sketchList?.length || m.failed || m.stopped) return null
    return recommendedQuestions(m.text ?? '')
  }, [turn?.awaitingInfo, m.streaming, m.text, m.failed, m.stopped, hasForm, sketchList])
  const asksUser = Boolean(turn?.awaitingInfo) || m.render?.state === 'asked' || Boolean(sketchList?.length) || hasForm || Boolean(choices)
  // 已用普通消息回答的历史轮次保留原问题，避免把自然语言误标成表单选择。
  const choiceCard = isLast || formAnswered ? choices : null
  const creationRunning = turn?.running === true
  /* 执行过程跟随偏好，流式与历史回复都能手动展开。
     中途失败的轮次保持展开：要看清卡在哪一步。用户手动开合过就以手动为准。 */
  const [processManual, setProcessManual] = useState<{ open: boolean; tools: number } | null>(null)
  /* 创作回合结束后的「制作过程」（Agent 边做边说的话，后端随终态落盘）：随过程折叠行一起展开 */
  const narration = useMemo(() => {
    const narrationText = turn && !creationRunning && turn.narration ? stripQuestionForms(turn.narration) : ''
    return narrationText ? narrationWithoutReply(narrationText, stripQuestionForms(m.text ?? '')) : null
  }, [turn, creationRunning, m.text])
  const process = useMemo(() => processSummary(m), [m])
  const expand = useSyncExternalStore(subscribeSettings, readExpand, readExpand)
  const showLiveTools = expandLiveTools && m.streaming && !!process?.tools
  const processOpen = processManual?.open ?? (expand || !!showLiveTools || (runVariant !== 'compact' && (Boolean(m.failed) || Boolean(m.stopped))))
  const hideProcess = answerOnly || ((process !== null || narration !== null) && !processOpen)
  const hasStagedReasoning = useMemo(() => {
    if (!m.thinking) return false
    return splitAssistantTurn(m.text, m.executedTools ?? [], m.thinkingSegments ?? [])
      .some((b) => b.kind === 'reasoning')
  }, [m.thinking, m.text, m.executedTools, m.thinkingSegments])
  const fileChanges = useMemo(
    () => (m.streaming ? [] : collectFileChanges(m.executedTools)),
    [m.streaming, m.executedTools],
  )
  const block = (
    <div className="cv3-ai-block" data-row-kind="assistant" data-streaming={m.streaming || undefined}
         data-last={isLast || undefined} data-creation={turn ? (creationRunning ? 'running' : 'done') : undefined}>
      {!answerOnly && (process || narration) && (
        <ProcessToggle summary={process ?? { thoughts: 0, tools: 0, failed: 0 }} open={processOpen}
          onToggle={() => setProcessManual({ open: !processOpen, tools: m.executedTools?.length ?? 0 })}
          state={m.streaming || creationRunning ? 'running'
            : m.stopped || turn?.cancelled ? 'stopped'
              : m.failed || turn?.outcome?.kind === 'failed' || outcome?.kind === 'failed' || m.render?.state === 'failed' ? 'failed'
                : asksUser ? (isLast ? 'waiting' : 'asked') : 'done'}
          activeAction={m.streaming && !processOpen ? activeToolAction(m.executedTools) : undefined}
          elapsedMs={m.render?.elapsedMs ?? null}
          skillName={usedSkill?.name ?? null} />
      )}
      {/* 制作叙述（Agent 边做边说的话）归入过程：展开过程时一起看，不再在回复末尾单独挂「查看制作过程」 */}
      {!answerOnly && narration && processOpen && !creationRunning ? (
        <div className="cv3-narration-body"><MarkdownText text={narration} projectId={projectId} onSeekTime={onSeekTime} /></div>
      ) : null}
      {/* 「本轮未改动工程」按**轮次**显示：用这条回复的 taskId
          （= 触发它的用户消息 id）查共享 store。
          与工作台侧栏读同一份数据，取不到就不显示。 */}
      {noChange && !asksUser ? (
        <SystemDivider onDismiss={noChange.onDismiss}>本轮没有改动工程，也没有生成新版本</SystemDivider>
      ) : null}
      {/* 本轮按哪个技能做（契约 skills.md §4）：并进过程折叠行；没有过程可折叠时才单独一行 */}
      {!answerOnly && usedSkill && !process && !narration && !creationRunning ? (
        <p className="cv3-skill-used">本轮按『<b>{usedSkill.name}</b>』技能制作<span>· {SKILL_MODE_LABEL[usedSkill.mode] ?? '技能'}</span></p>
      ) : null}
      {/* ══ 过程区（turn-process）═══════════════════════════
          顺序照 dsh 的 ChatView：思考 → 工具调用 → 运行指示。
          这三块回答的是「它怎么做到的」，正文回答「结论是什么」，
          所以必须在正文之前、且视觉上更弱。 */}

      {/* 过程区按两类分开呈现：
          · 网页搜索 → WebSearchTrace（来源轨迹，它内部只认搜索类工具）
          · 其余工具 → TaskList（任务列表：一次任务 = 一个工具的多步调用）
          两者混在一张清单里会互相稀释 —— 搜索回答「查了什么来源」，
          任务列表回答「执行了哪几类动作」。 */}
      {m.thinking && !hasStagedReasoning && !hideProcess ? (
        <StreamingReasoningBlock
          text={m.thinking}
          live={m.streaming === true}
          active={m.streaming === true}
        />
      ) : null}
      {/* 演示适配器的工具摘要：同样用任务列表，保持两处一致 */}
      {!hideProcess && m.toolCalls && m.toolCalls.length > 0 && (
        <TaskList
          tasks={[{ title: '工具调用', steps: m.toolCalls.map((t) => ({ label: `${t.label}：${t.detail}` })) }]}
          revealed={1 + m.toolCalls.length}
          run={false}
          working={false}
        />
      )}

      {/* 正文：Markdown + 代码高亮。
          之前是手写 renderRich，只认 **加粗**、反引号、`1. ` 编号，
          表格/多级列表/代码块全都走样 —— 那等于把结构信息丢了。

          正文里还可能夹着 `<question-form>` 表单（模型提问的唯一方式，
          见 components/chat/questionForm.ts 的说明）。只在**流式结束后**
          解析：流到一半时 JSON 还没闭合，提前解析会得到半张表。 */}
      <AssistantTurnContent text={choiceCard?.rest ?? m.text} tools={m.executedTools} reasoning={m.thinkingSegments} hideProcess={hideProcess}
        /* T3 风格流式思考块：限高自动滚底 + 多行逐次渐显，不再把整段塞进单个纯文本 StepRow */
        renderReasoning={(text, last) => (
          <StreamingReasoningBlock
            text={text}
            live={m.streaming === true}
            active={m.streaming === true && last}
          />
        )}
        renderTools={(calls, last) => (
          <ToolTrace calls={calls} live={m.streaming === true} last={last}
            restored={(processManual?.tools ?? 0) >= (m.executedTools?.length ?? 0)}
            stopped={m.stopped === true} failed={Boolean(m.failed)} />
        )}
        renderText={(text, last) => finalContent && !m.streaming && !asksUser && text === m.text ? finalContent : <AnswerBody>
          <StreamedText text={text} live={m.streaming === true} active={last}>{(visible, settled) => {
            if (!settled) return <MarkdownText text={visible} streaming projectId={projectId} onSeekTime={onSeekTime} />
            const segs = splitQuestionForms(text)
            /* 没有表单就走原路径，不为「可能有」付额外渲染成本 */
            if (segs.length === 1 && segs[0].kind === 'text') {
              return <MarkdownText text={segs[0].text} projectId={projectId} onSeekTime={onSeekTime} />
            }
            return segs.map((seg, i) =>
              seg.kind === 'text'
                ? (seg.text.trim() ? <MarkdownText key={i} text={seg.text} projectId={projectId} onSeekTime={onSeekTime} /> : null)
                : (
                  <QuestionFormCard
                    key={i}
                    form={seg.form}
                    revealKey={`${m.taskId ?? m.id}:${i}:${seg.form.id}`}
                    interactive={!formAnswered && !chosenSketch && !pending && !creationRunning && isLast && Boolean(send)}
                    answered={formAnswered || Boolean(chosenSketch)}
                    answerMessage={nextUserText}
                    onSubmit={(msg) => {
                      /* 答案走普通用户消息 —— 这是绕开 dsh 工具应答通道的关键。
                         直接调 send 而不是 submit：send 收文本参数，
                         submit 是从输入框草稿里取的，这里不该污染草稿。 */
                      send?.(msg)
                    }}
                  />
                ),
            )
          }}</StreamedText>
        </AnswerBody>}
      />

      {/* 原生结构化提问工具卡片（AskUserQuestion / request_user_input）：独立于 Markdown 正文渲染 */}
      {(choiceCard ? [choiceCard.form] : structuredToolForms).map((form, i) => (
        <QuestionFormCard
          key={`tool-form-${form.id}-${i}`}
          form={form}
          revealKey={`${m.taskId ?? m.id}:tool:${i}:${form.id}`}
          interactive={!formAnswered && !chosenSketch && !pending && !creationRunning && isLast && Boolean(send)}
          answered={formAnswered || Boolean(chosenSketch)}
          answerMessage={nextUserText}
          onSubmit={(msg) => send?.(msg)}
        />
      ))}

      {/* 失败 / 演示标记：必须可见，不能只靠别处说明；用户主动停止属于正常操作，不再在下方叠「你停止了这一轮」提示 */}
      {m.failed ? (
        <Notice tone="error" detail={m.failed}
          action={saveRetry ? { label: '重试补存', onClick: saveRetry } : undefined}>
          这条回复没有完成{m.failed.length <= 40 ? `：${m.failed}` : ''}
        </Notice>
      ) : null}
      {m.demo && !m.streaming && !m.failed ? (
        <Notice role="note">演示回复，未连接 Agent</Notice>
      ) : null}

      {turn?.speech && (
        <details className="cv3-speech" key={turn.requestId}>
          <summary>
            <i className="fm-dot" data-s={turn.speech.warning ? 'waiting' : 'idle'} aria-hidden="true" />
            <span>{turn.speech.title}</span>
          </summary>
          <ul>{turn.speech.items.map(({ label, status }, index) => (
            <li key={index}><span>{label}</span>{turn.speech!.items.length > 1 && <span>{status}</span>}</li>
          ))}</ul>
          {turn.speech.warning && <p>可在下一轮添加 .srt 字幕，或稍后重新提交。</p>}
        </details>
      )}

      {m.changes && m.changes.length > 0 && (
        <div className="cv3-changes">
          <b className="cv3-changes-title">新建的东西</b>
          <table>
            <thead><tr><th>名字</th><th>类型</th></tr></thead>
            <tbody>
              {m.changes.map((c, i) => (
                <tr key={i}><td><code>{c.file}</code></td><td>{c.change}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {/* 回答之后的收尾，顺序照 dsh：先「改了什么」，再「交付了什么」，最后是操作条。 */}
      {!answerOnly && fileChanges.length > 0 && !m.streaming ? <FileChanges changes={fileChanges} /> : null}
      {m.deliverables && m.deliverables.length > 0 && (
        <Deliverables
          files={m.deliverables}
          onOpenWorkbench={onOpenWorkbench}
        />
      )}
      {/* 创作任务运行中：与流式回复同一行状态（排队 / 真实阶段 + 制作用时），停止接创作任务的取消。
          排队时不计时（开跑才开始算），按钮是「取消排队」；下面挂过程画面与说明。 */}
      {creationRunning && turn ? (
        <>
          {/* 过程画面在前、状态计时在后（对照 T3 的底部「Working for 1m 3s」）：停止键在输入框里，这里不再放第二个 */}
          {/* 工作台对话不再放过程缩略图：同一张帧已铺在画面区 */}
          <CreationRunPanel projectId={projectId} turn={turn} variant={runVariant} showFrame={runVariant !== 'compact'} />
          <div className="cv3-turn-run" data-queued={turn.queued || undefined}>
            {(() => {
              /* 工作过程里已有正在执行的那一行（扫光）时，底部只说阶段 + 计时，不再把同一条命令写第二遍（对照 T3 的「Working for …」） */
              const actionShownAbove = (m.executedTools?.length ?? 0) > 0 && livePhase?.phase === 'tool' && !livePhase.isError
              const showLiveActivity = !turn.queued && turn.phase !== 'rendering' && livePhase !== null && !actionShownAbove
              return (
                <LiveRunStatus
                  phase={showLiveActivity ? livePhase : null}
                  startedAt={creationTimerStart(turn)}
                  hasText={Boolean(m.text)}
                  afterUser={!m.text && !m.executedTools?.length && !m.thinkingSegments?.length}
                  label={showLiveActivity ? undefined : actionShownAbove && !turn.queued && turn.phase !== 'rendering' ? '正在制作' : creationRunLabel(turn)}
                />
              )
            })()}
            {onStopCreation && turn.queued ? (
              <CancelQueuedTurn key={turn.requestId} cancel={onStopCreation} />
            ) : null}
          </div>
        </>
      ) : null}

      {/* 成片卡：这一轮出片 / 只改工作稿 / 没出片，挂在回合底部 */}
      {/* 方向样帧（只提问的轮次才有）：点一张 = 回复「用这个方向」 */}
      {sketchList?.length && !creationRunning ? (
        runVariant === 'compact'
          ? <p className="cv3-sketch-ref">{chosenSketch ? '✓ 已选样图' : '在画面区查看样图'} · {sketchList.map((s) => s.label).join('、')}</p>
          : <SketchCards projectId={projectId} requestId={sketchRequestId} sketches={sketchList}
                         interactive={!pending && isLast && Boolean(send) && !formAnswered}
                         chosenId={chosenSketch} onChoose={(msg) => send?.(msg)} />
      ) : null}
      {/* 失败卡给「重新出片」：只在最后一轮、没有任务在跑时给，避免对旧轮次重发或和在跑的一轮并发 */}
      {outcome && !creationRunning ? <RenderCard projectId={projectId} outcome={outcome} onOpenWorkbench={onOpenWorkbench}
        allowRenderDraft={allowRenderDraft ?? (isLast && !pending)} shippedIn={shippedIn}
        onRetry={outcome.kind === 'failed' && isLast && !pending && retryLastRound ? () => retryLastRound() : undefined} /> : null}
      {extra}
      {/* 操作条：复制、朗读、重试与时间。token 用量不给用户看（N-FE-A：创作者不关心 tok，
          数据仍随消息落库在 m.usage，需要时由开发者信息另行展示）。
          最后一条回复常显，其余悬停时出现。 */}
      {/* 没有正文也要出操作条：只调用了工具就失败的回复，重试和时间是唯一的出路 */}
      {!m.streaming && (actions || m.text || m.failed || m.stopped || m.executedTools?.length || m.thinking) ? (
        <AnswerActions>
          {actions}
          <MessageActions
            text={m.text}
            at={m.at}
            onRetry={m.failed && retryLastRound ? () => retryLastRound() : undefined}
          />
        </AnswerActions>
      ) : null}
      {/* 先收束本轮结果与操作，再展示上下文压缩等过程诊断。 */}
      {!answerOnly && <DiagnosticsDivider diagnostics={m.diagnostics} />}
    </div>
  )
  /* 工作台左栏在回复左侧挂头像（跟随鼠标的眼睛机器人）；对话页不传，版式不变。 */
  if (!avatar) return block
  return (
    <div className="cv3-ai-row">
      <div className="cm-avatar">{avatar}</div>
      {block}
    </div>
  )
})

/** 状态随任务 ID 重置。收到拒绝时必须恢复操作，不能一直停在「正在取消」。 */
function CancelQueuedTurn({ cancel }: { cancel: () => void | Promise<void> }) {
  const [waiting, setWaiting] = useState(false)
  const [error, setError] = useState('')
  const stop = async () => {
    setWaiting(true)
    setError('')
    try { await cancel() }
    catch (cause) { setError(errorMessage(cause, '取消未确认，请重试。')) }
    finally { setWaiting(false) }
  }
  return (
    <div className="cv3-stop-queue" data-error={!!error || undefined}>
      {error && <span role="alert" title={error}>取消未确认</span>}
      <Button size="xs" variant="ghost" disabled={waiting} onClick={() => void stop()}>
        {waiting ? '正在取消' : error ? '重试取消' : '取消排队'}
      </Button>
    </div>
  )
}
