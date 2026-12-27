import { checkedRegionNote, timelineNoteKey, type AnnotationFrame } from '../model/timelineNotes'
import type { CreationScope } from '@/api/workflowContext'
import type { AgentReference, PreviewSource } from '@/api/studioApi'
import type { StageVisual } from '@/features/workbench/model/stageVisual'
import type { TimeSpan } from '@/features/workbench/model/timeRange'
import type { TargetSnapshot } from '@/features/chat/model/draft/draftTypes'
import type { FrameCapture } from '@/features/workbench/model/frameCapture'
import { restoredFrameCapture } from '@/features/workbench/model/restoredFrameCapture'
import { MEDIA_DURATION_TOLERANCE } from '@/features/workbench/model/sequenceManifest'

export interface ClipSelection {
  clip: NonNullable<CreationScope['clip']>
  sourceHash: string
  version: number
}

// 实时选区没有片段 ID，仍须随提交复核工作稿基线。
export type TimelineSelection = ClipSelection | { clip?: never; sourceHash: string; version: number; liveDurationMs: number }

export function clipTargetLabel(trackName: string, clipName: string) {
  return trackName === clipName ? clipName : `${trackName} · ${clipName}`
}

export interface LiveClipTimeline {
  version: number
  sourceHash: string
  duration: number
  tracks: NonNullable<ClipManifestLike['tracks']>
}

export const liveVisualId = (projectId: string) => 'worktree:' + projectId

export interface TimelineBatch {
  sourceHash: string
  live: boolean
  scope: CreationScope
}

export type ExecutableLocalTargetResult =
  | { status: 'valid_annotations'; target: AgentReference; scopes: CreationScope[]; frames: AnnotationFrame[]; sourceHash: string; live: boolean }
  | { status: 'valid_frame'; target: AgentReference; image: string; capture?: FrameCapture; annotationBase?: ScopeInput['annotationBase'] }
  | { status: 'valid_span'; target: AgentReference; span: TimeSpan; selection?: TimelineSelection }
  | { status: 'unsupported_target'; target: AgentReference; reason: string }
  | { status: 'none' }

/** 持久化在草稿目标快照里的片段身份（#08：跨刷新还原 clip: 引用并核验轨道/片段/版本指纹）。 */
export interface SavedClipIdentity {
  clipId: string
  trackId: string
  clipLabel: string
  trackName?: string
  clipName?: string
  visualId: string
  version: number | null
  sourceHash: string | null
}

export interface ClipManifestLike {
  sourceHash?: string | null
  tracks?: Array<{
    id: string
    name?: string
    clips: Array<{ id: string; name?: string; start: number; duration: number }>
  }>
}

export const AMBIGUOUS_CLIP_NOTICE = '多个片段的轨道名、片段名和时间完全相同，请先给片段或父级设置不同的名称。'

/** 运行时生成的 ID 不存在于工程源码中。与成片校验一样，按提交给模型的毫秒边界比较。 */
export function hasAmbiguousClip(
  tracks: NonNullable<ClipManifestLike['tracks']>,
  track: { id: string; name?: string },
  clip: { id: string; name?: string; start: number; duration: number },
) {
  const start = Math.round(clip.start * 1000)
  const end = Math.round((clip.start + clip.duration) * 1000)
  return tracks.some(other => other.name === track.name && other.clips.some(item =>
    (other.id !== track.id || item.id !== clip.id) && item.name === clip.name &&
    Math.round(item.start * 1000) === start && Math.round((item.start + item.duration) * 1000) === end))
}

/** 生成与现有时间线评估器完全一致的 clip: 目标引用 ID。 */
export function buildClipTargetId(visualId: string, trackId: string, clipId: string): string {
  return `clip:${JSON.stringify([visualId, trackId, clipId])}`
}

/** 判断草稿目标快照是否代表一个局部修改目标（区别于显式整片修改或无快照）。 */
export function isLocalTargetSnapshot(snapshot: TargetSnapshot | null | undefined): boolean {
  if (!snapshot) return false
  if (snapshot.scope !== 'project') return true
  if (snapshot.rangeSpan || snapshot.bbox) return true
  return Boolean(snapshot.references?.some((r) => r.role === 'target' && r.kind !== 'project'))
}

/** 从目标快照里读取已持久化的片段身份（优先读显式 clipIdentity，兼容解析 clip: 引用 ID）。 */
export function extractSavedClipIdentity(snapshot: TargetSnapshot | null | undefined): SavedClipIdentity | null {
  if (!snapshot?.references?.length) return null
  const targetRef = snapshot.references.find((r) => r.role === 'target' && r.kind !== 'project')
  if (!targetRef) return null
  const meta = targetRef.clipIdentity as Partial<SavedClipIdentity> | undefined
  if (meta && typeof meta.clipId === 'string' && typeof meta.trackId === 'string' && meta.clipId && meta.trackId) {
    const visualId = typeof meta.visualId === 'string' && meta.visualId
      ? meta.visualId
      : (typeof targetRef.source?.visualId === 'string' ? targetRef.source.visualId : '')
    if (!visualId) return null
    return {
      clipId: meta.clipId,
      trackId: meta.trackId,
      clipLabel: typeof meta.clipLabel === 'string' && meta.clipLabel ? meta.clipLabel : (targetRef.label || snapshot.label || meta.clipName || meta.clipId),
      ...(typeof meta.trackName === 'string' ? { trackName: meta.trackName } : {}),
      ...(typeof meta.clipName === 'string' ? { clipName: meta.clipName } : {}),
      visualId,
      version: typeof meta.version === 'number' ? meta.version : (snapshot.version ?? null),
      sourceHash: typeof meta.sourceHash === 'string' && meta.sourceHash ? meta.sourceHash : null,
    }
  }
  if (typeof targetRef.id === 'string' && targetRef.id.startsWith('clip:')) {
    try {
      const parsed = JSON.parse(targetRef.id.slice('clip:'.length))
      if (Array.isArray(parsed) && parsed.length === 3 && parsed.every((item) => typeof item === 'string' && item.length > 0)) {
        const [visualId, trackId, clipId] = parsed as [string, string, string]
        return {
          clipId,
          trackId,
          clipLabel: targetRef.label || snapshot.label || clipId,
          visualId,
          version: snapshot.version ?? null,
          sourceHash: null,
        }
      }
    } catch {
      return null
    }
  }
  return null
}

/** 根据草稿快照重建带 clip: 身份的 AgentReference，避免刷新后退化为普通 preview: 时间段。 */
export function reconstructClipTargetReference(
  snapshot: TargetSnapshot | null | undefined,
  fallbackSource?: PreviewSource,
): AgentReference | null {
  const clip = extractSavedClipIdentity(snapshot)
  if (!clip || !snapshot) return null
  const savedRef = snapshot.references?.find((r) => r.role === 'target' && r.kind !== 'project')
  const source = (savedRef?.source as PreviewSource | undefined) ?? fallbackSource
  if (!source) return null
  const start = typeof savedRef?.timeSeconds === 'number' ? savedRef.timeSeconds : snapshot.rangeSpan?.start
  const end = typeof savedRef?.endTimeSeconds === 'number' ? savedRef.endTimeSeconds : snapshot.rangeSpan?.end
  if (typeof start !== 'number' || typeof end !== 'number' || end <= start) return null
  return {
    id: buildClipTargetId(clip.visualId, clip.trackId, clip.clipId),
    role: 'target',
    kind: 'preview',
    source,
    timeSeconds: start,
    endTimeSeconds: end,
    label: clip.clipLabel,
  }
}

/** 核验片段身份在当前预览版本、源码指纹与时间线清单中是否仍然有效。 */
export function validateClipTargetInManifest(args: {
  clip: SavedClipIdentity
  viewedPreview: Pick<StageVisual, 'id' | 'revision'> | null
  previewDuration: number
  timelineManifest: ClipManifestLike | null | undefined
  rangeSpan?: TimeSpan | null
  currentSourceHash?: string | null
}): { ok: true; span: TimeSpan } | { ok: false; reason: string } {
  const { clip, viewedPreview, previewDuration, timelineManifest, rangeSpan, currentSourceHash } = args
  if (!viewedPreview || viewedPreview.id !== clip.visualId) {
    return { ok: false, reason: '选区所属的视频已改变或不可用，请重新在当前视频中选择片段。' }
  }
  if (clip.version !== null && viewedPreview.revision !== undefined && viewedPreview.revision !== clip.version) {
    return { ok: false, reason: `所引用片段所属版本（v${clip.version}）已变化，请重新选择片段。` }
  }
  const activeHash = currentSourceHash ?? timelineManifest?.sourceHash ?? null
  if (clip.sourceHash && activeHash && clip.sourceHash !== activeHash) {
    return { ok: false, reason: '所引用片段对应的工程版本指纹已变化，请重新选择片段。' }
  }
  if (!timelineManifest?.tracks?.length) {
    return { ok: false, reason: '所引用片段的轨道清单不可用，请重新选择片段。' }
  }
  const track = timelineManifest.tracks.find((item) => item.id === clip.trackId)
  const foundClip = track?.clips.find((item) => item.id === clip.clipId)
  if (!track || !foundClip || (clip.clipName && foundClip.name !== clip.clipName) || (clip.trackName && track.name !== clip.trackName)) {
    return { ok: false, reason: '所引用片段的轨道信息已变化或不可用，请重新选择片段。' }
  }
  if (hasAmbiguousClip(timelineManifest.tracks, track, foundClip)) {
    return { ok: false, reason: AMBIGUOUS_CLIP_NOTICE }
  }
  // 播放器时长会有封装误差。后端按清单精确核对毫秒，不能据此截短末帧。
  const effectiveEnd = foundClip.start + foundClip.duration
  if ((previewDuration > 0 && effectiveEnd > previewDuration + MEDIA_DURATION_TOLERANCE) || (rangeSpan && (
    Math.abs(foundClip.start - rangeSpan.start) >= 0.001 ||
    Math.abs(effectiveEnd - rangeSpan.end) >= 0.001
  ))) {
    return { ok: false, reason: '所引用片段的轨道信息已变化或不可用，请重新选择片段。' }
  }
  return { ok: true, span: { start: foundClip.start, end: effectiveEnd } }
}

function parseClipId(id: string): { visualId: string; trackId: string; clipId: string } | null {
  if (!id.startsWith('clip:')) return null
  try {
    const parsed = JSON.parse(id.slice('clip:'.length))
    if (Array.isArray(parsed) && parsed.length === 3 && parsed.every((item) => typeof item === 'string' && item.length > 0)) {
      return { visualId: parsed[0], trackId: parsed[1], clipId: parsed[2] }
    }
  } catch {
    return null
  }
  return null
}

/**
 * 严格按提交能力和有效性判断目标：
 * 绝不凭 kind !== 'project' 盲目放行，杜绝把不可执行的目标滑入无范围的整片修改。
 */
export function evaluateExecutableLocalTarget(
  references: AgentReference[],
  viewedPreview: StageVisual | null,
  capturedPreviewCurrent: { id: string; image: string } | null,
  previewDuration: number,
  timelineManifest: ClipManifestLike | null | undefined,
  persisted?: { projectId: string; snapshot: TargetSnapshot | null; sourceHash?: string | null; live?: LiveClipTimeline | null }
): ExecutableLocalTargetResult {
  const target = references.find((ref) => ref.role === 'target' && ref.kind !== 'project')
  const snapshot = persisted?.snapshot ?? null
  const hasLocalSnap = isLocalTargetSnapshot(snapshot)

  if (!target) {
    if (hasLocalSnap && snapshot) {
      const snapTarget = snapshot.references?.find((r) => r.role === 'target' && r.kind !== 'project') as AgentReference | undefined
      const fallbackTarget: AgentReference = snapTarget ?? {
        id: `missing-target:${persisted?.projectId ?? 'project'}`,
        role: 'target',
        kind: 'project',
        projectId: persisted?.projectId ?? '',
        label: snapshot.label || '局部修改目标',
      }
      return {
        status: 'unsupported_target',
        target: fallbackTarget,
        reason: '当前局部修改目标的引用已缺失或未恢复，请重新在画面或时间线中选择目标；若需修改整片，请先切换为整片修改。',
      }
    }
    return { status: 'none' }
  }

  if (hasLocalSnap && snapshot) {
    const snapTarget = snapshot.references?.find((r) => r.role === 'target' && r.kind !== 'project')
    if (snapTarget && snapTarget.id !== target.id) {
      return {
        status: 'unsupported_target',
        target,
        reason: '当前局部修改目标与草稿快照不一致，请重新选择目标后再提交。',
      }
    }
  }

  const notes = snapshot?.timelineNotes
  if (persisted && snapshot && notes && (notes.entries.length !== 1 || notes.entries[0]?.capture)) {
    const reject = (reason: string): ExecutableLocalTargetResult => ({ status: 'unsupported_target', target, reason })
    const live = notes.entries[0]?.source?.visualId === liveVisualId(persisted.projectId)
    const hash = live ? persisted.live?.sourceHash : persisted.sourceHash ?? timelineManifest?.sourceHash
    const version = snapshot.version
    if (!hash || hash !== notes.sourceHash || version === null || !Number.isSafeInteger(version) || version < (live ? 0 : 1) ||
        version !== (live ? persisted.live?.version : viewedPreview?.revision) ||
        !notes.entries.length || notes.entries.length > 8 || notes.entries.at(-1)?.id !== target.id) {
      return reject('批注的预览版本已变化或引用缺失，请重新选择。')
    }
    const duration = live ? persisted.live!.duration : previewDuration
    const frames: AnnotationFrame[] = []
    const scopes: CreationScope[] = []
    const ids = new Set<string>()
    for (const [index, entry] of notes.entries.entries()) {
      const ref = entry as AgentReference
      const error = (reason: string) => reject(`批注 [${index + 1}]：${reason}`)
      if (ref.kind !== 'preview' || ref.role !== 'target' || ref.source?.projectId !== persisted.projectId ||
          ref.source.visualId !== (live ? liveVisualId(persisted.projectId) : viewedPreview?.id) ||
          ref.source.revision !== version || typeof ref.timeSeconds !== 'number') {
        return error('引用已过期，请重新选择。')
      }
      const key = timelineNoteKey(entry)
      if (ids.has(key)) return error('该目标已重复引用。')
      ids.add(key)
      if (entry.capture || ref.bbox) {
        const region = checkedRegionNote(entry, index + 1, snapshot.noteImages?.[ref.id], version, duration, live)
        if (!region || ref.endTimeSeconds !== undefined || ref.id.startsWith('clip:')) return error('截图已失效，请重新选取画面区域。')
        // 单项沿用普通 region 请求。直接取该编号保存的截图，避免使用已删除目标的内存缓存。
        if (notes.entries.length === 1) {
          const image = region.frame.image
          return { status: 'valid_frame', target, image, capture: { ...entry.capture, image },
            annotationBase: { version, sourceHash: hash, live, ...region.scope.live } }
        }
        if (frames.length && (region.frame.frameWidth !== frames[0].frameWidth || region.frame.frameHeight !== frames[0].frameHeight)) {
          return error('画面尺寸已变化，请重新选择。')
        }
        frames.push(region.frame)
        scopes.push(region.scope)
        continue
      }
      if (typeof ref.endTimeSeconds !== 'number' || ref.endTimeSeconds > duration + 1e-6) return error('时间范围已失效。')
      // 逐项走单目标的清单、名称和毫秒边界检查。子快照不携带批注集合。
      const checked = evaluateExecutableLocalTarget([ref], viewedPreview, null, previewDuration, timelineManifest, {
        ...persisted, snapshot: {
          version, scope: 'selection', references: [entry],
          rangeSpan: { start: ref.timeSeconds, end: ref.endTimeSeconds },
          liveRangeHash: live && !ref.id.startsWith('clip:') ? hash : undefined,
        },
      })
      if (checked.status !== 'valid_span') return error(checked.status === 'unsupported_target' ? checked.reason : '无法识别选区。')
      const { selection, span } = checked
      const built = buildCreationScope(selection?.clip
        ? { kind: 'trackClip', clip: selection.clip, baseVersion: version, span }
        : { kind: 'timeRange', baseVersion: version, span, liveDurationMs: selection?.liveDurationMs })
      if (!built.ok) return error(built.reason)
      scopes.push(built.scope)
    }
    return { status: 'valid_annotations', target, scopes, frames, sourceHash: hash, live }
  }

  // 1. 检查是否为画面单帧/框选区域修改
  if (target.kind === 'preview' && target.endTimeSeconds === undefined && (target.timeSeconds !== undefined || target.bbox || target.id.endsWith(':image:'))) {
    if (persisted && (snapshot?.liveFrame || target.source?.visualId === liveVisualId(persisted.projectId))) {
      // 即使内存中还留着同一时刻的图，也只能使用与本次工作稿指纹绑定的截帧。
      const { projectId, live } = persisted
      const capture = live && restoredFrameCapture(snapshot, target, projectId, null, {
        visualId: liveVisualId(projectId), sourceHash: live.sourceHash, version: live.version, duration: live.duration,
      })
      if (!capture || !live || !snapshot?.liveFrame) {
        return { status: 'unsupported_target', target, reason: '引用的实时画面已失效或工作稿已变化，请在实时预览中重新选择。' }
      }
      return { status: 'valid_frame', target, image: capture.image, capture,
        annotationBase: { version: live.version, live: true, sourceHash: live.sourceHash, liveDurationMs: snapshot.liveFrame.liveDurationMs } }
    }
    if (!viewedPreview || target.source?.visualId !== viewedPreview.id) {
      return { status: 'unsupported_target', target, reason: '引用画面已不可用或已切换版本，请重新在当前画面中选择或框选。' }
    }
    if (!capturedPreviewCurrent?.image || capturedPreviewCurrent.id !== target.id) {
      const capture = persisted ? restoredFrameCapture(persisted.snapshot, target, persisted.projectId, viewedPreview) : null
      if (capture) return { status: 'valid_frame', target, image: capture.image, capture }
      return { status: 'unsupported_target', target, reason: '所引用画面未提取到有效图像快照，请重新选择或框选画面。' }
    }
    return { status: 'valid_frame', target, image: capturedPreviewCurrent.image }
  }

  // 2. 检查是否为时间选区或轨道片段修改
  if (target.kind === 'preview' && typeof target.timeSeconds === 'number' && typeof target.endTimeSeconds === 'number' && target.endTimeSeconds > target.timeSeconds) {
    if (snapshot?.liveRangeHash) {
      const live = persisted?.live
      const span = snapshot.rangeSpan
      if (!live || !persisted || target.source?.projectId !== persisted.projectId ||
          target.source.visualId !== liveVisualId(persisted.projectId) || target.source.revision !== live.version ||
          snapshot.version !== live.version || snapshot.liveRangeHash !== live.sourceHash ||
          !span || span.start !== target.timeSeconds || span.end !== target.endTimeSeconds ||
          span.start < 0 || !(span.end <= live.duration + 1e-6)) {
        return { status: 'unsupported_target', target, reason: '实时选区对应的工作稿或时长已变化，请在实时预览中重新选择。' }
      }
      return { status: 'valid_span', target, span, selection: { sourceHash: live.sourceHash, version: live.version, liveDurationMs: ms(live.duration) } }
    }
    const savedClip = extractSavedClipIdentity(snapshot)
    const live = savedClip && persisted && savedClip.visualId === liveVisualId(persisted.projectId) ? persisted.live : null
    const visual = live && savedClip ? { id: savedClip.visualId, revision: live.version } : viewedPreview
    if (!visual || target.source?.visualId !== visual.id || (persisted && target.source.projectId !== persisted.projectId)) {
      return { status: 'unsupported_target', target, reason: '选区所属的视频已改变或不可用，请重新在当前视频中选择时间范围。' }
    }
    if (savedClip || target.id.startsWith('clip:')) {
      const parsed = parseClipId(target.id)
      const clipIdentity: SavedClipIdentity | null = savedClip ?? (parsed ? {
        clipId: parsed.clipId,
        trackId: parsed.trackId,
        clipLabel: target.label,
        visualId: parsed.visualId,
        version: target.source?.revision ?? null,
        sourceHash: null,
      } : null)
      if (!clipIdentity || target.id !== buildClipTargetId(clipIdentity.visualId, clipIdentity.trackId, clipIdentity.clipId)) {
        return { status: 'unsupported_target', target, reason: '所引用片段的轨道身份不一致，请重新选择片段。' }
      }
      const manifest = live ?? timelineManifest
      const checked = validateClipTargetInManifest({
        clip: clipIdentity,
        viewedPreview: visual,
        previewDuration: live?.duration ?? previewDuration,
        timelineManifest: manifest,
        rangeSpan: { start: target.timeSeconds, end: target.endTimeSeconds },
        currentSourceHash: live?.sourceHash ?? persisted?.sourceHash ?? manifest?.sourceHash ?? null,
      })
      if (!checked.ok) {
        return { status: 'unsupported_target', target, reason: checked.reason }
      }
      const track = manifest?.tracks?.find(row => row.id === clipIdentity.trackId)
      const clip = track?.clips.find(item => item.id === clipIdentity.clipId)
      if (!clipIdentity.sourceHash || manifest?.sourceHash !== clipIdentity.sourceHash || !track?.name || !clip?.name
          || clipIdentity.version === null || clipIdentity.version !== visual.revision) {
        return { status: 'unsupported_target', target, reason: '片段缺少版本或轨道信息，请在当前工作稿中重新选择。' }
      }
      return { status: 'valid_span', target, span: checked.span, selection: {
        version: clipIdentity.version, sourceHash: clipIdentity.sourceHash,
        clip: { origin: live ? 'live' : 'film', trackId: track.id, trackName: track.name, clipId: clip.id, clipName: clip.name },
      } }
    }
    return { status: 'valid_span', target, span: { start: target.timeSeconds, end: target.endTimeSeconds } }
  }

  // 3. 不属于上述任何可提交的局部目标（例如 artifact、缺少必要时间/图像属性、或 scene 目标）
  return {
    status: 'unsupported_target',
    target,
    reason: `目标「${target.label || target.kind}」暂不支持作为局部修改范围提交。请选择时间段或画面区域，或确认整片修改。`,
  }
}

/* ── R5 F3：结构化范围 scope（契约 frontend-cross-module §12.2）──────────────
   界面胶囊、提交请求与测试共用这几个纯函数：显示的目标就是发出的目标。 */

export type ScopeKind = Exclude<CreationScope['kind'], 'annotations'>

export interface ScopeInput {
  kind: ScopeKind
  annotationBase?: { version: number; sourceHash: string; live: boolean; liveDurationMs?: number }
  liveDurationMs?: number
  clip?: CreationScope['clip']
  baseVersion: number
  /** 时间段（秒，相对当前预览开头）；kind=timeRange 必填 */
  span?: TimeSpan | null
  /** 截帧时的播放头（秒）；region / frame 必填 */
  atSeconds?: number | null
  /** F2 截帧给出的视频像素区域（优先于 bboxNorm，见 model/frameCapture） */
  regionPx?: { x: number; y: number; width: number; height: number } | null
  /** 相对画面内容区的 0～1 归一化框（契约 §6.2）；没有 regionPx 时用它换算 */
  bboxNorm?: { x: number; y: number; w: number; h: number } | null
  /** 视频真实像素尺寸（videoWidth/Height）；region / frame 必填 */
  frameWidth?: number | null
  frameHeight?: number | null
}

export type ScopeBuild = { ok: true; scope: CreationScope } | { ok: false; reason: string }

const ms = (seconds: number) => Math.round(seconds * 1000)

/** 按 §12.2 组装 scope：毫秒、视频像素坐标；缺必填字段时明确报错，不发残缺范围。 */
export function buildCreationScope(input: ScopeInput): ScopeBuild {
  const { kind, baseVersion, span, atSeconds, regionPx, bboxNorm, frameWidth, frameHeight } = input
  const liveRange = kind === 'timeRange' && input.liveDurationMs !== undefined
  const frameBase = input.annotationBase
  const liveFrame = (kind === 'region' || kind === 'frame') && frameBase?.live === true
  if (frameBase && (!frameBase.sourceHash || frameBase.version !== baseVersion || (kind !== 'region' && kind !== 'frame')
      || (!liveFrame && frameBase.liveDurationMs !== undefined))) {
    return { ok: false, reason: '引用画面的版本或指纹已失效，请重新选择。' }
  }
  const liveTarget = liveRange || liveFrame || (kind === 'trackClip' && input.clip?.origin === 'live')
  if (!Number.isSafeInteger(baseVersion) || baseVersion < (liveTarget ? 0 : 1)) return { ok: false, reason: '无法确认基准版本，请先切到当前版本后再选择目标。' }
  if (kind === 'trackClip' && !input.clip) return { ok: false, reason: '缺少轨道片段，请重新选择。' }
  if (kind === 'timeRange' || kind === 'trackClip') {
    if (!span || !(span.start >= 0) || !(span.end > span.start)) return { ok: false, reason: '时间段无效，请重新拖选。' }
    const startMs = ms(span.start), endMs = ms(span.end)
    if (!Number.isSafeInteger(endMs) || endMs <= startMs) return { ok: false, reason: '时间段过短或无效，请重新拖选。' }
    if (liveRange && (!Number.isSafeInteger(input.liveDurationMs) || endMs > input.liveDurationMs!)) {
      return { ok: false, reason: '选区超过工作稿时长，请重新选择。' }
    }
    const timeRange = { startMs, endMs, ...(liveRange ? { liveDurationMs: input.liveDurationMs } : {}) }
    return { ok: true, scope: { kind, baseVersion, ...(kind === 'trackClip' ? { clip: input.clip } : {}), timeRange } }
  }
  if (typeof atSeconds !== 'number' || !Number.isFinite(atSeconds) || atSeconds < 0) {
    return { ok: false, reason: '引用画面缺少截帧时间，请重新引用当前帧。' }
  }
  if (!frameWidth || !frameHeight || !Number.isSafeInteger(frameWidth) || !Number.isSafeInteger(frameHeight)
      || frameWidth <= 0 || frameHeight <= 0) {
    return { ok: false, reason: '画面尺寸尚未就绪，请等预览加载后重新引用。' }
  }
  const atMs = ms(atSeconds)
  if (!Number.isSafeInteger(atMs)) return { ok: false, reason: '截帧时间无效，请重新引用。' }
  const base: CreationScope = { kind, baseVersion, atMs, frameWidth, frameHeight }
  if (liveFrame) {
    const duration = frameBase.liveDurationMs
    if (!duration || !Number.isSafeInteger(duration) || duration <= 0 || atMs > duration || span || input.clip) {
      return { ok: false, reason: '实时画面超出工作稿时长或范围无效，请重新选择。' }
    }
    base.live = { liveDurationMs: duration }
  }
  if (kind === 'frame') {
    if (regionPx || bboxNorm) return { ok: false, reason: '单帧引用不能包含画面区域，请重新选择。' }
    return { ok: true, scope: base }
  }
  if (regionPx) {
    if (![regionPx.x, regionPx.y, regionPx.width, regionPx.height].every(Number.isFinite)
        || (liveFrame && (regionPx.x < 0 || regionPx.y < 0 || regionPx.x + regionPx.width > frameWidth || regionPx.y + regionPx.height > frameHeight))) {
      return { ok: false, reason: '框选区域超出画面，请重新框选。' }
    }
    const x = Math.max(0, Math.round(regionPx.x)), y = Math.max(0, Math.round(regionPx.y))
    const width = Math.min(Math.round(frameWidth) - x, Math.round(regionPx.width))
    const height = Math.min(Math.round(frameHeight) - y, Math.round(regionPx.height))
    if (width <= 0 || height <= 0) return { ok: false, reason: '框选区域太小，请重新框选。' }
    return { ok: true, scope: { ...base, region: { x, y, width, height } } }
  }
  if (!bboxNorm || ![bboxNorm.x, bboxNorm.y, bboxNorm.w, bboxNorm.h].every(Number.isFinite)) return { ok: false, reason: '框选区域缺失，请重新框选。' }
  if (liveFrame && (bboxNorm.x < 0 || bboxNorm.y < 0 || bboxNorm.x + bboxNorm.w > 1 || bboxNorm.y + bboxNorm.h > 1)) {
    return { ok: false, reason: '框选区域超出画面，请重新框选。' }
  }
  const clamp = (v: number) => Math.min(1, Math.max(0, v))
  const x0 = clamp(bboxNorm.x), y0 = clamp(bboxNorm.y)
  const x1 = clamp(bboxNorm.x + bboxNorm.w), y1 = clamp(bboxNorm.y + bboxNorm.h)
  const region = {
    x: Math.round(x0 * frameWidth),
    y: Math.round(y0 * frameHeight),
    width: Math.round(x1 * frameWidth) - Math.round(x0 * frameWidth),
    height: Math.round(y1 * frameHeight) - Math.round(y0 * frameHeight),
  }
  if (region.width <= 0 || region.height <= 0) return { ok: false, reason: '框选区域太小，请重新框选。' }
  return { ok: true, scope: { ...base, region } }
}

/** 目标是在哪个项目、哪个版本、哪条视频上指认的。 */
export interface TargetIdentity { projectId: string | null | undefined; visualId: string | null | undefined; version: number | null | undefined }

/**
 * F3-3：草稿恢复或切版本时核对目标身份。项目、视频、版本任何一项对不上（或无从核对）即作废，
 * 不让旧选区悄悄作用到新视频（规格第十二节）。
 */
export function targetStillApplies(saved: TargetIdentity, current: TargetIdentity): boolean {
  if (!saved.projectId || !saved.visualId || saved.version === null || saved.version === undefined) return false
  return saved.projectId === current.projectId && saved.visualId === current.visualId && saved.version === current.version
}

/**
 * F3-7：后端回显的实际范围与发送时是否一致。旧后端不回显（null/undefined）视为无从核对，不报不同。
 * 时间允许 1 帧级误差（40ms），像素允许 2px 取整误差。
 */
export function scopeDiffers(sent: CreationScope | null | undefined, echoed: CreationScope | null | undefined): boolean {
  if (echoed === undefined || echoed === null) return false
  if (!sent) return true
  const near = (a: number | undefined, b: number | undefined, tol: number) => (a === undefined && b === undefined) || (a !== undefined && b !== undefined && Math.abs(a - b) <= tol)
  if (sent.kind !== echoed.kind || sent.baseVersion !== echoed.baseVersion) return true
  if (sent.kind === 'annotations') {
    return !sent.items || sent.items.length !== echoed.items?.length || sent.items.some(({ instruction, scope }, i) => {
      const item = echoed.items?.[i]
      return instruction !== item?.instruction || !item?.scope || scopeDiffers(scope, item.scope)
    })
  }
  if (sent.clip?.origin !== echoed.clip?.origin || sent.clip?.trackId !== echoed.clip?.trackId || sent.clip?.clipId !== echoed.clip?.clipId
      || sent.clip?.trackName !== echoed.clip?.trackName || sent.clip?.clipName !== echoed.clip?.clipName) return true
  if (sent.live?.liveDurationMs !== echoed.live?.liveDurationMs || sent.frameWidth !== echoed.frameWidth || sent.frameHeight !== echoed.frameHeight) return true
  if (sent.timeRange?.liveDurationMs !== echoed.timeRange?.liveDurationMs) return true
  if (!near(sent.timeRange?.startMs, echoed.timeRange?.startMs, 40) || !near(sent.timeRange?.endMs, echoed.timeRange?.endMs, 40)) return true
  if (!near(sent.atMs, echoed.atMs, 40)) return true
  const r1 = sent.region, r2 = echoed.region
  if (Boolean(r1) !== Boolean(r2)) return true
  if (r1 && r2 && (!near(r1.x, r2.x, 2) || !near(r1.y, r2.y, 2) || !near(r1.width, r2.width, 2) || !near(r1.height, r2.height, 2))) return true
  return false
}

/** 实际范围与所选不同时追加在结论旁的提示（F3-7）。 */
export const SCOPE_MISMATCH_NOTE = '实际修改范围与所选不同'
