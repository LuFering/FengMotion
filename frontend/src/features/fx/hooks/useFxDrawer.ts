import type * as React from 'react'
import { useEffect } from 'react'

export interface UseFxDrawerArgs {
  closeRef: React.RefObject<HTMLButtonElement | null>
  drawerOpen: boolean
  pushRecent: (id: string) => void
  selectedId: string | null
  setDrawerOpen: React.Dispatch<React.SetStateAction<boolean>>
  setSelectedId: React.Dispatch<React.SetStateAction<string | null>>
}

/** 技法详情弹窗的开关：打开时记入最近浏览，关闭后把焦点还给对应的技法卡。 */
export function useFxDrawer({ closeRef, drawerOpen, pushRecent, selectedId, setDrawerOpen, setSelectedId }: UseFxDrawerArgs) {
  function openDrawer(id: string) {
    setSelectedId(id)
    setDrawerOpen(true)
    pushRecent(id)
  }

  function closeDrawer() {
    const id = selectedId
    setDrawerOpen(false)
    /* 卡片 <article> 本身不可聚焦，焦点要落在卡内的「查看技法」按钮上；
       弹窗打开期间列表区是 inert，关闭后下一帧才解除，所以隔两帧再聚焦。
       preventScroll：焦点回来不触发滚动，列表停在关闭前的位置。 */
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
      if (!id) return
      const card = document.querySelector<HTMLElement>(`[data-fx-id="${id}"]`)
      const target = card?.querySelector<HTMLElement>('.fxc-hit') ?? card
      target?.focus({ preventScroll: true })
    }))
  }

  /**
   * 弹窗打开时把焦点放到关闭键。
   * Esc 关闭、Tab 焦点圈、滚动锁定都交给 radix Dialog 自己处理 ——
   * 之前抽屉是自绘的才需要手写这套，现在再写一遍会变成双重响应。
   */
  useEffect(() => {
    if (!drawerOpen) return
    window.requestAnimationFrame(() => closeRef.current?.focus())
  }, [drawerOpen])
  return { openDrawer, closeDrawer }
}
