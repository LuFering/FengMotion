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

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { File01, ThumbsDown, ThumbsUp, VolumeMax, VolumeMin } from '@untitledui/icons'
import { motion, useReducedMotion } from 'motion/react'
import { MarkdownText } from './MarkdownText'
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
}

/** 字节数 → "1.2 KB"。不显示时返回空串，调用方据此决定要不要渲染第二行 */
function fmtBytes(n?: number): string {
  if (n === undefined || n <= 0) return ''
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

/* ── 相对时间（与左栏会话列表同一套口径）──────────────────── */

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

/* 2026-11-24：模糊 5px → 3px、位移 4 → 2。保留逐行淡入（作者确认），
   只让它更轻：13px 正文上 5px 模糊会把整行糊成色块，读起来像「闪」而不是「浮现」。 */
const LINE_HIDDEN = { opacity: 0, filter: 'blur(3px)', y: 2 }
const LINE_SHOWN = { opacity: 1, filter: 'blur(0px)', y: 0 }
const LINE_TRANSITION = { duration: 0.42, ease: [0.22, 0.61, 0.36, 1] as const }

/**
 * 把「目标文本」平滑地逐字追上来。
 *
 * <p>上游（模型网关）不是逐 token 到达的，而是每隔几百毫秒给一批 ——
 * 实测 342 个增量帧只落在 50 个时刻，其中一批就有 25 帧。直接渲染的话，
 * 每次到达都是一大段文字瞬间出现，看起来没有「正在输入」的过程。</p>
 *
 * <p>这里按帧推进：每帧最多补齐一个预算量，直到追平目标。
 * 内容本身一个字都不改，只是把「一次显示 200 字」摊成「几帧各显示一部分」。
 * 追平后立刻停止，不拖慢收尾。</p>
 *
 * @param target 已经收到的完整文本
 * @param enabled 关闭时（reduced-motion / 非流式）直接返回目标
 * @returns 当前应当显示的前缀
 */
function useProgressiveText(target: string, enabled: boolean): string {
  const [shown, setShown] = useState(enabled ? 0 : target.length)
  const rafRef = useRef<number | null>(null)
  /* 用 ref 记「当前已显示到哪」，让帧循环只依赖调度本身，
     不因为 target 变化而反复重建 —— 重建会把已有的推进进度重置。 */
  const shownRef = useRef(shown)
  shownRef.current = shown

  useEffect(() => {
    if (!enabled) {
      setShown(target.length)
      return
    }
    if (shownRef.current >= target.length) return

    const step = () => {
      const cur = shownRef.current
      if (cur >= target.length) {
        /* 追平即停：不再排下一帧。
           无条件下一次 requestAnimationFrame 会让循环永远跑下去，
           流式结束后仍在空转（每帧一次 setState）。 */
        rafRef.current = null
        return
      }
      /* 落后越多补得越快：一次到达 25 帧时不至于拖成好几秒。 */
      const take = Math.max(1, Math.ceil((target.length - cur) / 6))
      setShown(Math.min(target.length, cur + take))
      rafRef.current = requestAnimationFrame(step)
    }
    rafRef.current = requestAnimationFrame(step)

    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
  }, [target, enabled])

  /* 目标变短（例如被最终文本覆盖）时不能显示越界的前缀 */
  return target.slice(0, Math.min(shown, target.length))
}

function StreamedLines({ text, animate }: { text: string; animate: boolean }) {
  const visible = useProgressiveText(text, animate)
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
      <ActionButton label={copied ? '已复制' : '复制这条回复'} onClick={copy}>
        {copied ? <UiIcon icon={SemIcons.check} size="sm" /> : <UiIcon icon={SemIcons.copy} size="sm" />}
      </ActionButton>

      <ActionButton label={speaking ? '停止朗读' : '朗读这条回复'} onClick={toggleSpeech}>
        {speaking ? <UiIcon icon={VolumeMin} size="sm" /> : <UiIcon icon={VolumeMax} size="sm" />}
      </ActionButton>

      {/* 反馈：dsh 有独立的 message-feedback 面板，这里先给两个按钮。
          点过之后保持高亮 —— 让用户看得见「我评过了」，而不是点完没反应。 */}
      {onFeedback ? (
        <>
          <ActionButton
            label={voted === 'up' ? '已标记为好' : '这条回复有用'}
            onClick={() => { setVoted('up'); onFeedback('up') }}
          >
            <UiIcon icon={ThumbsUp} size="sm" className={voted === 'up' ? 'cm-voted' : undefined} />
          </ActionButton>
          <ActionButton
            label={voted === 'down' ? '已标记为差' : '这条回复没用'}
            onClick={() => { setVoted('down'); onFeedback('down') }}
          >
            <UiIcon icon={ThumbsDown} size="sm" className={voted === 'down' ? 'cm-voted' : undefined} />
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
}: ChatMessageProps) {
  const reduce = useReducedMotion() ?? false
  if (!text && !attachments?.length && content == null) return null

  if (role === 'user') {
    return (
      <div className="cm cm-user-wrap" data-row-kind="user">
        {/* 附件在气泡之上（dsh 的 userStack 是 gap 8px 的纵向栈）：
            图片走预览，其余走 240×64 文件卡片 */}
        {attachments?.length ? (
          <div className="cm-attachments">
            {attachments.map((a, i) =>
              a.kind === 'image' && a.url ? (
                <img key={`${a.name}-${i}`} src={a.url} alt={a.name} className="cm-image" />
              ) : (
                <span key={`${a.name}-${i}`} className="cm-file">
                  <span className="cm-file-icon" aria-hidden>
                    <UiIcon icon={File01} size="lg" />
                  </span>
                  <span className="cm-file-content">
                    <span className="cm-file-name">{a.name}</span>
                    {fmtBytes(a.sizeBytes) ? (
                      <span className="cm-file-meta">{fmtBytes(a.sizeBytes)}</span>
                    ) : null}
                  </span>
                </span>
              ),
            )}
          </div>
        ) : null}

        {referenceSummary?.length ? (
          <div className="cm-refs">引用：{referenceSummary.join('、')}</div>
        ) : null}

        {text ? <div className="cm-user">{text}</div> : null}
        {onEditResend && !streaming ? (
          <div className="cm-user-actions">
            <ActionButton label="编辑并重发" onClick={() => onEditResend(text)}>
              <UiIcon icon={SemIcons.refresh} size="xs" />
            </ActionButton>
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
          <p className="cm-failed" role="alert">
            这条回复没有完成：{failed}
          </p>
        ) : null}

        <MessageActions text={text} at={at} hidden={streaming} onRetry={onRetry} onFeedback={onFeedback} />
      </div>
    </div>
  )
}

export default ChatMessage
