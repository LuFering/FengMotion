import { useEffect, useEffectEvent } from 'react'

/** 页面局部搜索。把输入、组合键与弹层内的按键留给当前控件。 */
export function useSearchShortcut(enabled: boolean, focusSearch: () => void) {
  const focus = useEffectEvent(focusSearch)
  useEffect(() => {
    if (!enabled) return
    const handleKey = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.defaultPrevented || event.isComposing || event.keyCode === 229
        || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
      if (event.target instanceof HTMLElement && (event.target.isContentEditable
        || event.target.closest('input, textarea, select, [role="textbox"], [role="menu"], [role="listbox"], [role="dialog"], [role="alertdialog"], dialog, [data-radix-popper-content-wrapper]'))) return
      event.preventDefault()
      focus()
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [enabled])
}
