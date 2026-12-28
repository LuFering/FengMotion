import type { TaskRequest } from '@/api/studioApi'
import type { TaskRecord } from '@/features/creation/hooks/useAgentTasks'

/** 真实任务的项目归属来自记录本身，旧演示请求中的 projectId 不能代替它。 */
export function isProjectTask(record: TaskRecord, projectId: string) {
  return record.task.mock === false && record.projectId === projectId
}

/** 项目元数据里计算总帧数所需的最小结构（不依赖演示数据）。 */
export interface ProjectFrameMetadata {
  /** 当前成片时长（秒）；无成片为 0。 */
  duration?: number
  settings?: { fps?: number } | null
}

const positiveNumber = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null

/** 真实项目元数据 → 总帧数；缺时长或帧率时返回 0（明确不可用，不拿演示片长补齐）。 */
export function projectTotalFrames(project: ProjectFrameMetadata | null | undefined): number {
  const duration = positiveNumber(project?.duration)
  const fps = positiveNumber(project?.settings?.fps)
  if (duration === null || fps === null) return 0
  return Math.round(duration * fps)
}

/**
 * 场景版本 film 快照 → 总帧数。
 *
 * <p>只读真实声明过的时间字段：`output.durationInFrames`，或 `scenes[].durationSeconds` 之和 × 帧率。
 * 读不到返回 null（不可用），不按默认帧率猜。</p>
 */
export function filmTotalFrames(film: unknown): number | null {
  if (!film || typeof film !== 'object') return null
  const value = film as Record<string, unknown>
  const output = value.output && typeof value.output === 'object'
    ? value.output as Record<string, unknown>
    : null
  const direct = positiveNumber(output?.durationInFrames) ?? positiveNumber(value.durationInFrames)
  if (direct !== null) return Math.round(direct)
  const scenes = Array.isArray(value.scenes) ? value.scenes : null
  const fps = positiveNumber(output?.fps) ?? positiveNumber(value.fps)
  if (!scenes || scenes.length === 0 || fps === null) return null
  let seconds = 0
  for (const scene of scenes) {
    if (!scene || typeof scene !== 'object') return null
    const duration = positiveNumber((scene as Record<string, unknown>).durationSeconds)
    if (duration === null) return null
    seconds += duration
  }
  return Math.round(seconds * fps)
}

/** 没有真实初始定位帧时从 0 开始，不借用演示片帧率伪造片头偏移。 */
export const INITIAL_FRAME = 0

/**
 * 打开某场时定位到该场有画面的位置：最多进入 1 秒，短镜头按 45% 取。
 * 传入真实项目帧率时才按 1 秒封顶；缺帧率只按真实时长的 45% 取，不借用演示帧率。
 */
export const scenePreviewOffset = (durationFrames: number, fps?: number | null) => {
  if (!Number.isFinite(durationFrames) || durationFrames <= 0) return 0
  const mid = Math.round(durationFrames * 0.45)
  const validFps = positiveNumber(fps)
  return validFps === null ? mid : Math.min(Math.round(validFps), mid)
}

export type PendingSubmit = { key: string; messageId: string; prompt: string; request: TaskRequest; status: 'waiting' | 'cancelled' }

export function readFeedbackQueue(projectId: string): { items: PendingSubmit[]; hold: boolean } {
  try {
    const value = JSON.parse(sessionStorage.getItem(`fm-feedback-queue:${projectId}`) ?? 'null') as { items?: PendingSubmit[]; hold?: boolean } | null
    return { items: Array.isArray(value?.items) ? value.items.filter((item) => item.request?.projectId === projectId && ['waiting', 'cancelled'].includes(item.status)) : [], hold: value?.hold === true }
  } catch { return { items: [], hold: false } }
}

export function readCorrectionAttempt(projectId: string): { key: string; id: string } | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(`fm-correction-attempt:${projectId}`) ?? 'null') as { key?: unknown; id?: unknown } | null
    return typeof value?.key === 'string' && value.key.length <= 100_000 && typeof value.id === 'string' && /^[0-9a-f-]{36}$/i.test(value.id)
      ? { key: value.key, id: value.id } : null
  } catch { return null }
}
