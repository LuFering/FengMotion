import { useEffect, useMemo, useState } from 'react'
import { Popover as PopoverPrimitive } from 'radix-ui'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { HintTooltip } from '@/shared/ui/tooltip'
import { CATEGORY_ICON, clipLabel, clipTime } from './timelineDisplay'
import { categoryOf, clipsAtPlayhead, elementOf, type SpanElement } from '../../model/timelineGroups'
import type { SequenceTrack } from '../../model/sequenceManifest'
import type { LivePreview } from '../../hooks/stage/useLivePreview'
import { shortSrc } from '../../model/liveEdit'

export interface FrameView {
  time: number
  duration: number
  tracks: SequenceTrack[]
  inspect: LivePreview['inspectFrame']
}
interface Props {
  span?: { start: number; end: number }
  elements?: SpanElement[]
  fps: number | undefined
  frame?: FrameView
  onPick: (element: SpanElement, at?: number) => void
}

// 只有场景本身代表可见素材时才参与遮挡，普通分幕只提供时间范围。
const visual = (e: SpanElement) => e.category !== 'audio' &&
  (e.category !== 'scene' || e.clip.kind === 'image' || e.clip.kind === 'video')

/** 只在弹层挂载时请求当前帧的实际遮挡关系。区间里的其他元素和音频不推断视觉位置。 */
function ElementList({ span, elements, frame, fps, onPick }: Props) {
  const [depths, setDepths] = useState<Record<string, number>>({})
  const current = useMemo(() => {
    const byKey = new Map<string, SpanElement>()
    if (frame && (!span || frame.time >= span.start && frame.time < span.end)) {
      for (const { track, clip } of clipsAtPlayhead(frame.tracks, frame.time, frame.duration)) {
        const category = categoryOf(track)
        const key = category + ':' + elementOf(track, clip)
        byKey.set(key, { key, track, clip, category, name: clip.name, src: clip.src, text: clip.text,
          start: clip.start, end: clip.start + clip.duration })
      }
    }
    return byKey
  }, [frame, span])
  const sources = useMemo(() => Array.from(current.values()).flatMap(e =>
    e.src && visual(e) ? [e.src] : []), [current])
  const inspect = frame?.inspect
  useEffect(() => inspect?.(sources, setDepths), [inspect, sources])
  const items = elements ?? [...current.values()]
  const depth = (e: SpanElement) => e.src && current.has(e.key) && visual(e)
    ? depths[e.src] : undefined
  const ranked = items.some(e => depth(e))
  const sorted = ranked ? [...items].sort((a, b) => (depth(a) ?? Infinity) - (depth(b) ?? Infinity)) : items
  return <>
    <div className="wb-tl-span-pop-head">
      <span>{span ? clipTime(span.start, fps) + ' – ' + clipTime(span.end, fps) : '当前帧 · ' + clipTime(frame!.time, fps)}</span>
      <em>{ranked ? '前 → 后 · 同号并列' : items.length + ' 个元素'}</em>
    </div>
    <ul className="wb-tl-span-list" aria-label={span ? '选区元素' : '当前帧元素'}>
      {items.length === 0 && <li className="wb-tl-span-none">未识别到元素</li>}
      {sorted.map(e => {
        const { lead, sub } = clipLabel(e)
        return (
          <li key={e.key}>
            <Button type="button" variant="ghost" size="xs" data-cat={e.category} data-depth={depth(e)}
              onClick={() => onPick(current.get(e.key) ?? e, current.has(e.key) ? frame?.time : undefined)}>
              {depth(e) ? <span className="num">{depth(e)}</span> : <UiIcon icon={CATEGORY_ICON[e.category]} size="xs" />}
              <span className="wb-tl-span-name">{lead}{sub ? <small>{sub}</small> : null}</span>
              <span className="wb-tl-span-at">{e.src ? shortSrc(e.src) : clipTime(e.start, fps)}</span>
            </Button>
          </li>
        )
      })}
    </ul>
  </>
}

export function SpanElements(props: Props) {
  const { span, elements, frame } = props
  const [open, setOpen] = useState(false)
  const host = typeof document !== 'undefined' ? document.getElementById('pane-flow') : null
  const label = span ? '选区里有 ' + elements?.length + ' 个元素' : '当前帧元素'
  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
      <HintTooltip label={label} side="top">
        <PopoverPrimitive.Trigger asChild>
          <Button type="button" variant="ghost" size="xs" className={span ? 'wb-tl-action-btn wb-tl-span-count' : 'wb-tl-icon'} aria-label={label}>
            <UiIcon icon={span ? SemIcons.layers : SemIcons.scan} size={span ? 'xs' : 'sm'} />
            {span && <span className="num">{elements?.length}</span>}
          </Button>
        </PopoverPrimitive.Trigger>
      </HintTooltip>
      <PopoverPrimitive.Portal container={host ?? undefined}>
        <PopoverPrimitive.Content className="wb-tl-span-pop" side={span ? 'bottom' : 'top'} align="center" sideOffset={8} collisionPadding={12}>
          <ElementList key={frame?.time} {...props} onPick={(element, at) => { props.onPick(element, at); setOpen(false) }} />
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  )
}
