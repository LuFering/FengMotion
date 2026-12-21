import { useLayoutEffect, useRef, useState } from 'react'

const WIDTH_KEY = 'fengmotion:nav-width'
const MIN = 216
const DEFAULT = 244
const RAIL = 48
const SNAP = Math.round((RAIL + MIN) / 2)

function loadWidth() {
  try {
    const width = Number(localStorage.getItem(WIDTH_KEY))
    if (Number.isFinite(width) && width >= MIN) return Math.min(width, 360)
  } catch { /* 无本地存储时使用默认值 */ }
  return DEFAULT
}

/**
 * 导航栏与主内容浮岛之间的 8px 无感分隔槽（对齐 MailX nav-rail.tsx）：
 * - 常态完全透明，露出外壳画布底板
 * - 拖动调整展开宽度，拖至 SNAP 以下自动折合为 48px 图标轨，双击恢复默认宽度
 */
export function NavigationDivider({ workbench, onToggle }: { workbench: boolean; onToggle: () => void }) {
  const [saved, setSaved] = useState(loadWidth)
  const [preview, setPreview] = useState<number | null>(null)
  const [viewport, setViewport] = useState(() => window.innerWidth)
  const [folded, setFolded] = useState(() => document.body.classList.contains('hm-nav-hidden'))
  const drag = useRef<{ x: number; width: number; id: number } | null>(null)
  const max = Math.max(MIN, Math.min(360, viewport - (workbench ? 910 : 780)))
  const clamp = (value: number) => Math.round(Math.max(MIN, Math.min(max, value)))
  const width = clamp(preview ?? saved)

  useLayoutEffect(() => {
    const sync = () => setFolded(document.body.classList.contains('hm-nav-hidden'))
    const resize = () => setViewport(window.innerWidth)
    const observer = new MutationObserver(sync)
    observer.observe(document.body, { attributeFilter: ['class'] })
    sync()
    window.addEventListener('resize', resize)
    return () => { observer.disconnect(); window.removeEventListener('resize', resize) }
  }, [])

  useLayoutEffect(() => {
    const body = document.body
    body.style.setProperty('--hm-expanded-width', `${width}px`)
    body.classList.toggle('hm-resizing', preview !== null)
    return () => {
      body.style.removeProperty('--hm-expanded-width')
      body.classList.remove('hm-resizing')
    }
  }, [width, preview])

  function commit(value: number) {
    if (value < SNAP) {
      if (!folded) onToggle()
      return
    }
    if (folded) onToggle()
    const next = clamp(value)
    setSaved(next)
    try { localStorage.setItem(WIDTH_KEY, String(next)) } catch { /* 仍可在本次会话调整 */ }
  }

  return (
    <div
      className="hm-divider"
      role="separator"
      aria-label="调整导航栏宽度"
      aria-controls="hm-sidebar"
      aria-orientation="vertical"
      aria-valuemin={RAIL}
      aria-valuemax={max}
      aria-valuenow={folded ? RAIL : width}
      tabIndex={0}
      onDoubleClick={() => commit(DEFAULT)}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 48 : 16
        if (e.key === 'ArrowLeft') commit(folded || width <= MIN ? RAIL : width - step)
        else if (e.key === 'ArrowRight') commit(folded ? saved : width + step)
        else if (e.key === 'Home') commit(MIN)
        else if (e.key === 'End') commit(max)
        else return
        e.preventDefault()
      }}
      onPointerDown={(e) => {
        if (e.button !== 0 || !e.isPrimary) return
        drag.current = { x: e.clientX, id: e.pointerId, width: folded ? RAIL : width }
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={(e) => {
        const start = drag.current
        if (start?.id !== e.pointerId) return
        const next = start.width + e.clientX - start.x
        if (folded !== (next < SNAP)) onToggle()
        setPreview(next)
      }}
      onPointerUp={(e) => {
        const start = drag.current
        if (start?.id !== e.pointerId) return
        drag.current = null
        setPreview(null)
        if (e.clientX !== start.x) commit(start.width + e.clientX - start.x)
      }}
      onLostPointerCapture={() => {
        const start = drag.current
        if (start && folded !== (start.width === RAIL)) onToggle()
        drag.current = null
        setPreview(null)
      }}
    />
  )
}
