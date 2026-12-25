export interface ParsedTooltipContent {
  label: string
  kbd: string[]
}

export interface TooltipRect {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
}

export interface TooltipPosition {
  x: number
  y: number
  side: 'top' | 'bottom'
}

const SHORTCUT_TOKEN_RE = /^(?:ctrl|cmd|command|meta|alt|opt|option|shift|esc|escape|enter|return|space|tab|backspace|delete|del|up|down|left|right|home|end|pgup|pgdn|f(?:[1-9]|1[0-2])|[a-z0-9]|[/\\,.;[\]`\-=]|⌘|⌃|⌥|⇧|↵|⌫|←|→|↑|↓)$/i

function splitShortcutTokens(raw: string): string[] | null {
  const cleaned = raw.trim()
  if (!cleaned) return null
  if (SHORTCUT_TOKEN_RE.test(cleaned)) return [cleaned]
  // 支持组合键与双键提示（如 Ctrl+K、⌘+Shift+P、← / →）
  const parts = cleaned
    .split(/\s*(?:\+|\/)\s*/)
    .map((p) => p.trim())
    .filter(Boolean)
  if (parts.length === 0 || parts.length > 4) return null
  if (!parts.every((part) => SHORTCUT_TOKEN_RE.test(part))) return null
  return parts
}

/**
 * 解析原生 title 文案：
 * - 普通文案原样作为 label 展示；
 * - 末尾带明确快捷键括号（如 `快速搜索 (Ctrl+K)`、`检索（/）`）时，自动拆出等宽键帽 kbd，
 *   与全站 HintTooltip 保持一致的排版语言。
 */
export function parseNativeTooltip(raw: string): ParsedTooltipContent {
  const text = raw.trim()
  if (!text) return { label: '', kbd: [] }

  const match = text.match(/^(.*?)\s*[（(]([^()（）]{1,24})[)）]$/)
  if (match) {
    const base = match[1].trim()
    const inner = match[2].trim()
    const tokens = base ? splitShortcutTokens(inner) : null
    if (tokens) {
      return { label: base, kbd: tokens }
    }
  }
  return { label: text, kbd: [] }
}

/**
 * 为全局微浮提示计算安全视口坐标：
 * - 优先放在目标上方；若上方临近 40px 顶栏放不下，则自动翻折到目标下方；
 * - 水平居中对齐触发元素并严格夹紧在视口左右安全边距内。
 */
export function computeTooltipPosition(
  anchor: TooltipRect,
  tip: { width: number; height: number },
  viewport: { width: number; height: number },
  gap = 8,
  topSafe = 46,
  edgePad = 8,
): TooltipPosition {
  const spaceAbove = anchor.top - topSafe
  const spaceBelow = viewport.height - anchor.bottom - edgePad
  const needsHeight = tip.height + gap

  let side: 'top' | 'bottom' = 'top'
  if (spaceAbove < needsHeight && spaceBelow >= spaceAbove) {
    side = 'bottom'
  }

  const rawY = side === 'top' ? anchor.top - gap - tip.height : anchor.bottom + gap
  const maxY = Math.max(topSafe, viewport.height - tip.height - edgePad)
  const y = Math.round(Math.min(Math.max(topSafe, rawY), maxY))

  const centerX = anchor.left + anchor.width / 2 - tip.width / 2
  const maxX = Math.max(edgePad, viewport.width - tip.width - edgePad)
  const x = Math.round(Math.min(Math.max(edgePad, centerX), maxX))

  return { x, y, side }
}
