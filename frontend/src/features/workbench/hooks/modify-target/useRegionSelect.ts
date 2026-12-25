import type * as React from 'react'
import { useEffect } from 'react'
import type { StageVisual } from '@/features/workbench/model/stageVisual'

export interface UseRegionSelectArgs {
  comparison: [StageVisual, StageVisual] | null
  /** 用户显式进入的沉浸全屏：Esc 先退出对比，再退出全屏 */
  immersive: boolean
  onExitImmersive: () => void
  setComparison: React.Dispatch<React.SetStateAction<[StageVisual, StageVisual] | null>>
  setComparisonAt: React.Dispatch<React.SetStateAction<{ timeSeconds?: number; bbox?: { x: number; y: number; w: number; h: number } } | null>>
}

/** 统一处理工作台 Esc 快捷键：优先退出双版本对比，其次退出沉浸全屏（画面拖拽框选已并入元素检视器）。 */
export function useRegionSelect({ comparison, immersive, onExitImmersive, setComparison, setComparisonAt }: UseRegionSelectArgs) {
  useEffect(() => {
    if (!comparison && !immersive) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
      event.preventDefault()
      if (comparison) {
        setComparison(null)
        setComparisonAt(null)
        return
      }
      if (immersive) onExitImmersive()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [comparison, immersive, onExitImmersive, setComparison, setComparisonAt])
}
