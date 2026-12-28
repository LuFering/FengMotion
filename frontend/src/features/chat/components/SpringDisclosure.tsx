import type { ReactNode } from 'react'
import { AnimatedHeight } from './AnimatedHeight'

export interface SpringDisclosureProps {
  open: boolean
  children: ReactNode
  unmountOnExit?: boolean
  className?: string
}

/** 外壳按真实内容高度过渡。收起时同步移出可访问树与 Tab 顺序，按需保留子组件状态。 */
export function SpringDisclosure({ open, children, unmountOnExit = false, className }: SpringDisclosureProps) {
  return (
    <AnimatedHeight className={['spring-disclosure', className].filter(Boolean).join(' ')}>
      <div className="spring-disclosure-body" hidden={!open} inert={!open}>
        {open || !unmountOnExit ? children : null}
      </div>
    </AnimatedHeight>
  )
}

export default SpringDisclosure
