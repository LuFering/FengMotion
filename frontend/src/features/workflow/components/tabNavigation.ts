import type { KeyboardEvent } from 'react'

/** 同一页签组只占一个 Tab 停靠点，方向键在组内移动并选中。 */
export function navigateTabs(event: KeyboardEvent<HTMLDivElement>) {
  if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
  const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]:enabled'))
  const current = tabs.findIndex(tab => tab === event.target)
  if (current < 0) return
  event.preventDefault()
  event.stopPropagation()
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
    : (current + (event.key === 'ArrowLeft' ? -1 : 1) + tabs.length) % tabs.length
  if (next === current) return
  tabs[next].focus()
  tabs[next].click()
}
