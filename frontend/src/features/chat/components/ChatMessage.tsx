/**
 * ChatMessage —— 一条对话消息。
 *
 * 行为取自 BoardUI 免费聊天模板（`agent-chat-message.tsx`，源码可下载）：
 *   · 用户消息：右侧、宽度上限 75%、圆角 2xl、padding 3/11px
 *   · AI 回复：左侧、无气泡、逐行 blur-in 生长（不是整段一起淡入）
 *   · 操作条「始终挂载、悬停或聚焦时显现」——
 *     不能只在 hover 时才渲染：那样键盘用户永远够不到，
 *     而且指针扫过时布局会跳。
 *   · 复制后 1.6s 回到原图标
 *
 * 本项目的两处必要改动（都在下面标了原因）：
 *   · 正文换成 Markdown（上游是 whitespace-pre-wrap 纯文本）
 *   · 追加「重试 / 编辑重发」两个上游没有的操作 —— 本项目的回复
 *     会真实失败（Agent 未接入、流中断），用户需要能重来
 */

import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { motion } from 'motion/react'
import { useReducedMotion } from '@/shared/hooks/useReducedMotion'
import { MarkdownText } from './MarkdownText'
import { FileKindIcon } from './FileKindIcon'
import { parseFormAnswers, shortQuestionLabel } from '@/features/chat/model/questionForm'
import { sketchChoiceDisplay } from '@/features/chat/model/sketchChoice'
import { useCoalescedText } from '@/features/chat/hooks/reply/useCoalescedText'
import '@/features/chat/styles/components/chat-message.css'

export interface ChatMessageProps {
  role: 'user' | 'ai'
  text: string
  /** 正在流式接收：操作条先藏起来，时间也不显示 */
  streaming?: boolean
  /** 到达时间（ms），用于悬停时的时间戳 */
  at?: number
  /** 失败原因；有值 = 这条回复没完成，界面不得当作成功 */
  failed?: string
  /** 演示回复标记 */
  demo?: boolean
  /**
   * 附件（用户消息上显示）。
   *
   * dsh 把附件渲染成两种形态：图片预览 + 240×64 的文件卡片，
   * 不是一行「附件：xxx」的纯文字。
   */
  attachments?: {
    name: string
    /** image 走图片预览，其余走文件卡片 */
    kind?: 'image' | 'file'
    /** 图片地址（有则显示预览） */
    url?: string
    /** 大小，显示在卡片第二行 */
    sizeBytes?: number
  }[]
  /** 引用摘要（dsh 的 referenceSummary）：这条消息引用了哪些素材/参考 */
  referenceSummary?: string[]
  /** 停止生成（dsh 的 xPs6ua_stopped 标记） */
  stopped?: boolean
  /** 反馈回调：点赞 / 点踩 */
  onFeedback?: (value: 'up' | 'down') => void
  /** 重试这一轮（仅 AI 且失败/演示时给） */
  onRetry?: () => void
  /** 编辑并重发对应的用户消息 */
  onEditResend?: (text: string) => void
  /** 用户消息下方的附加块（排队状态、请求快照等） */
  below?: ReactNode
  /** AI 消息头像槽（工作台用 EyeTracker，对话界面不传） */
  avatar?: ReactNode
  content?: ReactNode
  bubbleLead?: ReactNode
}

/** 字节数 → "1.2 KB"。不显示时返回空串，调用方据此决定要不要渲染第二行 */
function fmtBytes(n?: number): string {
  if (n === undefined || n <= 0) return ''
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

interface AttachmentViewModel {
  name: string
  kind?: 'image' | 'file'
  url?: string
  sizeBytes?: number
}

/**
 * 单个附件：图片有地址时画预览，否则画文件小标签。
 *
 * 图片加载失败（历史附件已被清理、后端返回 404）时退回文件卡片，
 * 不留一个破图标 —— 文件名和大小仍然是有用的信息。
 */
function AttachmentView({ attachment: a }: { attachment: AttachmentViewModel }) {
  const [failed, setFailed] = useState(false)
  if (a.kind === 'image' && a.url && !failed) {
    return (
      <img src={a.url} alt={a.name} className="cm-image" loading="lazy" decoding="async" onError={() => setFailed(true)} />
    )
  }
  const size = fmtBytes(a.sizeBytes)
  /* 小标签而不是 240px 大卡：类型图标 + 文件名 + 大小，一眼看出哪个是歌、哪个是歌词 */
  return (
    <span className="cm-file" title={size ? `${a.name} · ${size}` : a.name}>
      <FileKindIcon name={a.name} size="sm" className="cm-file-icon" />
      <span className="cm-file-name">{a.name}</span>
      {size ? <span className="cm-file-meta">{size}</span> : null}
    </span>
  )
}

function ReferenceChip({ label }: { label: string }) {
  return (
    <span className="cm-file cm-ref" title={`引用：${label}`}>
      <FileKindIcon name={label} size="sm" className="cm-file-icon" />
      <span className="sr-only">引用：</span>
      <span className="cm-file-name">{label}</span>
    </span>
  )
}

/* ── 相对时间（与左栏会话列表同一套口径）──────────────────── */

/**
 * 用户气泡正文。
 *
 * <p>提问卡答案（`[form answers — id]`）和样帧选择（`[sketch — id]`）都是带机器头的普通用户消息，
 * 后端靠机器头认「已给方向」，所以原文不能改；只在气泡里换成人话：
 * 答案显示成「已回答」+「节奏 → 再紧一点」列表，样帧选择去掉机器头。解析不了就照原文显示。</p>
 */
function UserBubble({ text, lead }: { text: string; lead?: ReactNode }) {
  const answers = useMemo(() => parseFormAnswers(text), [text])
  if (answers) {
    return (
      <div className="cm-user cm-user-answers" title={answers.map((a) => `${shortQuestionLabel(a.label)}：${a.skipped ? '跳过' : a.value}`).join('\n')}>
        {lead}
        {answers.filter((a) => !a.skipped).map((a) => a.value.replace(/（推荐）$/, '')).join(' · ')}
      </div>
    )
  }
  return <div className="cm-user">{lead}{text ? (sketchChoiceDisplay(text) ?? text) : null}</div>
}

function formatAgo(at: number): string {
  const sec = Math.max(0, Math.round((Date.now() - at) / 1000))
  if (sec < 45) return '刚刚'
  const min = Math.round(sec / 60)
  if (min < 60) return `${min} 分钟前`
  const hour = Math.round(min / 60)
  if (hour < 24) return `${hour} 小时前`
  const day = Math.round(hour / 24)
  return `${day} 天前`
}

/* ── 逐行生长 ────────────────────────────────────────────────
   上游的做法：按 \n 切行，每行首次挂载时 blur-in，之后只增长不重播。
   为什么不按词动画：token 到达时是碎片，模糊动画作用在碎片上，
   碎片再变成完整单词时没有过渡，看起来是「卡一下」。
   行只挂载一次，所以不会重播也不会跳。 */

/* 2026-11-25：与对话页的块淡入一致，只动透明度、600ms（去掉模糊和位移）。 */
const LINE_HIDDEN = { opacity: 0 }
const LINE_SHOWN = { opacity: 1 }
const LINE_TRANSITION = { duration: 0.6, ease: 'easeOut' as const }

function StreamedLines({ text, animate }: { text: string; animate: boolean }) {
  /* 与对话页同一套节奏：增量每 50ms 合并一次（见 useCoalescedText） */
  const visible = useCoalescedText(text, animate)
  const lines = useMemo(() => visible.split('\n').filter((l) => l.trim() !== ''), [visible])
  return (
    <div className="cm-lines">
      {lines.map((line, i) => (
        <motion.p
          key={i}
          initial={animate ? LINE_HIDDEN : false}
          animate={LINE_SHOWN}
          transition={LINE_TRANSITION}
          className="cm-line"
        >
          {line}
        </motion.p>
      ))}
    </div>
  )
}

/* ── 操作按钮 ──────────────────────────────────────────────── */

function ActionButton({
  label,
  onClick,
  children,
}: {
  label: string
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button type="button" onClick={onClick} aria-label={label} title={label} className="cm-action">
      {children}
    </button>
  )
}

/* ── AI 操作条 ──────────────────────────────────────────────── */

export function MessageActions({
  text,
  at,
  hidden = false,
  onRetry,
  onFeedback,
  extra,
}: {
  text: string
  at?: number
  hidden?: boolean
  onRetry?: () => void
  onFeedback?: (value: 'up' | 'down') => void
  /** 排在时间之后的附加信息（例如这一轮的用量） */
  extra?: ReactNode
}) {
  const [voted, setVoted] = useState<'up' | 'down' | null>(null)
  const [copied, setCopied] = useState(false)
  const [speaking, setSpeaking] = useState(false)

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1600)
    return () => clearTimeout(timer)
  }, [copied])

  /* 朗读在组件卸载后仍会继续，所以卸载时必须取消 —— 否则它会在下一屏继续念 */
  useEffect(() => {
    return () => {
      if (typeof window !== 'undefined') window.speechSynthesis?.cancel()
    }
  }, [])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
    } catch {
      /* 剪贴板可能被拒（非安全源、权限拒绝）。图标不变比抛错好 */
    }
  }

  const toggleSpeech = () => {
    const synth = typeof window === 'undefined' ? undefined : window.speechSynthesis
    if (!synth) return
    if (speaking) {
      synth.cancel()
      setSpeaking(false)
      return
    }
    const utter = new SpeechSynthesisUtterance(text)
    utter.onend = () => setSpeaking(false)
    utter.onerror = () => setSpeaking(false)
    synth.cancel()
    synth.speak(utter)
    setSpeaking(true)
  }

  return (
    <div className={`cm-actions${hidden ? ' is-hidden' : ''}`}>
      {/* 没有正文（只调用了工具就失败）时没东西可复制、可朗读：只留重试、时间和用量 */}
      {text ? (
        <>
          <ActionButton label={copied ? '已复制' : '复制这条回复'} onClick={copy}>
            {copied ? <UiIcon icon={SemIcons.check} size="sm" /> : <UiIcon icon={SemIcons.copy} size="sm" />}
          </ActionButton>

          <ActionButton label={speaking ? '停止朗读' : '朗读这条回复'} onClick={toggleSpeech}>
            {speaking ? <UiIcon icon={SemIcons.volumeLow} size="sm" /> : <UiIcon icon={SemIcons.volume} size="sm" />}
          </ActionButton>
        </>
      ) : null}

      {/* 反馈：dsh 有独立的 message-feedback 面板，这里先给两个按钮。
          点过之后保持高亮 —— 让用户看得见「我评过了」，而不是点完没反应。 */}
      {onFeedback ? (
        <>
          <ActionButton
            label={voted === 'up' ? '已标记为好' : '这条回复有用'}
            onClick={() => { setVoted('up'); onFeedback('up') }}
          >
            <UiIcon icon={SemIcons.thumbsUp} size="sm" className={voted === 'up' ? 'cm-voted' : undefined} />
          </ActionButton>
          <ActionButton
            label={voted === 'down' ? '已标记为差' : '这条回复没用'}
            onClick={() => { setVoted('down'); onFeedback('down') }}
          >
            <UiIcon icon={SemIcons.thumbsDown} size="sm" className={voted === 'down' ? 'cm-voted' : undefined} />
          </ActionButton>
        </>
      ) : null}

      {onRetry ? (
        <ActionButton label="重试这一轮" onClick={onRetry}>
          <UiIcon icon={SemIcons.refresh} size="sm" />
        </ActionButton>
      ) : null}

      {at ? (
        <time dateTime={new Date(at).toISOString()} title={new Date(at).toLocaleString('zh-CN', { hour12: false })} className="cm-time">
          {formatAgo(at)}
        </time>
      ) : null}
      {extra}
    </div>
  )
}

/* ── 对外组件 ──────────────────────────────────────────────── */

export function ChatMessage({
  role,
  text,
  streaming = false,
  at,
  failed,
  demo,
  attachments,
  referenceSummary,
  stopped,
  onFeedback,
  onRetry,
  onEditResend,
  below,
  avatar,
  content,
  bubbleLead,
}: ChatMessageProps) {
  const reduce = useReducedMotion()
  const refs = referenceSummary?.filter((label) => !attachments?.some((a) => a.name === label)) ?? []
  if (!text && !attachments?.length && !refs.length && content == null && bubbleLead == null) return null

  if (role === 'user') {
    return (
      <div className="cm cm-user-wrap" data-row-kind="user">
        {/* 附件在气泡之上（dsh 的 userStack 是 gap 8px 的纵向栈）：
            图片走预览，其余走 240×64 文件卡片 */}
        {attachments?.length || refs.length ? (
          <div className="cm-attachments">
            {attachments?.map((a, i) => (
              <AttachmentView key={`${a.name}-${i}`} attachment={a} />
            ))}
            {refs.map((label, i) => (
              <ReferenceChip key={`${label}-${i}`} label={label} />
            ))}
          </div>
        ) : null}

        {text || bubbleLead != null ? <UserBubble text={text} lead={bubbleLead} /> : null}
        {/* 用户消息也带时间：与回复一样只在悬停或聚焦时出现，完整时间放在 title 里 */}
        {(onEditResend && !streaming) || at ? (
          <div className="cm-user-actions">
            {at ? (
              <time dateTime={new Date(at).toISOString()} title={new Date(at).toLocaleString('zh-CN', { hour12: false })} className="cm-time cm-user-time">
                {formatAgo(at)}
              </time>
            ) : null}
            {onEditResend && !streaming ? (
              <ActionButton label="编辑并重发" onClick={() => onEditResend(text)}>
                <UiIcon icon={SemIcons.refresh} size="xs" />
              </ActionButton>
            ) : null}
          </div>
        ) : null}
        {below}
      </div>
    )
  }

  return (
    <div className="cm cm-ai">
      {avatar ? <div className="cm-avatar">{avatar}</div> : null}
      <div className="cm-ai-body">
        {/* 流式期间用逐行生长；结束后走 Markdown（含代码高亮）。
            两者不能同时用：Markdown 会把行合并成段落，逐行动画就没有落点了。 */}
        {content ?? (streaming ? <StreamedLines text={text} animate={!reduce} /> : <MarkdownText text={text} />)}

        {stopped && !failed ? <p className="cm-stopped">已停止生成</p> : null}
        {demo && !streaming && !failed ? <p className="cm-note">演示回复 · 未连接 Agent</p> : null}
        {failed ? (
          <NoticeBanner tone="error" title="这条回复没有完成" body={failed} />
        ) : null}

        <MessageActions text={text} at={at} hidden={streaming} onRetry={onRetry} onFeedback={onFeedback} />
      </div>
    </div>
  )
}

export default ChatMessage
