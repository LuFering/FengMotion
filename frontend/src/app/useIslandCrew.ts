import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent, type MouseEvent, type PointerEvent, type RefObject } from 'react'
import { maxExcerpt } from '@/features/bots/model/members'
import { textTransfer, transferText } from './islandDelivery'
import { toast } from '@/shared/lib/toast'

interface Selection { projectId: string; excerpt?: string }
interface DragPreview { projectId: string; ready: boolean; member?: string; overSatellite?: boolean }
export const crewPageDelay = 480

// 横向展开时指针下可能换成新头像，Chromium 会在松手前重新派发 dragenter。
function acceptText(e: DragEvent) {
  if (!textTransfer(e.dataTransfer)) return false
  e.preventDefault()
  e.stopPropagation()
  e.dataTransfer.dropEffect = 'copy'
  return true
}

/** 右岛每次前进一整组。末组不满时保留左边的头像，再点回到第一组。 */
export function nextCrewPage(root: HTMLElement | null) {
  const row = root?.querySelector<HTMLElement>('.fm-crew-rail')
  if (!row) return
  const faces = Array.from(row.querySelectorAll<HTMLButtonElement>('[data-member]'))
  const next = faces.find(face => face.offsetLeft >= row.scrollLeft + row.clientWidth - 1) ?? faces[0]
  if (next) {
    row.scrollLeft = next.offsetLeft
    next.focus({ preventScroll: true })
  }
}

/** 长按点名和拖稿共用同一个成员栏。拖稿预览期间锁定项目，只在 drop 后读取正文。 */
export function useIslandCrew(projectId: string | undefined, root: RefObject<HTMLDivElement | null>, trigger: RefObject<HTMLButtonElement | null>, moreMembers: boolean) {
  const [selection, setSelection] = useState<Selection>()
  const [drag, setDrag] = useState<DragPreview>()
  const crew: Selection | undefined = selection ?? (drag?.ready ? { projectId: drag.projectId } : undefined)
  const destination = drag?.projectId ?? selection?.projectId ?? projectId
  const dwell = useRef<{ timer: number; x: number } | null>(null)
  const paging = !!drag?.overSatellite && moreMembers
  // 只在进入右岛时计时一次，停在原地不会连续翻组。
  useEffect(() => {
    if (!paging) return
    const timer = window.setTimeout(() => nextCrewPage(root.current), crewPageDelay)
    return () => window.clearTimeout(timer)
  }, [paging, root])
  const active = useRef<{ id: number; x: number; y: number; timer: number; held: boolean; moved: boolean } | null>(null)
  const suppress = useRef(false)
  const excerpt = useRef<string | undefined>(undefined)
  const stop = () => {
    window.clearTimeout(active.current?.timer)
    active.current = null
  }
  const endDrag = () => {
    window.clearTimeout(dwell.current?.timer)
    dwell.current = null
    setDrag(undefined)
  }
  const close = () => {
    stop()
    endDrag()
    excerpt.current = undefined
    setSelection(undefined)
  }
  useEffect(() => {
    window.addEventListener('blur', close)
    window.addEventListener('dragend', endDrag)
    window.addEventListener('drop', endDrag)
    return () => {
      stop()
      window.clearTimeout(dwell.current?.timer)
      window.removeEventListener('blur', close)
      window.removeEventListener('dragend', endDrag)
      window.removeEventListener('drop', endDrag)
    }
  }, [])
  const open = (text?: string) => {
    if (!destination) return false
    if (text !== undefined && (!text.trim() || text.length > maxExcerpt)) {
      toast('请选择 1 到 20,000 字的文稿')
      return false
    }
    trigger.current?.focus({ preventScroll: true })
    excerpt.current = text
    setSelection({ projectId: destination, excerpt: text ? Array.from(text).length + ' 字' : undefined })
    return true
  }
  const hit = (e: PointerEvent | DragEvent) => {
    const button = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLButtonElement>('[data-member]')
    return button && root.current?.contains(button) ? button : null
  }
  const finish = (e: PointerEvent<HTMLButtonElement>) => {
    const press = active.current
    if (!press || press.id !== e.pointerId) return
    stop()
    const outside = !root.current?.contains(document.elementFromPoint(e.clientX, e.clientY))
    suppress.current = press.held || outside || e.type !== 'pointerup'
    if (!press.held) return
    if (e.type !== 'pointerup' || (press.moved && outside)) close()
    else if (press.moved) hit(e)?.click()
  }
  return {
    crew, open, close, paging, dropping: !!drag, dragMember: drag?.member, takeExcerpt: () => excerpt.current,
    press: {
      onPointerDown(e: PointerEvent<HTMLButtonElement>) {
        if (!e.isPrimary || e.button !== 0) return
        suppress.current = false
        if (!projectId || crew) return
        e.currentTarget.setPointerCapture(e.pointerId)
        const timer = window.setTimeout(() => {
          if (!active.current) return
          active.current.held = true
          suppress.current = true
          open()
        }, 330)
        active.current = { id: e.pointerId, x: e.clientX, y: e.clientY, timer, held: false, moved: false }
      },
      onPointerMove(e: PointerEvent<HTMLButtonElement>) {
        const press = active.current
        if (!press || press.id !== e.pointerId) return
        const dx = Math.abs(e.clientX - press.x)
        const dy = Math.abs(e.clientY - press.y)
        if (!press.held && dy > 8 && dy > dx) {
          stop()
          suppress.current = true
          return
        }
        if (!press.held && dx > 8) {
          window.clearTimeout(press.timer)
          press.held = true
          suppress.current = true
          open()
        }
        if (!press.held || (!press.moved && dx < 5 && dy < 5)) return
        press.moved = true
        hit(e)?.focus({ preventScroll: true })
      },
      onPointerUp: finish, onPointerCancel: finish, onLostPointerCapture: finish,
      onClickCapture(e: MouseEvent<HTMLButtonElement>) {
        if (suppress.current && e.detail) { e.preventDefault(); e.stopPropagation() }
        suppress.current = false
      },
    },
    delivery: destination ? {
      onDragEnter: acceptText,
      onDragOver(e: DragEvent) {
        if (!acceptText(e)) return
        if (e.dataTransfer.types.includes('text/uri-list')) return
        if (!dwell.current) {
          setDrag({ projectId: destination, ready: !!selection })
          const timer = window.setTimeout(() => {
            setDrag(prev => prev && { ...prev, ready: true })
          }, 240)
          dwell.current = { timer, x: e.clientX }
        }
        if (!drag?.ready) {
          dwell.current.x = e.clientX
          return
        }
        const overSatellite = !!(e.target as Element).closest('.fm-island-satellite')
        if (overSatellite) dwell.current.x = e.clientX
        // 新出现的头像可能正好落在指针下，原地松手仍然需要再选人。
        const member = Math.abs(e.clientX - dwell.current.x) >= 8 ? hit(e)?.dataset.member : undefined
        if (member !== drag.member || overSatellite !== drag.overSatellite) setDrag({ ...drag, member, overSatellite })
      },
      onDragLeave(e: DragEvent) {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) endDrag()
      },
      onDrop(e: DragEvent) {
        endDrag()
        if (e.defaultPrevented || !textTransfer(e.dataTransfer)) return
        e.preventDefault()
        e.stopPropagation()
        const target = hit(e)
        if (!open(transferText(e.dataTransfer))) return
        // 只接收刚才已高亮且松手时仍命中的成员。忙碌时保留文稿，允许换人。
        if (!target || drag?.member !== target.dataset.member) return
        if (target.getAttribute('aria-disabled') === 'true') target.focus({ preventScroll: true })
        else target.click()
      },
      onPaste(e: ClipboardEvent) {
        if (e.defaultPrevented || (e.target as Element).closest('input, textarea, [contenteditable], [role=textbox]') || !textTransfer(e.clipboardData)) return
        e.preventDefault()
        e.stopPropagation()
        open(transferText(e.clipboardData))
      },
    } : {},
  }
}
