import { useEffect, useState, type ReactNode } from 'react'
import { useReducedMotion } from '@/shared/hooks/useReducedMotion'
import { useSmoothStreamText } from '@/features/chat/hooks/reply/useSmoothStreamText'
import { holdBackIncomplete } from '@/features/chat/model/markdownBlocks'
import { AnimatedHeight } from '@/features/chat/components/AnimatedHeight'

/** 流式结束后等待最后一行淡入（360ms）走完再切完整渲染（提问表单与代码高亮） */
const SETTLE_DELAY_MS = 380

/**
 * 回复正文的流式外壳：
 * - 通过 useSmoothStreamText 做自适应逐行/逐句平滑释放，突发大段不再整坨砸出；
 * - 暂扣还没闭合的行内代码/加粗/空围栏/表头（holdBackIncomplete）；
 * - 流式期间包裹 AnimatedHeight，高度柔顺推开不跳帧。
 */
export function StreamedText({ text, live, children }: {
  text: string
  live: boolean
  children: (visible: string, settled: boolean) => ReactNode
}) {
  const reduce = useReducedMotion()
  const paced = useSmoothStreamText(text, live && !reduce, 'text')
  const [settledText, setSettledText] = useState<string | null>(live ? null : text)
  useEffect(() => {
    if (live || reduce || settledText === text) return
    const timer = setTimeout(() => setSettledText(text), SETTLE_DELAY_MS)
    return () => clearTimeout(timer)
  }, [live, text, settledText, reduce])
  const settled = !live && (reduce || settledText === text)
  const content = children(live ? holdBackIncomplete(paced) : text, settled)
  return <AnimatedHeight enabled={live && !reduce}>{content}</AnimatedHeight>
}
