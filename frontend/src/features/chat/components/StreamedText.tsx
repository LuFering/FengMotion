import type { ReactNode } from 'react'
import { useReducedMotion } from '@/shared/hooks/useReducedMotion'
import { useSmoothStreamText } from '@/features/chat/hooks/reply/useSmoothStreamText'
import { holdBackIncomplete } from '@/features/chat/model/markdownBlocks'
import { AnimatedHeight } from '@/features/chat/components/AnimatedHeight'

/** 只给末段正文控速。工具或思考接续时交齐前文，终态同步交给表单和代码高亮。 */
export function StreamedText({ text, live, active = true, children }: {
  text: string
  live: boolean
  active?: boolean
  children: (visible: string, settled: boolean) => ReactNode
}) {
  const reduce = useReducedMotion()
  const animate = live && active && !reduce
  const paced = useSmoothStreamText(text, animate)
  return (
    <AnimatedHeight enabled={animate}>
      {children(live ? holdBackIncomplete(paced) : text, !live)}
    </AnimatedHeight>
  )
}
