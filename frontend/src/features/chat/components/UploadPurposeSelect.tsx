import { MenuSelect } from '@/shared/components/MenuSelect'
import { effectiveUploadPurpose, uploadPurposeOptions, type UploadPurpose } from '@/features/chat/model/uploadPurpose'

/**
 * 上传附件的用途切换：缺省用途（用于画面 / 用作音频）⇄ 仅参考。
 * 首页、对话、工作台三处输入框共用，口径见 model/uploadPurpose.ts。
 */
export function UploadPurposeSelect({ name, mimeType, purpose, onChange, disabled }: {
  name: string
  mimeType: string | undefined
  purpose: string | undefined
  onChange: (purpose: UploadPurpose) => void
  disabled?: boolean
}) {
  return (
    <MenuSelect quiet label="" className="fm-upload-purpose" ariaLabel={`「${name}」的用途`}
                disabled={disabled}
                value={effectiveUploadPurpose(mimeType, purpose)}
                options={uploadPurposeOptions(mimeType)}
                onChange={(v) => onChange(v as UploadPurpose)} />
  )
}
