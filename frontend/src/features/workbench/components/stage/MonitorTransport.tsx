import { usePlaybackPreference } from '@/features/workbench/model/playbackPreferences'
import type * as React from 'react'
import type { PlaybackClock } from '../../model/playbackClock'
import { useRef, useState, useSyncExternalStore } from 'react'
import { Input } from '@/shared/ui/input'
import { parsePlaybackTime } from '@/features/workbench/model/timeRange'
import { UiIcon, SemIcons, STATUS_ICONS } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { adjacentCut } from '@/features/workbench/model/timelineGroups'
import { adjacentFrame, playbackClock } from '@/features/workbench/components/timeline/timelineDisplay'

export interface MonitorTransportProps {
  tools?: { start: React.ReactNode; end: React.ReactNode }
  clock?: PlaybackClock
  immersive: boolean
  onToggleImmersive: () => void
  timelineOpen?: boolean
  onToggleTimeline?: () => void
  repeat: boolean
  onToggleRepeat?: () => void
  repeatDisabledReason?: string
  cuts: number[]
  playing: boolean
  onToggle: () => void
  muted?: boolean
  onToggleMuted?: () => void
  mutedDisabledReason?: string
  currentTime: number
  duration: number
  fps?: number
  disabled?: boolean
  onSeek: (seconds: number) => void
  /** 视频预览区「渲染后播放」快速预渲染按钮状态与回调 */
  renderPlay?: {
    active: boolean
    rendering: boolean
    progressPercent: number | null
    disabled?: boolean
    disabledReason?: string
    onClick: () => void
  }
}

const noClock = () => () => {}
const PREVIOUS_FRAME = 1
const NEXT_FRAME = 2
const PREVIOUS_CUT = 4
const NEXT_CUT = 8

/** 高频时码和收起后的进度条独立订阅。工具菜单与音量等静态按钮不随播放刷新。 */
function TransportReadout({ clock: source, currentTime: snapshot, duration, fps, playing, onToggle, onSeek, disabled: off }:
  Pick<MonitorTransportProps, 'clock' | 'currentTime' | 'duration' | 'fps' | 'playing' | 'onToggle' | 'onSeek' | 'disabled'>) {
  const currentTime = useSyncExternalStore(source?.subscribe ?? noClock, source?.getTime ?? (() => snapshot), () => snapshot)
  const [hoverTime, setHoverTime] = useState<number | null>(null)
  const clockButton = useRef<HTMLButtonElement>(null)
  const [entry, setEntry] = useState<string | null>(null)
  const [invalid, setInvalid] = useState(false)
  const finishEntry = () => {
    setEntry(null)
    requestAnimationFrame(() => clockButton.current?.focus({ preventScroll: true }))
  }
  const ratio = duration > 0 ? Math.min(1, Math.max(0, currentTime / duration)) : 0
  const frameRate = fps && fps > 0 && Number.isFinite(fps) ? fps : 0
  const [clock, setClock] = usePlaybackPreference('clock')
  const display = (seconds: number) => clock === 'frames' && frameRate ? Math.round(seconds * frameRate) + 'f'
    : clock === 'seconds' ? seconds.toFixed(2) + 's' : playbackClock(seconds)
  const clamp = (seconds: number) => Math.min(duration, Math.max(0, seconds))
  const seekFromPointer = (event: React.PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    if (off || rect.width === 0) return
    onSeek(clamp(((event.clientX - rect.left) / rect.width) * duration))
  }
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
    <>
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
        <i style={{ transform: `scaleX(${ratio})` }} />
        {!off && hoverTime !== null && <span className="fw-cut-hover" aria-hidden="true"
          style={{ left: `clamp(72px, ${hoverTime * 100 / duration}%, calc(100% - 72px))` }}>
          {display(hoverTime)}
        </span>}
      </div>
      <div className="fw-transport-readout num" title="当前时间 / 总时长">
        {entry === null || off ? (
          <Button ref={clockButton} className="fw-clock" size="sm" variant="ghost" type="button" disabled={off}
                  title="输入时间定位，支持秒数或分:秒" aria-label={`定位到时间，当前 ${playbackClock(currentTime)}`}
                  onClick={() => {
                    if (playing) onToggle()
                    setInvalid(false)
                    setEntry(playbackClock(currentTime))
                  }}>
            {display(currentTime)}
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
      <Button variant="ghost" size="sm" className="fw-duration" aria-label="切换时间显示格式"
              title="切换时间码、秒数与帧数" onClick={() => setClock(clock === 'timecode' ? 'seconds' : clock === 'seconds' && frameRate ? 'frames' : 'timecode')}>
        {display(duration)}
      </Button>
    </>
  )
}

export function MonitorTransport({ tools, clock, immersive, onToggleImmersive, timelineOpen, onToggleTimeline, repeat, onToggleRepeat, repeatDisabledReason, cuts, playing, onToggle, muted = false, onToggleMuted, mutedDisabledReason, currentTime, duration, fps, disabled = false, onSeek, renderPlay }: MonitorTransportProps) {
  const off = disabled || !Number.isFinite(duration) || duration <= 0
  const frameRate = fps && fps > 0 && Number.isFinite(fps) ? fps : 0
  const now = () => clock?.getTime() ?? currentTime
  // 帧步进、切点按钮只在可用性改变时重绘。点击始终读取即时播放位置。
  const availability = () => {
    const time = now()
    const canGoBack = time > 0 && !!frameRate
    const canGoForward = frameRate && adjacentFrame(time, 1, frameRate, duration) > time
    return (canGoBack ? PREVIOUS_FRAME : 0) | (canGoForward ? NEXT_FRAME : 0) |
      (cuts.length && time > cuts[0] + 0.001 ? PREVIOUS_CUT : 0) | (cuts.length && time < cuts[cuts.length - 1] - 0.001 ? NEXT_CUT : 0)
  }
  const available = useSyncExternalStore(clock?.subscribe ?? noClock, availability, availability)
  const goCut = (direction: -1 | 1) => {
    const cut = adjacentCut(cuts, now(), direction)
    if (cut !== null) onSeek(cut)
  }
  return (
    <div className="fw-transport" data-disabled={off || undefined} data-timeline={timelineOpen && !immersive || undefined}>
      <div className="fw-transport-position">
        {!immersive && onToggleTimeline && (
          <Button type="button" variant="ghost" size="sm" className="fw-transport-btn fw-timeline-toggle"
                  aria-expanded={timelineOpen} onClick={onToggleTimeline}
                  aria-label={timelineOpen ? '收起时间线' : '展开时间线'} title={timelineOpen ? '收起时间线' : '展开时间线'}>
            <UiIcon icon={timelineOpen ? SemIcons.chevronDown : SemIcons.chevronUp} size="sm" />
          </Button>
        )}
        {tools?.start}
        <TransportReadout clock={clock} currentTime={currentTime} duration={duration} fps={fps}
          playing={playing} onToggle={onToggle} onSeek={onSeek} disabled={off} />
        <span className="fw-transport-audio" role="group" aria-label="播放选项">
          <Button type="button" variant="ghost" size="icon-sm" className="fw-transport-btn"
                  disabled={off || !onToggleRepeat} aria-pressed={onToggleRepeat ? repeat : false}
                  aria-label="循环整片"
                  title={onToggleRepeat ? (repeat ? '停止循环整片' : '循环整片') : (repeatDisabledReason ?? '当前模式暂不支持循环整片')}
                  onClick={onToggleRepeat}>
            <UiIcon icon={SemIcons.repeat} size="sm" />
          </Button>
          <Button type="button" variant="ghost" size="icon-sm" className="fw-transport-btn"
                  disabled={off || !onToggleMuted} aria-pressed={onToggleMuted ? muted : false}
                  aria-label={onToggleMuted && muted ? '取消静音' : '静音'}
                  title={onToggleMuted ? (muted ? '取消静音' : '静音') : (mutedDisabledReason ?? '当前模式暂不支持静音控制')}
                  onClick={onToggleMuted}>
            <UiIcon icon={onToggleMuted && muted ? SemIcons.mute : SemIcons.volume} size="sm" />
          </Button>
        </span>
      </div>
      <div className="fw-transport-ctrls" role="group" aria-label="播放控制">
        <Button type="button" variant="ghost" size="icon-sm" className="fw-transport-btn" disabled={off || !(available & PREVIOUS_CUT)}
                aria-label="上一个切点" title="上一个切点" onClick={() => goCut(-1)}>
          <UiIcon icon={SemIcons.skipBack} size="sm" />
        </Button>
        <Button type="button" variant="ghost" size="icon-sm" className="fw-transport-btn" disabled={off || !(available & PREVIOUS_FRAME)}
                aria-label="上一帧" title="上一帧" onClick={() => onSeek(adjacentFrame(now(), -1, frameRate, duration))}>
          <UiIcon icon={SemIcons.chevronLeft} size="sm" />
        </Button>
        <Button type="button" variant="ghost" size="icon-sm" className="fw-transport-play" disabled={off}
                data-playing={playing || undefined}
                aria-label={playing ? '暂停' : '播放'} title={`${playing ? '暂停' : '播放'} (空格)`} onClick={onToggle}>
          <UiIcon icon={playing ? SemIcons.pause : SemIcons.play} size="md" />
        </Button>
        <Button type="button" variant="ghost" size="icon-sm" className="fw-transport-btn" disabled={off || !(available & NEXT_FRAME)}
                aria-label="下一帧" title="下一帧" onClick={() => onSeek(adjacentFrame(now(), 1, frameRate, duration))}>
          <UiIcon icon={SemIcons.chevronRight} size="sm" />
        </Button>
        <Button type="button" variant="ghost" size="icon-sm" className="fw-transport-btn" disabled={off || !(available & NEXT_CUT)}
                aria-label="下一个切点" title="下一个切点" onClick={() => goCut(1)}>
          <UiIcon icon={SemIcons.skipForward} size="sm" />
        </Button>
        {renderPlay && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="fw-transport-render-play"
            disabled={Boolean(renderPlay.disabled)}
            aria-pressed={renderPlay.active || renderPlay.rendering}
            data-active={renderPlay.active || undefined}
            data-rendering={renderPlay.rendering || undefined}
            aria-label={
              renderPlay.rendering
                ? `正在快速预渲染 ${renderPlay.progressPercent ?? 0}%，点击取消`
                : renderPlay.active
                  ? '返回实时预览'
                  : '渲染后播放'
            }
            title={
              renderPlay.disabled && renderPlay.disabledReason
                ? renderPlay.disabledReason
                : renderPlay.rendering
                  ? '正在快速预渲染当前工作稿，点击取消'
                  : renderPlay.active
                    ? '正在播放预渲染缓存，点击返回实时预览'
                    : '快速预渲染当前工作稿并流畅播放（不生成正式版本）'
            }
            onClick={renderPlay.onClick}
          >
            <UiIcon icon={renderPlay.rendering ? STATUS_ICONS.running : renderPlay.active ? SemIcons.refresh : SemIcons.sparkles} size="xs" />
            <span className="fw-transport-render-play-text">
              {renderPlay.rendering
                ? `渲染 ${renderPlay.progressPercent ?? 0}%`
                : renderPlay.active
                  ? '返回实时'
                  : '渲染播放'}
            </span>
          </Button>
        )}
      </div>
      <div className="fw-transport-side">
        {tools?.end}
        <Button type="button" variant="ghost" size="icon-sm" className="fw-transport-btn fw-fullscreen-toggle" aria-pressed={immersive}
                aria-label={immersive ? '退出全屏' : '全屏'} title={immersive ? '退出全屏 (Esc)' : '全屏'} onClick={onToggleImmersive}>
          <UiIcon icon={immersive ? SemIcons.fullscreenExit : SemIcons.fullscreen} size="sm" />
        </Button>
      </div>
    </div>
  )
}
