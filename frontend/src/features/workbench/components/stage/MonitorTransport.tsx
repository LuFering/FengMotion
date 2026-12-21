import type * as React from 'react'
import { useRef, useState } from 'react'
import { Input } from '@/shared/ui/input'
import { parsePlaybackTime } from '@/features/workbench/model/timeRange'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { adjacentCut, sceneIndexAt } from '@/features/workbench/model/timelineGroups'
import type { SequenceTrack } from '@/features/workbench/model/sequenceManifest'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/shared/ui/dropdown-menu'
import { displayClip, playbackClock } from '@/features/workbench/components/timeline/timelineDisplay'

export interface MonitorTransportProps {
  immersive: boolean
  onToggleImmersive: () => void
  timelineOpen?: boolean
  onToggleTimeline?: () => void
  repeat: boolean
  onToggleRepeat?: () => void
  sequence: SequenceTrack | null
  cuts: number[]
  playing: boolean
  onToggle: () => void
  muted?: boolean
  onToggleMuted?: () => void
  currentTime: number
  duration: number
  fps?: number
  disabled?: boolean
  onSeek: (seconds: number) => void
}

export function MonitorTransport({ immersive, onToggleImmersive, timelineOpen, onToggleTimeline, repeat, onToggleRepeat, sequence, cuts, playing, onToggle, muted = false, onToggleMuted, currentTime, duration, fps, disabled = false, onSeek }: MonitorTransportProps) {
  const off = disabled || !Number.isFinite(duration) || duration <= 0
  const [hoverTime, setHoverTime] = useState<number | null>(null)
  const clockButton = useRef<HTMLButtonElement>(null)
  const [entry, setEntry] = useState<string | null>(null)
  const [invalid, setInvalid] = useState(false)
  const finishEntry = () => {
    setEntry(null)
    requestAnimationFrame(() => clockButton.current?.focus({ preventScroll: true }))
  }
  const ratio = duration > 0 ? Math.min(1, Math.max(0, currentTime / duration)) : 0
  const frame = fps && fps > 0 ? 1 / fps : 0
  const index = sceneIndexAt(sequence, currentTime)
  const previous = adjacentCut(cuts, currentTime, -1)
  const next = adjacentCut(cuts, currentTime, 1)
  const clamp = (seconds: number) => Math.min(duration, Math.max(0, seconds))
  const seekFromPointer = (event: React.PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    if (off || rect.width === 0) return
    onSeek(clamp(((event.clientX - rect.left) / rect.width) * duration))
  }
  const hoverScene = hoverTime === null ? -1 : sceneIndexAt(sequence, hoverTime)
  const onScrubKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (off) return
    const step = event.shiftKey ? 5 : 1
    if (event.key === 'ArrowLeft') onSeek(clamp(currentTime - step))
    else if (event.key === 'ArrowRight') onSeek(clamp(currentTime + step))
    else if (event.key === 'Home') onSeek(0)
    else if (event.key === 'End') onSeek(duration)
    else return
    event.preventDefault()
  }
  return (
    <div className="fw-transport" data-disabled={off || undefined}>
      <div
        className="fw-transport-scrub"
        role="slider"
        tabIndex={off ? -1 : 0}
        aria-label="播放进度"
        aria-valuemin={0}
        aria-valuemax={Math.round(duration * 10) / 10}
        aria-valuenow={Math.round(currentTime * 10) / 10}
        aria-disabled={off || undefined}
        onPointerDown={(event) => { if (off || event.button !== 0) return; event.currentTarget.setPointerCapture(event.pointerId); seekFromPointer(event) }}
        onPointerMove={(event) => {
          if (off) return
          const rect = event.currentTarget.getBoundingClientRect()
          if (rect.width > 0) setHoverTime(clamp((event.clientX - rect.left) * duration / rect.width))
          if (event.currentTarget.hasPointerCapture(event.pointerId)) seekFromPointer(event)
        }}
        onPointerLeave={() => setHoverTime(null)}
        onPointerCancel={() => setHoverTime(null)}
        onKeyDown={onScrubKey}
      >
        <i style={{ width: `${ratio * 100}%` }} />
        {!off && sequence && sequence.clips.length <= 60 && sequence.clips.slice(1).map(clip => (
          <span key={clip.id} className="fw-cut-line" aria-hidden="true" style={{ left: `${clip.start * 100 / duration}%` }} />
        ))}
        {!off && hoverTime !== null && <span className="fw-cut-hover" aria-hidden="true"
          style={{ left: `clamp(72px, ${hoverTime * 100 / duration}%, calc(100% - 72px))` }}>
          {sequence && hoverScene >= 0 && <b>{displayClip(sequence.clips[hoverScene], hoverScene + 1).name}</b>}
          {playbackClock(hoverTime)}
        </span>}
      </div>
      <div className="fw-transport-position">
      <div className="fw-transport-readout num" title="当前时间 / 总时长">
        {entry === null || off ? (
          <Button ref={clockButton} className="fw-clock" size="sm" variant="ghost" type="button" disabled={off}
                  title="输入时间定位，支持秒数或分:秒" aria-label={`定位到时间，当前 ${playbackClock(currentTime)}`}
                  onClick={() => {
                    if (playing) onToggle()
                    setInvalid(false)
                    setEntry(playbackClock(currentTime))
                  }}>
            {playbackClock(currentTime)}
          </Button>
        ) : (
          <>
            <Input autoFocus className="fw-clock" value={entry} aria-label="输入时间，秒数或分秒" aria-invalid={invalid}
                   onFocus={(event) => event.currentTarget.select()} onBlur={() => setEntry(null)}
                   onChange={(event) => { setEntry(event.target.value); setInvalid(false) }}
                   onKeyDown={(event) => {
                     event.stopPropagation()
                     if (event.nativeEvent.isComposing) return
                     if (event.key === 'Escape') finishEntry()
                     if (event.key !== 'Enter') return
                     event.preventDefault()
                     const time = parsePlaybackTime(entry, duration)
                     if (time === null) { setInvalid(true); return }
                     onSeek(time)
                     finishEntry()
                   }} />
            {invalid && <small role="alert">请输入 0 到 {playbackClock(duration)} 之间的时间</small>}
          </>
        )}
      </div>
      <span className="fw-duration">{playbackClock(duration)}</span>
      <div className="fw-transport-chapters">
        {sequence && index >= 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" size="xs" variant="ghost" className="fw-cut-picker" disabled={off}
                aria-label={`跳转镜头，当前 ${displayClip(sequence.clips[index], index + 1).name}`}>
                <b>{String(index + 1).padStart(2, '0')}</b>
                <span>{displayClip(sequence.clips[index], index + 1).name}</span>
                <UiIcon icon={SemIcons.chevronDown} size="xs" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" side="top" className="fw-cut-menu">
              {sequence.clips.map((clip, i) => (
                <DropdownMenuItem key={clip.id} aria-current={i === index ? 'true' : undefined} onSelect={() => onSeek(clip.start)}>
                  <span>{String(i + 1).padStart(2, '0')}</span>
                  <b className="truncate">{displayClip(clip, i + 1).name}</b>
                  <span>{playbackClock(clip.start)}</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      </div>
      <div className="fw-transport-ctrls" role="group" aria-label="播放控制">
        <Button type="button" variant="ghost" size="icon-sm" className="fw-transport-btn" disabled={off || previous === null}
                aria-label="上一个切点" title="上一个切点" onClick={() => previous !== null && onSeek(previous)}>
          <UiIcon icon={SemIcons.skipBack} size="sm" />
        </Button>
        <Button type="button" variant="ghost" size="icon-sm" className="fw-transport-btn" disabled={off || frame === 0}
                aria-label="上一帧" title="上一帧" onClick={() => onSeek(clamp(currentTime - frame))}>
          <UiIcon icon={SemIcons.chevronLeft} size="sm" />
        </Button>
        <Button type="button" variant="ghost" size="icon-sm" className="fw-transport-play" disabled={off}
                data-playing={playing || undefined}
                aria-label={playing ? '暂停' : '播放'} title={`${playing ? '暂停' : '播放'} (空格)`} onClick={onToggle}>
          <UiIcon icon={playing ? SemIcons.pause : SemIcons.play} size="md" />
        </Button>
        <Button type="button" variant="ghost" size="icon-sm" className="fw-transport-btn" disabled={off || frame === 0}
                aria-label="下一帧" title="下一帧" onClick={() => onSeek(clamp(currentTime + frame))}>
          <UiIcon icon={SemIcons.chevronRight} size="sm" />
        </Button>
        <Button type="button" variant="ghost" size="icon-sm" className="fw-transport-btn" disabled={off || next === null}
                aria-label="下一个切点" title="下一个切点" onClick={() => next !== null && onSeek(next)}>
          <UiIcon icon={SemIcons.skipForward} size="sm" />
        </Button>
      </div>
      <div className="fw-transport-side">
        {!immersive && onToggleTimeline && (
          <Button type="button" variant="ghost" size="sm" className="fw-transport-btn fw-timeline-toggle"
                  aria-expanded={timelineOpen} onClick={onToggleTimeline}
                  aria-label={timelineOpen ? '收起时间线' : '展开时间线'} title={timelineOpen ? '收起时间线' : '展开时间线'}>
            <UiIcon icon={timelineOpen ? SemIcons.chevronDown : SemIcons.chevronUp} size="sm" />
          </Button>
        )}
        {onToggleRepeat && (
          <Button type="button" variant="ghost" size="icon-sm" className="fw-transport-btn" disabled={off} aria-pressed={repeat}
                  aria-label="循环整片" title={repeat ? '停止循环整片' : '循环整片'} onClick={onToggleRepeat}>
            <UiIcon icon={SemIcons.repeat} size="sm" />
          </Button>
        )}
        {onToggleMuted && (
          <Button type="button" variant="ghost" size="icon-sm" className="fw-transport-btn" aria-pressed={muted}
                  aria-label={muted ? '取消静音' : '静音'} title={muted ? '取消静音' : '静音'} onClick={onToggleMuted}>
            <UiIcon icon={muted ? SemIcons.mute : SemIcons.volume} size="sm" />
          </Button>
        )}
        <Button type="button" variant="ghost" size="icon-sm" className="fw-transport-btn" aria-pressed={immersive}
                aria-label={immersive ? '退出全屏' : '全屏'} title={immersive ? '退出全屏 (Esc)' : '全屏'} onClick={onToggleImmersive}>
          <UiIcon icon={immersive ? SemIcons.fullscreenExit : SemIcons.fullscreen} size="md" />
        </Button>
      </div>
    </div>
  )
}
