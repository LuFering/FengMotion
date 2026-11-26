/**
 * 上传附件的用途（首页 / 对话 / 工作台三处输入框共用，纯函数）。
 *
 * 缺省：音频 = 用作音频，图片 / 视频 = 用于画面；用户可改成「仅参考」——
 * 后端把它放进不写回的 reference-uploads/，只供 Agent 查看，不进成片。
 * 选项与后端 UploadReferences 的约束一致：图片不能当音频，音频不能当画面。
 */
export type UploadPurpose = 'visual' | 'audio' | 'reference'

export const UPLOAD_PURPOSE_LABEL: Record<UploadPurpose, string> = {
  visual: '用于画面',
  audio: '用作音频',
  reference: '仅参考',
}

const isAudio = (mimeType: string | undefined) => (mimeType ?? '').startsWith('audio/')

/** 缺省用途（没选过时）。 */
export function defaultUploadPurpose(mimeType: string | undefined): Exclude<UploadPurpose, 'reference'> {
  return isAudio(mimeType) ? 'audio' : 'visual'
}

/** 当前生效的用途：选过「仅参考」就尊重，其余回到缺省（防止旧值与类型不符）。 */
export function effectiveUploadPurpose(mimeType: string | undefined, purpose: string | undefined): UploadPurpose {
  return purpose === 'reference' ? 'reference' : defaultUploadPurpose(mimeType)
}

/** 下拉里的两个选项：缺省用途 + 仅参考。 */
export function uploadPurposeOptions(mimeType: string | undefined): { value: UploadPurpose; label: string; title: string }[] {
  const main = defaultUploadPurpose(mimeType)
  return [
    { value: main, label: UPLOAD_PURPOSE_LABEL[main], title: main === 'audio' ? '作为成片音轨' : '放进成片画面' },
    { value: 'reference', label: UPLOAD_PURPOSE_LABEL.reference, title: '只给 AI 看，不放进成片' },
  ]
}
