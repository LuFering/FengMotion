import type * as React from 'react'

export interface UseFxDrawerArgs {
  pushRecent: (id: string) => void
  selectedId: string | null
  setDrawerOpen: React.Dispatch<React.SetStateAction<boolean>>
  setSelectedId: React.Dispatch<React.SetStateAction<string | null>>
}

/** 技法详情弹窗的开关：打开时记入最近浏览，关闭后把焦点还给对应的技法卡。 */
export function useFxDrawer({ pushRecent, selectedId, setDrawerOpen, setSelectedId }: UseFxDrawerArgs) {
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

  return { openDrawer, closeDrawer }
}
