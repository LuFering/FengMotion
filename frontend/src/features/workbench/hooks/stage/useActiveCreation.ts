import { useCallback, useSyncExternalStore } from 'react'
import { studioHttpApi } from '@/api'
import { creationSnapshot, watchCreation } from '@/features/chat/services/creationTurnsStore'
import { isRunningState, type CreationJobLike, type ProgressFrameMeta } from '@/features/chat/model/creationTurn'

export interface ActiveCreationFrameItem {
  key: string
  url: string
  meta: ProgressFrameMeta
}

/** 工作台眼里的「这一轮正在做的创作任务」：计时起点与过程画面都取后端给的值。 */
export interface ActiveCreation {
  requestId: string
  /** 排队中：已受理、还没开跑（计时不走） */
  queued: boolean
  /** 真正开跑的时间（毫秒，后端 startedAt）；旧后端没有时退回创建时间；排队时 null */
  runStartedAt: number | null
  /** 最近一次自检/过程帧；没有为 null */
  frame: ProgressFrameMeta | null
  /** 最新过程帧图片地址（带 etag，etag 不变不重下）；没有帧为 null */
  frameUrl: string | null
  /** 本轮已产出的过程画廊（最新在前，最多 12 张） */
  frames: ActiveCreationFrameItem[]
}

/**
 * 当前工程正在运行的创作任务（N-FE-B）。
 *
 * <p>复用对话页同一份共享轮询（creationTurnsStore：运行中 2 秒、空闲 8 秒），不另起请求。
 * 工作台顶边「运行中 m:ss」原来从「看到在跑」那一刻用本地时钟算起，中途打开工作台会从 0 开始，
 * 和对话里的计时对不上；这里给出后端开跑时间。主预览空态也用这里的过程画面，制作中就能看到实时出图。</p>
 */
export function useActiveCreation(projectId: string | null | undefined): ActiveCreation | null {
  const subscribe = useCallback((cb: () => void) => (projectId ? watchCreation(projectId, null, cb) : () => {}), [projectId])
  const snap = useSyncExternalStore(subscribe, () => creationSnapshot(projectId))
  if (!projectId) return null
  return activeCreationOf(projectId, snap.jobs)
}

function progressFrameUrl(projectId: string, requestId: string, frame: ProgressFrameMeta): string {
  const base = `${studioHttpApi().config.baseUrl}/projects/${encodeURIComponent(projectId)}/creation-jobs/${encodeURIComponent(requestId)}/progress-frame`
  const params = new URLSearchParams()
  params.set('v', frame.etag)
  if (frame.key) params.set('frame', frame.key)
  return `${base}?${params.toString()}`
}

/** 纯函数，便于测试：取最近创建的一个运行中任务。 */
export function activeCreationOf(projectId: string, jobs: CreationJobLike[]): ActiveCreation | null {
  const running = jobs
    .filter((j) => isRunningState(j.state))
    .sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0))[0]
  if (!running) return null
  const queued = running.state !== 'cancelling' && (running.queued === true || running.state === 'queued')
  const created = Date.parse(running.createdAt)
  const began = running.startedAt ? Date.parse(running.startedAt) : NaN
  const runStartedAt = queued ? null : Number.isFinite(began) ? began : Number.isFinite(created) ? created : null
  const pf = running.progressFrame
  const frame = !queued && pf && typeof pf.pass === 'number' && pf.etag ? pf : null
  const frameUrl = frame
    ? `${studioHttpApi().config.baseUrl}/projects/${encodeURIComponent(projectId)}/creation-jobs/${encodeURIComponent(running.requestId)}/progress-frame?v=${encodeURIComponent(frame.etag)}`
    : null
  const rawList = !queued && Array.isArray(running.progressFrames) ? running.progressFrames : []
  const frames: ActiveCreationFrameItem[] = rawList
    .filter((item): item is ProgressFrameMeta => Boolean(item && typeof item.pass === 'number' && item.etag))
    .map((item) => ({
      key: item.key || `${item.pass}:${item.frame}`,
      url: progressFrameUrl(projectId, running.requestId, item),
      meta: item,
    }))
  return { requestId: running.requestId, queued, runStartedAt, frame, frameUrl, frames }
}
