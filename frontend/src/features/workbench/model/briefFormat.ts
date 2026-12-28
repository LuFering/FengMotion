/** 工作台画面规格纯模型：画幅预设、规格归一化与展示文案，不写入对话正文。 */
export const briefFormats = [
  { label: '横屏', ratio: '16:9', width: 16, height: 9 },
  { label: '竖屏', ratio: '9:16', width: 9, height: 16 },
  { label: '方形', ratio: '1:1', width: 1, height: 1 },
] as const

export type BriefFormat = typeof briefFormats[number]

export interface PictureSpec {
  width: number
  height: number
  fps: number
  targetDurationMs: number
}

export const DEFAULT_PICTURE_SPEC: PictureSpec = {
  width: 1920,
  height: 1080,
  fps: 30,
  targetDurationMs: 0,
}

/** 尺寸与帧率来自项目；旧接口或未显式设置时回退默认 1920×1080 · 30 fps。 */
export function projectSpec(settings?: PictureSpec, targetSeconds?: number): PictureSpec {
  return {
    width: settings?.width && settings.width > 0 ? settings.width : DEFAULT_PICTURE_SPEC.width,
    height: settings?.height && settings.height > 0 ? settings.height : DEFAULT_PICTURE_SPEC.height,
    fps: settings?.fps && settings.fps > 0 ? settings.fps : DEFAULT_PICTURE_SPEC.fps,
    targetDurationMs: Math.max(0, settings?.targetDurationMs ?? Math.round((targetSeconds ?? 0) * 1000)),
  }
}

export function aspectOf(spec: PictureSpec) {
  return briefFormats.find(f => f.width * spec.height === f.height * spec.width)
}

export function resizeSpec(spec: PictureSpec, format: BriefFormat, edge = Math.min(spec.width, spec.height)): PictureSpec {
  const unit = edge / Math.min(format.width, format.height)
  return { ...spec, width: Math.round(format.width * unit), height: Math.round(format.height * unit) }
}

export function specSummary(spec: PictureSpec) {
  return `${spec.width} × ${spec.height} · ${spec.fps} fps` +
    (spec.targetDurationMs ? ` · ${spec.targetDurationMs / 1000} 秒` : '')
}

export function sameSpec(a: PictureSpec, b: PictureSpec): boolean {
  return a.width === b.width && a.height === b.height && a.fps === b.fps && a.targetDurationMs === b.targetDurationMs
}

export function canStartBrief(draft: string) {
  return !draft.trim()
}

export function withExample(draft: string, example: string) {
  return canStartBrief(draft) ? example : draft
}
