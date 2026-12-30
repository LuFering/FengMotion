import { prefersReducedMotion } from '@/shared/hooks/useReducedMotion'
import { useSlidingIndicator } from '@/shared/hooks/useSlidingIndicator'
import { useEffect, useRef, useState, type RefObject } from 'react'
import { Button } from '@/shared/ui/button'
import { sectionAnchorId, type FxGroup } from '@/features/fx/model/fxDisplay'

/**
 * 按分类分组时的分区导航：放在内容面板里、吸在面板顶端，始终可见。
 *
 * 它不是筛选——点了只是跳到那一段，其它分类仍在墙上，
 * 「逛」和「找」两种用法共用一面墙（打磨方案第四轮 §1）。
 * 导航自己吸顶后会盖住滚动区最上面一截，所以判断当前分区、跳转落点都要扣掉导航高度。
 * 当前分区取顶部越过导航下沿的最后一段；滚到底时取最后一段（末段可能不够高，顶不到阈值）。
 */
export function FxSectionNav({ groups, scrollRef }: { groups: FxGroup[]; scrollRef: RefObject<HTMLDivElement | null> }) {
  const [active, setActive] = useState<string>(groups[0]?.id ?? '')
  const navRef = useRef<HTMLElement>(null)
  const sectionsRef = useSlidingIndicator({ activeKey: active, containerRef: navRef, deps: [groups] })

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    let raf = 0
    const measure = () => {
      raf = 0
      const line = el.getBoundingClientRect().top + (navRef.current?.offsetHeight ?? 0) + 24
      let current = groups[0]?.id ?? ''
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - 4) current = groups[groups.length - 1]?.id ?? current
      else for (const g of groups) {
        const sec = document.getElementById(sectionAnchorId(g.id))
        if (sec && sec.getBoundingClientRect().top <= line) current = g.id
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
    const navH = navRef.current?.offsetHeight ?? 0
    const offset = sec.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - navH + 1
    el.scrollTo({ top: groups[0]?.id === id ? 0 : Math.max(0, offset), behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
    setActive(id)
  }

  if (groups.length < 2) return null
  return (
    <nav ref={sectionsRef} className="fx-secnav fm-slide" aria-label="分区导航">
      <span className="fm-slide-thumb" aria-hidden="true" />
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
