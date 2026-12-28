import { useEffect, useRef, useState } from 'react'

// 一拍内的多个 token 共用一次 Markdown 更新。即使大段补发，也只留约 9 拍的缓冲。
const TICK_MS = 28
const BURST_TICKS = 9
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
type StreamMode = 'text' | 'reasoning'

/** 小段尽量落在就近的标点或换行，大段按积压量加速。光标始终停在字素边界。 */
export function nextSmoothCursor(full: string, currentLen: number, mode: StreamMode = 'text', floor = 0): number {
  const backlog = full.length - currentLen
  const step = Math.max(floor, mode === 'reasoning' ? 5 : 3, Math.ceil(backlog / BURST_TICKS))
  if (backlog <= step + 2) return full.length

  const target = currentLen + step
  const nearby = full.slice(target - 1, target + (mode === 'reasoning' ? 8 : 4))
  const boundary = nearby.search(/[。！？；，、.!?,;\s]/u)
  const end = boundary === -1 ? target : target + boundary
  if (full.length - end <= 2) return full.length
  const segment = graphemes.segment(full).containing(end - 1)
  return segment ? segment.index + segment.segment.length : end
}

function advance(text: string, prefix: string, floor: number, mode: StreamMode) {
  if (!text.startsWith(prefix)) return { prefix: text, floor: 0 }
  // 同一批保留最初的步长下限，否则反复按剩余量取比例会在末尾越走越慢。
  const stride = Math.max(floor, Math.ceil((text.length - prefix.length) / BURST_TICKS))
  const end = nextSmoothCursor(text, prefix.length, mode, stride)
  return { prefix: text.slice(0, end), floor: end === text.length ? 0 : stride }
}

export function useSmoothStreamText(text: string, live: boolean, mode: StreamMode = 'text'): string {
  const [cursor, setCursor] = useState(() => live ? advance(text, '', 0, mode) : { prefix: text, floor: 0 })
  const latest = useRef(text)
  useEffect(() => { latest.current = text }, [text])

  // 替换、截断、结束或开启减弱动效时同步对齐，恢复后从已读位置继续。
  const reset = !live || !text.startsWith(cursor.prefix)
  if (reset && (cursor.prefix !== text || cursor.floor)) setCursor({ prefix: text, floor: 0 })
  const pending = !reset && cursor.prefix.length < text.length
  useEffect(() => {
    if (!pending) return
    const timer = window.setTimeout(() => {
      const full = latest.current
      setCursor(prev => advance(full, prev.prefix, prev.floor, mode))
    }, TICK_MS)
    return () => window.clearTimeout(timer)
  }, [pending, cursor.prefix, mode])
  return reset ? text : cursor.prefix
}
