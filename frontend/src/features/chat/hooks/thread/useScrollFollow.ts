import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { nextFollow } from '@/features/chat/model/scrollFollow'

/** 翻离底部多久才出「回到最新」：贴着阈值来回滚、平滑滚动途中都不闪；回到底部立刻收起 */
const SHOW_DELAY_MS = 150
/** 切回会话时等内容长到能恢复原位置的最长时间；超时就按当时能到的位置放下，不再等 */
const RESTORE_TIMEOUT_MS = 1000
const READING_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '])

/** 每条会话最后的阅读位置（本页内有效，刷新即清空）。follow=true 表示当时贴底跟随 */
const positions = new Map<string, { top: number; follow: boolean }>()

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
 * @returns away：是否已翻离底部（显示「回到最新」）；toBottom：恢复跟随并回到底部
 */
export function useScrollFollow(scrollRef: RefObject<HTMLElement | null>, contentRef: RefObject<HTMLElement | null>, key?: string | null) {
  const followRef = useRef(true)
  const lastTopRef = useRef(0)
  /** 等待恢复的阅读位置；非 null 时不保存位置、不判定跟随 */
  const restoreRef = useRef<number | null>(null)
  const keyRef = useRef<string | null>(null)
  const showTimer = useRef<number | undefined>(undefined)
  const restoreTimer = useRef<number | undefined>(undefined)
  const [away, setAway] = useState(false)

  const setFollow = useCallback((follow: boolean) => {
    followRef.current = follow
    window.clearTimeout(showTimer.current)
    if (follow) { setAway(false); return }
    showTimer.current = window.setTimeout(() => { if (!followRef.current) setAway(true) }, SHOW_DELAY_MS)
  }, [])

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
    const takeOver = () => { restoreRef.current = null }
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return
      if (READING_KEYS.has(e.key)) takeOver()
    }
    const onScroll = () => {
      const top = el.scrollTop
      if (restoreRef.current !== null) { lastTopRef.current = top; return }
      const follow = nextFollow(followRef.current, lastTopRef.current, { top, height: el.scrollHeight, client: el.clientHeight })
      lastTopRef.current = top
      if (keyRef.current) positions.set(keyRef.current, { top, follow })
      if (follow !== followRef.current) setFollow(follow)
    }
    el.addEventListener('wheel', takeOver, { passive: true })
    el.addEventListener('touchstart', takeOver, { passive: true })
    el.addEventListener('pointerdown', takeOver, { passive: true })
    window.addEventListener('keydown', onKey)
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      el.removeEventListener('wheel', takeOver)
      el.removeEventListener('touchstart', takeOver)
      el.removeEventListener('pointerdown', takeOver)
      window.removeEventListener('keydown', onKey)
      el.removeEventListener('scroll', onScroll)
    }
  }, [scrollRef, setFollow])

  useEffect(() => {
    const el = scrollRef.current
    const content = contentRef.current
    if (!el || !content || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      if (restoreRef.current !== null) { tryRestore(); return }
      if (followRef.current) el.scrollTop = el.scrollHeight
    })
    observer.observe(content)
    // 窗口或输入区高度变化也改变可见底部；仅跟随状态下保持最新，阅读历史不抢滚动。
    observer.observe(el)
    return () => observer.disconnect()
  }, [scrollRef, contentRef, tryRestore])

  /* 换会话：原来贴底（或第一次来）就到底部跟随；原来翻在中间就等内容长出来放回原处。
     不在这里立刻恢复：这一刻列表里多半还是上一条会话的内容，按它的高度放会被新内容夹掉。 */
  useLayoutEffect(() => {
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
  }, [key, scrollRef, setFollow])

  /** 恢复跟随并回到底部；smooth 用于用户点「回到最新」，发送新消息时直接到底 */
  const toBottom = useCallback((behavior: ScrollBehavior = 'auto') => {
    restoreRef.current = null
    window.clearTimeout(restoreTimer.current)
    setFollow(true)
    const el = scrollRef.current
    if (el) el.scrollTo({ top: el.scrollHeight, behavior })
  }, [scrollRef, setFollow])

  return { away, toBottom }
}
