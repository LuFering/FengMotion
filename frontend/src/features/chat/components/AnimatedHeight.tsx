import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { useReducedMotion } from '@/shared/hooks/useReducedMotion'

/** 保持子树和焦点稳定。仅在单次内容变化时过渡，连续流入的行直接跟随排版。 */
export function AnimatedHeight({ children, className, enabled = true }: {
  children: ReactNode
  className?: string
  enabled?: boolean
}) {
  const reduce = useReducedMotion()
  const active = enabled && !reduce
  const outerRef = useRef<HTMLDivElement>(null)
  const innerRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const outer = outerRef.current
    const inner = innerRef.current
    if (!active || !outer || !inner || typeof ResizeObserver === 'undefined') return
    // CSS 只过渡外壳。读取 ResizeObserver 的尺寸，不在每次变高时同步测量和二次渲染。
    let lastHeight: number | undefined
    let lastChange = -Infinity
    let fallback: number | undefined
    const release = () => {
      window.clearTimeout(fallback)
      outer.style.overflow = 'visible'
    }
    const finish = (event: TransitionEvent) => {
      if (event.target === outer && event.propertyName === 'height') release()
    }
    const observer = new ResizeObserver(([entry]) => {
      const height = Math.ceil(entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height)
      if (height === lastHeight) return
      const now = performance.now()
      const initial = lastHeight === undefined
      const animate = !initial && now - lastChange > 140 && !outer.matches(':focus-within')
      if (!initial) lastChange = now
      lastHeight = height
      release()
      outer.style.transition = animate ? 'height var(--fm-dur-panel) var(--fm-ease)' : 'none'
      outer.style.height = height + 'px'
      if (animate) {
        outer.style.overflow = 'clip'
        // 隐藏、取消过渡或两个高度相同时，浏览器可能不发 transitionend。
        fallback = window.setTimeout(release, 300)
      }
    })
    observer.observe(inner)
    outer.addEventListener('transitionend', finish)
    outer.addEventListener('focusin', release)
    return () => {
      observer.disconnect()
      outer.removeEventListener('transitionend', finish)
      outer.removeEventListener('focusin', release)
      window.clearTimeout(fallback)
      outer.style.removeProperty('transition')
      outer.style.removeProperty('height')
      outer.style.removeProperty('overflow')
    }
  }, [active])

  return (
    <div ref={outerRef} data-slot="animated-height" className={className}>
      <div ref={innerRef} style={{ display: 'flow-root' }}>{children}</div>
    </div>
  )
}
