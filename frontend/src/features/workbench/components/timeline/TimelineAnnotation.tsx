import { useLayoutEffect, useState, type RefObject } from 'react'
import { Button } from '@/shared/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/shared/ui/dropdown-menu'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { formatSelectionRange } from '@/shared/lib/time'
import { visibleTimelineAnchor } from '../../model/timelineAnnotationAnchor'
import type { PlacementRect } from '../../model/annotationPlacement'
import type { TimeSpan } from '../../model/timeRange'
import type { SequenceEntry, SequenceTrack } from '../../model/sequenceManifest'
import { clipTargetLabel } from '../../services/workbenchTargetEvaluator'
import { AnnotationEditor } from '../stage/AnnotationBar'

export type TimelineTarget = { span: TimeSpan } & (
  | { clip: SequenceEntry; track: SequenceTrack }
  | { clip?: never; track?: never }
)

interface Props {
  viewStart: number
  viewEnd: number
  root: RefObject<HTMLElement | null>
  target: TimelineTarget
  hasTarget: boolean
  canAppend?: boolean
  add: (target: TimelineTarget, text: string, append?: boolean) => boolean
  focus: () => void
  seek: (edge: 'start' | 'end') => void
  dismiss: () => void
  cancel: () => void
  disabled: boolean
}

type Position = { anchor: PlacementRect; stage: PlacementRect }

/** 只测量实际渲染的片段。滚出视口时保留尚未确认的文字，滚回原位继续编辑。 */
export function TimelineAnnotation({ root, viewStart, viewEnd, target, hasTarget, canAppend, add, focus, seek, dismiss, cancel, disabled }: Props) {
  const [writing, setWriting] = useState(false)
  const [position, setPosition] = useState<Position | null>(null)
  const { clip, track, span } = target
  const label = clip && track ? clipTargetLabel(track.name, clip.name) : '时间选区'
  const selector = clip ? '.wb-tl-clip[data-picked], .wb-tl-film-seg[data-picked]' : '.wb-tl-range'
  useLayoutEffect(() => {
    const host = root.current
    const scroller = host?.querySelector('.wb-tl-scroller')
    if (!host || !scroller) return
    const header = scroller.querySelector('.wb-tl-sticky-head')
    const measure = () => {
      const item = scroller.querySelector(selector)
      const view = scroller.getBoundingClientRect()
      const top = header && item && !header.contains(item)
        ? Math.max(view.top, header.getBoundingClientRect().bottom) : view.top
      const anchor = item && visibleTimelineAnchor(item.getBoundingClientRect(), {
        top, bottom: view.bottom, left: view.left, right: view.right,
      })
      // 操作留在工具行。展开的批注跟随可见片段，滚出视野后仍可在工具行旁继续写。
      const visible = anchor ?? host.querySelector('.wb-tl-selection')?.getBoundingClientRect()
      if (!visible) return
      const next = { anchor: visible, stage: { left: view.left, right: view.right, top: 0, bottom: visible.bottom } }
      setPosition(old => {
        if (old && old.anchor.top === next.anchor.top && old.anchor.bottom === next.anchor.bottom &&
            old.anchor.left === next.anchor.left && old.anchor.right === next.anchor.right &&
            old.stage.left === next.stage.left && old.stage.right === next.stage.right) return old
        return next
      })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(scroller)
    // 调整轨头时，滚动容器不变，但片段和选区的锚点会随轨道槽移动。
    const lane = scroller.querySelector('.wb-tl-track')
    if (lane) observer.observe(lane)
    if (header) observer.observe(header)
    const rows = scroller.querySelector('.wb-tl-rows')
    if (rows) observer.observe(rows)
    const changes = new MutationObserver(measure)
    changes.observe(scroller, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-picked', 'data-collapsed'] })
    scroller.addEventListener('scroll', measure)
    window.addEventListener('resize', measure)
    return () => {
      observer.disconnect()
      changes.disconnect()
      scroller.removeEventListener('scroll', measure)
      window.removeEventListener('resize', measure)
    }
  }, [root, selector, viewStart, viewEnd])

  if (!position) return null
  const collapse = () => {
    setWriting(false)
    root.current?.focus({ preventScroll: true })
  }
  return <AnnotationEditor {...position} timeline label={label}
    time={formatSelectionRange(span.start, span.end)} disabled={disabled} hasTarget={hasTarget} canAppend={canAppend}
    expanded={writing} collapse={collapse} close={dismiss} add={(text, _current, append) => add(target, text, append)}
    tools={<span className="wb-annotation-label"><UiIcon icon={clip ? SemIcons.layers : SemIcons.clock} size="xs" />
      <span className="truncate">{label}</span></span>}
    compact={!writing && <div className="wb-timeline-actions" role="toolbar" aria-label={label + ' 的时间线操作'}>
      <Button type="button" size="xs" variant="ghost" className="lve-btn" aria-label="AI 修改" title="AI 修改" disabled={disabled} onClick={() => setWriting(true)}>
        <UiIcon icon={SemIcons.aiSpark} size="xs" /><span>AI 修改</span>
      </Button>
      <i className="lve-sep" aria-hidden="true" />
      <Button type="button" size="xs" variant="ghost" className="lve-btn" onClick={focus} aria-label={clip ? '聚焦片段' : '聚焦选区'}>
        <UiIcon icon={SemIcons.scan} size="xs" /><span>聚焦</span>
      </Button>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button type="button" size="icon-xs" variant="ghost" className="lve-btn" aria-label="更多选区操作">
            <UiIcon icon={SemIcons.more} size="xs" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="end" className="z-[70]">
          <DropdownMenuItem onSelect={() => seek('start')}>跳到起点</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => seek('end')}>跳到末帧</DropdownMenuItem>
          <DropdownMenuItem onSelect={cancel}>取消选择</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>}
  />
}
