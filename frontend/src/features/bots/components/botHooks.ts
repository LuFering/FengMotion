import { useEffect, useState, useSyncExternalStore } from 'react'

/** 每秒刷新一次的当前时间（仅在 active 时计时，结束即停）。 */
export function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [active])
  return now
}

/** 媒体查询订阅（窄窗切单栏用）。 */
export function useMediaQuery(query: string) {
  return useSyncExternalStore(
    (listener) => {
      const mql = window.matchMedia(query)
      mql.addEventListener('change', listener)
      return () => mql.removeEventListener('change', listener)
    },
    () => window.matchMedia(query).matches,
    () => false,
  )
}
