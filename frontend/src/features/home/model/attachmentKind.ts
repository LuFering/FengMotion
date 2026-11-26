export type HomeAttachmentKind = 'file' | 'image' | 'video'

const IMAGE_EXT = /\.(png|jpe?g|webp|gif)$/i
const VIDEO_EXT = /\.(mp4|mov|webm)$/i

/** 附件类型以文件本身（MIME，缺失时看扩展名）为准；入口指定的类型只在认不出时兜底。
    首页从「文件」入口选的 png 也是图片：要显示缩略图，交接到对话后默认用于画面。 */
export function attachmentKindOf(f: { type: string; name: string }, forced?: HomeAttachmentKind): HomeAttachmentKind {
  if (f.type.startsWith('image/') || (!f.type && IMAGE_EXT.test(f.name))) return 'image'
  if (f.type.startsWith('video/') || (!f.type && VIDEO_EXT.test(f.name))) return 'video'
  return forced ?? 'file'
}
