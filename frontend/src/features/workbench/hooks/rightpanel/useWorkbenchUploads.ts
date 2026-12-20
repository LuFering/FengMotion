import { useRef, useState } from 'react'
import { studioHttpApi } from '@/api'
import type { AgentReference } from '@/api/studioApi'
import { isSupportedUploadAttachment, uploadPurposeOf } from '@/features/chat/model/sendRequest'
import { UPLOAD_PURPOSE_LABEL, type UploadPurpose } from '@/features/chat/model/uploadPurpose'

/** 上传引用的显示名：文件名 · 用途（切换用途时同步改写） */
export const uploadRefLabel = (name: string, purpose: UploadPurpose | 'information') =>
  `${name} · ${purpose === 'information' ? '字幕/资料' : UPLOAD_PURPOSE_LABEL[purpose]}`

/** 工作台一次最多带的上传文件数（与后端 UploadReferences.MAX_UPLOADS 一致）。 */
const MAX_UPLOADS = 6

/**
 * 工作台输入框的「上传图片 / 视频 / 音频」：选中即上传，完成后作为 kind=upload 引用加进引用条，
 * 随修改请求送达后端（复制进工作稿 public/uploads/，画面用途必须出现在成片里）。
 *
 * <p>上传中 busy=true，提交入口据此拦住；失败的文件不加引用，只如实提示原因。</p>
 */
export function useWorkbenchUploads({ references, onAdd, onNotice }: {
  references: AgentReference[]
  onAdd?: (refs: AgentReference[]) => void
  onNotice?: (message: string) => void
}) {
  const [pending, setPending] = useState(0)
  const inputRef = useRef<HTMLInputElement | null>(null)

  const addItems = async (items: Array<{ file: File; purpose?: UploadPurpose }>): Promise<{ ok: number; failed: number; ids: string[] }> => {
    if (!onAdd || items.length === 0) return { ok: 0, failed: 0, ids: [] }
    const existing = references.filter((ref) => ref.kind === 'upload').length
    const room = Math.max(0, MAX_UPLOADS - existing - pending)
    const unsupported = items.filter((item) => !isSupportedUploadAttachment({ mimeType: item.file.type, name: item.file.name }))
    const accepted = items.filter((item) => isSupportedUploadAttachment({ mimeType: item.file.type, name: item.file.name })).slice(0, room)
    if (unsupported.length) onNotice?.(`「${unsupported.map((item) => item.file.name).join('」「')}」暂不支持：支持 PNG/JPEG/WebP/GIF 图片、MP4/MOV/WebM 视频、MP3/WAV/M4A/FLAC/OGG/AAC 音频、SRT/LRC 字幕歌词与 MD/TXT 文档。`)
    if (items.length - unsupported.length > accepted.length) onNotice?.(`一次最多带 ${MAX_UPLOADS} 个上传文件，多出的没有添加。`)
    let ok = 0
    let failed = unsupported.length
    const ids: string[] = []
    if (accepted.length === 0) return { ok, failed, ids }
    setPending((n) => n + accepted.length)
    await Promise.all(accepted.map((item) =>
      studioHttpApi().chat.uploadAttachment(item.file)
        .then((uploaded: { fileId: string; mimeType: string }) => {
          const id = `upload:${uploaded.fileId}`
          const purpose = item.purpose ?? uploadPurposeOf({ name: item.file.name, mimeType: uploaded.mimeType })
          onAdd([{ id, role: 'context', kind: 'upload', fileId: uploaded.fileId,
            name: item.file.name, purpose, mimeType: uploaded.mimeType, label: uploadRefLabel(item.file.name, purpose) }])
          ids.push(id)
          ok += 1
        })
        .catch((cause: unknown) => {
          failed += 1
          const reason = cause instanceof Error && cause.message.trim() ? cause.message.trim() : '上传失败'
          onNotice?.(`「${item.file.name}」上传失败：${reason}。没有加入这次修改。`)
        })
        .finally(() => setPending((n) => Math.max(0, n - 1))),
    ))
    return { ok, failed, ids }
  }

  const addFiles = (files: File[], purposeOverride?: UploadPurpose) => {
    void addItems(files.map((file) => ({ file, purpose: purposeOverride })))
  }

  /** 打开文件选择框：只在事件里调用（菜单点击），渲染期不读 ref。 */
  const openPicker = () => { inputRef.current?.click() }

  return { busy: pending > 0, pending, inputRef, openPicker, addFiles, addItems, available: Boolean(onAdd) }
}
