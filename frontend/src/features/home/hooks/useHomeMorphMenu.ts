import type * as React from 'react'
import { useEffect, useLayoutEffect, useState } from 'react'
import { MORPH, springEase } from '@/features/chat/components/leibox/leiboxMotion'

export interface HomeMorphMenuState {
  mounted: boolean
}

/** 9px 锚点间距、至少 10px 视口余量，空间不足时在较宽一侧滚动。 */
export function homeMenuPlacement(trigger: Pick<DOMRect, 'top' | 'bottom'>, viewport: Pick<DOMRect, 'top' | 'bottom'>, naturalHeight: number) {
  const above = Math.max(0, Math.floor(trigger.top - viewport.top - 19))
  const below = Math.max(0, Math.floor(viewport.bottom - trigger.bottom - 19))
  return naturalHeight > below && above > below
    ? { side: 'top', available: above }
    : { side: 'bottom', available: below }
}

export interface ReducedMotionEnv {
  matchMedia?: (query: string) => { matches: boolean }
  motionAttr?: string | null
}

/**
 * 统一减弱动效判定：同时尊重系统 `prefers-reduced-motion: reduce` 与应用内
 * `html[data-motion="reduce"]` 设置，供 JS 弹簧/形变动效与单测复用。
 */
export function prefersReducedMotion(env?: ReducedMotionEnv): boolean {
  if (env) {
    if (env.motionAttr === 'reduce') return true
    if (env.matchMedia) return env.matchMedia('(prefers-reduced-motion: reduce)').matches
    return false
  }
  if (typeof window === 'undefined') return true
  const osReduced =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const appReduced =
    typeof document !== 'undefined' &&
    document.documentElement.dataset.motion === 'reduce'
  return osReduced || appReduced
}

/**
 * 借鉴 LeiBox 输入框的欠阻尼弹簧动效（WAAPI + springEase）：
 * - 展开采用纯 GPU 合成变换（scaleX / scaleY / translateY / opacity），零布局重排、不折行抖动；
 * - 收起保留挂载直至退出动画结束；
 * - 自动检测底部视口边界，空间不足时向上翻转（data-side="top"）。
 */
export function useHomeMorphMenu(
  open: boolean,
  triggerRef: React.RefObject<HTMLElement | null>,
  menuRef: React.RefObject<HTMLElement | null>,
  align: 'left' | 'right' = 'left',
  placement: 'auto' | 'more-space' = 'auto',
): HomeMorphMenuState {
  const [prevOpen, setPrevOpen] = useState(open)
  const [closing, setClosing] = useState(false)

  if (open !== prevOpen) {
    setPrevOpen(open)
    if (!open && !prefersReducedMotion()) {
      setClosing(true)
    } else {
      setClosing(false)
    }
  }

  const mounted = open || closing

  useLayoutEffect(() => {
    if (!open) return
    const menuEl = menuRef.current
    if (!menuEl) return

    const trigger = triggerRef.current
    if (!trigger) return
    const viewport = trigger.closest('.hf-page')
    const position = () => {
      const bounds = viewport?.getBoundingClientRect() ?? { top: 0, bottom: window.innerHeight }
      // 多级菜单共用空间较大的一侧，避免切换目录或筛选时来回翻转。
      const natural = placement === 'more-space' ? Infinity : menuEl.scrollHeight + 4
      const { side, available } = homeMenuPlacement(trigger.getBoundingClientRect(), bounds, natural)
      menuEl.dataset.side = side
      // 目录首屏停在完整行的边界，选中模型展开后按实际高度重新计算。
      const rows = menuEl.querySelectorAll<HTMLElement>('.hf-hp-pane[data-active] .hf-hp-list > *')
      let height = available
      if (rows?.length) {
        const limit = Math.min(420, available - 20)
        let end = 0
        for (const row of rows) {
          const bottom = row.offsetTop + row.offsetHeight
          if (bottom > limit) break
          end = bottom
        }
        if (end >= limit * .72) height = end + 20
      }
      menuEl.style.setProperty('--hf-menu-space', height + 'px')
      menuEl.style.transformOrigin = (side === 'top' ? 'bottom ' : 'top ') + align
    }
    position()
    // 二级模型目录和异步工作目录的高度与一级列表不同。
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(position)
    ro?.observe(menuEl)
    ro?.observe(trigger)
    if (viewport) ro?.observe(viewport)
    viewport?.addEventListener('scroll', position, { passive: true })
    window.addEventListener('resize', position)
    const cleanup = () => {
      ro?.disconnect()
      viewport?.removeEventListener('scroll', position)
      window.removeEventListener('resize', position)
    }
    if (prefersReducedMotion()) {
      menuEl.getAnimations().forEach((a) => a.cancel())
      return cleanup
    }

    menuEl.getAnimations().forEach((a) => a.cancel())

    const easeW = springEase(MORPH.open.width.stiffness, MORPH.open.width.damping, 0.46)
    const easeH = springEase(MORPH.open.height.stiffness, MORPH.open.height.damping, 0.56)
    const steps = 28
    const frames: Keyframe[] = []
    for (let i = 0; i <= steps; i++) {
      const t = i / steps
      const ew = easeW(t)
      const eh = easeH(t)
      const sx = 0.88 + 0.12 * ew
      const sy = 0.8 + 0.2 * eh
      const ty = (menuEl.dataset.side === 'top' ? 6 : -6) * (1 - eh)
      const opacity = Math.min(1, t * 2.5)
      const blurPx = Math.max(0, 2 * (1 - t * 2.3))
      frames.push({
        offset: t,
        opacity,
        transform: `translateY(${ty.toFixed(2)}px) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`,
        filter: blurPx > 0.05 ? `blur(${blurPx.toFixed(2)}px)` : 'blur(0px)',
      })
    }

    const openAnim = menuEl.animate(frames, {
      duration: 380,
      easing: 'linear',
      fill: 'none',
    })

    return () => {
      cleanup()
      openAnim.cancel()
      menuEl.style.transformOrigin = ''
    }
  }, [open, align, placement, triggerRef, menuRef])

  useEffect(() => {
    if (!closing || open) return
    const menuEl = menuRef.current
    if (!menuEl || prefersReducedMotion()) {
      const id = window.requestAnimationFrame(() => setClosing(false))
      return () => window.cancelAnimationFrame(id)
    }

    const currentSide = (menuEl.dataset.side as 'top' | 'bottom' | undefined) ?? 'bottom'
    menuEl.getAnimations().forEach((a) => a.cancel())
    menuEl.style.transformOrigin = `${currentSide === 'top' ? 'bottom' : 'top'} ${align}`

    const closeAnim = menuEl.animate(
      [
        { opacity: 1, transform: 'translateY(0px) scale(1)' },
        { opacity: 0, transform: `translateY(${currentSide === 'top' ? 4 : -4}px) scale(0.95)` },
      ],
      { duration: 150, easing: 'cubic-bezier(0.32, 0, 0.67, 0)', fill: 'forwards' },
    )

    let active = true
    void closeAnim.finished.then(
      () => {
        if (active) setClosing(false)
      },
      () => {
        if (active) setClosing(false)
      },
    )

    return () => {
      active = false
      closeAnim.cancel()
      menuEl.style.transformOrigin = ''
    }
  }, [closing, open, align, menuRef])

  return { mounted }
}
