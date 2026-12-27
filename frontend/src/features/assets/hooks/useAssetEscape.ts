import type * as React from 'react'
import { useEffect } from 'react'
import type { MyAsset } from '@/features/assets/model/myAssets'

export interface UseAssetEscapeArgs {
  orgOpen: boolean
  setOrgOpen: React.Dispatch<React.SetStateAction<boolean>>
  detailId: string | null
  dockPop: 'actions' | 'delete' | null
  setDockPop: React.Dispatch<React.SetStateAction<'actions' | 'delete' | null>>
  setDetailId: React.Dispatch<React.SetStateAction<string | null>>
  setPickMode: React.Dispatch<React.SetStateAction<boolean>>
  setRenaming: React.Dispatch<React.SetStateAction<MyAsset | null>>
  setSelected: React.Dispatch<React.SetStateAction<Set<string>>>
}

/** 我的素材页的全局 Esc 键：一次收起页面上打开的临时状态。 */
export function useAssetEscape({ orgOpen, setOrgOpen, detailId, dockPop, setDockPop, setDetailId, setPickMode, setRenaming, setSelected }: UseAssetEscapeArgs) {
  // Esc 关闭检查器 / 浮层 / 重命名（输入框自己也会处理）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || e.keyCode === 229 || !(e.target instanceof HTMLElement)) return
      if (e.target.closest('[role=dialog], [role=menu], [role=listbox]')) return
      if (e.target.closest('input, textarea, select')) { (e.target as HTMLElement).blur(); return }
      if (orgOpen) {
        setOrgOpen(false)
        document.querySelector<HTMLButtonElement>('.mya-scope-btn')?.focus({ preventScroll: true })
        return
      }
      if (dockPop) { setDockPop(null); return }
      if (detailId) { setDetailId(null); return }
      setDetailId(null)
      setRenaming(null)
      /* Esc 也能退出选择模式 —— 否则进了模式只能找那个按钮才能出来 */
      setPickMode(false)
      setSelected(new Set())
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [orgOpen, setOrgOpen, detailId, dockPop, setDockPop, setDetailId, setPickMode, setRenaming, setSelected])
  return {  }
}
