import { useRef } from 'react'
import { LIBRARY_VIEWS, type ViewId } from '@/shared/navigation/views'
import { NavGlyph } from '@/shared/icons/NavGlyph'
import { Button } from '@/shared/ui/button'
import { Popover, PopoverAnchor, PopoverContent } from '@/shared/ui/popover'

const ANCHOR_SEL = '.nav-leaf.nav-library'

/** 资源入口共用 Popover 的视口避让、Esc 与外部点击逻辑。 */
export function LibraryDrawer({ open, current, onClose, onPick }: {
  open: boolean
  current: ViewId
  onClose: () => void
  onPick: (id: ViewId) => void
}) {
  const contentRef = useRef<HTMLDivElement>(null)
  const anchor = useRef({
    getBoundingClientRect: () => document.querySelector(ANCHOR_SEL)?.getBoundingClientRect() ?? new DOMRect(0, 0, 68, 56),
  })

  return <Popover open={open} onOpenChange={(next) => { if (!next) onClose() }}>
    <PopoverAnchor virtualRef={anchor} />
    <PopoverContent ref={contentRef} className="libd" side="right" align="center" sideOffset={14}
      collisionPadding={12} aria-label="资源库"
      onOpenAutoFocus={(event) => {
        event.preventDefault()
        const content = contentRef.current
        ;(content?.querySelector<HTMLElement>('[aria-current="page"]') ?? content?.querySelector<HTMLElement>('button'))?.focus()
      }}
      onCloseAutoFocus={(event) => {
        event.preventDefault()
        const active = document.activeElement
        if (active === document.body || !active || contentRef.current?.contains(active)) {
          document.querySelector<HTMLElement>(ANCHOR_SEL)?.focus()
        }
      }}
      onInteractOutside={(event) => {
        if ((event.target as Element)?.closest?.(ANCHOR_SEL)) event.preventDefault()
      }}
      onKeyDown={(event) => {
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
        const items = Array.from(contentRef.current?.querySelectorAll<HTMLButtonElement>('.libd-item') ?? [])
        if (!items.length) return
        event.preventDefault()
        const index = items.indexOf(document.activeElement as HTMLButtonElement)
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
          : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
        items[next]?.focus()
      }}>
      <header className="libd-head"><h2>资源库</h2></header>
      <ul className="libd-list">
        {LIBRARY_VIEWS.map((view) => <li key={view.id}>
          <Button variant="ghost" className="libd-item" data-on={current === view.id || undefined}
            aria-current={current === view.id ? 'page' : undefined} onClick={() => onPick(view.id)}>
            <span className="libd-item-ico"><NavGlyph name={view.icon} /></span>
            <span className="libd-item-main"><b>{view.label}</b><small>{view.hint}</small></span>
            {current === view.id && <span className="libd-item-cur">当前</span>}
          </Button>
        </li>)}
      </ul>
    </PopoverContent>
  </Popover>
}
