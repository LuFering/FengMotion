import { createContext, useContext } from 'react'

/** 对话组件也用于 Bot 页面，只有项目控制台提供文件导航。 */
export const FilePreviewContext = createContext<((path: string) => void) | null>(null)
export const useProjectFilePreview = () => useContext(FilePreviewContext)
