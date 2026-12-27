import { useRef, type RefObject } from 'react'
import { Button } from '@/shared/ui/button'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'

/** 局部搜索只定位结果，预览、选择和投递由结果控件负责。 */
export function SearchField({
  value, onChange, placeholder = '搜索', ariaLabel, onClear, inputRef, shortcutHint, firstResult, resultCount, className,
}: {
  value: string
  onChange: (v: string) => void
  placeholder?: string
  ariaLabel?: string
  onClear?: () => void
  /** 页面要接键盘快捷键（如按「/」聚焦）时传进来 */
  inputRef?: RefObject<HTMLInputElement | null>
  /** 空输入时在右侧显示的快捷键提示（如「/」）；有内容时让位给清除按钮 */
  shortcutHint?: string
  /** 提供时 Enter / ↓ 定位首项，空搜索框按 Escape 退出。 */
  firstResult?: (input: HTMLInputElement) => HTMLElement | null | undefined
  resultCount?: number | '…'
  className?: string
}) {
  const ownRef = useRef<HTMLInputElement | null>(null)
  const ref = inputRef ?? ownRef
  return (
    <div className={className ? `fm-searchfield ${className}` : 'fm-searchfield'} role="search">
      <UiIcon icon={SemIcons.search} size="sm" className="fm-searchfield-icon" />
      <input
        ref={ref}
        className="fm-searchfield-input"
        type="search"
        value={value}
        placeholder={placeholder}
        aria-label={ariaLabel ?? placeholder}
        aria-keyshortcuts={shortcutHint}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          /* 输入法组合中（中文 / 日文候选窗还开着）的 Enter 是「上屏候选」，Escape 是「取消候选」。
             这两个键此刻都不是给搜索框的：不能清空刚打的拼音，也不能把半个词提交出去（#28）。
             isComposing 在部分内核的 keydown 上滞后一拍，所以再查一次已废弃但仍被广泛设置的 keyCode 229。 */
          const composing = e.nativeEvent.isComposing || e.keyCode === 229
          if (composing) return
          if (e.key === 'Escape' && value) {
            e.preventDefault()
            e.stopPropagation()
            if (onClear) onClear()
            else onChange('')
            return
          }
          if (!firstResult || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
          if (e.key === 'Escape') {
            e.stopPropagation()
            e.currentTarget.blur()
          } else if (e.key === 'Enter' || e.key === 'ArrowDown') {
            const item = firstResult(e.currentTarget)
            if (item) {
              e.preventDefault()
              item.focus()
            }
          }
        }}
      />
      {value && resultCount !== undefined && (
        <span className="fm-searchfield-count num" role="status">{resultCount === '…' ? resultCount : `${resultCount} 项`}</span>
      )}
      {value && onClear ? (
        <Button variant="ghost" size="icon-sm" className="fm-searchfield-clear" type="button" aria-label="清空搜索" onClick={() => { onClear(); ref.current?.focus() }}>
          <UiIcon icon={SemIcons.close} size="xs" />
        </Button>
      ) : !value && shortcutHint ? (
        <kbd className="fm-searchfield-kbd" aria-hidden="true">{shortcutHint}</kbd>
      ) : null}
    </div>
  )
}
