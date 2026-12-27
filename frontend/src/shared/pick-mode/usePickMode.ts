/**
 * 多选模式 —— 素材库 / 参考片库 / 特效库共用。
 *
 * 为什么抽出来：三个库的「挑一批东西加进待发送」是同一个动作，
 * 之前只有素材库有，另外两个只能一个一个点「＋」。抽成一份后：
 *   · 三处行为完全一致（进入/退出/全选/确认/撤销），不会各自漂移；
 *   · 样式也只有一份，改一处三处生效。
 *
 * 交互设计（继承素材库的定稿）：
 *   · 进入前卡片上是**没有**复选框的——"能多选"这件事对用户不可见；
 *   · 进入后每张卡常驻一个选中框，整块可点，目标只有一个：挑。
 *   · 底部浮一条确认条，只做三件事：报数、全选、确认。
 *   · 出口有三个：确认、取消、Esc。
 */
import { useCallback, useEffect, useRef, useState } from 'react'

export interface PickMode {
  active: boolean
  selected: Set<string>
  /** 某一条是否已选中 */
  has: (id: string) => boolean
  /** 进入：清空上次的选择 */
  enter: () => void
  /** 退出：不确认任何东西 */
  exit: () => void
  /** 切换某一条的选中态 */
  toggle: (id: string) => void
  /** 全选传入的这一批 */
  selectAll: (ids: string[]) => void
  deselect: (ids: string[]) => void
  /** 清空已选，仍留在多选模式里 */
  clear: () => void
  /** Shift 连选：把上一次点的那条到 id 之间（按 order 的顺序）全部选上；没有起点时等同 toggle */
  selectRange: (order: string[], id: string) => void
  /** 确认后调用 onConfirm，然后退出。没选任何东西时直接退出，不弹提示。 */
  confirm: (onConfirm: (ids: string[]) => void) => void
}

export function usePickMode(): PickMode {
  const [active, setActive] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(() => new Set())

  /* 连选起点：最近一次单击的那条。只在事件里读写，不参与渲染 */
  const anchor = useRef<string | null>(null)

  const enter = useCallback(() => {
    anchor.current = null
    setSelected(new Set())
    setActive(true)
  }, [])

  const exit = useCallback(() => {
    anchor.current = null
    setActive(false)
    setSelected(new Set())
  }, [])

  const toggle = useCallback((id: string) => {
    anchor.current = id
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  // 全选和取消全选只影响当前结果，保留其他筛选条件下选中的项。
  const selectAll = useCallback((ids: string[]) => setSelected(prev => new Set([...prev, ...ids])), [])
  const deselect = useCallback((ids: string[]) => {
    anchor.current = null
    setSelected(prev => {
      const next = new Set(prev)
      for (const id of ids) next.delete(id)
      return next
    })
  }, [])

  const clear = useCallback(() => {
    anchor.current = null
    setSelected(new Set())
  }, [])

  const selectRange = useCallback((order: string[], id: string) => {
    const from = anchor.current ? order.indexOf(anchor.current) : -1
    const to = order.indexOf(id)
    if (from < 0 || to < 0) { toggle(id); return }
    const [a, b] = from < to ? [from, to] : [to, from]
    const span = order.slice(a, b + 1)
    anchor.current = id
    setSelected((prev) => new Set([...prev, ...span]))
  }, [toggle])

  /* 回调不能放进 setSelected 的更新函数里：StrictMode 下更新函数会跑两遍，
     第二遍发现条目已在待发送，提示被换成「已在待发送中」（2026-11-25 实测） */
  const confirm = useCallback((onConfirm: (ids: string[]) => void) => {
    const ids = [...selected]
    anchor.current = null
    setActive(false)
    setSelected(new Set())
    if (ids.length > 0) onConfirm(ids)
  }, [selected])

  /* Esc 退出 —— 否则进了模式只能去找那个按钮才能出来 */
  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || e.keyCode === 229) return
      if (e.target instanceof Element && e.target.closest('[role=dialog], [role=menu], [role=listbox]')) return
      exit()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, exit])

  return {
    active,
    selected,
    has: (id) => selected.has(id),
    enter,
    exit,
    toggle,
    selectAll,
    deselect,
    clear,
    selectRange,
    confirm,
  }
}
