import { useEffect, useRef, useState } from 'react'

/* ── 推进计数 ──────────────────────────────────────────────────
   内部计时器与受控模式共用一套返回值：受控时直接用外部给的数字，
   并把内部 timer 彻底关掉（不是靠 state 不更新绕过）。 */

export function useRevealTicker({
  total,
  run = true,
  stepInterval = 850,
  startDelay = 320,
  revealed,
  delayFor,
  onComplete,
}: {
  total: number
  run?: boolean
  stepInterval?: number
  startDelay?: number
  revealed?: number
  delayFor?: (shown: number) => number
  onComplete?: () => void
}) {
  const controlled = revealed !== undefined
  const [internal, setInternal] = useState(0)
  const shown = controlled ? Math.max(0, Math.min(revealed!, total)) : internal

  useEffect(() => {
    if (controlled || !run || shown >= total) return
    const delay = delayFor ? delayFor(shown) : shown === 0 ? startDelay : stepInterval
    const timer = window.setTimeout(() => setInternal((n) => n + 1), delay)
    return () => window.clearTimeout(timer)
  }, [controlled, run, shown, total, startDelay, stepInterval, delayFor])

  const firedRef = useRef(false)
  useEffect(() => {
    if (total === 0 || shown < total) {
      firedRef.current = false
      return
    }
    if (!firedRef.current) {
      firedRef.current = true
      onComplete?.()
    }
  }, [shown, total, onComplete])

  return shown
}
