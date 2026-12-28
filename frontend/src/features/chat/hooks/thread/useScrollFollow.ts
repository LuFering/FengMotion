import { prefersReducedMotion } from '@/shared/hooks/useReducedMotion'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { nextFollow } from '@/features/chat/model/scrollFollow'

/** 翻离底部多久才出「回到最新」：贴着阈值来回滚、平滑滚动途中都不闪；回到底部立刻收起 */
const SHOW_DELAY_MS = 150
/** 切回会话时等内容长到能恢复原位置的最长时间；超时就按当时能到的位置放下，不再等 */
const RESTORE_TIMEOUT_MS = 1000
const READING_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '])

/** 每条会话最后的阅读位置（本页内有效，上限 64 条防长期切会话无界增长）。follow=true 表示当时贴底跟随 */
const positions = new Map<string, { top: number; follow: boolean }>()
const MAX_POSITIONS = 64
function savePosition(k: string, value: { top: number; follow: boolean }) {
  positions.delete(k)
  positions.set(k, value)
  if (positions.size > MAX_POSITIONS) {
    const oldest = positions.keys().next().value
    if (oldest !== undefined) positions.delete(oldest)
  }
}

/**
 * 对话区跟随最新内容。
 *
 * <p>只看消息数据变化来滚是不够的：工具组展开、行逐条长出、代码块变长都会让页面变高，
 * 这些都不是「消息变了」。所以这里直接盯内容高度（ResizeObserver），贴底时任何增高都立刻跟到底。</p>
 *
 * <p>往上翻（方向判定见 {@link nextFollow}）就停止跟随，不抢正在看的位置；
 * 自己滚回底部、点「回到最新」或发出新消息时恢复。</p>
 *
 * <p>传了 key（会话 id）时按 key 记住阅读位置：切走再切回，原来贴底就回到底部，
 * 原来翻在中间就等内容长出来后放回原处，不再一律拉到底。</p>
 *
 * @param scrollRef  滚动容器
 * @param contentRef 会变高的内容容器
 * @param key        阅读位置按它分开记；不传就不记
 * @param revealSelector 新出现的交互卡片；仅跟随最新时定位首张卡头，随后暂停贴底
 * @returns away：是否已翻离底部（显示「回到最新」）；toBottom：恢复跟随并回到底部
 */
export function useScrollFollow(scrollRef: RefObject<HTMLElement | null>, contentRef: RefObject<HTMLElement | null>, key?: string | null, revealSelector?: string) {
  const smoothTimer = useRef<number | undefined>(undefined)
  const followRef = useRef(true)
  const lastTopRef = useRef(0)
  /** 等待恢复的阅读位置；非 null 时不保存位置、不判定跟随 */
  const restoreRef = useRef<number | null>(null)
  const keyRef = useRef<string | null>(null)
  const showTimer = useRef<number | undefined>(undefined)
  const restoreTimer = useRef<number | undefined>(undefined)
  /** 一轮占位换成存档消息时卡片可能重挂载，按稳定身份记住，不能再次抢阅读位置。 */
  const revealed = useRef(new Map<string, Set<string>>())
  const [away, setAway] = useState(false)

  const clearSmooth = useCallback(() => {
    window.clearTimeout(smoothTimer.current)
    smoothTimer.current = undefined
  }, [])

  // 平滑滚动的目标是点击那一刻的高度。滚动结束时补齐途中到达的内容。
  const finishSmooth = useCallback(() => {
    if (smoothTimer.current === undefined) return
    clearSmooth()
    const el = scrollRef.current
    if (el && followRef.current && restoreRef.current === null) el.scrollTop = el.scrollHeight
  }, [clearSmooth, scrollRef])

  const setFollow = useCallback((follow: boolean) => {
    followRef.current = follow
    window.clearTimeout(showTimer.current)
    if (follow) { setAway(false); return }
    showTimer.current = window.setTimeout(() => {
      const el = scrollRef.current
      if (!followRef.current && el && el.scrollHeight - el.clientHeight - el.scrollTop > 16) setAway(true)
    }, SHOW_DELAY_MS)
  }, [scrollRef])

  /** 内容够高了就放回原位置 */
  const tryRestore = useCallback(() => {
    const el = scrollRef.current
    const target = restoreRef.current
    if (!el || target === null) return
    if (el.scrollHeight - el.clientHeight < target) return
    el.scrollTop = target
    lastTopRef.current = el.scrollTop
    restoreRef.current = null
    window.clearTimeout(restoreTimer.current)
  }, [scrollRef])

  useEffect(() => () => {
    window.clearTimeout(showTimer.current)
    window.clearTimeout(restoreTimer.current)
  }, [])

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    /* 用户自己动手了：不再替他放回旧位置 */
    const takeOver = () => {
      restoreRef.current = null
      clearSmooth()
    }
    const onWheel = (e: WheelEvent) => {
      // 有独立滚动视口的思考段先自己消费滚轮，滚到顶后才算翻动整条对话。
      const nested = e.target instanceof Element ? e.target.closest('.rb-viewport') : null
      if (nested && e.deltaY < 0 && nested.scrollTop > 0) return
      takeOver()
      /* wheel 的默认滚动可能晚于卡片挂载；收到上翻意图就先停跟随，不等 scroll。 */
      if (e.deltaY < 0) setFollow(false)
    }
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return
      if (READING_KEYS.has(e.key)) takeOver()
      if (!e.defaultPrevented && (e.key === 'ArrowUp' || e.key === 'PageUp' || e.key === 'Home')) setFollow(false)
    }
    const onScroll = () => {
      const top = el.scrollTop
      if (restoreRef.current !== null) { lastTopRef.current = top; return }
      const follow = nextFollow(followRef.current, lastTopRef.current, { top, height: el.scrollHeight, client: el.clientHeight })
      lastTopRef.current = top
      if (keyRef.current) positions.set(keyRef.current, { top, follow })
      if (follow !== followRef.current) setFollow(follow)
    }
    el.addEventListener('wheel', onWheel, { passive: true })
    el.addEventListener('touchstart', takeOver, { passive: true })
    el.addEventListener('pointerdown', takeOver, { passive: true })
    window.addEventListener('keydown', onKey)
    el.addEventListener('scroll', onScroll, { passive: true })
    el.addEventListener('scrollend', finishSmooth)
    return () => {
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('touchstart', takeOver)
      el.removeEventListener('pointerdown', takeOver)
      window.removeEventListener('keydown', onKey)
      el.removeEventListener('scroll', onScroll)
      el.removeEventListener('scrollend', finishSmooth)
      clearSmooth()
    }
  }, [scrollRef, setFollow, clearSmooth, finishSmooth])

  useEffect(() => {
    const el = scrollRef.current
    const content = contentRef.current
    if (!el || !content || typeof ResizeObserver === 'undefined') return
    const revealNewCard = () => {
      if (!revealSelector) return
      const owner = keyRef.current ?? '__draft__'
      let seen = revealed.current.get(owner)
      if (!seen) { seen = new Set(); revealed.current.set(owner, seen) }
      const cards = [...content.querySelectorAll<HTMLElement>(revealSelector)]
      const fresh = cards.filter((card) => {
        const id = card.dataset.questionForm
        if (!id || seen.has(id)) return false
        seen.add(id)
        return true
      })
      /* 上翻或恢复阅读位置时只登记身份，不事后补滚；用户的阅读优先。 */
      if (!fresh.length || !followRef.current || restoreRef.current !== null) return
      const maxScroll = el.scrollHeight - el.clientHeight
      /* 内容本身未超出视口（无需滚动）时保持贴底跟随，避免空旷线程里冒出无意义的「回到最新」。 */
      if (maxScroll <= 16) return
      const top = Math.max(0, el.scrollTop + fresh[0].getBoundingClientRect().top - el.getBoundingClientRect().top - 24)
      if (maxScroll - top <= 16) return
      /* 先暂停，再改位置：同一帧的 ResizeObserver 也不能把长卡拉回末尾。 */
      setFollow(false)
      el.scrollTop = top
      lastTopRef.current = el.scrollTop
      if (keyRef.current) savePosition(keyRef.current, { top: el.scrollTop, follow: false })
    }
    const mutations = revealSelector && typeof MutationObserver !== 'undefined' ? new MutationObserver(revealNewCard) : null
    mutations?.observe(content, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-question-form-interactive'] })
    const observer = new ResizeObserver(() => {
      revealNewCard()
      if (restoreRef.current !== null) { tryRestore(); return }
      if (!followRef.current && el.scrollHeight - el.clientHeight <= 16) {
        followRef.current = true
        setAway(false)
        return
      }
      if (followRef.current && smoothTimer.current === undefined) el.scrollTop = el.scrollHeight
    })
    observer.observe(content)
    // 窗口或输入区高度变化也改变可见底部；仅跟随状态下保持最新，阅读历史不抢滚动。
    observer.observe(el)
    return () => { observer.disconnect(); mutations?.disconnect() }
  }, [scrollRef, contentRef, tryRestore, revealSelector, setFollow])

  /* 换会话：原来贴底（或第一次来）就到底部跟随；原来翻在中间就等内容长出来放回原处。
     不在这里立刻恢复：这一刻列表里多半还是上一条会话的内容，按它的高度放会被新内容夹掉。 */
  useLayoutEffect(() => {
    clearSmooth()
    keyRef.current = key ?? null
    window.clearTimeout(restoreTimer.current)
    restoreRef.current = null
    if (key == null) return
    const el = scrollRef.current
    const saved = positions.get(key)
    /* 这里只改 ref；「回到最新」的显隐放到下一拍更新，不在 effect 里同步 setState（react 规则 set-state-in-effect）。
       用户在这一拍内又滚动的话，setFollow 会清掉这个计时器，以他的操作为准。 */
    window.clearTimeout(showTimer.current)
    if (!saved || saved.follow) {
      followRef.current = true
      showTimer.current = window.setTimeout(() => { if (followRef.current) setAway(false) }, 0)
      if (el) { el.scrollTop = el.scrollHeight; lastTopRef.current = el.scrollTop }
      return
    }
    followRef.current = false
    showTimer.current = window.setTimeout(() => { if (!followRef.current) setAway(true) }, SHOW_DELAY_MS)
    restoreRef.current = saved.top
    restoreTimer.current = window.setTimeout(() => {
      /* 等不到足够高的内容：放到当时能到的位置，之后正常判定 */
      const box = scrollRef.current
      if (box && restoreRef.current !== null) { box.scrollTop = restoreRef.current; lastTopRef.current = box.scrollTop }
      restoreRef.current = null
    }, RESTORE_TIMEOUT_MS)
  }, [clearSmooth, key, scrollRef, setFollow])


  /** 恢复跟随并回到底部；smooth 用于用户点「回到最新」，发送新消息时直接到底 */
  const toBottom = useCallback((behavior: ScrollBehavior = 'auto') => {
    restoreRef.current = null
    window.clearTimeout(restoreTimer.current)
    setFollow(true)
    if (prefersReducedMotion()) behavior = 'instant'
    clearSmooth()
    // 无滚动距离或宿主不发 scrollend 时也恢复高度跟随。
    if (behavior === 'smooth') smoothTimer.current = window.setTimeout(finishSmooth, 700)
    const el = scrollRef.current
    if (el) el.scrollTo({ top: el.scrollHeight, behavior })
  }, [scrollRef, setFollow, clearSmooth, finishSmooth])

  return { away, toBottom }
}
