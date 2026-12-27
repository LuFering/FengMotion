import { holdBackIncomplete, normalizeReasoningMarkdown } from '@/features/chat/model/markdownBlocks'
import { useLayoutEffect, useRef, useState } from 'react'
import { useReducedMotion } from '@/shared/hooks/useReducedMotion'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { ThinkingIcon } from '@/features/chat/components/ToolIcons'
import { MarkdownText } from '@/features/chat/components/MarkdownText'
import { AnimatedHeight } from '@/features/chat/components/AnimatedHeight'
import { useSmoothStreamText } from '@/features/chat/hooks/reply/useSmoothStreamText'
import '@/features/chat/styles/components/reasoning-block.css'

const FOLLOW_THRESHOLD_PX = 8

/** 取思考首行干净摘要（收起时挂在标题右侧，不占多余高度）。 */
function firstLinePreview(text: string): string {
  const line = normalizeReasoningMarkdown(text)
    .split('\n')
    .map((s) => s.replace(/^[#>*\-\s`]+/, '').replace(/\*+$/, '').trim())
    .find(Boolean)
  if (!line) return ''
  return line.length > 72 ? `${line.slice(0, 72)}…` : line
}

/**
 * T3 Code 风格的流式思考块：
 * 1) 头部一行克制扫光（正在思考 ↔ 思考过程），随时可手动折叠/展开；
 * 2) 运行中展开在限高滚动视口内（约 7–9 行），贴底自动跟随滚底（followLive），用户上翻即停跟；
 * 3) 正文经 useSmoothStreamText + MarkdownText 按行/段落逐次平滑淡入，不再一整坨纯文本砸出。
 */
export function StreamingReasoningBlock({
  text,
  live = false,
  active = false,
  defaultOpen,
}: {
  text: string
  /** 这一轮是否仍在流式运行 */
  live?: boolean
  /** 这是当前正在输出的那一段思考（控制扫光与逐行释放） */
  active?: boolean
  /** 初始展开状态；默认运行中展开、历史回顾也支持传入控制 */
  defaultOpen?: boolean
}) {
  const reduce = useReducedMotion()
  const streaming = Boolean(live && active)
  const [initiallyStreaming] = useState(streaming)
  const [manualOpen, setManualOpen] = useState<boolean | null>(null)
  const open = manualOpen ?? (defaultOpen ?? true)

  const normalized = normalizeReasoningMarkdown(text)
  const paced = useSmoothStreamText(normalized, streaming && open && !reduce, 'reasoning')
  const visible = streaming ? holdBackIncomplete(paced) : normalized

  const scrollRef = useRef<HTMLDivElement>(null)
  const stickToBottomRef = useRef(true)
  const [scrolledTop, setScrolledTop] = useState(false)

  /* 贴底自动跟随（对标 T3 Code $f followLive）：新行长出时自动跟到底，用户上翻后立刻尊重 */
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el || !open) return
    if (initiallyStreaming && stickToBottomRef.current) {
      el.scrollTop = el.scrollHeight
    }
    setScrolledTop(el.scrollTop > 4)
  }, [visible, initiallyStreaming, open])

  const preview = !open ? firstLinePreview(visible) : ''
  const title = streaming ? '正在思考' : '思考过程'

  return (
    <section
      className="rb-root"
      data-streaming={streaming || undefined}
      data-compact={initiallyStreaming || undefined}
      data-open={open || undefined}
    >
      <Button variant="ghost" size="sm"
        type="button"
        className="rb-head"
        aria-expanded={open}
        onClick={() => setManualOpen(!open)}
      >
        <ThinkingIcon className="rb-icon" />
        <span className="rb-title-wrap">
          <span className={streaming ? 'rb-title rb-title--live' : 'rb-title'}>
            {title}
          </span>
        </span>
        {preview ? <span className="rb-preview">{preview}</span> : null}
        <UiIcon
          icon={SemIcons.chevronRight}
          className={`rb-caret${open ? ' is-open' : ''}`}
          aria-hidden
        />
      </Button>

      <AnimatedHeight enabled={!reduce}>
        {open ? (
          <div className="rb-body-wrap">
            <div
              ref={scrollRef}
              className="rb-viewport"
              data-scrolled-top={scrolledTop || undefined}
              onScroll={(e) => {
                const { scrollHeight, scrollTop, clientHeight } = e.currentTarget
                stickToBottomRef.current = scrollHeight - scrollTop - clientHeight <= FOLLOW_THRESHOLD_PX
                setScrolledTop(scrollTop > 4)
              }}
            >
              <MarkdownText text={visible} streaming={streaming} className="rb-md" />
            </div>
          </div>
        ) : null}
      </AnimatedHeight>
    </section>
  )
}
