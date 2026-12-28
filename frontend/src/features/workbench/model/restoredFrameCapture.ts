import type { AgentReference } from '@/api/studioApi'
import type { TargetSnapshot } from '@/features/chat/model/draft/draftTypes'
import type { FrameCapture } from './frameCapture'
import type { StageVisual } from './stageVisual'

/** 只恢复同一成片/版本的持久截帧。实时工作稿可能在版本不变时变化，须重新指认。 */
export function restoredFrameCapture(snapshot: TargetSnapshot | null | undefined, target: AgentReference,
  projectId: string, visual: StageVisual | null): FrameCapture | null {
  if (!snapshot?.pinned || !snapshot.versionConfirmed || !visual || target.kind !== 'preview'
    || target.source.projectId !== projectId || target.source.visualId !== visual.id
    || snapshot.version !== visual.revision || target.source.revision !== visual.revision
    || snapshot.versionSeries !== 'scene' || visual.origin !== 'scene'
    || !snapshot.previewImage?.startsWith('data:image/jpeg;base64,')) return null
  const saved = snapshot.references?.find(ref => ref.id === target.id && ref.role === 'target' && ref.kind === 'preview')
  if (!saved || saved.source?.projectId !== projectId || saved.source?.visualId !== visual.id
    || saved.timeSeconds !== target.timeSeconds || JSON.stringify(saved.bbox ?? null) !== JSON.stringify(target.bbox ?? null)) return null
  const c = saved.capture as Partial<FrameCapture> | undefined
  if (!c || c.source !== 'film' || (c.kind !== 'frame' && c.kind !== 'region')) return null
  const integer = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value)
  if (!integer(c.atMs) || c.atMs < 0 || !integer(c.frameWidth) || !integer(c.frameHeight)
    || c.frameWidth <= 0 || c.frameHeight <= 0 || c.frameWidth > 16384 || c.frameHeight > 16384
    || typeof target.timeSeconds !== 'number' || Math.abs(c.atMs - target.timeSeconds * 1000) > 1) return null
  const r = c.region
  if (c.kind === 'region') {
    if (!r || !target.bbox || ![r.x, r.y, r.width, r.height].every(integer)
      || r.x < 0 || r.y < 0 || r.width <= 0 || r.height <= 0
      || r.x + r.width > c.frameWidth || r.y + r.height > c.frameHeight) return null
    const { x, y, w, h } = target.bbox
    if (Math.abs(x * c.frameWidth - r.x) > 1 || Math.abs(y * c.frameHeight - r.y) > 1
      || Math.abs(w * c.frameWidth - r.width) > 1 || Math.abs(h * c.frameHeight - r.height) > 1) return null
  } else if (r || target.bbox) return null
  return { kind: c.kind, source: 'film', atMs: c.atMs, frameWidth: c.frameWidth, frameHeight: c.frameHeight,
    ...(r ? { region: r } : {}), image: snapshot.previewImage }
}
