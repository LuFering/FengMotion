import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'

export const MIN_TIMELINE_GUTTER = 152
export const MAX_TIMELINE_GUTTER = 380
export const MIN_TIMELINE_LANE = 260
const NARROW_GUTTER = 124
const STORAGE_KEY = 'fm-tl-gutter-width'

function gutterBounds(containerWidth: number) {
  const available = Math.floor(containerWidth - MIN_TIMELINE_LANE)
  const min = Math.max(NARROW_GUTTER, Math.min(MIN_TIMELINE_GUTTER, available))
  const max = Math.max(min, Math.min(MAX_TIMELINE_GUTTER, available))
  return { min, max }
}

export function clampTimelineGutterWidth(preferred: number, containerWidth: number): number {
  const { min, max } = gutterBounds(containerWidth)
  return Math.round(Math.min(max, Math.max(min, preferred)))
}

function readPreference() {
  try {
    const width = Number(localStorage.getItem(STORAGE_KEY))
    if (width >= NARROW_GUTTER && width <= MAX_TIMELINE_GUTTER) return width
  } catch { /* 无本地存储时自动适配 */ }
  return null
}

/** 全局记住用户调好的宽度。拖动预览和容器收窄都只影响当前显示。 */
export function useTimelineGutter(hasBot: boolean) {
  const containerRef = useRef<HTMLElement>(null)
  const drag = useRef<{ id: number; x: number; width: number; target: HTMLDivElement } | null>(null)
  const [preferred, setPreferred] = useState(readPreference)
  const [preview, setPreview] = useState<number | null>(null)
  const [containerWidth, setContainerWidth] = useState(0)
  const { min, max } = gutterBounds(containerWidth)
  const auto = hasBot
    ? Math.min(240, Math.max(204, containerWidth * 0.22))
    : Math.min(224, Math.max(192, containerWidth * 0.21))
  const clamp = (value: number) => clampTimelineGutterWidth(value, containerWidth)
  const width = clamp(preview ?? preferred ?? auto)

  useLayoutEffect(() => {
    const node = containerRef.current
    if (!node) return
    // 首帧与 ResizeObserver 的 contentRect 都排除监看器两侧留白。
    const style = getComputedStyle(node)
    setContainerWidth(node.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight))
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => setContainerWidth(entry.contentRect.width))
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  const stopDrag = useCallback(() => {
    const active = drag.current
    if (!active) return
    drag.current = null
    setPreview(null)
    if (active.target.hasPointerCapture(active.id)) active.target.releasePointerCapture(active.id)
  }, [])
  const commit = useCallback((next: number | null) => {
    stopDrag()
    setPreferred(next)
    try {
      if (next === null) localStorage.removeItem(STORAGE_KEY)
      else localStorage.setItem(STORAGE_KEY, String(next))
    } catch { /* 仍可在本次会话调整 */ }
  }, [stopDrag])
  const reset = useCallback(() => commit(null), [commit])

  useLayoutEffect(() => {
    window.addEventListener('fm-reset-timeline', reset)
    return () => window.removeEventListener('fm-reset-timeline', reset)
  }, [reset])

  const cancel = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.id === e.pointerId) stopDrag()
  }
  const separatorProps = {
    onPointerDown: (e: PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 || !e.isPrimary || drag.current) return
      // 保留指针的原生聚焦，避免鼠标松开后继续显示键盘焦点高亮。
      e.currentTarget.setPointerCapture(e.pointerId)
      drag.current = { id: e.pointerId, x: e.clientX, width, target: e.currentTarget }
      setPreview(width)
    },
    onPointerMove: (e: PointerEvent<HTMLDivElement>) => {
      const start = drag.current
      if (start?.id === e.pointerId) setPreview(clamp(start.width + e.clientX - start.x))
    },
    onPointerUp: (e: PointerEvent<HTMLDivElement>) => {
      const start = drag.current
      if (start?.id !== e.pointerId) return
      const next = clamp(start.width + e.clientX - start.x)
      if (next !== start.width && e.clientX !== start.x) commit(next)
      else stopDrag()
    },
    onPointerCancel: cancel,
    onLostPointerCapture: cancel,
    onDoubleClick: reset,
    onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.nativeEvent.isComposing) return
      if (e.key === 'Home' || e.key === 'Escape') reset()
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        const step = e.shiftKey ? 36 : 12
        const next = clamp(width + (e.key === 'ArrowLeft' ? -step : step))
        if (next !== width) commit(next)
      } else return
      e.preventDefault()
      e.stopPropagation()
    },
  }
  return { containerRef, width, min, max, resizing: preview !== null, separatorProps }
}
