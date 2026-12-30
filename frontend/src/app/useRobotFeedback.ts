import { useEffect, useState } from 'react'
import { changedReceipt } from '@/features/robot/robotMood'
import type { Receipt } from '@/features/bots/agents/registry'

export function useRobotFeedback(history: readonly Receipt[]) {
  const [seen, remember] = useState(history)
  const [feedback, show] = useState<ReturnType<typeof changedReceipt>>()
  if (history !== seen) {
    remember(history)
    show(changedReceipt(seen, history))
  }
  useEffect(() => {
    if (!feedback) return
    const timer = window.setTimeout(() => show(undefined), 1350)
    return () => window.clearTimeout(timer)
  }, [feedback])
  return feedback
}
