import { memo, useEffect, useEffectEvent, useRef, useState } from 'react'
import { firstPreviewRange } from '@/features/chat/model/timecodeTokens'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { formatDuration, formatSelectionRange } from '@/shared/lib/time'
import { Button } from '@/shared/ui/button'
import { Filmstrip } from '../Filmstrip'
import { lastFrameOfRange, playbackClock } from '../timeline/timelineDisplay'

export type CurrentFilm = {
  src: string
  duration: number
  fps?: number
  label: string
  onReference?: (span: { start: number; end: number }) => void
}

/** 片段回看使用独立静音播放器，始终不改变监看器和本轮目标。 */
function ClipReplay({ src, start, end, onFinish }: {
  src: string; start: number; end: number; onFinish: () => void
}) {
  const video = useRef<HTMLVideoElement>(null)
  const [failed, setFailed] = useState(false)
  const progress = useRef<HTMLSpanElement>(null)
  const finish = useEffectEvent(onFinish)
  useEffect(() => {
    const media = video.current
    if (!media) return
    let disposed = false
    let raf = 0
    const stop = (error = false) => {
      if (disposed) return
      disposed = true
      cancelAnimationFrame(raf)
      media.pause()
      if (error) setFailed(true)
      else finish()
    }
    const check = () => {
      if (disposed) return
      if (media.currentTime >= end) { stop(); return }
      const fraction = Math.max(0, (media.currentTime - start) / (end - start))
      if (progress.current) progress.current.style.transform = `scaleX(${fraction})`
      raf = requestAnimationFrame(check)
    }
    const onVisibility = () => { if (document.hidden) stop() }
    document.addEventListener('visibilitychange', onVisibility)
    media.onloadedmetadata = () => {
      if (disposed) return
      if (start >= media.duration) { stop(true); return }
      media.currentTime = start
      media.play().then(check).catch(() => stop(true))
    }
    media.onended = () => stop()
    media.onerror = () => stop(true)
    media.src = src
    return () => {
      disposed = true
      document.removeEventListener('visibilitychange', onVisibility)
      cancelAnimationFrame(raf)
      media.onloadedmetadata = media.onended = media.onerror = null
      media.pause()
      media.removeAttribute('src')
      media.load()
    }
  }, [src, start, end])
  return <span className="wb-clip-replay">
    <video muted playsInline ref={video} aria-label="静音回看片段" />
    {failed ? <span role="status">片段暂时无法播放</span> : <span ref={progress} className="wb-clip-progress" aria-hidden="true" />}
  </span>
}

export const MessageFilmstrip = memo(function MessageFilmstrip({ src, duration, fps, label, text, onSeek, onReference }: CurrentFilm & {
  text: string
  onSeek: (seconds: number) => void
}) {
  const [playing, setPlaying] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const replay = useRef<HTMLButtonElement>(null)
  const range = firstPreviewRange(text, duration)
  if (!range) return null
  const time = formatSelectionRange(range.start, range.end)
  const lastFrame = lastFrameOfRange(range.start, range.end, fps)
  const seek = (seconds: number) => { setPlaying(false); onSeek(seconds) }
  return (
    <div className="wb-message-range" data-expanded={expanded || undefined}>
      <div className="wb-range-summary">
        <Button className="wb-message-strip" variant="ghost" aria-label={`定位到当前成片 ${label} 的 ${time} 起点`} onClick={() => seek(range.start)}>
          {!expanded && <Filmstrip src={src} duration={duration} {...range} sampleCount={1} className="wb-message-samples" />}
          <span className="wb-message-caption">
            <b>成片 {label}</b>
            <span>{expanded ? formatDuration(range.end - range.start) : time}</span>
          </span>
        </Button>
        {!expanded && <Button type="button" variant="ghost" size="icon-xs" className="wb-inline-play"
          title="静音回看片段" aria-label="静音回看片段" onClick={() => {
            setExpanded(true)
            setPlaying(true)
            requestAnimationFrame(() => replay.current?.focus({ preventScroll: true }))
          }}>
          <UiIcon icon={SemIcons.play} size="xs" />
        </Button>}
        {onReference && (
          <Button size="xs" variant="ghost" className="wb-message-use" onClick={() => { setPlaying(false); onReference(range) }}
            aria-label={`引用选段 ${time}`}>
            <UiIcon icon={SemIcons.frameRef} size="xs" /><span>引用选段</span>
          </Button>
        )}
        <Button size="icon-xs" variant="ghost" className="wb-range-toggle" aria-expanded={expanded}
          aria-label={expanded ? '收起片段' : '展开片段'} title={expanded ? '收起片段' : '查看首尾帧'}
          onClick={() => { setExpanded(!expanded); setPlaying(false) }}>
          <UiIcon icon={expanded ? SemIcons.chevronUp : SemIcons.chevronDown} size="sm" />
        </Button>
      </div>
      {expanded && <>
        <div className="wb-range-images" data-playing={playing || undefined}>
          <Filmstrip src={src} duration={duration} {...range} sampleCount={2} lastFrame={lastFrame} className="wb-range-frames"
            renderSample={(canvas, i) => {
              const at = i ? lastFrame : range.start
              const name = i ? '片段结尾' : '片段开头'
              return <Button key={i} variant="ghost" className="wb-range-frame" onClick={() => seek(at)}
                disabled={playing} title={`定位到${name}`} aria-label={`定位到${name} ${playbackClock(at)}`}>
                {canvas}<span>{playbackClock(at)}</span>
              </Button>
            }} />
          {playing && <ClipReplay src={src} {...range} onFinish={() => setPlaying(false)} />}
        </div>
        <Button ref={replay} variant="ghost" size="sm" className="wb-range-replay" aria-pressed={playing} onClick={() => setPlaying(!playing)}>
          <UiIcon icon={playing ? SemIcons.pause : SemIcons.play} size="xs" />{playing ? '停止回看' : '回看片段'}
          <span>{time}</span>
        </Button>
      </>}
    </div>
  )
})
