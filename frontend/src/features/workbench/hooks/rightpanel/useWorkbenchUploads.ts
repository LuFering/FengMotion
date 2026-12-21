import { useRef, useState } from 'react'
import { studioHttpApi } from '@/api'
import type { AgentReference } from '@/api/studioApi'
import { isSupportedUploadAttachment, uploadPurposeOf } from '@/features/chat/model/sendRequest'
import { UPLOAD_PURPOSE_LABEL, type UploadPurpose } from '@/features/chat/model/uploadPurpose'
import { uploadScopeKey, type UploadReferenceScope } from '@/features/workbench/hooks/review/useReviewContext'

/** 上传引用的显示名：文件名 · 用途（切换用途时同步改写） */
export const uploadRefLabel = (name: string, purpose: UploadPurpose | 'information') =>
  `${name} · ${purpose === 'information' ? '字幕/资料' : UPLOAD_PURPOSE_LABEL[purpose]}`

/** 工作台一次最多带的上传文件数（与后端 UploadReferences.MAX_UPLOADS 一致）。 */
const MAX_UPLOADS = 6

export interface ScopedUploadBatchInput {
  items: Array<{ file: File; purpose?: UploadPurpose }>
  existingUploadCount: number
  pendingForScope: number
  originScope: UploadReferenceScope
  isScopeStillActive: () => boolean
  uploadAttachment: (file: File) => Promise<{ fileId: string; mimeType: string }>
  onPendingDelta: (delta: number) => void
  onAdd: (refs: AgentReference[], scope?: UploadReferenceScope) => void
  onNotice?: (message: string) => void
}

/**
 * 纯调度函数：捕获发起时刻的 (projectId, sessionId)，上传完成时仅写回原发起会话；
 * 即使中途切换到会话 B，晚到的完成结果也绝不会污染 B，切回 A 即可恢复。
 */
export async function runScopedUploadBatch({
  items,
  existingUploadCount,
  pendingForScope,
  originScope,
  isScopeStillActive,
  uploadAttachment,
  onPendingDelta,
  onAdd,
  onNotice,
}: ScopedUploadBatchInput): Promise<{ ok: number; failed: number; ids: string[] }> {
  if (items.length === 0) return { ok: 0, failed: 0, ids: [] }
  const room = Math.max(0, MAX_UPLOADS - existingUploadCount - pendingForScope)
  const unsupported = items.filter((item) => !isSupportedUploadAttachment({ mimeType: item.file.type, name: item.file.name }))
  const accepted = items.filter((item) => isSupportedUploadAttachment({ mimeType: item.file.type, name: item.file.name })).slice(0, room)
  if (unsupported.length) onNotice?.(`「${unsupported.map((item) => item.file.name).join('」「')}」暂不支持：支持 PNG/JPEG/WebP/GIF 图片、MP4/MOV/WebM 视频、MP3/WAV/M4A/FLAC/OGG/AAC 音频、SRT/LRC 字幕歌词与 MD/TXT 文档。`)
  if (items.length - unsupported.length > accepted.length) onNotice?.(`一次最多带 ${MAX_UPLOADS} 个上传文件，多出的没有添加。`)
  let ok = 0
  let failed = unsupported.length
  const ids: string[] = []
  if (accepted.length === 0) return { ok, failed, ids }
  onPendingDelta(accepted.length)
  await Promise.all(accepted.map((item) =>
    uploadAttachment(item.file)
      .then((uploaded: { fileId: string; mimeType: string }) => {
        const id = `upload:${uploaded.fileId}`
        const purpose = item.purpose ?? uploadPurposeOf({ name: item.file.name, mimeType: uploaded.mimeType })
        onAdd([{
          id,
          role: 'context',
          kind: 'upload',
          fileId: uploaded.fileId,
          name: item.file.name,
          purpose,
          mimeType: uploaded.mimeType,
          label: uploadRefLabel(item.file.name, purpose),
        }], originScope)
        ids.push(id)
        ok += 1
      })
      .catch((cause: unknown) => {
        failed += 1
        if (isScopeStillActive()) {
          const reason = cause instanceof Error && cause.message.trim() ? cause.message.trim() : '上传失败'
          onNotice?.(`「${item.file.name}」上传失败：${reason}。没有加入这次修改。`)
        }
      })
      .finally(() => onPendingDelta(-1)),
  ))
  return { ok, failed, ids }
}

/**
 * 工作台输入框的「上传图片 / 视频 / 音频」：选中即上传，完成后作为 kind=upload 引用写入发起时的
 * (projectId, sessionId) 作用域，随修改请求送达后端。
 *
 * <p>上传中当前会话 busy=true，提交入口据此拦住；中途切会话后，晚到的上传结果只落回原会话，
 * 不会泄漏到新会话；切回原会话即自动恢复。</p>
 */
export function useWorkbenchUploads({ projectId, sessionId = null, references, onAdd, onNotice }: {
  projectId?: string
  sessionId?: string | null
  references: AgentReference[]
  onAdd?: (refs: AgentReference[], scope?: UploadReferenceScope) => void
  onNotice?: (message: string) => void
}) {
  const [pendingByScope, setPendingByScope] = useState<Record<string, number>>({})
  const inputRef = useRef<HTMLInputElement | null>(null)
  const activeKey = uploadScopeKey(projectId, sessionId)
  const activeKeyRef = useRef(activeKey)
  activeKeyRef.current = activeKey
  const pendingByScopeRef = useRef(pendingByScope)
  pendingByScopeRef.current = pendingByScope

  const addItems = async (items: Array<{ file: File; purpose?: UploadPurpose }>): Promise<{ ok: number; failed: number; ids: string[] }> => {
    if (!onAdd || items.length === 0) return { ok: 0, failed: 0, ids: [] }
    const originScope: UploadReferenceScope = { projectId, sessionId: sessionId ?? null }
    const originKey = uploadScopeKey(originScope.projectId, originScope.sessionId)
    const existing = references.filter((ref) => ref.kind === 'upload').length
    const pendingForOrigin = pendingByScopeRef.current[originKey] ?? 0
    return runScopedUploadBatch({
      items,
      existingUploadCount: existing,
      pendingForScope: pendingForOrigin,
      originScope,
      isScopeStillActive: () => activeKeyRef.current === originKey,
      uploadAttachment: (file) => studioHttpApi().chat.uploadAttachment(file),
      onPendingDelta: (delta) => {
        setPendingByScope((prev) => {
          const nextCount = Math.max(0, (prev[originKey] ?? 0) + delta)
          if (nextCount === 0) {
            if (!(originKey in prev)) return prev
            const copy = { ...prev }
            delete copy[originKey]
            return copy
          }
          return { ...prev, [originKey]: nextCount }
        })
      },
      onAdd,
      onNotice,
    })
  }

  const addFiles = (files: File[], purposeOverride?: UploadPurpose) => {
    void addItems(files.map((file) => ({ file, purpose: purposeOverride })))
  }

  /** 打开文件选择框：只在事件里调用（菜单点击），渲染期不读 ref。 */
  const openPicker = () => { inputRef.current?.click() }

  const pending = pendingByScope[activeKey] ?? 0
  const projectPrefix = `${projectId && projectId.trim() ? projectId.trim() : '__global__'}::`
  const projectPending = Object.entries(pendingByScope).reduce(
    (sum, [key, count]) => (key.startsWith(projectPrefix) ? sum + count : sum),
    0,
  )

  return {
    busy: pending > 0,
    pending,
    projectBusy: projectPending > 0,
    projectPending,
    inputRef,
    openPicker,
    addFiles,
    addItems,
    available: Boolean(onAdd),
  }
}
