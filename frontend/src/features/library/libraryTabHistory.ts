import { createContext } from 'react'

export type LibraryTab = 'assets' | 'reference' | 'knowledge' | 'environments'

/** 各分区各自懒加载。只在本次打开资源库期间记住已经渲染过的页签，避免重新进入时飞入。 */
export const LibraryTabHistory = createContext<{
  previous?: LibraryTab
  remember: (tab: LibraryTab) => void
} | null>(null)
