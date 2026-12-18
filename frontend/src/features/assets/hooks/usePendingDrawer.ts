import { createContext, useContext } from 'react'

/**
 * 打开全局「待发送」抽屉 —— 由 AppShell 提供；资源库顶栏的「待发送」入口通过它打开同一份清单。
 * 单独成文件：context 和组件混在同一模块会破坏 Fast Refresh，也让 hooks 目录一处托管。
 */
export const PendingDrawerContext = createContext<(() => void) | null>(null)

export function usePendingDrawer() {
  return useContext(PendingDrawerContext)
}
