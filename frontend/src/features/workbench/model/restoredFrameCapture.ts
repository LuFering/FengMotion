import type { AgentReference } from '@/api/studioApi'
import type { TargetSnapshot } from '@/features/chat/model/draft/draftTypes'
import type { FrameCapture } from './frameCapture'
import type { StageVisual } from './stageVisual'

/** 截帧连同坐标一起核验；同版本工作稿还必须匹配取帧时的源码指纹与预览时长。 */
export function restoredFrameCapture(snapshot: TargetSnapshot | null | undefined, target: AgentReference,
  projectId: string, visual: StageVisual | null,
  live?: { visualId: string; sourceHash: string; version: number; duration: number }): FrameCapture | null {
  const visualId = live?.visualId ?? visual?.id
  const version = live?.version ?? visual?.revision
  if (!snapshot?.pinned || !snapshot.versionConfirmed || !visualId || target.kind !== 'preview'
    || target.source?.projectId !== projectId || target.source.visualId !== visualId
    || snapshot.version !== version || target.source.revision !== version
    || snapshot.versionSeries !== 'scene' || (!live && (visual?.origin !== 'scene' || snapshot.liveFrame))
    || !snapshot.previewImage || !/^data:image\/(jpeg|png);base64,[A-Za-z0-9+/]/.test(snapshot.previewImage)) return null
  const saved = snapshot.references?.find(ref => ref.id === target.id && ref.role === 'target' && ref.kind === 'preview')
  if (!saved || saved.source?.projectId !== projectId || saved.source?.visualId !== visualId || saved.source.revision !== version
    || saved.timeSeconds !== target.timeSeconds || JSON.stringify(saved.bbox ?? null) !== JSON.stringify(target.bbox ?? null)) return null
  const c = saved.capture as Partial<FrameCapture> | undefined
  if (!c || c.source !== (live ? 'live' : 'film') || (c.kind !== 'frame' && c.kind !== 'region')) return null
  const integer = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value)
  if (!integer(c.atMs) || c.atMs < 0 || !integer(c.frameWidth) || !integer(c.frameHeight)
    || c.frameWidth <= 0 || c.frameHeight <= 0 || c.frameWidth > 16384 || c.frameHeight > 16384
    || typeof target.timeSeconds !== 'number' || !Number.isFinite(target.timeSeconds) || Math.abs(c.atMs - target.timeSeconds * 1000) > 1) return null
  if (live) {
    const base = snapshot.liveFrame
    if (!base?.sourceHash || base.sourceHash !== live.sourceHash || !integer(live.version) || live.version < 0
      || !integer(base.liveDurationMs) || base.liveDurationMs <= 0 || base.liveDurationMs !== Math.round(live.duration * 1000)
      || c.atMs > base.liveDurationMs) return null
  }
  const r = c.region
  if (c.kind === 'region') {
    if (!r || !target.bbox || ![r.x, r.y, r.width, r.height].every(integer)
      || r.x < 0 || r.y < 0 || r.width <= 0 || r.height <= 0
      || r.x + r.width > c.frameWidth || r.y + r.height > c.frameHeight) return null
    const { x, y, w, h } = target.bbox
    if (![x, y, w, h].every(Number.isFinite) || Math.abs(x * c.frameWidth - r.x) > 1 || Math.abs(y * c.frameHeight - r.y) > 1
      || Math.abs(w * c.frameWidth - r.width) > 1 || Math.abs(h * c.frameHeight - r.height) > 1) return null
  } else if (r || target.bbox) return null
  return { kind: c.kind, source: c.source, atMs: c.atMs, frameWidth: c.frameWidth, frameHeight: c.frameHeight,
    ...(r ? { region: r } : {}), image: snapshot.previewImage }
}
