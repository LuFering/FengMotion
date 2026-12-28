import { useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'

/** 仅在打开的模型菜单中接管快捷键。输入时的斜杠可以是服务商 ID 的一部分。 */
export function useModelSearch(open = true) {
  const [query, setQuery] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  if (!open && query) setQuery('')
  const clear = () => setQuery('')

  function handleKey(event: ReactKeyboardEvent) {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229
      || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return true
    if (event.key !== '/' || event.target === inputRef.current) return false
    event.preventDefault()
    inputRef.current?.focus({ preventScroll: true })
    inputRef.current?.select()
    return true
  }

  // Radix 的 Escape 在 document 捕获阶段发生，须先于弹层关闭处理搜索词和组字。
  function handleEscape(event: KeyboardEvent) {
    if (event.isComposing || event.keyCode === 229 || event.defaultPrevented) {
      event.preventDefault()
      return true
    }
    if (!query) return false
    event.preventDefault()
    clear()
    inputRef.current?.focus({ preventScroll: true })
    return true
  }

  const field = {
    inputRef,
    value: query,
    placeholder: '搜索引擎、模型或服务商',
    shortcutHint: '/',
    onChange: setQuery,
    onClear: clear,
    firstResult: (input: HTMLInputElement) => input.closest('[role="dialog"]')
      ?.querySelector<HTMLElement>('[role="option"]:enabled, [data-harness]:enabled'),
  }
  return { field, query: query.trim(), clear, handleKey, handleEscape }
}
