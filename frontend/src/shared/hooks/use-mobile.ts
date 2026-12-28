import { useSyncExternalStore } from 'react'

const query = '(max-width: 767px)'
function subscribe(listener: () => void) {
  const media = window.matchMedia(query)
  media.addEventListener('change', listener)
  return () => media.removeEventListener('change', listener)
}

/** 首帧读取真实宽度，避免窄窗设置先展开双栏再收起。 */
export function useIsMobile() {
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => false)
}
