import type { Replacement } from '../../model/annotationItems'
import { prepareTimelineNotes } from '../../model/timelineNotes'
import { liveVisualId, type LiveClipTimeline } from '../../services/workbenchTargetEvaluator'
import type * as React from 'react'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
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

/** 截帧请求的上下文令牌：绑定项目、会话、预览画面、模式与单调递增的 targetEpoch（#06）。 */
export interface FrameCaptureToken {
  projectId: string
  sessionId: string | null
  visualId: string
  mode: 'live' | 'film'
  targetEpoch: number
  revision?: number
  sourceHash?: string | null
  liveDurationMs?: number
}

/** 仅当项目、会话、画面、模式与 targetEpoch 全部一致时，异步截帧结果才允许写回当前工作台状态。 */
export function isFrameCaptureTokenCurrent(
  started: FrameCaptureToken | null,
  current: FrameCaptureToken | null,
): boolean {
  if (!started || !current) return false
  return (
    started.projectId === current.projectId &&
    started.sessionId === current.sessionId &&
    started.visualId === current.visualId &&
    started.mode === current.mode &&
    started.revision === current.revision &&
    started.sourceHash === current.sourceHash &&
    started.liveDurationMs === current.liveDurationMs &&
    started.targetEpoch === current.targetEpoch
  )
}

/**
 * 纯函数封装的单调上下文守卫执行器：在异步截帧结算时核对会话与 targetEpoch，
 * 若期间发生切会话、切目标或清空目标，则直接丢弃过期结果，绝不覆盖新会话/新目标。
 */
export async function runGuardedFrameCapture<T>(args: {
  readToken: () => FrameCaptureToken | null
  capture: () => Promise<T | null>
  onApply: (result: T, token: FrameCaptureToken) => void
  onStale?: (started: FrameCaptureToken, current: FrameCaptureToken | null) => void
}): Promise<T | null> {
  const started = args.readToken()
  if (!started) return null
  const result = await args.capture()
  if (!result) return null
  const current = args.readToken()
  if (!isFrameCaptureTokenCurrent(started, current)) {
    args.onStale?.(started, current)
    return null
  }
  args.onApply(result, started)
  return result
}

export interface UseFrameCaptureArgs {
  projectId: string
  filmHash?: string | null
  liveTimeline?: LiveClipTimeline | null
  viewedPreview: StageVisual | null
  previewMediaRef: React.RefObject<HTMLVideoElement | HTMLImageElement | null>
  /** 正在显示实时画面时给；成片模式为 null */
  live: LiveCaptureSource | null
  /** 当前绑定的会话 ID（#06：防跨会话串写） */
  sessionId?: string | null
  /** 单调递增的目标代际（切会话 / 切目标 / 清空目标均递增，#06） */
  targetEpochRef?: React.RefObject<number>
  aiModifyTargetCapability: CapabilityResult
  capturedPreview: React.RefObject<{ id: string; image: string; capture?: FrameCapture; sessionId?: string | null; targetEpoch?: number } | null>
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

interface RegionNote {
  label: string
  text: string
  current: () => boolean
  append: (text: string) => void
  combine?: boolean
  reselect?: (text: string, target: Replacement) => void
  write: (text: string) => void
}

const MAX_SIDE = 1600

/** 等视频把当前帧解码好：刚 seek 过就等 seeked，否则等下一帧 */
function settled(video: HTMLVideoElement): Promise<void> {
  return new Promise((resolve) => {
    if (!video.seeking && video.readyState >= 2) { requestAnimationFrame(() => resolve()); return }
    const done = () => {
      window.clearTimeout(timeout)
      video.removeEventListener('seeked', done)
      video.removeEventListener('loadeddata', done)
      resolve()
    }
    video.addEventListener('seeked', done)
    video.addEventListener('loadeddata', done)
    const timeout = window.setTimeout(done, 1500)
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
  const { projectId, viewedPreview, previewMediaRef, live, sessionId = null, targetEpochRef, aiModifyTargetCapability, capturedPreview: capturedPreviewRef, setTargetReference, sessionDraft, references, previewSource, projectVersion, stageLead, setPreviewLocation, setNotice, focusFeedback } = args
  const [busy, setBusy] = useState(false)
  const captureSeqRef = useRef(0)
  const inFlightTokenRef = useRef<FrameCaptureToken | null>(null)
  // 实时画面只认项目工作稿。即使已有成片，等待工作稿身份时也不能把实时截图挂到旧成片。
  const worktree = live ? args.liveTimeline : null
  const source: PreviewSource | null = worktree
    ? { projectId, visualId: liveVisualId(projectId), revision: worktree.version, media: 'video', file: '' }
    : !live && viewedPreview ? previewSource(viewedPreview) : null
  const visualId = source?.visualId
  const revision = source?.revision
  const mode = live ? 'live' : 'film'
  const sourceHash = live ? worktree?.sourceHash : args.filmHash
  const liveDurationMs = worktree ? Math.round(worktree.duration * 1000) : undefined
  const base = useMemo<Omit<FrameCaptureToken, 'targetEpoch'> | null>(() => (
    projectId && visualId ? { projectId, sessionId, visualId, mode, revision, sourceHash, liveDurationMs } : null
  ), [projectId, sessionId, visualId, mode, revision, sourceHash, liveDurationMs])
  const latestBaseRef = useRef(base)
  useLayoutEffect(() => {
    latestBaseRef.current = base
    return () => { latestBaseRef.current = null }
  }, [base])

  const readCurrentToken = (): FrameCaptureToken | null => {
    const base = latestBaseRef.current
    if (!base) return null
    return {
      ...base,
      targetEpoch: targetEpochRef?.current ?? 0,
    }
  }

  /** 挂成本轮修改目标：id 同时写进 capturedPreview，发送层的评估器按 id 认图 */
  const attach = (c: FrameCapture, token: FrameCaptureToken, note?: RegionNote) => {
    if (!source || source.projectId !== token.projectId || !aiModifyTargetCapability.allowed) throw new Error('当前画面已变化，请重新选择。')
    const seconds = c.atMs / 1000
    const bbox = c.region ? toNormRegion(c.region, c.frameWidth, c.frameHeight) : undefined
    const id = `preview:${token.visualId}:${c.source}:${c.atMs}:${c.region ? `${c.region.x},${c.region.y},${c.region.width},${c.region.height}` : ''}`
    const label = `${worktree ? '工作稿' : versionBadgeLabel(viewedPreview)} · ${formatTenths(seconds)}${c.region ? ' · ' + (note?.label || '框选区域') : ''}`
    const targetRef: AgentReference = { id, role: 'target', kind: 'preview', source, timeSeconds: seconds, bbox, label }
    const { image: _image, ...meta } = c
    const version = source.revision ?? stageLead?.revision ?? null
    const entry = {
      ...targetRef, capture: meta, ...(worktree ? { liveDurationMs } : {}),
      label: bbox ? `${label} · ${Math.round((bbox.x + bbox.w / 2) * 100)}%, ${Math.round((bbox.y + bbox.h / 2) * 100)}%` : label,
    }
    if (note?.reselect) {
      if (!c.region) throw new Error('请框选画面区域。')
      note.reselect(note.text, { entry, version, sourceHash, image: c.image })
      return
    }
    const notes = note && c.region && prepareTimelineNotes(sessionDraft.draft, entry, version, sourceHash, note.text, note.combine)
    if (note?.combine && !notes) throw new Error('没有取得有效的画面区域，请重新选择。')
    setTargetReference(targetRef)
    // 设为目标会推进代际，提交时须核对更新后的值。
    capturedPreviewRef.current = { id, image: c.image, capture: c, sessionId: token.sessionId, targetEpoch: targetEpochRef?.current ?? token.targetEpoch }
    rememberFrameCapture(id, c)
    setPreviewLocation({ visualId: token.visualId, timeSeconds: seconds, bbox })
    sessionDraft.updateDraft({
      ...(note ? { intentAction: 'modify', continuationScopeMode: null } : {}),
      targetSnapshot: {
        ...(note ? { annotation: { label: note.label } } : {}),
        ...(notes ? {
          timelineNotes: notes.snapshot,
          noteImages: { ...(note?.combine ? sessionDraft.draft.targetSnapshot?.noteImages : {}), [id]: c.image },
        } : {}),
        ...(!notes && worktree && liveDurationMs ? { liveFrame: { sourceHash: worktree.sourceHash, liveDurationMs } } : {}),
        version,
        versionSeries: worktree ? 'scene' : versionSeriesOf(viewedPreview),
        versionConfirmed: Boolean(worktree) || projectVersion.authoritative,
        scope: c.region ? 'selection' : 'scene',
        rangeSpan: null,
        bbox: bbox ? [bbox.x, bbox.y, bbox.w, bbox.h] : null,
        label,
        previewImage: c.image,
        /* 结构化截帧字段（契约 §12.4）挂在目标引用上，草稿里不重复存图 */
        references: [{ ...targetRef, capture: meta }, ...references.filter((r) => r.role !== 'target')],
        pinned: true,
        intentAction: note ? 'modify' : sessionDraft.draft.targetSnapshot?.intentAction ?? sessionDraft.draft.intentAction ?? 'modify',
      },
    })
    if (note && notes?.text !== undefined) note.write(notes.text)
    else if (note?.text) note.append(note.text)
    focusFeedback()
    if (note) return
    setNotice(c.region
      ? `已引用 ${formatTenths(seconds)} 的框选区域（${c.region.width}×${c.region.height} 像素），输入意见后发送。`
      : `已引用 ${formatTenths(seconds)} 这一帧，输入意见后发送。`)
  }

  // 上传在取帧期间结束时，挂载图片时必须合并最新引用，而不是取帧开始时的快照。
  const attachRef = useRef(attach)
  useLayoutEffect(() => { attachRef.current = attach })

  const capture = async (rect?: NormRectLike | null, note?: RegionNote): Promise<FrameCapture | null> => {
    if (!source || (live && (!worktree?.sourceHash || !liveDurationMs || liveDurationMs <= 0))) {
      setNotice('画面还未就绪，请等待预览加载后再引用。')
      return null
    }
    if (!aiModifyTargetCapability.allowed) { setNotice(aiModifyTargetCapability.reason || '当前画面无法作为修改目标'); return null }
    const startedToken = readCurrentToken()
    if (!startedToken || latestBaseRef.current !== base) return null
    /* 仅拦截「同一上下文内」重复点按；若旧截帧属于已切走的会话或旧 targetEpoch，放行新截帧并让旧结果自动作废 */
    if (isFrameCaptureTokenCurrent(inFlightTokenRef.current, startedToken)) return null
    const seq = ++captureSeqRef.current
    inFlightTokenRef.current = startedToken
    setBusy(true)
    try {
      let applied = false
      const result = await runGuardedFrameCapture<FrameCapture>({
        readToken: readCurrentToken,
        capture: async () => {
          if (live) {
            if (!Number.isFinite(live.fps) || live.fps <= 0) throw new Error('当前预览帧率无效，请等待预览就绪。')
            live.pause()
            const r = await live.capture(live.frame)
            if (!r.ok) {
              if (isFrameCaptureTokenCurrent(startedToken, readCurrentToken())) {
                setNotice(`没截到实时画面：${r.message}`)
              }
              return null
            }
            if (!Number.isSafeInteger(r.frame) || r.frame < 0 || !Number.isSafeInteger(r.width) || r.width <= 0
              || !Number.isSafeInteger(r.height) || r.height <= 0 || Math.round(r.frame / live.fps * 1000) > startedToken.liveDurationMs!
              || !/^data:image\/(jpeg|png);base64,[A-Za-z0-9+/]/.test(r.image)) {
              throw new Error('实时截帧数据无效，请重新选择。')
            }
            return buildFrameCapture({ source: 'live', seconds: r.frame / live.fps, frameWidth: r.width, frameHeight: r.height, image: r.image, rect })
          }
          const media = previewMediaRef.current
          if (!media) {
            if (isFrameCaptureTokenCurrent(startedToken, readCurrentToken())) {
              setNotice('预览尚未加载，暂时无法引用当前位置。')
            }
            return null
          }
          let shot: Awaited<ReturnType<typeof captureFilm>>
          try {
            shot = await captureFilm(media)
          } catch (error) {
            if (isFrameCaptureTokenCurrent(startedToken, readCurrentToken())) {
              setNotice(`无法提取当前画面：${error instanceof Error ? error.message : String(error)}`)
            }
            return null
          }
          return buildFrameCapture({ source: 'film', seconds: shot.seconds, frameWidth: shot.width, frameHeight: shot.height, image: shot.image, rect })
        },
        onApply: (result, token) => {
          if (seq !== captureSeqRef.current || (note && !note.current())) return
          attachRef.current(result, token, note)
          applied = true
        },
        onStale: (started, current) => {
          /* 仅在同一会话、未换目标但画面本身切换时提示；切会话或用户已重选/清空目标时静默丢弃，不打扰新上下文 */
          if (current && current.sessionId === started.sessionId && current.targetEpoch === started.targetEpoch) {
            setNotice('取帧时画面已切换，请在当前画面重新引用。')
          }
        },
      })
      return applied ? result : null
    } catch (error) {
      if (note && isFrameCaptureTokenCurrent(startedToken, readCurrentToken())) throw error
      if (isFrameCaptureTokenCurrent(startedToken, readCurrentToken())) {
        setNotice(`没有取得画面：${error instanceof Error ? error.message : String(error)}`)
      }
      return null
    } finally {
      if (seq === captureSeqRef.current) {
        inFlightTokenRef.current = null
        setBusy(false)
      }
    }
  }

  return {
    busy,
    /** 引用当前帧（不带区域） */
    referenceFrame: () => capture(null),
    /** 框选：rect 为画面归一化坐标 */
    referenceRegion: (rect: NormRectLike, note?: RegionNote) => capture(rect, note),
  }
}
