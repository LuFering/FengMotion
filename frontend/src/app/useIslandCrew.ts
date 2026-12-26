import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent, type MouseEvent, type PointerEvent, type RefObject } from 'react'
import { maxExcerpt } from '@/features/bots/model/members'
import { toast } from '@/shared/lib/toast'

interface Selection { projectId: string; excerpt?: string }
const plain = (transfer: DataTransfer) => transfer.types.includes('text/plain')
  && transfer.types.every(type => type === 'text/plain' || type === 'text/html')

/** 按住机器人后，指针仍由原按钮捕获。只在主动横滑、松手命中同一栏的成员时点名。 */
export function useIslandCrew(projectId: string | undefined, root: RefObject<HTMLDivElement | null>, trigger: RefObject<HTMLButtonElement | null>) {
  const [crew, setCrew] = useState<Selection>()
  const [dropping, setDropping] = useState(false)
  const active = useRef<{ id: number; x: number; timer: number; held: boolean; moved: boolean } | null>(null)
  const suppress = useRef(false)
  const excerpt = useRef<string | undefined>(undefined)
  const stop = () => {
    window.clearTimeout(active.current?.timer)
    active.current = null
  }
  const close = () => {
    stop()
    excerpt.current = undefined
    setCrew(undefined)
    setDropping(false)
  }
  useEffect(() => {
    const blur = () => close()
    const end = () => setDropping(false)
    window.addEventListener('blur', blur)
    window.addEventListener('dragend', end)
    window.addEventListener('drop', end)
    return () => {
      stop()
      window.removeEventListener('blur', blur)
      window.removeEventListener('dragend', end)
      window.removeEventListener('drop', end)
    }
  }, [])
  const open = (text?: string) => {
    if (!projectId) return
    if (text !== undefined && (!text.trim() || text.length > maxExcerpt)) {
      toast('请选择 1 到 20,000 字的文稿')
      return
    }
    if (!text) trigger.current?.focus({ preventScroll: true })
    excerpt.current = text
    setCrew({ projectId, excerpt: text ? Array.from(text).length + ' 字' : undefined })
  }
  const hit = (e: PointerEvent<HTMLButtonElement>) => {
    const button = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLButtonElement>('[data-member]')
    return button && root.current?.contains(button) ? button : null
  }
  const finish = (e: PointerEvent<HTMLButtonElement>) => {
    const press = active.current
    if (!press || press.id !== e.pointerId) return
    stop()
    const outside = !root.current?.contains(document.elementFromPoint(e.clientX, e.clientY))
    suppress.current = press.held || e.type !== 'pointerup'
    if (!press.held) return
    if (e.type !== 'pointerup' || (press.moved && outside)) close()
    else if (press.moved) hit(e)?.click()
  }
  return {
    crew, open, close, dropping, takeExcerpt: () => excerpt.current,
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
        active.current = { id: e.pointerId, x: e.clientX, timer, held: false, moved: false }
      },
      onPointerMove(e: PointerEvent<HTMLButtonElement>) {
        const press = active.current
        if (!press || press.id !== e.pointerId) return
        if (!press.held && Math.abs(e.clientX - press.x) > 8) {
          window.clearTimeout(press.timer)
          press.held = true
          suppress.current = true
          open()
        }
        if (!press.held || (!press.moved && Math.abs(e.clientX - press.x) < 5)) return
        press.moved = true
        hit(e)?.focus({ preventScroll: true })
      },
      onPointerUp: finish, onPointerCancel: finish, onLostPointerCapture: finish,
      onClickCapture(e: MouseEvent<HTMLButtonElement>) {
        if (suppress.current && e.detail) { e.preventDefault(); e.stopPropagation() }
        suppress.current = false
      },
    },
    delivery: projectId ? {
      onDragOver(e: DragEvent) {
        if (!plain(e.dataTransfer)) return
        e.preventDefault()
        e.stopPropagation()
        e.dataTransfer.dropEffect = 'copy'
        setDropping(true)
      },
      onDragLeave(e: DragEvent) {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false)
      },
      onDrop(e: DragEvent) {
        setDropping(false)
        if (!plain(e.dataTransfer)) return
        e.preventDefault()
        e.stopPropagation()
        open(e.dataTransfer.getData('text/plain').trim())
      },
      onPaste(e: ClipboardEvent) {
        if (!plain(e.clipboardData)) return
        e.preventDefault()
        e.stopPropagation()
        open(e.clipboardData.getData('text/plain').trim())
      },
    } : {},
  }
}
