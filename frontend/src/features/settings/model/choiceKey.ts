import type { KeyboardEvent } from 'react'

/** 外观和分段选项共用方向键约定；焦点移动到下一项再激活，保持读屏顺序。 */
export function handleChoiceKey(event: KeyboardEvent<HTMLElement>) {
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
  const group = event.currentTarget.closest('[role="radiogroup"]')
  const options = Array.from(group?.querySelectorAll<HTMLButtonElement>('[role="radio"]:not(:disabled)') ?? [])
  if (!options.length) return
  event.preventDefault()
  const index = options.indexOf(event.currentTarget as HTMLButtonElement)
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1
    : (index + (['ArrowRight', 'ArrowDown'].includes(event.key) ? 1 : -1) + options.length) % options.length
  options[next]?.focus()
  if (!options[next]?.hasAttribute('data-pick-file')) options[next]?.click()
}
