import { useRef, useState } from 'react'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { formatMediaTime, formatSelectionRange } from '@/shared/lib/time'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/popover'
import { HintTooltip } from '@/shared/ui/tooltip'
import { parseTimelineRange, type TimeSpan } from '../../model/timeRange'

interface Props {
  duration: number
  selected: TimeSpan
  disabled: boolean
  pause: () => number
  focusTimeline: () => void
  onRange: (span: TimeSpan) => void
}

/** 点选区胶囊精确调整起止。提交后把焦点还给时间线，取消则由弹层还给原按钮。 */
export function TimelineLocator({ duration, selected, disabled, pause, focusTimeline, onRange }: Props) {
  const [open, setOpen] = useState(false)
  const applied = useRef(false)
  const restoreFocus = (event: Event) => {
    if (!applied.current) return
    event.preventDefault()
    applied.current = false
    focusTimeline()
  }
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const { span, problem } = parseTimelineRange(from, to, duration)
  const changeOpen = (next: boolean) => {
    if (next) {
      applied.current = false
      pause()
      setFrom(formatMediaTime(selected.start))
      setTo(formatMediaTime(selected.end))
    }
    setOpen(next)
  }
  const range = formatSelectionRange(selected.start, selected.end)

  return (
    <Popover open={open} onOpenChange={changeOpen}>
      <HintTooltip label="调整选区起止时间" meta={range} side="top">
        <PopoverTrigger asChild>
          <Button type="button" variant="ghost" size="xs" className="wb-tl-focus-range"
            aria-label={`调整选区起止时间，${range}`} disabled={disabled}>
            <UiIcon icon={SemIcons.clock} size="xs" /><span>{range}</span>
          </Button>
        </PopoverTrigger>
      </HintTooltip>
      <PopoverContent className="wb-locator-pop" align="end" sideOffset={6} aria-label="调整选区"
        onCloseAutoFocus={restoreFocus} onKeyDown={event => event.stopPropagation()}>
        <form onSubmit={event => {
          event.preventDefault()
          if (!span || disabled) return
          applied.current = true
          setOpen(false)
          onRange(span)
        }}>
          <div className="wb-locator-title">
            <strong>调整选区</strong>
            <span>输入秒数或分:秒</span>
          </div>
          {(['start', 'end'] as const).map(edge => {
            const isStart = edge === 'start'
            const set = isStart ? setFrom : setTo
            const name = isStart ? '开始' : '结束'
            return <div className="wb-locator-field" key={edge}>
              <label>{name}
                <Input aria-label={name + '时间'} value={isStart ? from : to} onChange={e => set(e.target.value)}
                  onFocus={e => e.currentTarget.select()} autoComplete="off" />
              </label>
              <Button type="button" size="xs" variant="ghost" aria-label={'用当前时间作为' + name + '时间'}
                onClick={() => set(formatMediaTime(pause()))}>用当前时间</Button>
            </div>
          })}
          <div className="wb-locator-footer">
            {span ? <span>时长 {Number((span.end - span.start).toFixed(3))} 秒</span> : <span role="alert">{problem}</span>}
            <Button type="submit" size="sm" disabled={!span || disabled}>选中这段</Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  )
}
