import { useState, type ReactNode } from 'react'
import { Preview, Publish, type Sources } from './taskPreviewContext'

/** 只传递项目、任务身份。工作台用当前清单解析对象，不切项目、滚动或触发委托。 */
export function TaskPreviewProvider({ children }: { children: ReactNode }) {
  const [sources, publish] = useState<Sources>({})
  return <Publish value={publish}><Preview value={sources.pointer ?? sources.keyboard}>{children}</Preview></Publish>
}
