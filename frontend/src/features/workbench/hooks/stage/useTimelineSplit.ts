import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'

/** 时间线最少留这么高：顶栏 + 标尺 + 缩略帧 + 一行轨道 */
export const MIN_TIMELINE = 150
/** 画面区最少留这么高：再小就看不清画面了 */
export const MIN_STAGE = 200

/**
 * 纯函数：把候选高度夹进「时间线最低可用」和「画面区最低可用」之间。
 * 不依赖 DOM / React，可独立单测 —— 这正是本次要保证的核心不变量：
 * 不管候选高度是哪儿来的（大屏拖出来的、还是小窗口自己算的），
 * 只要 totalHeight 够，画面区至少能留 MIN_STAGE。
 */
export function clampTimelineHeight(h: number, totalHeight: number, reserved: number): number {
  const max = Math.max(MIN_TIMELINE, totalHeight - MIN_STAGE - reserved)
  return Math.round(Math.min(max, Math.max(MIN_TIMELINE, h)))
}

/**
 * 画面和时间线之间的分隔条：上下拖动分配高度，按项目记住。
 *
 * 记住的是「偏好高度」（比如在大屏上拖出来的那个值）；真正应用到布局的
 * 永远是偏好高度按『当前容器实际尺寸』重新夹逼一遍之后的「有效高度」。
 * 窗口变小时偏好值不丢、只是暂时被压到够用为止，窗口变回大屏的那一刻
 * 又会还原成原来拖好的高度。
 *
 * 过去的实现只在用户正在拖拽 / 按键调整的那一刻才会夹逼一次 ——
 * 初始从 localStorage 读档、以及容器尺寸变化（换小窗口、侧栏展开挤压等）
 * 都不会重新夹逼，于是大屏保存的高度会原样带进小窗口，把画面区挤扁。
 * 这里用 ResizeObserver 让「有效高度」持续跟随容器尺寸重新计算来修复。
 */
export function useTimelineSplit(projectId: string) {
  const key = projectId ? `fm-tl-height:${projectId}` : null

  const [preferredHeight, setPreferredHeightState] = useState<number | null>(() => {
    try {
      const v = key ? Number(localStorage.getItem(key)) : NaN
      return Number.isFinite(v) && v > 0 ? v : null
    } catch { return null }
  })
  /** 真正应用到布局的高度：始终是 preferredHeight 按当前容器夹逼后的结果 */
  const [height, setHeightState] = useState<number | null>(preferredHeight)

  useLayoutEffect(() => {
    const reset = () => { setPreferredHeightState(null); setHeightState(null) }
    window.addEventListener('fm-reset-timeline', reset)
    return () => window.removeEventListener('fm-reset-timeline', reset)
  }, [])

  const containerRef = useRef<HTMLDivElement>(null)
  const drag = useRef<{ pointerId: number; y: number; h: number; original: number | null } | null>(null)

  const reservedHeight = () => {
    const node = containerRef.current
    if (!node) return 0
    const transport = node.querySelector<HTMLElement>(':scope > .fw-transport')?.getBoundingClientRect().height ?? 0
    const padding = Number.parseFloat(getComputedStyle(node).paddingBottom) || 0
    return transport + padding
  }
  const clampHeight = (h: number) => {
    const total = containerRef.current?.getBoundingClientRect().height ?? 0
    return clampTimelineHeight(h, total, reservedHeight())
  }

  const setPreferredHeight = useCallback((next: number | null) => {
    setPreferredHeightState(next)
    setHeightState(next === null ? null : clampHeight(next))
    try {
      if (!key) return
      if (next === null) localStorage.removeItem(key)
      else localStorage.setItem(key, String(Math.round(next)))
    } catch { /* 存不下就只在这次有效 */ }
  }, [key])

  /* 容器尺寸变了（换小窗口、系统缩放、侧栏展开挤压等）就按偏好值重新夹逼出
     有效高度；不改偏好值本身，回到大屏时还原成原来拖好的那个高度。 */
  useLayoutEffect(() => {
    const node = containerRef.current
    if (!node) return
    const resync = () => {
      setHeightState((current) => {
        if (preferredHeight === null) return current
        const clamped = clampHeight(preferredHeight)
        return clamped === current ? current : clamped
      })
    }
    resync()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(resync)
    ro.observe(node)
    return () => ro.disconnect()
  }, [preferredHeight])

  /** 当前时间线的实际高度（自动模式下量出来） */
  const currentHeight = () => containerRef.current?.querySelector<HTMLElement>('.fw-tl-slot')?.getBoundingClientRect().height ?? MIN_TIMELINE

  const handle = {
    onPointerDown: (e: PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return
      e.preventDefault()
      drag.current = { pointerId: e.pointerId, y: e.clientY, h: currentHeight(), original: height }
      try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* 合成事件没有捕获 */ }
    },
    onPointerMove: (e: PointerEvent<HTMLDivElement>) => {
      const d = drag.current
      if (!d || d.pointerId !== e.pointerId) return
      /* 往上拖 = 时间线变高 */
      setHeightState(clampHeight(d.h + (d.y - e.clientY)))
    },
    onPointerUp: (e: PointerEvent<HTMLDivElement>) => {
      const d = drag.current
      if (!d || d.pointerId !== e.pointerId) return
      drag.current = null
      try { e.currentTarget.releasePointerCapture(e.pointerId) } catch { /* noop */ }
      if (d.y !== e.clientY) setPreferredHeight(clampHeight(d.h + (d.y - e.clientY)))
      else setHeightState(d.original)
    },
    onLostPointerCapture: () => {
      if (drag.current) setHeightState(drag.current.original)
      drag.current = null
    },
    onDoubleClick: () => setPreferredHeight(null),
    onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => {
      const step = e.shiftKey ? 48 : 16
      if (e.key === 'ArrowUp') setPreferredHeight(clampHeight(currentHeight() + step))
      else if (e.key === 'ArrowDown') setPreferredHeight(clampHeight(currentHeight() - step))
      else if (e.key === 'Home' || e.key === 'Escape') setPreferredHeight(null)
      else return
      e.preventDefault()
    },
  }

  return { height, containerRef, handle }
}
