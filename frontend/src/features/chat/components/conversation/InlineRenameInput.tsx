import { useRef } from 'react'
import { useImeGuard } from '@/features/chat/hooks/composer/useImeGuard'

export interface InlineRenameInputProps {
  className: string
  value: string
  /** 改名前的名字：没改或清空时按「取消」处理，不发请求 */
  original?: string
  ariaLabel: string
  onChange: (text: string) => void
  onCommit: (text: string) => void
  onCancel: () => void
}

/**
 * 左栏行内改名输入框（项目名、会话名共用）。
 *
 * <p>只提交一次：Enter 与失焦都走 finish，第一次之后忽略 —— 原先 Enter 提交、卸载时的 blur 又提交一次。
 * Esc 是取消：先打标记再退出编辑，卸载引发的 blur 不会把半截名字存进去；
 * 同时 preventDefault，外层「Esc 关闭面板」看到 defaultPrevented 就不连带关面板。
 * 输入法选词确认的 Enter 不提交（规则见 model/imeEnter.ts）。</p>
 */
export function InlineRenameInput({ className, value, original, ariaLabel, onChange, onCommit, onCancel }: InlineRenameInputProps) {
  const ime = useImeGuard()
  const doneRef = useRef(false)
  const finish = (commit: boolean) => {
    if (doneRef.current) return
    doneRef.current = true
    const next = value.trim()
    if (!commit || !next || next === original?.trim()) { onCancel(); return }
    onCommit(next)
  }
  return (
    <input className={className} autoFocus value={value} aria-label={ariaLabel}
           {...ime.compositionProps}
           onFocus={(e) => e.currentTarget.select()}
           onChange={(e) => onChange(e.target.value)}
           onBlur={() => finish(true)}
           onKeyDown={(e) => {
             if (ime.isImeEnter(e)) return
             if (e.key === 'Enter') { e.preventDefault(); finish(true) }
             else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false) }
           }}
           onClick={(e) => e.stopPropagation()} />
  )
}
