import { useEffect, useState, type RefObject } from 'react'
import { Button } from '@/shared/ui/button'
import type { FxGroup } from '@/features/fx/model/fxDisplay'

/** 分区在滚动区内的锚点 id；FxContent 渲染分组时用同一个函数。 */
export const sectionAnchorId = (id: string) => `fx-sec-${id}`

/**
 * 按分类分组时的分区导航：放在滚动区之外，始终可见。
 *
 * 它不是筛选——点了只是跳到那一段，其它分类仍在墙上，
 * 「逛」和「找」两种用法共用一面墙（打磨方案第四轮 §1）。
 * 当前分区按滚动位置判断：取顶部越过阈值的最后一段，
 * 滚到底时取最后一段（末段可能不够高，顶不到阈值）。
 */
export function FxSectionNav({ groups, scrollRef }: { groups: FxGroup[]; scrollRef: RefObject<HTMLDivElement | null> }) {
  const [active, setActive] = useState<string>(groups[0]?.id ?? '')

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    let raf = 0
    const measure = () => {
      raf = 0
      const top = el.getBoundingClientRect().top
      let current = groups[0]?.id ?? ''
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - 4) current = groups[groups.length - 1]?.id ?? current
      else for (const g of groups) {
        const sec = document.getElementById(sectionAnchorId(g.id))
        if (sec && sec.getBoundingClientRect().top - top <= 48) current = g.id
      }
      setActive(current)
    }
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(measure) }
    measure()
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => { el.removeEventListener('scroll', onScroll); if (raf) cancelAnimationFrame(raf) }
  }, [groups, scrollRef])

  function jump(id: string) {
    const el = scrollRef.current
    const sec = document.getElementById(sectionAnchorId(id))
    if (!el || !sec) return
    const offset = sec.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    el.scrollTo({ top: Math.max(0, offset), behavior: reduce ? 'auto' : 'smooth' })
    setActive(id)
  }

  if (groups.length < 2) return null
  return (
    <nav className="fx-secnav" aria-label="分区导航">
      {groups.map((g) => (
        <Button key={g.id} type="button" variant="ghost" size="xs" className="fx-secnav-item"
                aria-current={active === g.id ? 'true' : undefined}
                onClick={() => jump(g.id)}>
          {g.label}<em>{g.items.length}</em>
        </Button>
      ))}
    </nav>
  )
}
