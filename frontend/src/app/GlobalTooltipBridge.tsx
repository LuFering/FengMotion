import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { computeTooltipPosition, parseNativeTooltip, type TooltipPosition } from './globalTooltipModel'

const OPEN_DELAY_MS = 180
const SKIP_DELAY_MS = 260

interface ActiveTip {
  target: Element
  rawText: string
  visible: boolean
}

function findNativeTitleTarget(node: EventTarget | null, stashed: WeakMap<Element, string>): Element | null {
  let el: Element | null = node instanceof Element ? node : null
  while (el && el !== document.documentElement) {
    if (el.hasAttribute('data-native-title') || el.tagName === 'IFRAME') return null
    // 已由 Radix HintTooltip 接管的触发元素不再重复弹出，防止双提示重叠
    if (el.getAttribute('data-slot') === 'tooltip-trigger') return null
    const raw = el.getAttribute('title') ?? stashed.get(el)
    if (raw && raw.trim() !== '') return el
    el = el.parentElement
  }
  return null
}

/**
 * 全站悬浮注释统一桥接层：
 * - 自动接管页面任意残留的原生 `title` 属性（含弹窗与浮层内元素），
 *   悬停或键盘焦点触发时以项目统一的 `.fm-tooltip` 三主题微浮标签呈现；
 * - 悬停期间临时抑制浏览器原生灰框，并监听 `title` 属性实时变更；离开后无损还原，
 *   确保 React DOM diff 与无障碍属性零破坏。
 */
export function GlobalTooltipBridge() {
  const [tip, setTip] = useState<ActiveTip | null>(null)
  const [pos, setPos] = useState<TooltipPosition | null>(null)

  const tipRef = useRef<HTMLDivElement>(null)
  const stashedRef = useRef(new WeakMap<Element, string>())
  const activeTargetRef = useRef<Element | null>(null)
  const openTimerRef = useRef<number | null>(null)
  const lastClosedAtRef = useRef(0)
  const observerRef = useRef<MutationObserver | null>(null)

  useEffect(() => {
    const stashed = stashedRef.current

    const clearTimer = () => {
      if (openTimerRef.current !== null) {
        window.clearTimeout(openTimerRef.current)
        openTimerRef.current = null
      }
    }

    const restoreElement = (el: Element | null) => {
      if (!el) return
      const saved = stashed.get(el)
      stashed.delete(el)
      if (saved !== undefined && el.isConnected && !el.hasAttribute('title')) {
        el.setAttribute('title', saved)
      }
    }

    const disconnectObserver = () => {
      observerRef.current?.disconnect()
      observerRef.current = null
    }

    const hide = (recordClose = true) => {
      clearTimer()
      disconnectObserver()
      const prev = activeTargetRef.current
      activeTargetRef.current = null
      restoreElement(prev)
      if (recordClose && prev) lastClosedAtRef.current = performance.now()
      setTip(null)
      setPos(null)
    }

    const activate = (target: Element, immediate = false) => {
      if (activeTargetRef.current === target) return
      hide(false)

      const raw = (target.getAttribute('title') ?? stashed.get(target) ?? '').trim()
      if (!raw) return

      stashed.set(target, raw)
      if (target.hasAttribute('title')) target.removeAttribute('title')
      activeTargetRef.current = target

      // 监听悬停期间动态变更的 title（例如播放↔暂停按钮切换）
      if (typeof MutationObserver !== 'undefined') {
        const mo = new MutationObserver(() => {
          const next = target.getAttribute('title')
          if (next === null) return
          const trimmed = next.trim()
          if (!trimmed) {
            stashed.delete(target)
            hide(false)
            return
          }
          stashed.set(target, trimmed)
          target.removeAttribute('title')
          setTip((curr) => (curr && curr.target === target ? { ...curr, rawText: trimmed } : curr))
        })
        mo.observe(target, { attributes: true, attributeFilter: ['title'] })
        observerRef.current = mo
      }

      const withinSkip = performance.now() - lastClosedAtRef.current < SKIP_DELAY_MS
      const delay = immediate || withinSkip ? 0 : OPEN_DELAY_MS
      if (delay === 0) {
        setTip({ target, rawText: raw, visible: true })
      } else {
        setTip({ target, rawText: raw, visible: false })
        openTimerRef.current = window.setTimeout(() => {
          openTimerRef.current = null
          if (activeTargetRef.current === target && target.isConnected) {
            setTip({ target, rawText: stashed.get(target) ?? raw, visible: true })
          }
        }, delay)
      }
    }

    const onPointerOver = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return
      const target = findNativeTitleTarget(e.target, stashed)
      if (!target) {
        if (activeTargetRef.current) hide(true)
        return
      }
      activate(target, false)
    }

    const onPointerOut = (e: PointerEvent) => {
      const curr = activeTargetRef.current
      if (!curr) return
      const next = e.relatedTarget
      if (next instanceof Node && curr.contains(next)) return
      const nextTarget = findNativeTitleTarget(next, stashed)
      if (nextTarget === curr) return
      hide(true)
    }

    const onFocusIn = (e: FocusEvent) => {
      const target = findNativeTitleTarget(e.target, stashed)
      if (!target) return
      // 仅键盘聚焦或明确按钮聚焦时弹出，避免鼠标点击后残影
      if (target.matches(':focus-visible')) {
        activate(target, true)
      }
    }

    const onFocusOut = (e: FocusEvent) => {
      const curr = activeTargetRef.current
      if (!curr) return
      const next = e.relatedTarget
      if (next instanceof Node && curr.contains(next)) return
      hide(false)
    }

    const onPointerDown = () => hide(false)
    const onScroll = () => {
      if (activeTargetRef.current) hide(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && activeTargetRef.current) hide(false)
    }
    const onBlur = () => hide(false)

    document.addEventListener('pointerover', onPointerOver, true)
    document.addEventListener('pointerout', onPointerOut, true)
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('focusin', onFocusIn, true)
    document.addEventListener('focusout', onFocusOut, true)
    document.addEventListener('scroll', onScroll, true)
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('blur', onBlur)

    return () => {
      document.removeEventListener('pointerover', onPointerOver, true)
      document.removeEventListener('pointerout', onPointerOut, true)
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('focusin', onFocusIn, true)
      document.removeEventListener('focusout', onFocusOut, true)
      document.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('blur', onBlur)
      hide(false)
    }
  }, [])

  useLayoutEffect(() => {
    if (!tip?.visible || !tipRef.current || !tip.target.isConnected) return
    const update = () => {
      const el = tipRef.current
      if (!el || !tip.target.isConnected) return
      const anchor = tip.target.getBoundingClientRect()
      if (anchor.width === 0 && anchor.height === 0) return
      const box = el.getBoundingClientRect()
      setPos(
        computeTooltipPosition(
          anchor,
          { width: box.width, height: box.height },
          { width: window.innerWidth, height: window.innerHeight },
        ),
      )
    }
    update()
    window.addEventListener('resize', update, { passive: true })
    return () => window.removeEventListener('resize', update)
  }, [tip])

  if (!tip?.visible || typeof document === 'undefined') return null
  const parsed = parseNativeTooltip(tip.rawText)
  if (!parsed.label) return null

  return createPortal(
    <div
      ref={tipRef}
      role="tooltip"
      data-slot="tooltip-content"
      data-side={pos?.side ?? 'top'}
      className="fm-tooltip fm-tooltip-global"
      style={
        pos
          ? { left: `${pos.x}px`, top: `${pos.y}px`, visibility: 'visible' }
          : { left: '-9999px', top: '-9999px', visibility: 'hidden' }
      }
    >
      <span className="fm-tooltip-label">{parsed.label}</span>
      {parsed.kbd.length > 0 && (
        <span className="fm-tooltip-keys" aria-hidden="true">
          {parsed.kbd.map((key) => (
            <kbd key={key} className="fm-tooltip-kbd">{key}</kbd>
          ))}
        </span>
      )}
    </div>,
    document.body,
  )
}
