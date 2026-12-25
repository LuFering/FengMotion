import { useLayoutEffect, useRef, useState } from 'react'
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
/** 单媒体文件上限：64 MiB（与后端 UploadReferences.MAX_BYTES 一致）。 */
export const MAX_MEDIA_BYTES = 64 * 1024 * 1024
/** 单文档文件（.md / .txt）上限：4 MiB（与后端 UploadReferences.MAX_DOCUMENT_BYTES 一致）。 */
export const MAX_DOCUMENT_BYTES = 4 * 1024 * 1024
/** 单字幕/歌词文件（.srt / .lrc）上限：2 MiB（与后端 CaptionFiles.MAX_SRT_BYTES 一致）。 */
export const MAX_SUBTITLE_BYTES = 2 * 1024 * 1024
/** 本轮已挂+本批上传总大小上限：256 MiB（与后端 UploadReferences.MAX_TOTAL_BYTES 一致）。 */
export const MAX_TOTAL_UPLOAD_BYTES = 256 * 1024 * 1024

/** 记录本会话上传成功的文件字节数（用于估算已挂引用总大小，前端预检不发起无谓上传）。 */
const uploadedFileBytes = new Map<string, number>()

function fileSizeOf(file: { size?: number }): number {
  return typeof file.size === 'number' && Number.isFinite(file.size) && file.size >= 0 ? file.size : 0
}

/** 按扩展名返回单文件大小上限（与后端 UploadReferences / CaptionFiles 保持同一口径）。 */
export function maxBytesForUploadFile(file: { name?: string }): { limitBytes: number; kindLabel: string } {
  const name = (file.name ?? '').toLowerCase()
  const dot = name.lastIndexOf('.')
  const ext = dot >= 0 ? name.slice(dot + 1) : ''
  if (ext === 'srt' || ext === 'lrc') return { limitBytes: MAX_SUBTITLE_BYTES, kindLabel: '字幕/歌词文件' }
  if (ext === 'md' || ext === 'txt') return { limitBytes: MAX_DOCUMENT_BYTES, kindLabel: '文档文件' }
  return { limitBytes: MAX_MEDIA_BYTES, kindLabel: '媒体文件' }
}

function formatMiB(bytes: number): string {
  return `${Math.round(bytes / (1024 * 1024))} MiB`
}

export interface ScopedUploadBatchInput {
  items: Array<{ file: File; purpose?: UploadPurpose }>
  existingUploadCount: number
  pendingForScope: number
  /** 当前会话已挂上传引用的已知总字节数（可选，缺省按 0 计）。 */
  existingUploadBytes?: number
  /** 当前会话仍在上传中的字节数（可选，缺省按 0 计）。 */
  pendingBytesForScope?: number
  originScope: UploadReferenceScope
  isScopeStillActive: () => boolean
  uploadAttachment: (file: File) => Promise<{ fileId: string; mimeType: string }>
  onPendingDelta: (delta: number) => void
  onPendingBytesDelta?: (deltaBytes: number) => void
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
  existingUploadBytes = 0,
  pendingBytesForScope = 0,
  originScope,
  isScopeStillActive,
  uploadAttachment,
  onPendingDelta,
  onPendingBytesDelta,
  onAdd,
  onNotice,
}: ScopedUploadBatchInput): Promise<{ ok: number; failed: number; dropped: number; ids: string[] }> {
  if (items.length === 0) return { ok: 0, failed: 0, dropped: 0, ids: [] }
  const room = Math.max(0, MAX_UPLOADS - existingUploadCount - pendingForScope)
  const unsupported = items.filter((item) => !isSupportedUploadAttachment({ mimeType: item.file.type, name: item.file.name }))
  const supported = items.filter((item) => isSupportedUploadAttachment({ mimeType: item.file.type, name: item.file.name }))
  const oversized: Array<{ name: string; limitBytes: number; kindLabel: string }> = []
  const withinFileLimit: Array<{ file: File; purpose?: UploadPurpose }> = []
  for (const item of supported) {
    const size = fileSizeOf(item.file)
    const { limitBytes, kindLabel } = maxBytesForUploadFile(item.file)
    if (size > limitBytes) {
      oversized.push({ name: item.file.name, limitBytes, kindLabel })
    } else {
      withinFileLimit.push(item)
    }
  }
  const candidates = withinFileLimit.slice(0, room)
  const dropped = Math.max(0, withinFileLimit.length - candidates.length)
  let runningTotalBytes = Math.max(0, existingUploadBytes) + Math.max(0, pendingBytesForScope)
  const accepted: Array<{ file: File; purpose?: UploadPurpose }> = []
  const overTotal: Array<{ file: File; purpose?: UploadPurpose }> = []
  for (const item of candidates) {
    const size = fileSizeOf(item.file)
    if (runningTotalBytes + size > MAX_TOTAL_UPLOAD_BYTES) {
      overTotal.push(item)
      continue
    }
    runningTotalBytes += size
    accepted.push(item)
  }
  if (unsupported.length) onNotice?.(`「${unsupported.map((item) => item.file.name).join('」「')}」暂不支持：支持 PNG/JPEG/WebP/GIF 图片、MP4/MOV/WebM 视频、MP3/WAV/M4A/FLAC/OGG/AAC 音频、SRT/LRC 字幕歌词与 MD/TXT 文档。`)
  for (const item of oversized) {
    onNotice?.(`「${item.name}」超过${item.kindLabel}单文件上限（最大 ${formatMiB(item.limitBytes)}），未上传。`)
  }
  if (overTotal.length) {
    onNotice?.(`「${overTotal.map((item) => item.file.name).join('」「')}」超出上传文件总大小上限（合计最大 ${formatMiB(MAX_TOTAL_UPLOAD_BYTES)}），未上传。`)
  }
  if (dropped > 0) onNotice?.(`一次最多带 ${MAX_UPLOADS} 个上传文件，多出的没有添加。`)
  let ok = 0
  let failed = unsupported.length + oversized.length + overTotal.length
  const ids: string[] = []
  if (accepted.length === 0) return { ok, failed, dropped, ids }
  const acceptedBytes = accepted.reduce((sum, item) => sum + fileSizeOf(item.file), 0)
  onPendingDelta(accepted.length)
  if (acceptedBytes > 0) onPendingBytesDelta?.(acceptedBytes)
  await Promise.all(accepted.map((item) => {
    const size = fileSizeOf(item.file)
    return uploadAttachment(item.file)
      .then((uploaded: { fileId: string; mimeType: string }) => {
        const id = `upload:${uploaded.fileId}`
        if (size > 0) uploadedFileBytes.set(id, size)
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
      .finally(() => {
        onPendingDelta(-1)
        if (size > 0) onPendingBytesDelta?.(-size)
      })
  }))
  return { ok, failed, dropped, ids }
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
  useLayoutEffect(() => { activeKeyRef.current = activeKey }, [activeKey])
  const pendingByScopeRef = useRef(pendingByScope)
  const pendingBytesByScopeRef = useRef<Record<string, number>>({})

  const addItems = async (items: Array<{ file: File; purpose?: UploadPurpose }>): Promise<{ ok: number; failed: number; dropped: number; ids: string[] }> => {
    if (!onAdd || items.length === 0) return { ok: 0, failed: 0, dropped: 0, ids: [] }
    const originScope: UploadReferenceScope = { projectId, sessionId: sessionId ?? null }
    const originKey = uploadScopeKey(originScope.projectId, originScope.sessionId)
    const uploadRefs = references.filter((ref) => ref.kind === 'upload')
    const existing = uploadRefs.length
    const existingBytes = uploadRefs.reduce((sum, ref) => sum + (uploadedFileBytes.get(ref.id) ?? 0), 0)
    const pendingForOrigin = pendingByScopeRef.current[originKey] ?? 0
    const pendingBytesForOrigin = pendingBytesByScopeRef.current[originKey] ?? 0
    return runScopedUploadBatch({
      items,
      existingUploadCount: existing,
      pendingForScope: pendingForOrigin,
      existingUploadBytes: existingBytes,
      pendingBytesForScope: pendingBytesForOrigin,
      originScope,
      isScopeStillActive: () => activeKeyRef.current === originKey,
      uploadAttachment: (file) => studioHttpApi().chat.uploadAttachment(file),
      onPendingDelta: (delta) => {
        const prev = pendingByScopeRef.current
        const nextCount = Math.max(0, (prev[originKey] ?? 0) + delta)
        const next = { ...prev, [originKey]: nextCount }
        if (!nextCount) delete next[originKey]
        // 同一帧内多次选择也要计入已占用名额，不能等到 React 提交下一帧。
        pendingByScopeRef.current = next
        setPendingByScope(next)
      },
      onPendingBytesDelta: (deltaBytes) => {
        const prev = pendingBytesByScopeRef.current
        const nextBytes = Math.max(0, (prev[originKey] ?? 0) + deltaBytes)
        const next = { ...prev, [originKey]: nextBytes }
        if (!nextBytes) delete next[originKey]
        pendingBytesByScopeRef.current = next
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
