import type { CreationScope } from '@/api/workflowContext'
import type { AgentReference } from '@/api/studioApi'
import type { StageVisual } from '@/features/workbench/model/stageVisual'
import type { TimeSpan } from '@/features/workbench/model/timeRange'
import type { TargetSnapshot } from '@/features/chat/model/draft/draftTypes'
import type { FrameCapture } from '@/features/workbench/model/frameCapture'
import { restoredFrameCapture } from '@/features/workbench/model/restoredFrameCapture'

export type ExecutableLocalTargetResult =
  | { status: 'valid_frame'; target: AgentReference; image: string; capture?: FrameCapture }
  | { status: 'valid_span'; target: AgentReference; span: TimeSpan }
  | { status: 'unsupported_target'; target: AgentReference; reason: string }
  | { status: 'none' }

/**
 * 严格按提交能力和有效性判断目标：
 * 绝不凭 kind !== 'project' 盲目放行，杜绝把不可执行的目标滑入无范围的整片修改。
 */
export function evaluateExecutableLocalTarget(
  references: AgentReference[],
  viewedPreview: StageVisual | null,
  capturedPreviewCurrent: { id: string; image: string } | null,
  previewDuration: number,
  timelineManifest: any,
  persisted?: { projectId: string; snapshot: TargetSnapshot | null }
): ExecutableLocalTargetResult {
  const target = references.find((ref) => ref.role === 'target' && ref.kind !== 'project')
  if (!target) return { status: 'none' }

  // 1. 检查是否为画面单帧/框选区域修改
  if (target.kind === 'preview' && target.endTimeSeconds === undefined && (target.timeSeconds !== undefined || target.bbox || target.id.endsWith(':image:'))) {
    if (!viewedPreview || target.source?.visualId !== viewedPreview.id) {
      return { status: 'unsupported_target', target, reason: '引用画面已不可用或已切换版本，请重新在当前画面中选择或框选。' }
    }
    if (!capturedPreviewCurrent?.image || capturedPreviewCurrent.id !== target.id) {
      const capture = persisted ? restoredFrameCapture(persisted.snapshot, target, persisted.projectId, viewedPreview) : null
      if (capture) return { status: 'valid_frame', target, image: capture.image, capture }
      return { status: 'unsupported_target', target, reason: '所引用画面未提取到有效图像快照，请重新选择或框选画面。' }
    }
    return { status: 'valid_frame', target, image: capturedPreviewCurrent.image }
  }

  // 2. 检查是否为时间选区修改
  if (target.kind === 'preview' && typeof target.timeSeconds === 'number' && typeof target.endTimeSeconds === 'number' && target.endTimeSeconds > target.timeSeconds) {
    if (!viewedPreview || target.source?.visualId !== viewedPreview.id) {
      return { status: 'unsupported_target', target, reason: '选区所属的视频已改变或不可用，请重新在当前视频中选择时间范围。' }
    }
    if (target.id.startsWith('clip:')) {
      const clipStillMatches = timelineManifest?.tracks?.some((track: any) => track.clips.some((clip: any) =>
        target.id === `clip:${JSON.stringify([viewedPreview.id, track.id, clip.id])}` &&
        Math.abs(clip.start - target.timeSeconds!) < 0.001 &&
        Math.abs(Math.min(previewDuration, clip.start + clip.duration) - target.endTimeSeconds!) < 0.001,
      ))
      if (!clipStillMatches) {
        return { status: 'unsupported_target', target, reason: '所引用片段的轨道信息已变化或不可用，请重新选择片段。' }
      }
    }
    return { status: 'valid_span', target, span: { start: target.timeSeconds, end: target.endTimeSeconds } }
  }

  // 3. 不属于上述任何可提交的局部目标（例如 artifact、缺少必要时间/图像属性、或 scene 目标）
  return {
    status: 'unsupported_target',
    target,
    reason: `目标「${target.label || target.kind}」暂不支持作为局部修改范围提交。请选择时间段或画面区域，或确认整片修改。`,
  }
}

/* ── R5 F3：结构化范围 scope（契约 frontend-cross-module §12.2）──────────────
   界面胶囊、提交请求与测试共用这几个纯函数：显示的目标就是发出的目标。 */

export type ScopeKind = CreationScope['kind']

export interface ScopeInput {
  kind: ScopeKind
  baseVersion: number
  /** 时间段（秒，相对当前预览开头）；kind=timeRange 必填 */
  span?: TimeSpan | null
  /** 截帧时的播放头（秒）；region / frame 必填 */
  atSeconds?: number | null
  /** F2 截帧给出的视频像素区域（优先于 bboxNorm，见 model/frameCapture） */
  regionPx?: { x: number; y: number; width: number; height: number } | null
  /** 相对画面内容区的 0～1 归一化框（契约 §6.2）；没有 regionPx 时用它换算 */
  bboxNorm?: { x: number; y: number; w: number; h: number } | null
  /** 视频真实像素尺寸（videoWidth/Height）；region / frame 必填 */
  frameWidth?: number | null
  frameHeight?: number | null
}

export type ScopeBuild = { ok: true; scope: CreationScope } | { ok: false; reason: string }

const ms = (seconds: number) => Math.round(seconds * 1000)

/** 按 §12.2 组装 scope：毫秒、视频像素坐标；缺必填字段时明确报错，不发残缺范围。 */
export function buildCreationScope(input: ScopeInput): ScopeBuild {
  const { kind, baseVersion, span, atSeconds, regionPx, bboxNorm, frameWidth, frameHeight } = input
  if (!Number.isSafeInteger(baseVersion) || baseVersion < 1) return { ok: false, reason: '无法确认基准版本，请先切到当前版本后再选择目标。' }
  if (kind === 'timeRange') {
    if (!span || !(span.start >= 0) || !(span.end > span.start)) return { ok: false, reason: '时间段无效，请重新拖选。' }
    return { ok: true, scope: { kind, baseVersion, timeRange: { startMs: ms(span.start), endMs: ms(span.end) } } }
  }
  if (typeof atSeconds !== 'number' || !Number.isFinite(atSeconds) || atSeconds < 0) {
    return { ok: false, reason: '引用画面缺少截帧时间，请重新引用当前帧。' }
  }
  if (!frameWidth || !frameHeight || frameWidth <= 0 || frameHeight <= 0) {
    return { ok: false, reason: '画面尺寸尚未就绪，请等预览加载后重新引用。' }
  }
  const base: CreationScope = { kind, baseVersion, atMs: ms(atSeconds), frameWidth: Math.round(frameWidth), frameHeight: Math.round(frameHeight) }
  if (kind === 'frame') return { ok: true, scope: base }
  if (regionPx) {
    const x = Math.max(0, Math.round(regionPx.x)), y = Math.max(0, Math.round(regionPx.y))
    const width = Math.min(Math.round(frameWidth) - x, Math.round(regionPx.width))
    const height = Math.min(Math.round(frameHeight) - y, Math.round(regionPx.height))
    if (width <= 0 || height <= 0) return { ok: false, reason: '框选区域太小，请重新框选。' }
    return { ok: true, scope: { ...base, region: { x, y, width, height } } }
  }
  if (!bboxNorm) return { ok: false, reason: '框选区域缺失，请重新框选。' }
  const clamp = (v: number) => Math.min(1, Math.max(0, v))
  const x0 = clamp(bboxNorm.x), y0 = clamp(bboxNorm.y)
  const x1 = clamp(bboxNorm.x + bboxNorm.w), y1 = clamp(bboxNorm.y + bboxNorm.h)
  const region = {
    x: Math.round(x0 * frameWidth),
    y: Math.round(y0 * frameHeight),
    width: Math.round((x1 - x0) * frameWidth),
    height: Math.round((y1 - y0) * frameHeight),
  }
  if (region.width <= 0 || region.height <= 0) return { ok: false, reason: '框选区域太小，请重新框选。' }
  return { ok: true, scope: { ...base, region } }
}

/** 目标是在哪个项目、哪个版本、哪条视频上指认的。 */
export interface TargetIdentity { projectId: string | null | undefined; visualId: string | null | undefined; version: number | null | undefined }

/**
 * F3-3：草稿恢复或切版本时核对目标身份。项目、视频、版本任何一项对不上（或无从核对）即作废，
 * 不让旧选区悄悄作用到新视频（规格第十二节）。
 */
export function targetStillApplies(saved: TargetIdentity, current: TargetIdentity): boolean {
  if (!saved.projectId || !saved.visualId || saved.version === null || saved.version === undefined) return false
  return saved.projectId === current.projectId && saved.visualId === current.visualId && saved.version === current.version
}

/**
 * F3-7：后端回显的实际范围与发送时是否一致。旧后端不回显（null/undefined）视为无从核对，不报不同。
 * 时间允许 1 帧级误差（40ms），像素允许 2px 取整误差。
 */
export function scopeDiffers(sent: CreationScope | null | undefined, echoed: CreationScope | null | undefined): boolean {
  if (echoed === undefined || echoed === null) return false
  if (!sent) return true
  const near = (a: number | undefined, b: number | undefined, tol: number) => (a === undefined && b === undefined) || (a !== undefined && b !== undefined && Math.abs(a - b) <= tol)
  if (sent.kind !== echoed.kind || sent.baseVersion !== echoed.baseVersion) return true
  if (!near(sent.timeRange?.startMs, echoed.timeRange?.startMs, 40) || !near(sent.timeRange?.endMs, echoed.timeRange?.endMs, 40)) return true
  if (!near(sent.atMs, echoed.atMs, 40)) return true
  const r1 = sent.region, r2 = echoed.region
  if (Boolean(r1) !== Boolean(r2)) return true
  if (r1 && r2 && (!near(r1.x, r2.x, 2) || !near(r1.y, r2.y, 2) || !near(r1.width, r2.width, 2) || !near(r1.height, r2.height, 2))) return true
  return false
}

/** 实际范围与所选不同时追加在结论旁的提示（F3-7）。 */
export const SCOPE_MISMATCH_NOTE = '实际修改范围与所选不同'
