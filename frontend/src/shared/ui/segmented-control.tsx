import type { KeyboardEvent, ReactNode } from 'react'
import { useSlidingIndicator } from '@/shared/hooks/useSlidingIndicator'
import { cn } from '@/shared/lib/utils'

export interface SegmentedOption<T extends string> {
  value: T
  label: string
  icon?: ReactNode
}

export function SegmentedControl<T extends string>({
  value, options, onChange, onPreview, ariaLabel, className, orientation = 'horizontal', fit = 'equal',
}: {
  value: T | ''
  options: Array<SegmentedOption<T>>
  onChange: (value: T) => void
  onPreview?: (value?: T) => void
  ariaLabel: string
  className?: string
  orientation?: 'horizontal' | 'vertical'
  fit?: 'equal' | 'content'
}) {
  const selectedIndex = options.findIndex((option) => option.value === value)
  const track = useSlidingIndicator({ activeKey: value, deps: [orientation, fit, options] })

  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return
    const vertical = orientation === 'vertical'
    const count = options.length
    let next: number
    switch (event.key) {
      case 'Home': next = 0; break
      case 'End': next = count - 1; break
      case vertical ? 'ArrowUp' : 'ArrowLeft': next = (index + count - 1) % count; break
      case vertical ? 'ArrowDown' : 'ArrowRight': next = (index + 1) % count; break
      default: return
    }
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus()
    if (next !== selectedIndex) onChange(options[next].value)
  }

  return (
    <div ref={track} className={cn('fm-seg fm-slide fm-slide-track', className)} role="tablist"
         aria-label={ariaLabel} aria-orientation={orientation} data-fit={fit}>
      <span className="fm-slide-thumb fm-seg-thumb" aria-hidden="true" />
      {options.map((option, index) => (
        <button key={option.value} type="button" role="tab"
                className="fm-seg-item" aria-selected={index === selectedIndex}
                tabIndex={index === Math.max(0, selectedIndex) ? 0 : -1}
                onPointerEnter={onPreview && (() => onPreview(option.value))}
                onPointerLeave={onPreview && (() => onPreview())}
                onPointerCancel={onPreview && (() => onPreview())}
                onKeyDown={event => navigate(event, index)} onClick={() => onChange(option.value)}>
          {option.icon}{option.label}
        </button>
      ))}
    </div>
  )
}
