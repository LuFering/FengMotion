/**
 * Markdown 渲染 —— AI 回复正文。
 *
 * 之前对话区只有一个手写的 renderRich，只认 **加粗**、反引号和 `1. ` 编号列表。
 * AI 回复里常见的代码块、表格、多级列表、链接全都走样，等于把结构信息丢了。
 *
 * 用 react-markdown + remark-gfm：
 *   · gfm 补上表格、删除线、自动链接（AI 回复里表格很常见）
 *   · 代码块交给 shiki，在浅色/深色两套主题下都取到真实配色
 *   · 不做 raw HTML（不用 rehype-raw）：AI 输出里的 HTML 不该被执行
 *
 * ⚠️ shiki 是异步加载的（它要按需载入语言语法与主题）。
 * 加载完成前先用等宽字体渲染纯文本，不做骨架屏 ——
 * 一段代码晚 20ms 上色比先闪一块灰框更不打扰。
 */

import { Children, cloneElement, createContext, Fragment, isValidElement, memo, useContext, useEffect, useState, type ReactNode } from 'react'
import { studioHttpApi } from '@/api'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { isKnownFileName } from '@/features/chat/model/fileKind'
import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkBreaks from 'remark-breaks'
import { splitMarkdownBlocks } from '@/features/chat/model/markdownBlocks'
import { isInternalAssistantLink } from '@/features/chat/model/assistantLink'
import { splitTimecodeSegments } from '@/features/chat/model/timecodeTokens'
import '@/features/chat/styles/components/markdown.css'

/* remark-breaks 是必需的：Markdown 规范里单个换行不算换行，必须空一行才是新段落。
   但 AI 回复的排版习惯是「一行一句」，不启用它，回复里所有单换行会被合并成一大段。
   放在模块级：按块渲染时 memo 才能跳过没变的块。 */
const REMARK_PLUGINS = [remarkGfm, remarkBreaks]

/* ── shiki 单例 ──────────────────────────────────────────────
   高亮器很重（几百 KB），整个应用只该有一个实例，且只在真的出现代码块时
   才去载入。用一个模块级 Promise 缓存，多个代码块共享同一次初始化。 */

type Highlighter = {
  codeToHast: (
    code: string,
    opts: { lang: string; themes: Record<string, string> },
  ) => unknown
}

let highlighterPromise: Promise<Highlighter> | null = null

function loadHighlighter(): Promise<Highlighter> {
  if (!highlighterPromise) {
    highlighterPromise = import('shiki').then((m) =>
      m.createHighlighter({
        /* 只带对话里真会出现的语言，避免把全部语法包打进来 */
        langs: ['bash', 'json', 'ts', 'tsx', 'js', 'jsx', 'python', 'sql', 'yaml', 'markdown', 'diff', 'text'],
        themes: ['github-light', 'github-dark'],
      }) as unknown as Promise<Highlighter>,
    )
  }
  return highlighterPromise
}

/* ── 代码块 ────────────────────────────────────────────────── */

function CodeBlock({ code, lang, plain = false }: { code: string; lang: string; plain?: boolean }) {
  const [html, setHtml] = useState<string | null>(null)

  useEffect(() => {
    /* 流式中代码每帧都在变长：这时不上色，否则每帧都要重新高亮一遍，
       颜色还会在新旧结果之间闪。写完（plain 变 false）后再高亮一次。 */
    if (plain) return
    let cancelled = false
    loadHighlighter()
      .then((hl) => {
        if (cancelled) return
        const hast = hl.codeToHast(code, {
          lang: SUPPORTED.has(lang) ? lang : 'text',
          themes: { light: 'github-light', dark: 'github-dark' },
        })
        setHtml(hastToHtml(hast))
      })
      .catch(() => {
        /* 高亮失败就保持纯文本：代码本身仍然可读，不该因为上色失败而消失 */
      })
    return () => {
      cancelled = true
    }
  }, [code, lang, plain])

  /* 头部：左边语言名，右边复制（参考开源对话客户端 的代码块头）。
     复制成功换成对勾 1.4s，与文件路径的复制反馈一致。流式中代码还没写完，不给复制。 */
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1400)
    return () => clearTimeout(timer)
  }, [copied])

  return (
    <div className="md-code">
      <div className="md-code-head">
        <span className="md-code-lang">{lang || 'text'}</span>
        {!plain ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            className="md-code-copy"
            data-copied={copied || undefined}
            aria-label={copied ? '已复制代码' : '复制代码'}
            title={copied ? '已复制' : '复制代码'}
            onClick={() => { void navigator.clipboard.writeText(code).then(() => setCopied(true), () => undefined) }}
          >
            <UiIcon icon={copied ? SemIcons.check : SemIcons.copy} size="xs" />
          </Button>
        ) : null}
      </div>
      {html && !plain ? (
        <div className="md-code-body" dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        <pre className="md-code-body md-code-fallback">
          <code>{code}</code>
        </pre>
      )}
    </div>
  )
}

/* ── 文件路径 ──────────────────────────────────────────────
   回复里用反引号写出的文件（`renders/coffee.mp4`）是「东西在哪」，不是代码：
   按文件渲染 —— FengMotion 标志、目录淡、文件名实，悬停看完整路径，点一下复制路径。
   只认不带空格、扩展名常见的路径；URL、`包名:标识` 这类仍按普通行内代码显示。 */

function looksLikeFilePath(raw: string): boolean {
  if (!raw || raw.length > 260 || /\s/.test(raw) || raw.includes('://')) return false
  const base = raw.replace(/\/+$/, '').split('/').pop() ?? ''
  return isKnownFileName(base)
}

function FileMention({ path }: { path: string }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1400)
    return () => clearTimeout(timer)
  }, [copied])
  const name = path.split('/').pop() ?? path
  const dir = path.slice(0, path.length - name.length)
  return (
    <button
      type="button"
      className="md-file"
      data-copied={copied || undefined}
      title={copied ? '已复制路径' : `${path}\n点击复制路径`}
      aria-label={copied ? `已复制路径 ${path}` : `复制路径 ${path}`}
      onClick={() => { void navigator.clipboard.writeText(path).then(() => setCopied(true), () => undefined) }}
    >
      {/* 前面是 FengMotion 标志：这是 FengMotion 这一轮产出 / 用到的文件；复制成功时换成对勾 */}
      {copied
        ? <span className="md-file-icon" aria-hidden="true"><UiIcon icon={SemIcons.check} size="xs" /></span>
        : <img className="md-file-icon md-file-logo" src="./assets/brand/fengmotion-mark.png" alt="" width={12} height={12} draggable={false} />}
      {dir ? <span className="md-file-dir">{dir}</span> : null}
      <span className="md-file-name">{name}</span>
    </button>
  )
}

/** shiki 支持的语言集合，用于把不认识的语言名降级成 text 而不是报错 */
const SUPPORTED = new Set([
  'bash', 'sh', 'shell', 'json', 'ts', 'typescript', 'tsx', 'js', 'javascript',
  'jsx', 'python', 'py', 'sql', 'yaml', 'yml', 'markdown', 'md', 'diff', 'text', 'txt',
])

/**
 * 把 shiki 的 HAST 转成 HTML 字符串。
 *
 * 为什么不用 `hast-util-to-html`：为一个函数多引一个依赖不值当。
 * 这里只处理 shiki 会产出的节点类型（element / text），足够且可控。
 * 属性值只做必要的转义，元素名与属性名来自 shiki 自身，不来自用户输入。
 */
function hastToHtml(node: unknown): string {
  const n = node as {
    type?: string
    tagName?: string
    value?: string
    properties?: Record<string, unknown>
    children?: unknown[]
  }
  if (n?.type === 'text') return escapeHtml(n.value ?? '')
  if (!n?.tagName) return (n?.children ?? []).map(hastToHtml).join('')
  const attrs = Object.entries(n.properties ?? {})
    .filter(([, v]) => v !== undefined && v !== null && v !== false)
    .map(([k, v]) => `${k}="${escapeAttr(String(v))}"`)
    .join(' ')
  const inner = (n.children ?? []).map(hastToHtml).join('')
  return `<${n.tagName}${attrs ? ` ${attrs}` : ''}>${inner}</${n.tagName}>`
}

function escapeHtml(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}
function escapeAttr(s: string) {
  return escapeHtml(s).replace(/"/g, '&quot;')
}

/* ── 对外组件 ──────────────────────────────────────────────── */

/**
 * 组件表放在模块级、只建两份：react-markdown 把这里的函数当作元素类型，
 * 每次渲染新建函数会让代码块、文件标签整棵重挂（流式时每来一批就重建一次，代码行的淡入从头再放）。
 */
/**
 * 多行段落按 `<br>` 拆成独立 `.md-line` 块（单行段落原样返回，零额外包裹）：
 * 配合 markdown.css `@starting-style`，单换行写出的多行正文与思考内容也能逐行平滑淡入，
 * 同时在流式与结束后保持完全一致的 DOM 结构，不闪烁、不丢选区。
 */
export const MarkdownTimecodeContext = createContext<((seconds: number) => void) | null>(null)

function decorateTimecodeString(text: string, onSeekTime: (seconds: number) => void, keyPrefix: string): ReactNode {
  const segments = splitTimecodeSegments(text)
  if (segments.length === 0 || (segments.length === 1 && segments[0].kind === 'text')) return text
  return (
    <Fragment key={keyPrefix}>
      {segments.map((seg, idx) =>
        seg.kind === 'text' ? (
          seg.text
        ) : (
          <button
            key={`${keyPrefix}-${idx}`}
            type="button"
            className="md-timecode num"
            onClick={() => onSeekTime(seg.startSeconds)}
            title={`跳转到 ${seg.text}`}
            aria-label={`跳转到时间点 ${seg.text}`}
          >
            {seg.text}
          </button>
        ),
      )}
    </Fragment>
  )
}

function decorateTimecodes(children: ReactNode, onSeekTime: (seconds: number) => void, prefix = 'tc'): ReactNode {
  return Children.map(children, (child, idx) => {
    if (typeof child === 'string') {
      return decorateTimecodeString(child, onSeekTime, `${prefix}-${idx}`)
    }
    if (
      isValidElement<{ children?: ReactNode }>(child) &&
      (child.type === 'strong' || child.type === 'em' || child.type === 'del')
    ) {
      return cloneElement(child, undefined, decorateTimecodes(child.props.children, onSeekTime, `${prefix}-${idx}`))
    }
    return child
  })
}

function ParagraphWithLines({ children }: { children?: ReactNode }) {
  const onSeekTime = useContext(MarkdownTimecodeContext)
  const nodes = Children.toArray(children)
  const hasBreak = nodes.some((node) => isValidElement(node) && node.type === 'br')
  if (!hasBreak) return <p>{onSeekTime ? decorateTimecodes(children, onSeekTime, 'p') : children}</p>
  const lines: ReactNode[][] = [[]]
  for (const node of nodes) {
    if (isValidElement(node) && node.type === 'br') {
      lines.push([])
    } else {
      lines[lines.length - 1].push(node)
    }
  }
  return (
    <p>
      {lines.map((line, i) => (
        <span key={i} className="md-line">
          {line.length > 0 ? (onSeekTime ? decorateTimecodes(line, onSeekTime, `pl-${i}`) : line) : '\u00A0'}
        </span>
      ))}
    </p>
  )
}

function ListItemWithTimecodes({ children }: { children?: ReactNode }) {
  const onSeekTime = useContext(MarkdownTimecodeContext)
  return <li>{onSeekTime ? decorateTimecodes(children, onSeekTime, 'li') : children}</li>
}

const MarkdownProjectContext = createContext<string | null>(null)

const RELATIVE_IMAGE_EXT = /\.(?:png|jpe?g|webp|gif)$/i

/**
 * 解析 Markdown 图片地址：
 * - http(s)/data:image/blob URL 原样放行；
 * - 项目内相对图片路径（如 `storyboard-preview.jpg`、`sketches/01.png`）在有 projectId 时重写到受控预览端点；
 * - 拒绝目录穿越（`..`）、隐藏目录（`.fengmotion`）或非图片后缀。
 */
export function resolveMarkdownImageSrc(src: string | undefined, projectId?: string | null): string | null {
  if (!src) return null
  const trimmed = src.trim()
  if (!trimmed) return null
  if (/^(?:https?:\/\/|data:image\/|blob:)/i.test(trimmed)) return trimmed
  if (!projectId) return null
  const clean = trimmed.replace(/^\.\//, '')
  if (!clean || clean.startsWith('/') || clean.includes('\\') || clean.includes('..') || clean.includes('://')) return null
  if (clean.startsWith('.') || clean.startsWith('node_modules/')) return null
  if (!RELATIVE_IMAGE_EXT.test(clean)) return null
  return studioHttpApi().http.url(`/projects/${encodeURIComponent(projectId)}/preview-image`, { path: clean })
}

function MarkdownImage({ src, alt }: { src?: string; alt?: string }) {
  const projectId = useContext(MarkdownProjectContext)
  const [failed, setFailed] = useState(false)
  const resolved = resolveMarkdownImageSrc(src, projectId)
  if (!resolved || failed) {
    return <span className="md-img-broken">{alt || src || '图片暂不可用'}</span>
  }
  return (
    <span className="md-img-wrap">
      <img
        className="md-inline-img"
        src={resolved}
        alt={alt ?? ''}
        loading="lazy"
        decoding="async"
        onError={() => setFailed(true)}
      />
    </span>
  )
}

function markdownComponents(streaming: boolean): Components {
  return {
    p: ParagraphWithLines,
    li: ListItemWithTimecodes,
    img: MarkdownImage,
    /* 链接一律新窗口打开，并且不带 opener —— 回复里的链接不该拿到本窗口的引用 */
    a: ({ href, children }: { href?: string; children?: ReactNode }) => isInternalAssistantLink(href) ? <span>{children}</span> : (
      <a href={href} target="_blank" rel="noreferrer noopener">
        {children}
      </a>
    ),
    /* 代码块走 shiki；行内代码保持轻量，不上色器 */
    code: ({ className: cls, children }: { className?: string; children?: ReactNode }) => {
      const raw = String(children ?? '')
      const match = /language-([\w-]+)/.exec(cls ?? '')
      /* 有 language-* 才是块级；否则是行内 `code` */
      if (!match) {
        const inline = raw.replace(/\n$/, '')
        return looksLikeFilePath(inline) ? <FileMention path={inline} /> : <code className="md-inline-code">{inline}</code>
      }
      return <CodeBlock code={raw.replace(/\n$/, '')} lang={match[1]} plain={streaming} />
    },
    /* react-markdown 默认会给块级代码再套一层 <pre>，这里已经自带容器，去掉 */
    pre: ({ children }: { children?: ReactNode }) => <>{children}</>,
  }
}
const LIVE_COMPONENTS = markdownComponents(true)
const SETTLED_COMPONENTS = markdownComponents(false)

/** 一块 Markdown。memo：流式时前面写完的块文字不再变，整块跳过解析和渲染 */
const MarkdownBlock = memo(function MarkdownBlock({ text, streaming }: { text: string; streaming: boolean }) {
  /* 不启用 raw HTML：AI 输出里的 HTML 不执行 */
  return <Markdown remarkPlugins={REMARK_PLUGINS} components={streaming ? LIVE_COMPONENTS : SETTLED_COMPONENTS}>{text}</Markdown>
})

/**
 * @param streaming 流式中：按空行分块渲染，只有最后一块随新文字重渲染（分块规则见 model/markdownBlocks）；
 *   代码块先不上色（见 CodeBlock）；根节点带 `data-streaming`，新插入的段落、列表、代码块等淡入一次
 *   （markdown.css）。还没闭合的代码块由解析器当作「一直延伸到末尾」，显示为正在变长的代码。
 */
export function MarkdownText({ text, className, streaming = false, projectId = null, onSeekTime }: {
  text: string
  className?: string
  streaming?: boolean
  projectId?: string | null
  onSeekTime?: (seconds: number) => void
}) {
  /* 流式与收尾保持同一套分块结构：前面已写完的块 key 与节点不变，结束时不会整棵 DOM 重建闪烁 */
  const blocks = splitMarkdownBlocks(text) ?? [text]
  return (
    <MarkdownProjectContext.Provider value={projectId}>
      <MarkdownTimecodeContext.Provider value={onSeekTime ?? null}>
        <div className={`md${className ? ` ${className}` : ''}`} data-streaming={streaming ? '' : undefined}>
          {blocks.map((block, i) => <MarkdownBlock key={i} text={block} streaming={streaming} />)}
        </div>
      </MarkdownTimecodeContext.Provider>
    </MarkdownProjectContext.Provider>
  )
}

export default MarkdownText
