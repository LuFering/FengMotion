import { useEffect, useRef, useState } from 'react'

/** 帧节拍（约 35fps）：既保持逐行/逐句流动顺滑，又避免 60fps 反复解析 Markdown。 */
const TICK_MS = 28

/**
 * 计算这一拍应该前进到的字符下标（确保不截断 UTF-16 代理对，优先对齐换行或句末标点）：
 * - 小增量（实时 SSE 逐 token）：当拍即达，零人为延迟；
 * - 突发大块（如一次涌入 5–10 行思考或长段输出）：在 ~6–8 拍内按行/句依次放出，
 *   积压越多步长越大，绝不拖慢整体完成时间。
 */
export function nextSmoothCursor(full: string, currentLen: number, mode: 'text' | 'reasoning' = 'text'): number {
  const total = full.length
  if (currentLen >= total) return total
  const backlog = total - currentLen

  // 思考模式偏向「一行或半句一段」渐显，让多行思考肉眼可见地逐行长出来
  const minStep = mode === 'reasoning' ? 14 : 18
  const divisor = mode === 'reasoning' ? 7 : 6
  const baseStep = Math.max(minStep, Math.ceil(backlog / divisor))
  let target = Math.min(total, currentLen + baseStep)

  // 若剩余不多直接收尾，避免尾巴吊着两三个字多等一拍
  if (total - target <= 8) return total

  // 优先落在前方 1–28 字内的换行符，让新的一行完整顺滑淡入
  const nlSearchEnd = Math.min(total, target + 28)
  const nextNl = full.indexOf('\n', currentLen + Math.min(6, baseStep))
  if (nextNl >= currentLen && nextNl < nlSearchEnd) {
    target = nextNl + 1
  } else {
    // 其次对齐句号/逗号/空格，不把英文词或标点劈成两半
    const punctEnd = Math.min(total, target + 16)
    for (let i = target; i < punctEnd; i++) {
      const ch = full[i]
      if (ch === '。' || ch === '！' || ch === '？' || ch === '；' || ch === '，' || ch === '.' || ch === ' ' || ch === '\n') {
        target = i + 1
        break
      }
    }
  }

  // 绝不把 UTF-16 高低代理对切开
  if (target < total) {
    const code = full.charCodeAt(target - 1)
    if (code >= 0xd800 && code <= 0xdbff) target += 1
  }
  return Math.min(total, target)
}

/**
 * 自适应流式文本释放器：
 * - `live === false`（历史或已结束）时立即返回完整文本；
 * - `live === true` 时按 28ms 节拍自适应追赶最新文本，突发大段自动按行/句依次放出，
 *   实时细粒度 SSE 则几乎零延迟直通；
 * - 文本被缩短或替换（不再以已显示内容为前缀）时立刻跳到最新文本。
 */
export function useSmoothStreamText(text: string, live: boolean, mode: 'text' | 'reasoning' = 'text'): string {
  const [cursorState, setCursorState] = useState(() => {
    const len = live ? nextSmoothCursor(text, 0, mode) : text.length
    return { len, prefix: text.slice(0, len) }
  })
  const latestRef = useRef(text)

  useEffect(() => {
    latestRef.current = text
  }, [text])

  // 文本被替换/截断时立刻对齐
  const prefixBroken = live && cursorState.len > 0 && !text.startsWith(cursorState.prefix)
  // 恢复动效时从已读位置继续。替换或截断也确立新起点，后续增量才能继续平滑释放。
  if ((!live || prefixBroken) && cursorState.prefix !== text) {
    setCursorState({ len: text.length, prefix: text })
  }
  const effectiveLen = !live || prefixBroken ? text.length : Math.min(cursorState.len, text.length)
  const lagging = live && effectiveLen < text.length

  useEffect(() => {
    if (!lagging) return
    const timer = window.setTimeout(() => {
      const full = latestRef.current
      setCursorState((prev) => {
        const cur = full.startsWith(prev.prefix) ? Math.min(prev.len, full.length) : 0
        const next = nextSmoothCursor(full, cur, mode)
        return { len: next, prefix: full.slice(0, next) }
      })
    }, TICK_MS)
    return () => window.clearTimeout(timer)
  }, [lagging, effectiveLen, mode])

  return !live ? text : text.slice(0, effectiveLen)
}
