import type * as React from 'react'
import { useEffect, useLayoutEffect, useState } from 'react'
import { MORPH, springEase } from '@/features/chat/components/leibox/leiboxMotion'

export interface HomeMorphMenuState {
  mounted: boolean
  side: 'bottom' | 'top'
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
): HomeMorphMenuState {
  const [prevOpen, setPrevOpen] = useState(open)
  const [closing, setClosing] = useState(false)
  const [side, setSide] = useState<'bottom' | 'top'>('bottom')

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

    const triggerRect = triggerRef.current?.getBoundingClientRect()
    const menuH = menuEl.offsetHeight
    const nextSide: 'bottom' | 'top' =
      triggerRect &&
      menuH > 0 &&
      triggerRect.bottom + menuH + 18 > window.innerHeight &&
      triggerRect.top > menuH + 18
        ? 'top'
        : 'bottom'

    menuEl.dataset.side = nextSide
    const syncTimer = window.requestAnimationFrame(() => setSide(nextSide))

    if (prefersReducedMotion()) {
      menuEl.getAnimations().forEach((a) => a.cancel())
      return () => window.cancelAnimationFrame(syncTimer)
    }

    const originCss = `${nextSide === 'top' ? 'bottom' : 'top'} ${align}`
    menuEl.getAnimations().forEach((a) => a.cancel())
    menuEl.style.transformOrigin = originCss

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
      const ty = (nextSide === 'top' ? 6 : -6) * (1 - eh)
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
      window.cancelAnimationFrame(syncTimer)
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

  return { mounted, side }
}
