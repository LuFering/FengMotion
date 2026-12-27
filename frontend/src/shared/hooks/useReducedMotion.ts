import { useSyncExternalStore } from 'react'

// 应用设置和操作系统任一要求减少动效时，都不播放非必要动画。
const query = '(prefers-reduced-motion: reduce)'
const listeners = new Set<() => void>()
let media: MediaQueryList | undefined
let observer: MutationObserver | undefined

export function prefersReducedMotion(): boolean {
  if (typeof document !== 'undefined' && document.documentElement.dataset.motion === 'reduce') return true
  return media?.matches ?? (typeof window !== 'undefined' && !!window.matchMedia?.(query).matches)
}

export function scrollBehavior(): ScrollBehavior {
  return prefersReducedMotion() ? 'instant' : 'smooth'
}

function notify() {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  // 长对话可能同时挂载数百个动效控件。整页共用一份系统监听和根属性监听。
  if (!listeners.size) {
    media = window.matchMedia?.(query)
    media?.addEventListener('change', notify)
    if (typeof MutationObserver !== 'undefined') {
      observer = new MutationObserver(notify)
      observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-motion'] })
    }
  }
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (!listeners.size) {
      media?.removeEventListener('change', notify)
      observer?.disconnect()
      media = undefined
      observer = undefined
    }
  }
}

export function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, prefersReducedMotion, () => false)
}
