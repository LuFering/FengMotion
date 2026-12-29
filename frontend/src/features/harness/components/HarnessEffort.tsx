import { useSlidingIndicator } from '@/shared/hooks/useSlidingIndicator'
import type { KeyboardEvent } from 'react'
import { Button } from '@/shared/ui/button'
import { formatEffortLabel } from '../model/harnesses'
import './harness-effort.css'

interface Props {
  efforts: readonly string[]
  value?: string
  label?: string
  onChange: (value: string) => void
}

function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return
  const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]'))
  const current = items.indexOf(event.target as HTMLButtonElement)
  if (current < 0) return
  let next: number
  switch (event.key) {
    case 'Home': next = 0; break
    case 'End': next = items.length - 1; break
    case 'ArrowDown': case 'ArrowRight': next = (current + 1) % items.length; break
    case 'ArrowUp': case 'ArrowLeft': next = (current + items.length - 1) % items.length; break
    default: return
  }
  event.preventDefault()
  event.stopPropagation()
  items[next].focus()
  items[next].click()
}

/** 引擎声明的 default 保留为协议值，未声明时“默认”代表不传强度。 */
export function HarnessEffort({ efforts, value, label = '思考强度', onChange }: Props) {
  const invalid = value && !efforts.includes(value)
  const effortsRef = useSlidingIndicator({ activeKey: value, deps: [efforts] })
  if (!efforts.length && !invalid) return null
  const declaredDefault = efforts.find(item => item.toLowerCase() === 'default')
  const options = declaredDefault ? efforts : ['', ...efforts]
  const current = value ?? declaredDefault ?? ''
  const tabStop = options.includes(current) ? current : options[0]
  const columns = options.length <= 5 ? options.length : Math.ceil(options.length / Math.ceil(options.length / 4))
  return (
    <>
      {invalid && (
        <div className="fm-effort-warning" role="status">
          <span>当前模型无法使用强度「{value}」</span>
          <Button type="button" variant="outline" size="xs" onClick={() => onChange('')}>恢复默认强度</Button>
        </div>
      )}
      {efforts.length > 0 && (
        <div ref={effortsRef} className="fm-efforts fm-slide fm-slide-track" role="radiogroup" aria-label={label} onKeyDown={moveFocus}
             style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
          <span className="fm-slide-thumb" aria-hidden="true" />
          {options.map(option => (
            <Button key={option} type="button" variant="ghost" size="xs" role="radio"
                    tabIndex={tabStop === option ? 0 : -1} aria-checked={current === option}
                    onClick={() => onChange(option)}>
              {option ? formatEffortLabel(option) : '默认'}
            </Button>
          ))}
        </div>
      )}
    </>
  )
}
