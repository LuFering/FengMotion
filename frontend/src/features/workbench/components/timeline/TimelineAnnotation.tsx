import { useLayoutEffect, useState, type ReactNode, type RefObject } from 'react'
import { HintTooltip } from '@/shared/ui/tooltip'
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
  add: (target: TimelineTarget, text: string, append?: boolean, sendNow?: boolean) => boolean | Promise<boolean>
  locator: ReactNode
  elements?: ReactNode
  looping: boolean
  toggleLoop: () => void
  referenceReason?: string
  focus: () => void
  seek: (edge: 'start' | 'end') => void
  dismiss: () => void
  cancel: () => void
  disabled: boolean
}

type Position = { anchor: PlacementRect; stage: PlacementRect; x: number; y: number; below: boolean }

/** 只测量实际渲染的片段。滚出视口时保留尚未确认的文字，滚回原位继续编辑。 */
export function TimelineAnnotation({ root, viewStart, viewEnd, target, hasTarget, canAppend, add, focus, seek, dismiss,
  cancel, disabled, locator, elements, looping, toggleLoop, referenceReason }: Props) {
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
      const top = header && item && !header.contains(item) && getComputedStyle(header).position === 'sticky'
        ? Math.max(view.top, header.getBoundingClientRect().bottom) : view.top
      const anchor = item && visibleTimelineAnchor(item.getBoundingClientRect(), {
        top, bottom: view.bottom, left: view.left, right: view.right,
      })
      // 离开可见范围时退到时间线上沿，保留批注草稿和聚焦入口。
      const bounds = host.getBoundingClientRect()
      const visible = anchor ?? { left: view.left, right: view.right, top: view.top, bottom: view.top }
      const center = (visible.left + visible.right) / 2 - bounds.left
      const margin = Math.min(bounds.width / 2, 232)
      // 标尺和帧号在片带正上方。优先将片带操作放在其下，其余轨道靠选中行上方。
      const below = Boolean(item && header?.contains(item) && bounds.bottom - visible.bottom >= 42)
      const next = {
        below,
        anchor: visible,
        stage: { left: view.left, right: view.right, top: 0, bottom: visible.bottom },
        x: Math.max(margin, Math.min(bounds.width - margin, center)),
        y: below ? visible.bottom - bounds.top + 3 : visible.top - bounds.top - 3,
      }
      setPosition(old => {
        if (old && old.below === next.below && old.x === next.x && old.y === next.y &&
            old.anchor.top === next.anchor.top && old.anchor.bottom === next.anchor.bottom &&
            old.anchor.left === next.anchor.left && old.anchor.right === next.anchor.right &&
            old.stage.left === next.stage.left && old.stage.right === next.stage.right) return old
        return next
      })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(scroller)
    if (header) observer.observe(header)
    const rows = scroller.querySelector('.wb-tl-rows')
    if (rows) observer.observe(rows)
    const changes = new MutationObserver(events => {
      if (events.some(event => event.target instanceof Element && !event.target.classList.contains('wb-tl-playhead-flag'))) measure()
    })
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
  const { anchor, stage, x, y, below } = position
  const aiLabel = clip?.kind === 'audio' ? 'AI 修改音频' : 'AI 修改此段'
  return <AnnotationEditor anchor={anchor} stage={stage} timeline label={label}
    time={formatSelectionRange(span.start, span.end)} disabled={disabled} hasTarget={hasTarget} canAppend={canAppend}
    expanded={writing} collapse={collapse} close={dismiss}
    add={(text, _current, append, sendNow) => add(target, text, append, sendNow)}
    tools={<span className="wb-annotation-label"><UiIcon icon={clip ? SemIcons.layers : SemIcons.clock} size="xs" />
      <span className="truncate">{label}</span></span>}
    compact={!writing && <div className="wb-tl-selection" role="toolbar" aria-label={label + ' 的时间线操作'}
      data-below={below || undefined} style={{ left: x, top: y }}>
      <span className="wb-tl-focus-name" title={label}>{clip ? clip.name : '选区'}</span>
      {locator}
      {elements}
      <div className="wb-timeline-actions">
        {referenceReason ? (
          <HintTooltip label={referenceReason} side="top"><span className="wb-tl-ref-tag" tabIndex={0}>参考</span></HintTooltip>
        ) : (
          <Button type="button" size="xs" variant="ghost" className="lve-btn" disabled={disabled} onClick={() => setWriting(true)}>
            <UiIcon icon={SemIcons.aiSpark} size="xs" />{aiLabel}
          </Button>
        )}
        <HintTooltip label={looping ? '停止循环' : '循环选区'} side="top">
          <Button type="button" size="icon-xs" variant="ghost" className="wb-tl-icon" onClick={toggleLoop}
            aria-label={looping ? '停止循环' : '循环选区'} aria-pressed={looping}>
            <UiIcon icon={SemIcons.repeat} size="xs" />
          </Button>
        </HintTooltip>
        <HintTooltip label={clip ? '聚焦片段' : '聚焦选区'} side="top">
          <Button type="button" size="icon-xs" variant="ghost" className="wb-tl-icon" onClick={focus}
            aria-label={clip ? '聚焦片段' : '聚焦选区'}>
            <UiIcon icon={SemIcons.scan} size="xs" />
          </Button>
        </HintTooltip>
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button type="button" size="icon-xs" variant="ghost" className="wb-tl-icon" aria-label="更多选区操作">
              <UiIcon icon={SemIcons.more} size="xs" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="end" className="z-[70]">
            <DropdownMenuItem onSelect={() => seek('start')}>跳到起点</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => seek('end')}>跳到末帧</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <HintTooltip label="取消选择" kbd="Esc" side="top">
          <Button type="button" size="icon-xs" variant="ghost" className="wb-tl-icon" onClick={cancel} aria-label="取消选择">
            <UiIcon icon={SemIcons.close} size="xs" />
          </Button>
        </HintTooltip>
      </div>
    </div>}
  />
}
