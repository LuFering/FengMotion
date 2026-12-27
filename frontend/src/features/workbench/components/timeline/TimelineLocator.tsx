import { useRef, useState } from 'react'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { formatMediaTime } from '@/shared/lib/time'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/popover'
import { HintTooltip } from '@/shared/ui/tooltip'
import { parseTimelineRange, type TimeSpan } from '../../model/timeRange'
import { sequenceClipKey, type SequenceTrack } from '../../model/sequenceManifest'
import { categoryOf, clipsAtPlayhead, type ClipRef } from '../../model/timelineGroups'
import { CATEGORY_ICON, clipLabel, displayClip, playbackClock } from './timelineDisplay'

interface Props {
  time: number
  duration: number
  tracks: SequenceTrack[]
  referenceOnly: boolean
  selected: TimeSpan | null
  disabled: boolean
  pause: () => number
  focusTimeline: () => void
  onClip: (item: ClipRef, time: number) => void
  onRange: (span: TimeSpan) => void
}

/** 播放器旁只负责定位。选择后沿用原片段 / 选区的批注与版本核对。 */
export function TimelineLocator({ time, duration, tracks, referenceOnly, selected, disabled, pause, focusTimeline, onClip, onRange }: Props) {
  const [open, setOpen] = useState<'clips' | 'range' | null>(null)
  const applied = useRef(false)
  const activePopover = useRef<'clips' | 'range' | null>(null)
  const show = (next: 'clips' | 'range' | null) => {
    if (next) applied.current = false
    activePopover.current = next
    setOpen(next)
  }
  const restoreFocus = (event: Event) => {
    // 提交后可直接逐帧检查。取消则由弹层将焦点归还给原按钮。
    // Radix 在退出动画结束后才还焦点。此时另一个定位弹层可能已经接管输入。
    if (activePopover.current) {
      event.preventDefault()
      return
    }
    if (!applied.current) return
    event.preventDefault()
    applied.current = false
    focusTimeline()
  }
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const clips = open === 'clips' ? clipsAtPlayhead(tracks, time, duration) : []
  const { span, problem } = parseTimelineRange(from, to, duration)
  const beginRange = () => {
    const at = pause()
    setFrom(formatMediaTime(selected?.start ?? (at < duration ? at : 0)))
    setTo(formatMediaTime(selected?.end ?? duration))
    show('range')
  }

  return <div className="wb-tl-locator" role="group" aria-label="定位修改范围">
    {tracks.length > 0 && (
      <Popover open={open === 'clips'} onOpenChange={next => {
        if (next) pause()
        show(next ? 'clips' : null)
      }}>
        <HintTooltip label="暂停并查看播放头处的片段" side="top">
          <PopoverTrigger asChild>
            <Button type="button" variant="ghost" size="xs" aria-label="此刻片段" disabled={disabled}>
              <UiIcon icon={SemIcons.layers} size="sm" /><span>此刻片段</span>
            </Button>
          </PopoverTrigger>
        </HintTooltip>
        <PopoverContent className="wb-locator-pop" align="end" sideOffset={6} aria-label="此刻片段"
          onCloseAutoFocus={restoreFocus} onKeyDown={event => event.stopPropagation()}>
          <div className="wb-locator-title">
            <strong>{playbackClock(time)}</strong>
            <span>{referenceOnly && '仅供定位 · '}{clips.length} 个片段</span>
          </div>
          {clips.length === 0 && <p>此处没有可定位的片段</p>}
          <div className="wb-locator-list">
            {clips.map(item => {
              const { track, clip } = item
              const category = categoryOf(track)
              const { lead } = clipLabel(displayClip(clip, category === 'scene' ? track.clips.indexOf(clip) + 1 : undefined))
              return (
                <Button key={sequenceClipKey(track.id, clip.id)} type="button" variant="ghost" size="sm"
                  disabled={disabled} onClick={() => {
                    applied.current = true
                    show(null)
                    onClip(item, time)
                  }}>
                  <UiIcon icon={CATEGORY_ICON[category]} size="sm" />
                  <span className="wb-locator-name">
                    <strong>{lead}</strong>
                    <small>{track.name}{track.muted && ' · 已静音'}</small>
                  </span>
                  <span className="wb-locator-times">{playbackClock(clip.start)}–{playbackClock(clip.start + clip.duration)}</span>
                </Button>
              )
            })}
          </div>
        </PopoverContent>
      </Popover>
    )}
    <Popover open={open === 'range'} onOpenChange={next => next ? beginRange() : show(null)}>
      <HintTooltip label="输入起止时间，也可在画面条上拖选" side="top">
        <PopoverTrigger asChild>
          <Button type="button" variant="ghost" size="xs" aria-label="选时间段" disabled={disabled}>
            <UiIcon icon={SemIcons.clock} size="sm" /><span>选时间段</span>
          </Button>
        </PopoverTrigger>
      </HintTooltip>
      <PopoverContent className="wb-locator-pop" align="end" sideOffset={6} aria-label="选时间段"
        onCloseAutoFocus={restoreFocus} onKeyDown={event => event.stopPropagation()}>
        <form onSubmit={event => {
          event.preventDefault()
          if (!span || disabled) return
          applied.current = true
          show(null)
          onRange(span)
        }}>
          <div className="wb-locator-title">
            <strong>选时间段</strong>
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
                onClick={() => set(formatMediaTime(time))}>用当前时间</Button>
            </div>
          })}
          <div className="wb-locator-footer">
            {span ? <span>时长 {Number((span.end - span.start).toFixed(3))} 秒</span> : <span role="alert">{problem}</span>}
            <Button type="submit" size="sm" disabled={!span || disabled}>选中这段</Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  </div>
}
