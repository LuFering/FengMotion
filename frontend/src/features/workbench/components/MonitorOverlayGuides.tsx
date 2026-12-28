import { useEffect, useRef, useState, type RefObject } from 'react'
import { containedMediaRect } from '@/features/workbench/model/previewGeometry'
import type { OverlayGuidesState } from './WorkbenchTopBar'

export interface LiveOverlaySpec {
  width: number
  height: number
  fps?: number
}

export interface OverlayRectBox {
  left: number
  top: number
  width: number
  height: number
}

interface MonitorOverlayGuidesProps {
  mediaRef?: RefObject<HTMLVideoElement | HTMLImageElement | null>
  /** 实时画面真实规格：存在时按实时 iframe 画面矩形铺设辅助线与规格浮层 */
  liveSpec?: LiveOverlaySpec | null
  /** 实时画面的页面坐标读取器（与 useLivePreview().frameRect 同源） */
  liveFrameRect?: () => OverlayRectBox | null
  /** 实时模式下用于相对定位的宿主容器（默认为外层 .fw-stage-frame） */
  hostRef?: RefObject<HTMLElement | null>
  overlayGuides?: OverlayGuidesState | null
  fps?: number
}

export interface MediaRect {
  left: number
  top: number
  width: number
  height: number
  naturalWidth: number
  naturalHeight: number
}

/** 按内容真实宽高与容器位置计算辅助线相对宿主的准确矩形（排除黑边）。 */
function resolveOverlayRect(
  contentBox: OverlayRectBox | null | undefined,
  hostBox: OverlayRectBox | null | undefined,
  naturalWidth: number,
  naturalHeight: number,
): MediaRect | null {
  if (!contentBox || !hostBox || naturalWidth <= 0 || naturalHeight <= 0) return null
  const visible = containedMediaRect(contentBox, naturalWidth, naturalHeight)
  if (!visible || visible.width <= 0 || visible.height <= 0) return null
  return {
    left: visible.left - hostBox.left,
    top: visible.top - hostBox.top,
    width: visible.width,
    height: visible.height,
    naturalWidth,
    naturalHeight,
  }
}

/**
 * 监看画面辅助查看覆盖层（三分构图线、90%/80% 安全区、真实规格信息）
 * 严格按照真实媒体画面矩形（排除 letterbox/pillarbox 黑边）铺设，
 * 绝不在黑边上绘制，尺寸未就绪时不猜数值；同时支持成片媒体与实时预览画面。
 */
export function MonitorOverlayGuides({
  mediaRef,
  liveSpec = null,
  liveFrameRect,
  hostRef,
  overlayGuides,
  fps,
}: MonitorOverlayGuidesProps) {
  const [rect, setRect] = useState<MediaRect | null>(null)
  const anchorRef = useRef<HTMLSpanElement | null>(null)
  const liveFrameRectRef = useRef(liveFrameRect)

  useEffect(() => {
    liveFrameRectRef.current = liveFrameRect
  })

  const isAnyActive = Boolean(
    overlayGuides?.safeArea || overlayGuides?.thirds || overlayGuides?.mediaFacts,
  )
  const liveWidth = liveSpec?.width ?? 0
  const liveHeight = liveSpec?.height ?? 0
  const liveMode = Boolean(liveSpec && liveWidth > 0 && liveHeight > 0)
  const displayFps = liveMode ? (liveSpec?.fps ?? fps) : fps

  useEffect(() => {
    if (!isAnyActive) return

    const updateRect = (next: MediaRect | null) => {
      setRect((prev) => {
        if (!next) return prev ? null : prev
        if (
          prev &&
          prev.left === next.left &&
          prev.top === next.top &&
          prev.width === next.width &&
          prev.height === next.height &&
          prev.naturalWidth === next.naturalWidth &&
          prev.naturalHeight === next.naturalHeight
        ) {
          return prev
        }
        return next
      })
    }

    if (liveMode) {
      const hostEl =
        hostRef?.current ??
        anchorRef.current?.closest<HTMLElement>('.fw-stage-frame') ??
        anchorRef.current?.parentElement ??
        null
      if (!hostEl) return

      const liveTarget = hostEl.querySelector<HTMLElement>('.fw-live-frame, .fw-live')
      const measureLive = () => {
        const currentTarget = hostEl.querySelector<HTMLElement>('.fw-live-frame, .fw-live')
        const rawFrameBox = liveFrameRectRef.current?.()
        const frameBox = rawFrameBox && rawFrameBox.width > 0 && rawFrameBox.height > 0
          ? rawFrameBox
          : currentTarget?.getBoundingClientRect() ?? null
        updateRect(resolveOverlayRect(frameBox, hostEl.getBoundingClientRect(), liveWidth, liveHeight))
      }

      const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measureLive) : null
      observer?.observe(hostEl)
      if (liveTarget) observer?.observe(liveTarget)
      window.addEventListener('resize', measureLive)
      measureLive()
      const raf = window.requestAnimationFrame(measureLive)

      return () => {
        window.cancelAnimationFrame(raf)
        observer?.disconnect()
        window.removeEventListener('resize', measureLive)
      }
    }

    const element = mediaRef?.current
    if (!element) return

    const host = element.closest<HTMLElement>('.fw-stage-frame') ?? element.parentElement
    if (!host) return

    const measure = () => {
      const el = mediaRef?.current
      if (!el) return
      const hostEl = el.closest<HTMLElement>('.fw-stage-frame') ?? el.parentElement
      if (!hostEl) return

      const naturalWidth =
        el instanceof HTMLVideoElement ? el.videoWidth : el.naturalWidth
      const naturalHeight =
        el instanceof HTMLVideoElement ? el.videoHeight : el.naturalHeight

      // 尺寸尚未就绪时不猜数值，不渲染虚假辅助线
      updateRect(resolveOverlayRect(el.getBoundingClientRect(), hostEl.getBoundingClientRect(), naturalWidth, naturalHeight))
    }

    // 监听尺寸变化和加载事件
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null
    observer?.observe(element)
    observer?.observe(host)

    element.addEventListener('loadedmetadata', measure)
    element.addEventListener('load', measure)
    element.addEventListener('resize', measure)
    window.addEventListener('resize', measure)

    measure()

    return () => {
      observer?.disconnect()
      element.removeEventListener('loadedmetadata', measure)
      element.removeEventListener('load', measure)
      element.removeEventListener('resize', measure)
      window.removeEventListener('resize', measure)
    }
  }, [mediaRef, hostRef, isAnyActive, liveMode, liveWidth, liveHeight])

  if (!overlayGuides || !isAnyActive) {
    return null
  }

  if (!rect) {
    return liveMode ? <span ref={anchorRef} hidden aria-hidden="true" /> : null
  }

  return (
    <div
      className="fw-overlay-layer"
      style={{
        position: 'absolute',
        left: `${rect.left}px`,
        top: `${rect.top}px`,
        width: `${rect.width}px`,
        height: `${rect.height}px`,
        zIndex: 3,
        pointerEvents: 'none',
      }}
      aria-hidden="true"
    >
      {/* 三分法则构图网格线 */}
      {overlayGuides.thirds && <div className="fw-overlay-thirds" />}

      {/* 广播与电影安全区：90% 动作安全区 ＋ 80% 字幕安全区 */}
      {overlayGuides.safeArea && (
        <>
          <div className="fw-overlay-safe-action" />
          <div className="fw-overlay-safe-title" />
        </>
      )}

      {/* 画面真实规格胶囊 */}
      {overlayGuides.mediaFacts && (
        <div className="fw-overlay-facts">
          <span>
            {rect.naturalWidth} × {rect.naturalHeight}
          </span>
          {typeof displayFps === 'number' && displayFps > 0 && <span>{displayFps} fps</span>}
        </div>
      )}
    </div>
  )
}
