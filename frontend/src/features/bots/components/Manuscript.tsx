import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { MarkdownText } from '@/features/chat/components/MarkdownText'
import { useSlidingIndicator } from '@/shared/hooks/useSlidingIndicator'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { scriptShots } from '../model/botModel'
import { formatDuration } from '@/shared/lib/time'
import { HintTooltip } from '@/shared/ui/tooltip'
import { storyboardTiming } from '../model/dialogue'
import { shotPreviewText } from './botFormat'

export function Manuscript({ text, projectId, script, deliverable, onSeekTime }: {
  text: string; projectId: string; script: boolean; deliverable?: string; onSeekTime?: (seconds: number) => void
}) {
  const [open, expand] = useState(false)
  const [long, setLong] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const shots = useMemo(() => script ? scriptShots(text) : null, [script, text])
  const timing = useMemo(() => shots && storyboardTiming(shots), [shots])
  const [index, select] = useState(0)
  const [playing, play] = useState(false)
  const elapsed = useRef(0)
  const meter = useRef<HTMLSpanElement>(null)
  const slides = useSlidingIndicator({ activeKey: index, deps: [shots?.length, open] })
  const current = shots?.[index] ?? shots?.[0]
  const seek = (i: number) => {
    select(i)
    elapsed.current = timing?.spans[i]?.start ?? 0
    if (meter.current) meter.current.style.transform = 'scaleX(0)'
  }
  useEffect(() => {
    if (!playing || !timing) return
    const start = performance.now() - elapsed.current * 1000
    let frame = 0
    const advance = () => {
      elapsed.current = (performance.now() - start) / 1000
      const i = timing.spans.findIndex(s => s.end > elapsed.current)
      if (i === -1) {
        elapsed.current = 0
        play(false)
        return
      }
      select(i)
      const span = timing.spans[i]
      if (meter.current) meter.current.style.transform = 'scaleX(' + (elapsed.current - span.start) / (span.end - span.start) + ')'
      frame = requestAnimationFrame(advance)
    }
    frame = requestAnimationFrame(advance)
    return () => cancelAnimationFrame(frame)
  }, [playing, timing])
  useLayoutEffect(() => {
    const box = ref.current
    if (!box) return
    const observer = new ResizeObserver(() => setLong(box.scrollHeight > 280))
    observer.observe(box)
    return () => observer.disconnect()
  }, [text])
  const full = <MarkdownText projectId={projectId} text={text} onSeekTime={onSeekTime} />
  if (!shots && text.length <= 140 && text.split('\n').length <= 3) return full
  return <section className="agent-paper" aria-label="交付稿件">
    <header>
      <UiIcon icon={shots ? SemIcons.creation : SemIcons.fileText} size="sm" />
      <strong>{shots ? '分镜脚本' : deliverable || '稿件'}</strong>
      {shots && <small>{shots.length} 镜{timing && ' · ' + formatDuration(timing.total)}</small>}
      {timing && !open && <HintTooltip label="按稿件时长依次显示画面描述和口播">
        <Button variant="ghost" size="xs" onClick={() => play(!playing)}>
          <UiIcon icon={playing ? SemIcons.pause : SemIcons.play} size="xs" />{playing ? '暂停预演' : '按时长预演'}
        </Button>
      </HintTooltip>}
      {shots && <Button size="xs" variant="ghost" aria-expanded={open} onClick={() => { play(false); expand(!open) }}>
        {open ? '返回分镜' : '查看原文'}<UiIcon icon={open ? SemIcons.layers : SemIcons.fileText} size="xs" />
      </Button>}
    </header>
    {shots && current ? open ? full : <>
      <div className="agent-frames fm-slide fm-slide-track" role="group" aria-label="选择镜头" ref={slides}>
        <span className="fm-slide-thumb" aria-hidden="true" />
        {shots.map((shot, i) => <Button key={i} variant="ghost" size="sm" aria-label={'第 ' + (i + 1) + ' 镜'}
          aria-pressed={index === i} onClick={() => { play(false); seek(i) }}>
          <b>{shotPreviewText(shot.number)}</b><span>{shotPreviewText(shot.duration)}</span>
          {playing && i === index && <span ref={meter} className="agent-frame-meter" aria-hidden="true" />}
        </Button>)}
      </div>
      <div className="agent-frame" aria-live="polite" key={index}>
        <small>画面</small><p>{shotPreviewText(current.scene)}</p>
        <small>口播</small><p>{shotPreviewText(current.voice)}</p>
      </div>
    </> : <>
      <div className="agent-paper-text" data-clipped={long && !open || undefined}>
        <div ref={ref} inert={long && !open}>{full}</div>
      </div>
      {long && <Button size="xs" variant="ghost" aria-expanded={open} onClick={() => expand(!open)}>
        {open ? '收起全文' : '展开全文'}<UiIcon icon={open ? SemIcons.chevronUp : SemIcons.chevronDown} size="xs" />
      </Button>}
    </>}
  </section>
}
