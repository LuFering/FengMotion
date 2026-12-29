import type * as React from 'react'
import { Tooltip, TooltipTrigger, TooltipContent } from '@/shared/ui/tooltip'
import { Popover as PopoverPrimitive } from 'radix-ui'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import type { SequenceEntry, SequenceTrack } from '@/features/workbench/model/sequenceManifest'
import type { SpanElement } from '@/features/workbench/model/timelineGroups'
import { formatMediaTime, formatSelectionRange } from '@/shared/lib/time'
import { SpanElements } from '@/features/workbench/components/timeline/SpanElements'
import { sliderToZoom, zoomToSlider } from '@/features/workbench/components/timeline/timelineDisplay'
import { Button } from '@/shared/ui/button'
import type { WorkbenchTimelineProps, WorkbenchTimelineSpan } from '@/features/workbench/components/WorkbenchTimeline'
import type { CapabilityResult } from '@/features/workbench/services/workbenchCapabilityEvaluator'

/** 播放与静音状态由监看器持有。 */
export interface TimelinePlayback { playing: boolean; toggle: () => void; muted?: boolean; toggleMuted?: () => void }

export interface TimelineHeadProps extends TimelineFocusDockProps {
  layerSwitch: React.ReactNode
  densityAction?: React.ReactNode
  transport?: React.ReactNode
  currentTime: number
  limit: number
  markBoundary: (edge: 'start' | 'end') => void
  maxZoom: number
  opsDisabledReason: string | undefined
  setStart: React.Dispatch<React.SetStateAction<number>>
  setZoom: React.Dispatch<React.SetStateAction<number>>
  setZoomTo: (value: number, anchor?: { time: number; ratio: number }) => void
  stepFrame: (direction: -1 | 1) => void
  zoom: number
  /** 在轨道上找元素 */
  search: { query: string; setQuery: (q: string) => void; count: number; index: number; step: (direction: -1 | 1) => void }
  /** 搜索框（按 / 聚焦） */
  searchInput: React.RefObject<HTMLInputElement | null>
  /** 跳到前一个 / 后一个切点（元素出现或消失的地方）；没有就是 null */
  cut: { prev: number | null; next: number | null; go: (direction: -1 | 1) => void }
  trackCount: number
  trackStatus?: string
  multitrackSplit?: WorkbenchTimelineProps['multitrackSplit']
  note?: string
  /** 可见时间窗读数（0:00.0–0:10.0） */
  viewWindow?: string
}

export interface TimelineFocusDockProps {
  focusAction?: React.ReactNode
  looping: boolean
  onClear: () => void
  onToggleLoop: () => void
  picked: SequenceEntry | null
  pickedTrack: SequenceTrack | undefined
  clearPick: () => void
  span: WorkbenchTimelineSpan | null
  trackClipCapability: CapabilityResult | undefined
  tracksVerified: boolean
  unavailable: boolean
  frameFps: number | undefined
  spanElements: SpanElement[]
  onSpanPick: (element: SpanElement) => void
  changes: { count: number; next: () => void; clear: () => void } | null
}

function TimelineFocusDock({
  focusAction, looping, onClear, onToggleLoop, picked, pickedTrack,
  clearPick, span, trackClipCapability, tracksVerified, unavailable, frameFps,
  spanElements, onSpanPick, changes,
}: TimelineFocusDockProps) {
  const hasContext = Boolean(picked || span || (changes && changes.count > 0) || focusAction)
  if (!hasContext) return null
  return (
    <div className="wb-tl-selection">
      {picked ? (
        <div className="wb-tl-focus-pill" role="status">
          <span className="wb-tl-focus-label">已选</span>
          <span className="wb-tl-focus-name" title={pickedTrack && pickedTrack.name !== picked.name ? `${pickedTrack.name} · ${picked.name}` : picked.name}>{picked.name}</span>
          <span className="wb-tl-focus-range" title={`${formatMediaTime(picked.start)}–${formatMediaTime(picked.start + picked.duration)}`}>{formatSelectionRange(picked.start, picked.start + picked.duration)}</span>
          {(!tracksVerified || trackClipCapability?.allowed === false) && (
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="wb-tl-ref-tag" tabIndex={0}>参考</span>
              </TooltipTrigger>
              <TooltipContent>
                {trackClipCapability && !trackClipCapability.allowed
                  ? trackClipCapability.reason
                  : '当前轨道尚未确认与当前版本对应，仅支持时间与内容定位'}
              </TooltipContent>
            </Tooltip>
          )}
          {focusAction}
          <button type="button" className="wb-tl-icon sm" aria-label="取消选择" onClick={clearPick}>
            <UiIcon icon={SemIcons.close} size="sm" />
          </button>
        </div>
      ) : span ? (
        <div className="wb-tl-focus-pill" role="status" data-signal="range">
          <span className="wb-tl-focus-label">选区</span>
          <span className="wb-tl-focus-range" title={`${formatMediaTime(span.start)}–${formatMediaTime(span.end)}`}>{formatSelectionRange(span.start, span.end)}</span>
          {spanElements.length > 0 && <SpanElements span={span} elements={spanElements} fps={frameFps} onPick={onSpanPick} />}
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className="wb-tl-icon sm"
                data-active={looping || undefined}
                aria-pressed={looping}
                aria-label={looping ? '停止循环' : '循环选区'}
                disabled={unavailable}
                onClick={onToggleLoop}
              >
                <UiIcon icon={SemIcons.repeat} size="sm" />
              </button>
            </TooltipTrigger>
            <TooltipContent>{looping ? '停止循环播放' : '循环播放选区'}</TooltipContent>
          </Tooltip>
          {focusAction}
          <Tooltip>
            <TooltipTrigger asChild>
              <button type="button" className="wb-tl-icon sm wb-tl-focus-clear" aria-label="清除选区" onClick={onClear}>
                <UiIcon icon={SemIcons.close} size="sm" />
              </button>
            </TooltipTrigger>
            <TooltipContent>清除选区 <kbd>Esc</kbd></TooltipContent>
          </Tooltip>
        </div>
      ) : changes && changes.count > 0 ? (
        <div className="wb-tl-focus-pill" role="status" data-tone="changes">
          <span className="wb-tl-change-dot" aria-hidden="true" />
          <span className="wb-tl-focus-name">改过 {changes.count} 处</span>
          <button type="button" className="wb-tl-action-btn" onClick={changes.next}>下一处</button>
          <Tooltip>
            <TooltipTrigger asChild>
              <button type="button" className="wb-tl-icon sm" aria-label="清除改动标记" onClick={changes.clear}>
                <UiIcon icon={SemIcons.close} size="sm" />
              </button>
            </TooltipTrigger>
            <TooltipContent>清除改动标记</TooltipContent>
          </Tooltip>
        </div>
      ) : (
        <div className="wb-tl-focus-pill">{focusAction}</div>
      )}
    </div>
  )
}

export function TimelineHead(props: TimelineHeadProps) {
  const { layerSwitch, densityAction, transport, currentTime, frameFps, limit, markBoundary, maxZoom,
    opsDisabledReason, setStart, setZoom, setZoomTo, stepFrame, tracksVerified, unavailable,
    zoom, search, searchInput, cut, trackCount, note, viewWindow, trackStatus, multitrackSplit } = props
  const frameStep = (
    <div className="wb-tl-frame-step" role="group" aria-label="逐帧定位">
      <Tooltip>
        <TooltipTrigger asChild>
          <button type="button" className="wb-tl-icon" aria-label="上一帧" disabled={unavailable || !frameFps || currentTime <= 0} onClick={() => stepFrame(-1)}>
            <UiIcon icon={SemIcons.chevronLeft} size="md" />
          </button>
        </TooltipTrigger>
        <TooltipContent>{unavailable ? opsDisabledReason : frameFps ? '上一帧' : '帧率未知'}</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <button type="button" className="wb-tl-icon" aria-label="下一帧" disabled={unavailable || !frameFps || currentTime >= limit} onClick={() => stepFrame(1)}>
            <UiIcon icon={SemIcons.chevronRight} size="md" />
          </button>
        </TooltipTrigger>
        <TooltipContent>{unavailable ? opsDisabledReason : frameFps ? '下一帧' : '帧率未知'}</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <button type="button" className="wb-tl-icon" aria-label="上一个切点" disabled={unavailable || cut.prev === null} onClick={() => cut.go(-1)}>
            <UiIcon icon={SemIcons.skipBack} size="sm" />
          </button>
        </TooltipTrigger>
        <TooltipContent>{unavailable ? opsDisabledReason : <>上一个切点 <kbd>[</kbd></>}</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <button type="button" className="wb-tl-icon" aria-label="下一个切点" disabled={unavailable || cut.next === null} onClick={() => cut.go(1)}>
            <UiIcon icon={SemIcons.skipForward} size="sm" />
          </button>
        </TooltipTrigger>
        <TooltipContent>{unavailable ? opsDisabledReason : <>下一个切点 <kbd>]</kbd></>}</TooltipContent>
      </Tooltip>
    </div>
  )

  const rangeMarkers = (
    <div className="wb-tl-range-markers" role="group" aria-label="设置选区范围">
      <Tooltip>
        <TooltipTrigger asChild>
          <button type="button" className="wb-tl-icon" aria-label="设为选区起点" disabled={unavailable || currentTime >= limit} onClick={() => markBoundary('start')}>
            <span className="wb-tl-io-key">I</span><span className="wb-tl-io-word">起点</span>
          </button>
        </TooltipTrigger>
        <TooltipContent>{unavailable ? opsDisabledReason : <>设为选区起点 <kbd>I</kbd></>}</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <button type="button" className="wb-tl-icon" aria-label="设为选区终点" disabled={unavailable || currentTime <= 0} onClick={() => markBoundary('end')}>
            <span className="wb-tl-io-key">O</span><span className="wb-tl-io-word">终点</span>
          </button>
        </TooltipTrigger>
        <TooltipContent>{unavailable ? opsDisabledReason : <>设为选区终点 <kbd>O</kbd></>}</TooltipContent>
      </Tooltip>
    </div>
  )

  const sliderValue = zoomToSlider(zoom, maxZoom)
  const zoomLabel = zoom > 1.02 ? `${zoom >= 10 ? Math.round(zoom) : zoom.toFixed(1)}×` : '1×'

  const zoomControls = (
    <div className="wb-tl-zoom" role="group" aria-label="缩放">
      <Tooltip>
        <TooltipTrigger asChild>
          <button type="button" className="wb-tl-icon" aria-label="缩小时间线" disabled={unavailable || zoom <= 1.001} onClick={() => setZoomTo(zoom / 1.5)}>
            <UiIcon icon={SemIcons.minus} size="sm" />
          </button>
        </TooltipTrigger>
        <TooltipContent>{unavailable ? opsDisabledReason : <>缩小 <kbd>-</kbd></>}</TooltipContent>
      </Tooltip>
      <input
        type="range"
        className="wb-tl-zoom-slider"
        aria-label="缩放比例"
        aria-valuetext={zoomLabel}
        min={0}
        max={1}
        step={0.005}
        value={sliderValue}
        style={{ '--zoom-pct': `${sliderValue * 100}%` } as React.CSSProperties}
        disabled={unavailable || maxZoom <= 1}
        onChange={(e) => setZoomTo(sliderToZoom(Number(e.target.value), maxZoom))}
      />
      <Tooltip>
        <TooltipTrigger asChild>
          <button type="button" className="wb-tl-icon" aria-label="放大时间线" disabled={unavailable || zoom >= maxZoom - 0.001} onClick={() => setZoomTo(zoom * 1.5)}>
            <UiIcon icon={SemIcons.plus} size="sm" />
          </button>
        </TooltipTrigger>
        <TooltipContent>{unavailable ? opsDisabledReason : <>放大 <kbd>+</kbd></>}</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            className="wb-tl-icon wb-tl-fit"
            data-zoomed={zoom > 1.001 || undefined}
            aria-label="适应整片"
            disabled={unavailable || zoom <= 1.001}
            onClick={() => { setStart(0); setZoom(1) }}
          >
            {zoomLabel}
          </button>
        </TooltipTrigger>
        <TooltipContent>{unavailable ? opsDisabledReason : <>适应整片（当前 {zoomLabel}）<kbd>0</kbd></>}</TooltipContent>
      </Tooltip>
    </div>
  )

  const paneFlow = typeof document !== 'undefined' ? document.getElementById('pane-flow') : null

  const moreMenu = (
    <PopoverPrimitive.Root>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverPrimitive.Trigger asChild>
            <button type="button" className="wb-tl-icon wb-tl-more" aria-label="更多时间线工具">
              <UiIcon icon={SemIcons.sliders} size="md" />
            </button>
          </PopoverPrimitive.Trigger>
        </TooltipTrigger>
        <TooltipContent>时间线工具与轨道高度</TooltipContent>
      </Tooltip>
      <PopoverPrimitive.Portal container={paneFlow ?? undefined}>
        <PopoverPrimitive.Content className="wb-tl-more-pop" side="bottom" align="end" sideOffset={8} collisionPadding={12} onOpenAutoFocus={(e) => { e.preventDefault(); (e.currentTarget as HTMLElement | null)?.focus() }} onKeyDown={(e) => e.stopPropagation()}>
          {densityAction && (
            <div className="wb-tl-more-row">
              <span className="wb-tl-more-label">轨道高度</span>
              {densityAction}
            </div>
          )}
          {multitrackSplit && (
            <div className="wb-tl-more-row" title={multitrackSplit.reason}>
              <span className="wb-tl-more-label">无独立轨道</span>
              <PopoverPrimitive.Close asChild>
                <Button type="button" variant="ghost" size="xs" className="wb-tl-action-btn"
                  disabled={!multitrackSplit.allowed} onClick={multitrackSplit.onTrigger}>拆为多轨</Button>
              </PopoverPrimitive.Close>
            </div>
          )}
          <div className="wb-tl-more-row">
            <span className="wb-tl-more-label">逐帧与切点</span>
            {frameStep}
          </div>
          <div className="wb-tl-more-row">
            <span className="wb-tl-more-label">选区起止</span>
            {rangeMarkers}
          </div>
          <div className="wb-tl-more-row">
            <span className="wb-tl-more-label">缩放</span>
            {zoomControls}
          </div>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  )

  return (
    <div className="wb-tl-head" data-zoomed={zoom > 1.001 || undefined}>
      {transport}
      <div className="wb-tl-tools">
        {layerSwitch}
        <div className="wb-tl-tools-lane">
          {/* 找元素：命中的高亮、其余变淡，回车跳到下一个 */}
          {trackCount > 0 && <label title="搜片段（/）" className="wb-tl-search" data-active={search.query ? true : undefined}>
            <UiIcon icon={SemIcons.search} size="sm" />
            <input
              ref={searchInput}
              type="search"
              value={search.query}
              placeholder="搜索片段"
              aria-label="在轨道上找元素"
              onChange={(e) => search.setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); search.step(e.shiftKey ? -1 : 1) }
                else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (search.query) search.setQuery(''); else e.currentTarget.blur() }
              }}
            />
            {search.query && <span className="wb-tl-search-count" aria-live="polite">{search.count ? `${search.index + 1}/${search.count}` : '0'}</span>}
          </label>}
          {/* 常驻入出点分段组（窄面板收回「更多」）；逐帧 / 切点留在「更多」，播控行已有同样按钮 */}
          <div className="wb-tl-well" data-well="io">{rangeMarkers}</div>
          <div className="wb-tl-head-left">
            <TimelineFocusDock {...props} />
            {trackCount > 0 && !tracksVerified && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="wb-tl-ref-flag" tabIndex={0} role="status" aria-label="轨道尚未确认与当前版本对应">
                    <span className="wb-tl-ref-dot" aria-hidden="true" />
                    <small className="wb-tl-note">轨道未核对</small>
                  </span>
                </TooltipTrigger>
                <TooltipContent>{trackStatus || '这些轨道尚未确认与当前版本对应，可浏览和定位。'}</TooltipContent>
              </Tooltip>
            )}
            {note && <small className="wb-tl-note wb-tl-head-note" role="status">{note}</small>}
          </div>

          <div className="wb-tl-head-right">
            {viewWindow && <span className="wb-tl-view-window" title="当前可见时间窗">{viewWindow}</span>}
            {zoomControls}
            {moreMenu}
          </div>
        </div>
      </div>
    </div>
  )
}
