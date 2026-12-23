import { useCallback, useState } from 'react'
import { clampSpan, type TimeSpan } from '@/features/workbench/model/timeRange'

/** 选段状态：开着但还没拖出区间、或已经有一段。 */
export function useStageTimeRange(duration: number) {
  const [active, setActive] = useState(false)
  const [span, setSpan] = useState<TimeSpan | null>(null)
  const limit = duration > 0 ? duration : 0
  const effective = span && limit > 0 ? clampSpan(span, limit) : span
  const reset = useCallback(() => { setActive(false); setSpan(null) }, [])
  return { active, span: effective, limit, setActive, setSpan, reset }
}
