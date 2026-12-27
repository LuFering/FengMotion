/**
 * 流式回复的 Markdown 分块，以及流式中暂不显示的尾巴。
 *
 * <p>分块：只在「能结束所有打开结构」的空行处切开，每块单独解析的结果与整篇解析一致。
 * 流式时前面的块写完就不再变，渲染时可以整块跳过；只有最后一块随新文字变长，
 * 新出现的块是新挂载的元素，淡入一次（markdown.css 的 `.md[data-streaming]`）。</p>
 */

/** 跨块生效的语法：链接引用定义、脚注（MarkdownText 已关闭 raw HTML，不再因 `<question-form>` 等标签退回整篇渲染）。 */
const DOCUMENT_WIDE = /^ {0,3}\[[^\]\n]+\]:|\[\^/m
/** 空行之后仍属于上一块的行：缩进内容、列表项（宽松列表不能拆开） */
const CONTINUES = /^(?:[ \t]|(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$))/
/** 表格行：行首（最多缩进 3 格）是竖线 */
const TABLE_ROW = /^ {0,3}\|/
/** 还没打完的围栏开头：行首只有一两个 ` 或 ~ */
const PARTIAL_FENCE = /^ {0,3}(?:`{1,2}|~{1,2})$/

/**
 * 围栏代码块的标记（``` 或 ~~~，最多缩进 3 格）。
 * 反引号围栏的语言名里不能再有反引号，所以 "```a```" 是行内代码，不是围栏。
 */
function fenceMark(line: string): string | null {
  const m = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
  if (!m) return null
  if (m[1][0] === '`' && m[2].includes('`')) return null
  return m[1]
}

function closesFence(line: string, fence: string): boolean {
  const mark = fenceMark(line)
  return mark !== null && mark[0] === fence[0] && mark.length >= fence.length && line.trim() === mark
}

/**
 * 在空行处把 Markdown 切成互不影响的块。
 *
 * @returns 各块原文（拼起来等于原文）；用了跨块语法或含 \r 时返回 null，调用方整篇渲染
 */
export function splitMarkdownBlocks(text: string): string[] | null {
  if (text.includes('\r') || DOCUMENT_WIDE.test(text)) return null
  const blocks: string[] = []
  let blockStart = 0
  let lineStart = 0
  let fence: string | null = null
  let afterBlank = false
  for (const line of text.split('\n')) {
    if (fence !== null) {
      if (closesFence(line, fence)) fence = null
    } else if (line.trim() === '') {
      afterBlank = true
    } else {
      if (afterBlank && lineStart > blockStart && !CONTINUES.test(line)) {
        blocks.push(text.slice(blockStart, lineStart))
        blockStart = lineStart
      }
      afterBlank = false
      fence = fenceMark(line)
    }
    lineStart += line.length + 1
  }
  blocks.push(text.slice(blockStart))
  return blocks
}

/**
 * 正在写的那一行里还没闭合的行内代码或加粗，从它的开头扣住：
 * 否则会先露出反引号 / 星号（或被临时解析成斜体），闭合后再换成代码、文件标签或加粗，看起来是一跳。
 * 行写完（换行）或流式结束时照常放出，所以真的没闭合的符号也只多等一行。
 */
function holdBackInline(text: string): string {
  const lineStart = text.lastIndexOf('\n') + 1
  const line = text.slice(lineStart)
  let codeOpen = -1
  let codeRun = 0
  let strongOpen = -1
  let i = 0
  while (i < line.length) {
    if (line[i] === '\\') { i += 2; continue }
    if (line[i] === '`') {
      let j = i
      while (line[j] === '`') j += 1
      if (codeOpen < 0) { codeOpen = i; codeRun = j - i } else if (j - i === codeRun) codeOpen = -1
      i = j
      continue
    }
    if (codeOpen < 0 && line.startsWith('**', i)) {
      strongOpen = strongOpen < 0 ? i : -1
      i += 2
      continue
    }
    i += 1
  }
  const open = [codeOpen, strongOpen].filter((n) => n >= 0)
  /* 行尾单独的 *：可能是 ** 的前一半，也可能是还没写完的列表符号 */
  if (open.length === 0 && /(?:^|[^*])\*$/.test(line)) open.push(line.length - 1)
  return open.length === 0 ? text : text.slice(0, lineStart + Math.min(...open))
}

/**
 * 流式中先不显示的尾巴，返回可以显示的前缀：
 *   · 正在写的一行里没闭合的行内代码 / 加粗（见 holdBackInline）；
 *   · 还没有内容的代码块开头（含没打完的 ` / ``）：否则先出一个空壳；
 *   · 还没有分隔行的表头：否则先按普通段落露出一行竖线，等分隔行到了再整块换成表格。
 */
export function holdBackIncomplete(text: string): string {
  const lines = text.split('\n')
  const starts: number[] = []
  let offset = 0
  let fence: string | null = null
  let fenceLine = -1
  for (const [i, line] of lines.entries()) {
    starts.push(offset)
    offset += line.length + 1
    if (fence !== null) {
      if (closesFence(line, fence)) {
        // 末行本身是闭合围栏，不能再当作未闭合的行内代码。
        if (i === lines.length - 1) return text
        fence = null
      }
    } else {
      fence = fenceMark(line)
      if (fence !== null) fenceLine = i
      else {
        // 提问表单要等终态解析，流式时不要先把标签和 JSON 当成普通 Markdown 输出。
        const form = line.search(/<(?:question-form|ask-question)\b/i)
        if (form >= 0) return text.slice(0, starts[i] + form)
      }
    }
  }
  const last = lines.length - 1
  if (fence !== null) {
    /* 开头之后还没有任何代码（最多只有结尾换行留下的空串） */
    const empty = fenceLine === last || (fenceLine === last - 1 && lines[last] === '')
    return empty ? text.slice(0, starts[fenceLine]) : text
  }
  if (PARTIAL_FENCE.test(lines[last])) return text.slice(0, starts[last])

  /* 末尾连续的表格行；以换行结尾时最后一个空串不算 */
  const complete = lines[last] === ''
  const end = complete ? last : last + 1
  let first = end
  while (first > 0 && TABLE_ROW.test(lines[first - 1])) first -= 1
  const rows = end - first
  /* 只有表头，或分隔行还在写：先扣住。两行都写完了还不是表格，就按普通文字放出 */
  if (rows === 1 || (rows === 2 && !complete)) return text.slice(0, starts[first])
  const tagStart = text.lastIndexOf('<')
  if (tagStart >= 0 && text.length - tagStart < 14) {
    const tail = text.slice(tagStart).toLowerCase()
    if ('<question-form'.startsWith(tail) || '<ask-question'.startsWith(tail)) {
      return holdBackInline(text.slice(0, tagStart))
    }
  }
  return holdBackInline(text)
}

/** 拆开 Codex 连续推送两段 **摘要** 时粘连在一起的 `****`，恢复为两段独立加粗标题。 */
export function normalizeReasoningMarkdown(text: string): string {
  return text.replace(/([^\n*])\*\*\*\*([^\n*])/g, '$1**\n\n**$2')
}
