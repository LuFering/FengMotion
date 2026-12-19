import type * as React from 'react'
import { ChevronLeft, ChevronRight, Repeat01, SkipBack, SkipForward } from '@untitledui/icons'
import { MediaIcon } from '@/shared/icons/MediaIcon'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { adjacentCut, sceneIndexAt } from '@/features/workbench/model/timelineGroups'
import type { SequenceTrack } from '@/features/workbench/model/sequenceManifest'
import { playbackClock } from '@/features/workbench/components/timeline/timelineDisplay'

export interface MonitorTransportProps {
  immersive: boolean
  onToggleImmersive: () => void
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

export function MonitorTransport({ immersive, onToggleImmersive, repeat, onToggleRepeat, sequence, cuts, playing, onToggle, muted = false, onToggleMuted, currentTime, duration, fps, disabled = false, onSeek }: MonitorTransportProps) {
  const off = disabled || duration <= 0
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
        onPointerMove={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) seekFromPointer(event) }}
        onKeyDown={onScrubKey}
      >
        <i style={{ width: `${ratio * 100}%` }} />
      </div>
      <div className="fw-transport-readout num" title="当前时间 / 总时长">
        <b>{index >= 0 && <em>{String(index + 1).padStart(2, '0')}</em>}{playbackClock(currentTime)}</b>
        <span>/ {playbackClock(duration)}</span>
      </div>
      <div className="fw-transport-ctrls" role="group" aria-label="播放控制">
        <Button type="button" variant="ghost" size="icon-sm" className="fw-transport-btn" disabled={off || previous === null}
                aria-label="上一个切点" title="上一个切点" onClick={() => previous !== null && onSeek(previous)}>
          <UiIcon icon={SkipBack} size="sm" />
        </Button>
        <Button type="button" variant="ghost" size="icon-sm" className="fw-transport-btn" disabled={off || frame === 0}
                aria-label="上一帧" title="上一帧" onClick={() => onSeek(clamp(currentTime - frame))}>
          <UiIcon icon={ChevronLeft} size="sm" />
        </Button>
        <Button type="button" variant="ghost" size="icon-sm" className="fw-transport-play" disabled={off} data-playing={playing || undefined}
                aria-label={playing ? '暂停' : '播放'} title={playing ? '暂停 (空格)' : '播放 (空格)'} onClick={onToggle}>
          <MediaIcon name={playing ? 'pause' : 'play'} size={16} />
        </Button>
        <Button type="button" variant="ghost" size="icon-sm" className="fw-transport-btn" disabled={off || frame === 0}
                aria-label="下一帧" title="下一帧" onClick={() => onSeek(clamp(currentTime + frame))}>
          <UiIcon icon={ChevronRight} size="sm" />
        </Button>
        <Button type="button" variant="ghost" size="icon-sm" className="fw-transport-btn" disabled={off || next === null}
                aria-label="下一个切点" title="下一个切点" onClick={() => next !== null && onSeek(next)}>
          <UiIcon icon={SkipForward} size="sm" />
        </Button>
      </div>
      <div className="fw-transport-side">
        {onToggleRepeat && (
          <Button type="button" variant="ghost" size="icon-sm" className="fw-transport-btn" disabled={off} aria-pressed={repeat}
                  aria-label="循环整片" title={repeat ? '停止循环整片' : '循环整片'} onClick={onToggleRepeat}>
            <UiIcon icon={Repeat01} size="sm" />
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
          <MediaIcon name={immersive ? 'fullscreenExit' : 'fullscreen'} size={16} />
        </Button>
      </div>
    </div>
  )
}
