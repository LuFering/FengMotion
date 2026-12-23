// Theme resolution: explicit prop → ancestor data-theme/.dark|.light
// class (watched live) → prefers-color-scheme (subscribed live).
// The server fallback is dark.

import type { RefObject } from 'react';
import { useCallback, useSyncExternalStore } from 'react';
import type { OrbTheme } from './types';

function ancestorTheme(el: Element | null): boolean | null {
  let node: Element | null = el;
  while (node) {
    const attr = node.getAttribute('data-theme');
    if (attr === 'dark') return true;
    // 触感主题是奶油纸面（浅底），按浅色画深墨；不认它会落到系统配色，系统深色时在米底上画浅色点阵。
    if (attr === 'light' || attr === 'tactile') return false;
    if (node.classList.contains('dark')) return true;
    if (node.classList.contains('light')) return false;
    node = node.parentElement;
  }
  return null;
}

function systemDark(): boolean {
  return typeof matchMedia === 'undefined' || matchMedia('(prefers-color-scheme: dark)').matches;
}

/** Resolve the effective dark/light substrate for a mounted element. */
export function useResolvedDark(theme: OrbTheme, hostRef: RefObject<Element | null>): boolean {
  const subscribe = useCallback((notify: () => void) => {
    if (theme !== 'auto') return () => {}
    const mq = typeof matchMedia !== 'undefined' ? matchMedia('(prefers-color-scheme: dark)') : null
    mq?.addEventListener('change', notify)
    const observer = typeof MutationObserver === 'undefined' ? null : new MutationObserver(notify)
    // 只关心所在祖先链。消息列表内的 class 变化不应唤醒所有思考图标。
    for (let node = hostRef.current; node; node = node.parentElement) {
      observer?.observe(node, { attributes: true, attributeFilter: ['class', 'data-theme'] })
    }
    return () => {
      mq?.removeEventListener('change', notify)
      observer?.disconnect()
    }
  }, [theme, hostRef])
  const snapshot = () => theme === 'auto' ? ancestorTheme(hostRef.current) ?? systemDark() : theme === 'dark'
  return useSyncExternalStore(subscribe, snapshot, () => theme !== 'light')
}
