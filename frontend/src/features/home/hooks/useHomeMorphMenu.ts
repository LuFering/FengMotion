import type * as React from 'react'
import { useEffect, useLayoutEffect, useState } from 'react'
import { MORPH, springEase } from '@/features/chat/components/leibox/leiboxMotion'

export interface HomeMorphMenuState {
  mounted: boolean
}

// 两级目录共用锚点。为标题、搜索和展开的模型选项预留空间。
const MENU_INSET = 9 + 10 // 按钮间距与内容区底部留白
const MIN_MENU_SPACE = 224

export function homeMenuPlacement(trigger: Pick<DOMRect, 'top' | 'bottom'>, viewport: Pick<DOMRect, 'top' | 'bottom'>) {
  const below = Math.floor(viewport.bottom - trigger.bottom - MENU_INSET)
  const room = Math.floor(trigger.top - viewport.top)
  return {
    side: 'bottom',
    available: Math.max(0, below),
    scrollBy: Math.max(0, Math.min(MIN_MENU_SPACE - below, room)),
  }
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
 * - 根据按钮下方的可见空间限制目录高度，切换层级和搜索结果时保持锚点。
 */
export function useHomeMorphMenu(
  open: boolean,
  triggerRef: React.RefObject<HTMLElement | null>,
  menuRef: React.RefObject<HTMLElement | null>,
  align: 'left' | 'right' = 'left',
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

  // 桌面首页默认只有一屏。保留滚动余量到退出动画结束，防止菜单收起时跳位。
  useLayoutEffect(() => {
    const trigger = triggerRef.current
    if (!mounted || !trigger) return
    trigger.style.setProperty('--hf-menu-reserve', MIN_MENU_SPACE + MENU_INSET + 'px')
    return () => { trigger.style.removeProperty('--hf-menu-reserve') }
  }, [mounted, triggerRef])

  useLayoutEffect(() => {
    if (!open) return
    const menuEl = menuRef.current
    if (!menuEl) return

    const trigger = triggerRef.current
    if (!trigger) return
    const viewport = trigger.closest<HTMLElement>('.hf-page')
    const measure = () => {
      const bounds = viewport?.getBoundingClientRect()
      return homeMenuPlacement(trigger.getBoundingClientRect(), {
        top: bounds?.top ?? 0,
        bottom: Math.min(window.innerHeight, bounds?.bottom ?? Infinity),
      })
    }
    menuEl.style.transformOrigin = 'top ' + align
    const position = () => {
      const { side, available } = measure()
      menuEl.dataset.side = side
      menuEl.style.setProperty('--hf-menu-space', available + 'px')
    }
    // 只在打开和窗口变化时为列表让出空间，手动滚动时不抢回位置。
    const fit = () => {
      const { scrollBy } = measure()
      if (viewport && scrollBy) viewport.scrollTop += scrollBy
      position()
    }
    fit()
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit)
    ro?.observe(trigger)
    if (viewport) ro?.observe(viewport)
    viewport?.addEventListener('scroll', position, { passive: true })
    window.addEventListener('resize', fit)
    const cleanup = () => {
      ro?.disconnect()
      viewport?.removeEventListener('scroll', position)
      window.removeEventListener('resize', fit)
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
      const ty = -6 * (1 - eh)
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
  }, [open, align, triggerRef, menuRef])

  useEffect(() => {
    if (!closing || open) return
    const menuEl = menuRef.current
    if (!menuEl || prefersReducedMotion()) {
      const id = window.requestAnimationFrame(() => setClosing(false))
      return () => window.cancelAnimationFrame(id)
    }

    menuEl.getAnimations().forEach((a) => a.cancel())
    menuEl.style.transformOrigin = 'top ' + align

    const closeAnim = menuEl.animate(
      [
        { opacity: 1, transform: 'translateY(0px) scale(1)' },
        { opacity: 0, transform: 'translateY(-4px) scale(0.95)' },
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
