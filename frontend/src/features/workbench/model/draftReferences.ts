import type { AgentReference } from '@/api/studioApi'
import type { DraftAttachment, SessionDraft } from '@/features/chat/model/draft/draftTypes'

/** 切换成片或晚到的元数据只能撤下临时帧。批注与片段须由发送层核对来源和版本。 */
export function isTransientPreviewTarget(ref: AgentReference, snapshot: SessionDraft['targetSnapshot']) {
  return ref.role === 'target' && ref.kind === 'preview' && !ref.id.startsWith('clip:') && !snapshot?.timelineNotes
    && !snapshot?.liveFrame && !snapshot?.liveRangeHash
}

/**
 * 旧草稿里的参考片没有真实切片段 id，只能按「参考片 + 起止秒数」拼出一个位置。
 * 这种 id 不是后端认识的片段，发出去 agent 找不到对应素材：必须拦下并请用户重新选段。
 */
export function isSyntheticReferenceSegment(segmentId: string | undefined | null): boolean {
  return typeof segmentId === 'string' && /^ref:[^:]+:\d+(?:\.\d+)?-\d+(?:\.\d+)?$/.test(segmentId)
}

/** 把资源库投递到草稿的附件转换成工作台结构化引用。 */
export function draftAttachmentToReference(item: DraftAttachment): AgentReference | null {
  if (item.source === 'ref') {
    const segId = item.assetId || (item.refVideoId ? `ref:${item.refVideoId}:${item.refStart ?? 0}-${item.refEnd ?? 0}` : null)
    if (segId) {
      return {
        id: item.assetId ? `reference:${item.assetId}` : segId,
        role: 'context',
        kind: 'reference',
        segmentId: segId,
        videoId: item.refVideoId,
        startMs: item.refStart !== undefined ? Math.round(item.refStart * 1000) : undefined,
        endMs: item.refEnd !== undefined ? Math.round(item.refEnd * 1000) : undefined,
        wants: [item.refWants, item.note].filter(Boolean).join('\n') || undefined,
        ...(item.refAvoid ? { avoid: item.refAvoid } : {}),
        label: item.name,
      }
    }
  }
  if (item.source === 'fx' && (item.fxId || item.assetId)) {
    const fxId = item.fxId ?? item.assetId!
    return {
      id: `technique:${fxId}`,
      role: 'context',
      kind: 'technique',
      techniqueId: fxId,
      version: item.fxVersion,
      techniqueVersion: item.fxVersion,
      intent: item.purpose === 'reference' ? 'reference' : 'apply',
      label: item.name,
    }
  }
  if ((item.source === 'asset' || !item.source) && item.assetId) {
    return {
      id: `asset:${item.assetId}`,
      role: 'context',
      kind: 'asset',
      assetId: item.assetId,
      purpose: item.purpose as 'unspecified' | 'visual' | 'reference' | 'audio' | 'information' | undefined,
      note: item.note,
      label: item.name,
    }
  }
  if (item.fileId) {
    return {
      id: `upload:${item.fileId}`,
      role: 'context',
      kind: 'upload',
      fileId: item.fileId,
      name: item.name,
      purpose: item.purpose as 'visual' | 'reference' | 'audio' | 'information' | undefined,
      mimeType: item.mimeType,
      label: item.name,
    }
  }
  return null
}

/** 同一次删除同步到草稿附件和快照。保留未完成上传、目标截图及其版本信息。 */
export function removeDraftReferences(draft: SessionDraft, ids: Set<string>): Partial<SessionDraft> {
  const attachments = draft.attachments.filter((item) => {
    const ref = draftAttachmentToReference(item)
    return !ref || !ids.has(ref.id)
  })
  const snapshot = draft.targetSnapshot
  const references = snapshot?.references?.filter((item) => item.role === 'target' || !ids.has(item.id))
  return {
    ...(attachments.length !== draft.attachments.length ? { attachments } : {}),
    ...(snapshot && references && references.length !== snapshot.references?.length
      ? { targetSnapshot: { ...snapshot, references } } : {}),
  }
}
