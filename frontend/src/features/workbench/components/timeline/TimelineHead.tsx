import type * as React from 'react'
import { useSyncExternalStore } from 'react'
import { HintTooltip } from '@/shared/ui/tooltip'
import { Popover as PopoverPrimitive } from 'radix-ui'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { sliderToZoom, zoomToSlider } from './timelineDisplay'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import type { PlaybackClock } from '../../model/playbackClock'
import type { WorkbenchTimelineProps } from '../WorkbenchTimeline'

export interface TimelinePlayback { playing: boolean; toggle: () => void; muted?: boolean; toggleMuted?: () => void }

export interface TimelineHeadProps {
  layerSwitch: React.ReactNode
  densityAction?: React.ReactNode
  transport?: (tools: { start: React.ReactNode; end: React.ReactNode }) => React.ReactNode
  currentTime: number
  clock?: PlaybackClock
  limit: number
  markBoundary: (edge: 'start' | 'end') => void
  maxZoom: number
  opsDisabledReason: string | undefined
  setStart: React.Dispatch<React.SetStateAction<number>>
  setZoom: React.Dispatch<React.SetStateAction<number>>
  setZoomTo: (value: number) => void
  zoom: number
  search: { query: string; setQuery: (q: string) => void; count: number; index: number; step: (direction: -1 | 1) => void }
  searchInput: React.RefObject<HTMLInputElement | null>
  trackCount: number
  trackStatus?: string
  tracksVerified: boolean
  unavailable: boolean
  multitrackSplit?: WorkbenchTimelineProps['multitrackSplit']
  note?: string
  viewWindow?: string
  changes: { count: number; next: () => void; clear: () => void } | null
}

const noClock = () => () => {}

/** 仅在工具弹层展开时订阅是否能设置入出点。 */
function RangeMarkers({ clock, currentTime, limit, unavailable, markBoundary }: TimelineHeadProps) {
  const atStart = useSyncExternalStore(clock?.subscribe ?? noClock, () => (clock?.getTime() ?? currentTime) <= 0, () => currentTime <= 0)
  const atEnd = useSyncExternalStore(clock?.subscribe ?? noClock, () => (clock?.getTime() ?? currentTime) >= limit, () => currentTime >= limit)
  return <div className="wb-tl-range-markers" role="group" aria-label="设置选区范围">
    {(['start', 'end'] as const).map(edge => {
      const start = edge === 'start'
      const label = start ? '起点' : '终点'
      return <PopoverPrimitive.Close asChild key={edge}>
        <Button type="button" variant="ghost" size="xs" className="wb-tl-icon" aria-label={'设为选区' + label}
          disabled={unavailable || (start ? atEnd : atStart)} onClick={() => markBoundary(edge)}>
          <span className="wb-tl-io-key">{start ? 'I' : 'O'}</span>{label}
        </Button>
      </PopoverPrimitive.Close>
    })}
  </div>
}

export function TimelineHead(props: TimelineHeadProps) {
  const { layerSwitch, densityAction, transport, maxZoom, opsDisabledReason, setStart, setZoom, setZoomTo,
    tracksVerified, unavailable, zoom, search, searchInput, trackCount, note, viewWindow, trackStatus, multitrackSplit, changes } = props
  const sliderValue = zoomToSlider(zoom, maxZoom)
  const zoomLabel = zoom > 1.02 ? `${zoom >= 10 ? Math.round(zoom) : zoom.toFixed(1)}×` : '1×'
  const start = <>
    {layerSwitch}
    {trackCount > 0 && <div className="wb-tl-search">
      <HintTooltip label="搜索片段" kbd="/" side="top">
        <Button type="button" variant="ghost" size="icon-xs" className="wb-tl-icon" aria-label="搜索片段"
          aria-keyshortcuts="/" disabled={unavailable} data-active={!!search.query || undefined}
          onClick={() => searchInput.current?.focus()}>
          <UiIcon icon={SemIcons.search} size="sm" />
        </Button>
      </HintTooltip>
      <div className="wb-tl-search-box">
        <Input ref={searchInput} type="search" value={search.query} disabled={unavailable}
          placeholder="搜索片段" aria-label="在轨道上找元素"
          onChange={(e) => search.setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'Enter') { e.preventDefault(); search.step(e.shiftKey ? -1 : 1) }
            if (e.key === 'Escape') {
              e.preventDefault()
              e.stopPropagation()
              search.setQuery('')
              e.currentTarget.blur()
            }
          }} />
        {search.query && <span className="wb-tl-search-count" aria-live="polite">{search.count ? `${search.index + 1}/${search.count}` : '0'}</span>}
      </div>
    </div>}
    {trackCount > 0 && !tracksVerified && (
      <HintTooltip side="top" label={trackStatus || '这些轨道尚未确认与当前版本对应，可浏览和定位。'}>
        <span className="wb-tl-ref-flag" tabIndex={0} role="status" aria-label="轨道尚未确认与当前版本对应">
          <span className="wb-tl-ref-dot" aria-hidden="true" />
          <small className="wb-tl-note">轨道未核对</small>
        </span>
      </HintTooltip>
    )}
    {note && <small className="wb-tl-note wb-tl-head-note" role="status">{note}</small>}
  </>

  const paneFlow = typeof document !== 'undefined' ? document.getElementById('pane-flow') : null
  const end = <>
    <div className="wb-tl-zoom" role="group" aria-label="缩放">
      <HintTooltip label={unavailable ? opsDisabledReason : '缩小时间线'} kbd="-" side="top">
        <Button type="button" size="icon-xs" variant="ghost" className="wb-tl-icon" aria-label="缩小时间线"
          disabled={unavailable || zoom <= 1.001} onClick={() => setZoomTo(zoom / 1.5)}>
          <UiIcon icon={SemIcons.minus} size="sm" />
        </Button>
      </HintTooltip>
      <input type="range" className="wb-tl-zoom-slider" aria-label="缩放比例" aria-valuetext={zoomLabel}
        min={0} max={1} step={0.005} value={sliderValue}
        style={{ '--zoom-pct': `${sliderValue * 100}%` } as React.CSSProperties}
        disabled={unavailable || maxZoom <= 1} onChange={(e) => setZoomTo(sliderToZoom(Number(e.target.value), maxZoom))} />
      <HintTooltip label={unavailable ? opsDisabledReason : '放大时间线'} kbd="+" side="top">
        <Button type="button" size="icon-xs" variant="ghost" className="wb-tl-icon" aria-label="放大时间线"
          disabled={unavailable || zoom >= maxZoom - 0.001} onClick={() => setZoomTo(zoom * 1.5)}>
          <UiIcon icon={SemIcons.plus} size="sm" />
        </Button>
      </HintTooltip>
      <HintTooltip label="适应整片" meta={viewWindow} kbd="0" side="top">
        <Button type="button" variant="ghost" size="xs" className="wb-tl-icon wb-tl-fit" data-zoomed={zoom > 1.001 || undefined}
          aria-label="适应整片" disabled={unavailable || zoom <= 1.001} onClick={() => { setStart(0); setZoom(1) }}>
          {zoomLabel}
        </Button>
      </HintTooltip>
    </div>
    <PopoverPrimitive.Root>
      <HintTooltip label="时间线工具与轨道高度" side="top">
        <PopoverPrimitive.Trigger asChild>
          <Button type="button" size="icon-xs" variant="ghost" className="wb-tl-icon wb-tl-more" aria-label="更多时间线工具">
            <UiIcon icon={SemIcons.sliders} size="md" />
            {changes && <i className="wb-tl-change-dot" />}
          </Button>
        </PopoverPrimitive.Trigger>
      </HintTooltip>
      <PopoverPrimitive.Portal container={paneFlow ?? undefined}>
        <PopoverPrimitive.Content className="wb-tl-more-pop" side="top" align="end" sideOffset={8} collisionPadding={12}
          aria-label="时间线工具" onKeyDown={event => event.stopPropagation()}>
          {densityAction && <div className="wb-tl-more-row">
            <span className="wb-tl-more-label">轨道高度</span>
            {densityAction}
          </div>}
          <div className="wb-tl-more-row">
            <span className="wb-tl-more-label">选区起止</span>
            <RangeMarkers {...props} />
          </div>
          {changes && <div className="wb-tl-more-row">
            <span className="wb-tl-more-label">改过 {changes.count} 处</span>
            <PopoverPrimitive.Close asChild>
              <Button type="button" variant="ghost" size="xs" onClick={changes.next}>下一处</Button>
            </PopoverPrimitive.Close>
            <Button type="button" variant="ghost" size="xs" onClick={changes.clear}>清除标记</Button>
          </div>}
          {multitrackSplit && <div className="wb-tl-more-row" title={multitrackSplit.reason}>
            <span className="wb-tl-more-label">无独立轨道</span>
            <PopoverPrimitive.Close asChild>
              <Button type="button" variant="ghost" size="xs" className="wb-tl-action-btn"
                disabled={!multitrackSplit.allowed} onClick={multitrackSplit.onTrigger}>拆为多轨</Button>
            </PopoverPrimitive.Close>
          </div>}
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  </>

  return <div className="wb-tl-head" data-zoomed={zoom > 1.001 || undefined}>
    {transport ? transport({ start, end }) : <>{start}{end}</>}
  </div>
}
