import { useEffect, useState, type ReactNode } from 'react'
import { useReducedMotion } from 'motion/react'
import { useCoalescedText } from '@/features/chat/hooks/reply/useCoalescedText'
import { holdBackIncomplete } from '@/features/chat/model/markdownBlocks'

/** 流式结束后再等这么久才换成完整渲染：让最后一块的淡入（600ms）走完，不在半透明时被换掉 */
const SETTLE_DELAY_MS = 600

/**
 * 回复正文的流式外壳：把收到的文字每 50ms 合并一次交给 children（见 useCoalescedText），
 * 并暂扣还没成形的代码块开头与表头（见 holdBackIncomplete）。
 *
 * <p>`settled` 为 true 时 children 走完整渲染（代码上色、提问表单）。历史消息挂载时就是收尾状态。</p>
 *
 * @param live 这条回复是否仍在流式输出
 */
export function StreamedText({ text, live, children }: {
  text: string
  live: boolean
  children: (visible: string, settled: boolean) => ReactNode
}) {
  const reduce = useReducedMotion() ?? false
  const coalesced = useCoalescedText(text, live)
  const [settledText, setSettledText] = useState<string | null>(live ? null : text)
  useEffect(() => {
    if (live || settledText === text) return
    const timer = setTimeout(() => setSettledText(text), reduce ? 0 : SETTLE_DELAY_MS)
    return () => clearTimeout(timer)
  }, [live, text, settledText, reduce])
  const settled = !live && settledText === text
  return <>{children(live ? holdBackIncomplete(coalesced) : text, settled)}</>
}
