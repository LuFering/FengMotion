import { PairContext } from './pairContext'
import { ShotLink } from './PairDelivery'
import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Button } from '@/shared/ui/button'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { ChatMessage, ChatSkeleton } from '@/features/chat/components'
import { AiMessageBlock } from '@/features/chat/components/conversation/AiMessageBlock'
import { conversationItems, matchesDelivery } from '../model/conversation'
import { useScrollFollow } from '@/features/chat/hooks/thread/useScrollFollow'
import { type CreationTurn, outcomeFromStoredRender } from '@/features/chat/model/creationTurn'
import { stripEchoedRange } from '@/features/chat/model/userBubbleText'
import type { ChatMessage as ViewMessage } from '@/features/chat/hooks/useChat'
import type { Bot, BotRun } from '../model/types'
import { Delivery } from './Delivery'
import { Manuscript } from './CrewCards'
import { fmtStamp } from './botFormat'
import { MemberFace } from './BotParts'
import { identity } from '../model/team'
import type { BotThreadState } from './useBotThread'

/** 主对话保留用户要求、最终回复和交付操作。实时过程由右侧工作台线程独立展示。 */
export function BotThread({ previous, delegated, filter, adopted, target, renderTask, bot, projectId, sessionId, thread, runs, onSend, onOverview, onOpenWorkbench, onRetryLast, running, turns, extraFor, followSignal }: {
  delegated: import('../model/projectTasks').ProjectBotTask[]
  filter: string
  adopted: Set<string>
  target?: string
  renderTask: (task: import('../model/projectTasks').ProjectBotTask) => ReactNode
  previous: BotRun[]
  bot: Bot
  projectId: string
  sessionId: string | null
  thread: BotThreadState
  /** 这条线上的 Bot 运行记录（按时间正序） */
  runs: BotRun[]
  /** 追问发送（提问卡作答也走它） */
  onSend?: (text: string) => void
  onOverview: () => void
  onOpenWorkbench: () => void
  onRetryLast?: () => void
  running: boolean
  turns: Map<string, CreationTurn>
  /** 某条 AI 回复下方的附加内容（采用到项目等），按触发它的用户消息 id */
  extraFor: (userMessageId: string | null, isLast: boolean) => ReactNode
  followSignal: number
}) {
  const pair = useContext(PairContext)
  const scrollRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const { away, toBottom } = useScrollFollow(scrollRef, contentRef, sessionId ? `bot:${sessionId}` : null, '[data-question-form-interactive="true"]')
  const runByUser = useMemo(() => new Map(runs.map((r) => [r.userMessageId, r])), [runs])
  const latest = runs.at(-1)
  const delivered = runs.findLast((run) => run.state === 'completed' && !!run.reply?.trim())
  const activeUserId = latest?.state === 'running' || latest?.state === 'submitting' ? latest.userMessageId : undefined
  const items = useMemo(() => conversationItems(thread.messages, turns, activeUserId), [thread.messages, turns, activeUserId])
  const lastItem = items.at(-1)
  const showLocal = filter !== 'workbench'
  const visible = items.flatMap((item, index) => {
    if (!showLocal) return []
    const run = runByUser.get(item.kind === 'user' ? item.m.id : item.userMessageId ?? '')
    if (filter === 'adopted' && (!run || !adopted.has(run.id))) return []
    return [{ item, index, at: run ? Date.parse(run.startedAt) : Number(item.m.at ?? 0) }]
  })
  const archive = showLocal ? previous.filter(r => r.state === 'completed' && r.reply?.trim() && (filter !== 'adopted' || adopted.has(r.id)))
    .map(run => ({ run, at: Date.parse(run.startedAt) })) : []
  const timeline = [...visible, ...archive, ...delegated.filter(task => filter !== 'adopted' || task.state === 'applied')
    .map(task => ({ task, at: task.startedAt ?? Date.parse(task.updatedAt) }))]
    .sort((a, b) => a.at - b.at)
  const focused = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (!target || focused.current === target || !thread.loaded) return
    const row = contentRef.current?.querySelector<HTMLElement>('[data-task-id="' + CSS.escape(target) + '"]')
    if (row) {
      const frame = requestAnimationFrame(() => {
        row.focus({ preventScroll: true })
        row.scrollIntoView({ block: 'center' })
        focused.current = target
      })
      return () => cancelAnimationFrame(frame)
    }
  }, [target, thread.loaded, delegated])

  /* 发出新一轮或显式发送时回到底部 */
  const prevRunning = useRef(running)
  const prevSignal = useRef(followSignal)
  useEffect(() => {
    const started = !prevRunning.current && running
    prevRunning.current = running
    const explicit = prevSignal.current !== followSignal
    prevSignal.current = followSignal
    if (started || explicit) toBottom()
  }, [running, followSignal, toBottom])

  /* 与工作台同一排布：头像 + 名字在正文上方（cv3-ai-row 纵向），正文占满宽度 */
  const avatar = useMemo(() => (
    <Button type="button" variant="ghost" size="sm" className="bt-ai-who" onClick={onOverview}
            aria-label={`查看 ${identity(bot).name} 的角色资料`}>
      <MemberFace bot={bot} size={24} />
      <b>{identity(bot).name}</b>
    </Button>
  ), [bot, onOverview])
  const sendAndFollow = useMemo(() => (onSend ? (text: string) => { toBottom(); onSend(text) } : undefined), [onSend, toBottom])

  return (
    <div className="bt-thread" ref={scrollRef} role="region" aria-label="对话消息" tabIndex={0}>
      <div className="bt-thread-inner" ref={contentRef}>
        {!thread.loaded ? (
          <div className="bt-thread-status"><ChatSkeleton rows={3} /></div>
        ) : (
          <div className="cv3-col bt-thread-col">
            {thread.error && (
              <div className="bt-thread-error" role="alert">
                <i className="fm-dot" data-s="failed" aria-hidden="true" />
                <span>对话历史读取失败：{thread.error}</span>
                <Button type="button" variant="ghost" size="xs" className="bt-quiet-btn" onClick={thread.reload}>
                  <UiIcon icon={SemIcons.refresh} size="xs" />重新读取
                </Button>
              </div>
            )}
            {!timeline.length && !thread.error && filter !== 'all' && <p className="bt-no-delivery">这个筛选下暂无交付记录</p>}
            {timeline.map(entry => {
              if ('run' in entry) return <details key={entry.run.id} className="bt-archive">
                <summary>直接对话 · {fmtStamp(entry.run.startedAt)} · {entry.run.userText.slice(0, 70) || '查看交付'}</summary>
                <Manuscript task={entry.run} text={entry.run.reply!} />
                {extraFor(entry.run.userMessageId, false)}
              </details>
              if ('task' in entry) return <article tabIndex={-1} data-task-id={entry.task.taskId} key={entry.task.taskId}
                className="bt-studio-delivery">{renderTask(entry.task)}</article>
              const { item, index } = entry
              return item.kind === 'user' ? (
              <BotUserTurn key={item.key} m={item.m} run={runByUser.get(item.m.id) ?? null} />
            ) : (() => {
              const isLast = index === items.length - 1
              const next = items[index + 1]
              const run = runByUser.get(item.userMessageId ?? '')
              const preview = (run === delivered || (pair && bot.templateId === 'script')) && matchesDelivery(run, item.m)
              const stopped = !item.m.failed && (run?.state === 'cancelled' || item.m.stopped || item.turn?.cancelled)
              const outcome = item.turn?.outcome ?? outcomeFromStoredRender(item.m.render)
              const message = (
                <AiMessageBlock key={item.key}
                  answerOnly m={item.m}
                  isLast={isLast}
                  nextUserText={next?.kind === 'user' ? next.m.text : null}
                  pending={isLast ? running : false}
                  projectId={projectId}
                  turn={item.turn}
                  /* Bot 默认「只回答」：只有真的改了工作稿 / 出片 / 失败才挂结论卡 */
                  outcome={run?.outputMode === 'ask' && outcome?.kind === 'edited' ? null : outcome}
                  onOpenWorkbench={onOpenWorkbench}
                  allowRenderDraft={false}
                  runVariant="compact"
                  retryLastRound={isLast ? onRetryLast : undefined}
                  send={stopped ? undefined : sendAndFollow}
                  extra={<>
                    {preview && <Delivery key={run.id} bot={bot} run={run} />}
                    {extraFor(item.userMessageId, isLast && lastItem === item)}
                  </>}
                  avatar={avatar}
                />
              )
              return stopped && item.m.text?.trim() ? (
                <details key={item.key} className="bt-stopped">
                  <summary>已停止 · 查看未完成的回复</summary>
                  {message}
                </details>
              ) : message
            })()
            })}
          </div>
        )}
      </div>
      {away ? (
        <Button variant="ghost" size="sm" type="button" className="bt-to-bottom" aria-label="回到最新"
                onClick={() => toBottom(window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth')}>
          <UiIcon icon={SemIcons.collapse} size="sm" />回到最新
        </Button>
      ) : null}
    </div>
  )
}

/**
 * 用户这一轮：首轮发出的是按模板渲染的整段指令，气泡里显示用户填的摘要（BotRun.userText），
 * 实际发送的全文收在下方一个安静的折叠里，不藏也不改写服务端消息；追问轮原样显示。
 */
function BotUserTurn({ m, run }: { m: ViewMessage; run: BotRun | null }) {
  const [open, setOpen] = useState(false)
  const pair = useContext(PairContext)
  const source = pair && run?.shot
  const jump = pair?.jump?.runId === run?.id ? pair?.jump : undefined
  const row = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (jump && source) row.current?.scrollIntoView({ block: 'start' })
  }, [jump, source])
  const brief = run?.turn === 'brief' && run.userText.trim()
  return (
    <div ref={row} className="bt-user-turn">
      <small className="bt-source">直接对话</small>
      {source ? <ShotLink source={source} /> : <ChatMessage role="user" text={brief ? run.userText : stripEchoedRange(m.text, m.references)} at={m.at}
                   attachments={m.attachments} referenceSummary={m.references?.map((r) => r.label || r.kind)} />}
      {(brief || source) && (
        <div className="bt-sent">
          <Button type="button" variant="ghost" size="xs" className="bt-fold" aria-expanded={open} onClick={() => setOpen(!open)}>
            发出的完整要求<UiIcon icon={open ? SemIcons.chevronUp : SemIcons.chevronDown} size="xs" />
          </Button>
          {open && <pre className="bt-mono bt-prompt">{m.text}</pre>}
        </div>
      )}
    </div>
  )
}
