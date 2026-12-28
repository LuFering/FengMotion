import { useEffect, useRef, useState } from 'react'
import { CANVAS_MIN, NAV_DEFAULT, PANEL_GUTTERS, PANEL_MIN } from '@/shared/lib/panelWidths'

const LEGACY_STORAGE_KEYS = ['fengmotion:workbench:chat-width:v4', 'fengmotion:workbench:chat-width:v5']

// 用标准导航宽度计算阅读宽度。拖动左栏只改变可用空间，不重置右栏的选择。
function readingWidth() {
  const available = window.innerWidth - NAV_DEFAULT - PANEL_GUTTERS
  return Math.max(NAV_DEFAULT, Math.min(340, Math.round(available * .26)))
}

export function useWorkbenchSplit() {
  const containerRef = useRef<HTMLDivElement>(null)
  const [automatic, setAutomatic] = useState(readingWidth)
  const [preferred, setPreferred] = useState<number | null>(null)
  const [preview, setPreview] = useState<number | null>(null)
  const [max, setMax] = useState(720)

  useEffect(() => {
    try {
      for (const key of LEGACY_STORAGE_KEYS) localStorage.removeItem(key)
    } catch { /* 浏览器禁用本地存储时忽略清理 */ }
    const node = containerRef.current
    if (!node) return
    const observer = new ResizeObserver(() => {
      const total = node.clientWidth
      if (!total) return
      setAutomatic(readingWidth())
      setMax(Math.max(PANEL_MIN, Math.min(Math.max(720, Math.floor(total / 2)), total - CANVAS_MIN)))
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  // 空间不足时临时限宽，窗口变宽后恢复本次会话的选择。
  const width = Math.min(max, preview ?? preferred ?? automatic)
  return {
    containerRef, width, min: PANEL_MIN, max, dragging: preview !== null,
    setPreview, setPreferred, reset: () => setPreferred(null),
  }
}
