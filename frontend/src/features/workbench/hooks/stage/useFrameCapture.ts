import type * as React from 'react'
import { useCallback, useRef, useState } from 'react'
import type { AgentReference, PreviewSource } from '@/api/studioApi'
import type { SessionDraft } from '@/features/chat/hooks/useDraftStore'
import type { StageVisual } from '@/features/workbench/model/stageVisual'
import { versionBadgeLabel, versionSeriesOf, type ProjectVersionInfo } from '@/features/workbench/model/versionIdentity'
import type { CapabilityResult } from '@/features/workbench/services/workbenchCapabilityEvaluator'
import {
  buildFrameCapture, rememberFrameCapture, toNormRegion, type FrameCapture, type NormRectLike,
} from '@/features/workbench/model/frameCapture'
import { formatTenths } from '@/shared/lib/time'
import type { LiveCaptureResult } from '@/features/workbench/hooks/stage/useLivePreview'

/** 实时画面一侧需要的最少能力（useLivePreview 的子集） */
export interface LiveCaptureSource {
  fps: number
  frame: number
  pause: () => void
  capture: (atFrame?: number) => Promise<LiveCaptureResult>
}

export interface UseFrameCaptureArgs {
  viewedPreview: StageVisual | null
  previewMediaRef: React.RefObject<HTMLVideoElement | HTMLImageElement | null>
  /** 正在显示实时画面时给；成片模式为 null */
  live: LiveCaptureSource | null
  aiModifyTargetCapability: CapabilityResult
  capturedPreview: React.RefObject<{ id: string; image: string; capture?: FrameCapture } | null>
  setTargetReference: (ref: AgentReference) => void
  sessionDraft: { draft: SessionDraft; updateDraft: (patch: Partial<SessionDraft>) => unknown }
  references: AgentReference[]
  previewSource: (visual: StageVisual) => PreviewSource
  projectVersion: ProjectVersionInfo
  stageLead: StageVisual | null
  setPreviewLocation: (loc: { visualId: string; timeSeconds?: number; bbox?: { x: number; y: number; w: number; h: number } } | null) => void
  setNotice: (text: string) => void
  focusFeedback: () => void
}

const MAX_SIDE = 1600

/** 等视频把当前帧解码好：刚 seek 过就等 seeked，否则等下一帧 */
function settled(video: HTMLVideoElement): Promise<void> {
  return new Promise((resolve) => {
    if (!video.seeking && video.readyState >= 2) { requestAnimationFrame(() => resolve()); return }
    const done = () => { video.removeEventListener('seeked', done); video.removeEventListener('loadeddata', done); resolve() }
    video.addEventListener('seeked', done)
    video.addEventListener('loadeddata', done)
    window.setTimeout(done, 1500)
  })
}

/** 成片 <video> / 图片：画到 canvas 导出 JPEG（长边最多 1600） */
async function captureFilm(media: HTMLVideoElement | HTMLImageElement): Promise<{ image: string; width: number; height: number; seconds: number }> {
  if (media instanceof HTMLVideoElement) {
    media.pause()
    await settled(media)
  }
  const width = media instanceof HTMLVideoElement ? media.videoWidth : media.naturalWidth
  const height = media instanceof HTMLVideoElement ? media.videoHeight : media.naturalHeight
  if (!width || !height) throw new Error('画面尺寸还没读到')
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width * scale)); canvas.height = Math.max(1, Math.round(height * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法创建画布')
  ctx.drawImage(media, 0, 0, canvas.width, canvas.height)
  /* 读的是暂停后那一刻的 currentTime：图与时间同一帧 */
  const seconds = media instanceof HTMLVideoElement ? media.currentTime : 0
  return { image: canvas.toDataURL('image/jpeg', 0.85), width, height, seconds }
}

/**
 * 引用当前帧 / 框选区域：实时与成片两种画面都截**当前播放头**那一帧，
 * 产出 atMs、frameWidth/frameHeight（视频像素）、region（视频像素，框选时）和截图，
 * 再经现有目标接口（setTargetReference + targetSnapshot + capturedPreview）交给发送层。
 *
 * <p>截不到图就不挂目标、如实提示：带一个没有图的帧目标，发送层只会把它拦下或退化成整片修改。</p>
 */
export function useFrameCapture(args: UseFrameCaptureArgs) {
  const { viewedPreview, previewMediaRef, live, aiModifyTargetCapability, capturedPreview, setTargetReference, sessionDraft, references, previewSource, projectVersion, stageLead, setPreviewLocation, setNotice, focusFeedback } = args
  const [busy, setBusy] = useState(false)
  const captureContext = viewedPreview ? `${previewSource(viewedPreview).projectId}:${viewedPreview.id}:${live ? 'live' : 'film'}` : null
  const latestContext = useRef(captureContext)
  latestContext.current = captureContext

  const capture = useCallback(async (rect?: NormRectLike | null): Promise<FrameCapture | null> => {
    if (!viewedPreview) return null
    if (!aiModifyTargetCapability.allowed) { setNotice(aiModifyTargetCapability.reason || '当前画面无法作为修改目标'); return null }
    if (busy) return null
    setBusy(true)
    try {
      let result: FrameCapture
      if (live) {
        live.pause()
        const r = await live.capture(live.frame)
        if (!r.ok) { setNotice(`没截到实时画面：${r.message}`); return null }
        result = buildFrameCapture({ source: 'live', seconds: r.frame / (live.fps || 30), frameWidth: r.width, frameHeight: r.height, image: r.image, rect })
      } else {
        const media = previewMediaRef.current
        if (!media) { setNotice('预览尚未加载，暂时无法引用当前位置。'); return null }
        let shot: Awaited<ReturnType<typeof captureFilm>>
        try { shot = await captureFilm(media) } catch (error) {
          setNotice(`无法提取当前画面：${error instanceof Error ? error.message : String(error)}`)
          return null
        }
        result = buildFrameCapture({ source: 'film', seconds: shot.seconds, frameWidth: shot.width, frameHeight: shot.height, image: shot.image, rect })
      }
      if (latestContext.current !== captureContext) {
        setNotice('取帧时画面已切换，请在当前画面重新引用。')
        return null
      }
      attach(result)
      return result
    } catch (error) {
      setNotice(`没有取得画面：${error instanceof Error ? error.message : String(error)}`)
      return null
    } finally {
      setBusy(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewedPreview, aiModifyTargetCapability, busy, live, previewMediaRef, references, sessionDraft.draft, captureContext])

  /** 挂成本轮修改目标：id 同时写进 capturedPreview，发送层的评估器按 id 认图 */
  const attach = (c: FrameCapture) => {
    if (!viewedPreview) return
    const seconds = c.atMs / 1000
    const bbox = c.region ? toNormRegion(c.region, c.frameWidth, c.frameHeight) : undefined
    const id = `preview:${viewedPreview.id}:${c.source}:${c.atMs}:${c.region ? `${c.region.x},${c.region.y},${c.region.width},${c.region.height}` : ''}`
    capturedPreview.current = { id, image: c.image, capture: c }
    rememberFrameCapture(id, c)
    setPreviewLocation({ visualId: viewedPreview.id, timeSeconds: seconds, bbox })
    /* 名称用版本号（v3），不用原始文件名 */
    const label = `${versionBadgeLabel(viewedPreview)} · ${formatTenths(seconds)}${c.region ? ' · 框选区域' : ''}`
    const targetRef: AgentReference = { id, role: 'target', kind: 'preview', source: previewSource(viewedPreview), timeSeconds: seconds, bbox, label }
    setTargetReference(targetRef)
    const { image: _image, ...meta } = c
    sessionDraft.updateDraft({
      targetSnapshot: {
        version: viewedPreview.revision ?? stageLead?.revision ?? null,
        versionSeries: versionSeriesOf(viewedPreview),
        versionConfirmed: projectVersion.authoritative,
        scope: c.region ? 'selection' : 'scene',
        rangeSpan: null,
        bbox: bbox ? [bbox.x, bbox.y, bbox.w, bbox.h] : null,
        label,
        previewImage: c.image,
        /* 结构化截帧字段（契约 §12.4）挂在目标引用上，草稿里不重复存图 */
        references: [{ ...targetRef, capture: meta }, ...references.filter((r) => r.role !== 'target')],
        pinned: true,
        intentAction: sessionDraft.draft.targetSnapshot?.intentAction ?? sessionDraft.draft.intentAction ?? 'modify',
      },
    })
    focusFeedback()
    setNotice(c.region
      ? `已引用 ${formatTenths(seconds)} 的框选区域（${c.region.width}×${c.region.height} 像素），输入意见后发送。`
      : `已引用 ${formatTenths(seconds)} 这一帧，输入意见后发送。`)
  }

  return {
    busy,
    /** 引用当前帧（不带区域） */
    referenceFrame: () => capture(null),
    /** 框选：rect 为画面归一化坐标 */
    referenceRegion: (rect: NormRectLike) => capture(rect),
  }
}
