import type { AgentReference } from '@/api/studioApi'
import type { DraftAttachment, SessionDraft } from '@/features/chat/model/draft/draftTypes'

/** 把资源库投递到草稿的附件转换成工作台结构化引用。 */
export function draftAttachmentToReference(item: DraftAttachment): AgentReference | null {
  if (item.source === 'ref' && item.refVideoId) {
    const seg = `ref:${item.refVideoId}:${item.refStart ?? 0}-${item.refEnd ?? 0}`
    return {
      id: seg,
      role: 'context',
      kind: 'reference',
      segmentId: seg,
      videoId: item.refVideoId,
      startMs: item.refStart !== undefined ? Math.round(item.refStart * 1000) : undefined,
      endMs: item.refEnd !== undefined ? Math.round(item.refEnd * 1000) : undefined,
      wants: item.refWants,
      label: item.name,
    }
  }
  if (item.source === 'fx' && item.fxId) {
    const id = `fx:${item.fxId}${item.fxVersion ? `@${item.fxVersion}` : ''}`
    return {
      id,
      role: 'context',
      kind: 'technique',
      techniqueId: item.fxId,
      version: item.fxVersion,
      intent: 'apply',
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
