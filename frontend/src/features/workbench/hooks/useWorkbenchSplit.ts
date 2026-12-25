import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { elasticPanelFeedback } from '@/shared/vendor/leibox/elastic-panel-resize/ElasticPanelResizeEngine.js'

const LEGACY_STORAGE_KEYS = ['fengmotion:workbench:chat-width:v4', 'fengmotion:workbench:chat-width:v5']
const DEFAULT_CHAT = 244
const MIN_CHAT = 216
const MIN_CANVAS = 460

function readingWidth(total: number, navWidth: number) {
  return Math.max(navWidth, Math.min(340, Math.round(total * 0.26)))
}

function defaultWidth() {
  if (typeof document === 'undefined' || !document.body) return DEFAULT_CHAT
  const width = Number.parseFloat(getComputedStyle(document.body).getPropertyValue('--hm-expanded-width'))
  return Number.isFinite(width) && width > 0 ? width : DEFAULT_CHAT
}

/**
 * 管理工作台对话和画面的分栏。
 * 宽窗给制作对话保留阅读宽度，左侧导航宽度作为下限。
 * 仅在本次会话内允许用分隔条临时微调（刷新后恢复自适应）。
 */
export function useWorkbenchSplit() {
  const containerRef = useRef<HTMLDivElement>(null)
  const preferredRef = useRef<number | null>(null)
  const lastNavWidthRef = useRef<number>(defaultWidth())
  const drag = useRef<{ pointer: number; startX: number; startWidth: number; lastX: number; lastTime: number } | null>(null)
  const [feedback, setFeedback] = useState({ offset: 0, bend: 0, stretch: 0 })
  const [width, setWidth] = useState(defaultWidth)
  const [bounds, setBounds] = useState({ min: MIN_CHAT, max: 720 })
  const [dragging, setDragging] = useState(false)

  const limits = useCallback(() => {
    const total = containerRef.current?.clientWidth || 0
    if (!total) return { min: MIN_CHAT, max: 720, total: 0 }
    const canvasMin = total < MIN_CHAT + MIN_CANVAS ? 0 : MIN_CANVAS
    const max = Math.max(0, Math.min(Math.max(720, Math.floor(total / 2)), total - canvasMin))
    return { min: Math.min(MIN_CHAT, max), max, total }
  }, [])
  const clamp = useCallback((value: number) => {
    const { min, max } = limits()
    return Math.round(Math.max(min, Math.min(max, value)))
  }, [limits])

  useEffect(() => {
    try {
      for (const key of LEGACY_STORAGE_KEYS) localStorage.removeItem(key)
    } catch { /* 浏览器禁用本地存储时忽略清理 */ }
    const update = (fromNavMutation = false) => {
      const next = limits()
      setBounds({ min: next.min, max: next.max })
      const navWidth = defaultWidth()
      // 左侧导航栏宽度被用户调整时，自动把右侧控制台同步对齐到左侧最新宽度。
      if (fromNavMutation && navWidth !== lastNavWidthRef.current) {
        lastNavWidthRef.current = navWidth
        preferredRef.current = null
      } else {
        lastNavWidthRef.current = navWidth
      }
      setWidth(clamp(preferredRef.current ?? readingWidth(next.total, navWidth)))
    }
    update(false)
    const node = containerRef.current
    if (!node) return
    const observer = new ResizeObserver(() => update(false))
    observer.observe(node)
    const navWidth = new MutationObserver(() => update(true))
    navWidth.observe(document.body, { attributeFilter: ['style'] })
    return () => { observer.disconnect(); navWidth.disconnect() }
  }, [clamp, limits])

  const persist = useCallback((value: number) => {
    preferredRef.current = value
    setWidth(value)
  }, [])
  const onPointerDown = useCallback((event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return
    drag.current = { pointer: event.pointerId, startX: event.clientX, startWidth: width, lastX: event.clientX, lastTime: performance.now() }
    event.currentTarget.setPointerCapture(event.pointerId)
    setDragging(true)
    event.preventDefault()
  }, [width])
  const onPointerMove = useCallback((event: PointerEvent<HTMLElement>) => {
    const state = drag.current
    if (state && state.pointer === event.pointerId) {
      const raw = state.startWidth - (event.clientX - state.startX)
      const bounded = clamp(raw)
      const now = performance.now()
      const speed = (event.clientX - state.lastX) / Math.max((now - state.lastTime) / 1000, .008)
      state.lastX = event.clientX
      state.lastTime = now
      setWidth(bounded)
      setFeedback(document.documentElement.dataset.motion === 'reduce' || window.matchMedia('(prefers-reduced-motion: reduce)').matches
        ? { offset: 0, bend: 0, stretch: 0 }
        : elasticPanelFeedback(-raw, -bounded, speed))
    }
  }, [clamp])
  const onPointerUp = useCallback((event: PointerEvent<HTMLElement>) => {
    const state = drag.current
    if (!state || state.pointer !== event.pointerId) return
    drag.current = null
    setDragging(false)
    setFeedback({ offset: 0, bend: 0, stretch: 0 })
    if (state.startX !== event.clientX) persist(clamp(state.startWidth - (event.clientX - state.startX)))
    else setWidth(state.startWidth)
  }, [clamp, persist])
  const onPointerCancel = useCallback(() => {
    if (drag.current) setWidth(clamp(drag.current.startWidth))
    drag.current = null
    setDragging(false)
    setFeedback({ offset: 0, bend: 0, stretch: 0 })
  }, [clamp])
  const reset = useCallback(() => {
    preferredRef.current = null
    setWidth(clamp(readingWidth(limits().total, defaultWidth())))
  }, [clamp, limits])
  const onKeyDown = useCallback((event: KeyboardEvent<HTMLElement>) => {
    let next: number
    if (event.key === 'ArrowLeft') next = width + 16
    else if (event.key === 'ArrowRight') next = width - 16
    else if (event.key === 'Home') next = bounds.min
    else if (event.key === 'End') next = bounds.max
    else if (event.key === 'Escape') {
      event.preventDefault()
      if (drag.current) onPointerCancel()
      else reset()
      return
    }
    else return
    event.preventDefault()
    persist(clamp(next))
  }, [bounds, clamp, onPointerCancel, persist, reset, width])

  return { containerRef, width, bounds, dragging, feedback, onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onKeyDown, onDoubleClick: reset, reset }
}
