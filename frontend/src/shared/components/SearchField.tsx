import { useRef, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react'
import { Button } from '@/shared/ui/button'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'

/**
 * 搜索框 —— 三个库页共用的唯一实现（01 期 P0）。
 *
 * 宽度由容器决定（默认 flex:1 1 180px），不写死像素：
 * 现状是三库各自 190 / 300 / 320 / 360 四套宽度，正是这个组件要消掉的差异。
 *
 * 不负责：筛选、排序、视图切换（放 Toolbar）；搜索什么字段由页面决定。
 */
export function SearchField({
  value, onChange, placeholder = '搜索', ariaLabel, onClear, inputRef, shortcutHint, onKeyDown,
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
  /** 页面要响应 Enter（如跳到第一个结果）时传进来；Escape 清空由本组件处理 */
  onKeyDown?: (e: ReactKeyboardEvent<HTMLInputElement>) => void
}) {
  const ownRef = useRef<HTMLInputElement | null>(null)
  const ref = inputRef ?? ownRef
  return (
    <div className="fm-searchfield" role="search">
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
            onChange('')
            onClear?.()
            return
          }
          onKeyDown?.(e)
        }}
      />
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
