import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useReducedMotion } from '@/shared/hooks/useReducedMotion'

const CLIP_RELEASE_MS = 240

/**
 * 平滑高度容器（对标 T3 Code AnimatedHeight）：
 * 监听内部内容 scrollHeight 变化，用 180ms ease-out 过渡推开高度而非生硬跳帧；
 * 仅在高度过渡中开启 overflow: clip，过渡结束后立刻释放为 visible，避免裁切焦点环或浮层。
 */
export function AnimatedHeight({
  children,
  className,
  enabled = true,
}: {
  children: ReactNode
  className?: string
  enabled?: boolean
}) {
  const reduce = useReducedMotion()
  const active = enabled && !reduce
  const innerRef = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<{ height: number | null; clipping: boolean }>({
    height: null,
    clipping: false,
  })

  useEffect(() => {
    if (!state.clipping) return
    const timer = window.setTimeout(() => {
      setState((prev) => (prev.clipping ? { ...prev, clipping: false } : prev))
    }, CLIP_RELEASE_MS)
    return () => window.clearTimeout(timer)
  }, [state.height, state.clipping])

  useLayoutEffect(() => {
    if (!active) return
    const el = innerRef.current
    if (!el) return
    let raf1: number | null = null
    let raf2: number | null = null
    const measure = () => {
      const next = Math.ceil(el.scrollHeight || el.getBoundingClientRect().height)
      setState((prev) => (prev.height === next ? prev : { height: next, clipping: prev.height !== null }))
    }
    const cancelRafs = () => {
      if (raf1 !== null) { window.cancelAnimationFrame(raf1); raf1 = null }
      if (raf2 !== null) { window.cancelAnimationFrame(raf2); raf2 = null }
    }
    const scheduleMeasure = () => {
      cancelRafs()
      measure()
      raf1 = window.requestAnimationFrame(() => {
        raf1 = null
        measure()
        raf2 = window.requestAnimationFrame(() => {
          raf2 = null
          measure()
        })
      })
    }
    scheduleMeasure()
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(scheduleMeasure) : null
    ro?.observe(el)
    return () => {
      ro?.disconnect()
      cancelRafs()
    }
  }, [active])

  if (!active) {
    return <div className={className}>{children}</div>
  }

  return (
    <div
      data-slot="animated-height"
      className={className}
      style={{
        height: state.height === null ? undefined : state.height,
        overflow: state.clipping ? 'clip' : 'visible',
        transition: state.height === null ? undefined : 'height var(--fm-dur-panel) var(--fm-ease)',
      }}
      onTransitionEnd={(e) => {
        if (e.target === e.currentTarget && e.propertyName === 'height') {
          setState((prev) => (prev.clipping ? { ...prev, clipping: false } : prev))
        }
      }}
    >
      <div ref={innerRef}>{children}</div>
    </div>
  )
}
