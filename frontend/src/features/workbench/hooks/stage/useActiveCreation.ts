import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { studioHttpApi } from '@/api'
import { creationSnapshot, watchCreation, type CreationProgressLive } from '@/features/chat/services/creationTurnsStore'
import { isRunningState, type CreationJobLike, type ProgressFrameMeta } from '@/features/chat/model/creationTurn'

export interface ActiveCreationFrameItem {
  key: string
  url: string
  meta: ProgressFrameMeta
}

/** 工作台实时动态：直接消费后端 SSE 推送的思考、工具与最新阶段叙述，消除无图期间工作台完全静止的问题。 */
export interface ActiveCreationLiveActivity {
  phase: string | null
  activeActivity: string | null
  activeToolName: string | null
  activeToolArgs: string | null
  activeDiagnosticKind?: string | null
  activeDiagnosticDetail?: string | null
  toolCount: number
  reasoningCount: number
  latestNarration: string | null
}

/** 工作台眼里的「这一轮正在做的创作任务」：计时起点、实时动态与过程画面都取后端给的值。 */
export interface ActiveCreation {
  requestId: string
  sessionId: string | null
  /** 排队中：已受理、还没开跑（计时不走） */
  queued: boolean
  /** 已收到停止回执，后端尚在收尾。 */
  cancelling: boolean
  /** 真正开跑的时间（毫秒，后端 startedAt）；旧后端没有时退回创建时间；排队时 null */
  runStartedAt: number | null
  /** 最近一次自检/过程帧；没有为 null */
  frame: ProgressFrameMeta | null
  /** 最新过程帧图片地址（带 etag，etag 不变不重下）；没有帧为 null */
  frameUrl: string | null
  /** 本轮已产出的过程画廊（最新在前，最多 12 张） */
  frames: ActiveCreationFrameItem[]
  /** 实时过程动态（思考 / 工具调用 / 最新叙述）；排队中或尚无信号时仍带基础阶段 */
  liveActivity: ActiveCreationLiveActivity | null
}

/**
 * 当前工程正在运行的创作任务（N-FE-B）。
 *
 * <p>复用对话页同一份共享轮询与 SSE 推送（creationTurnsStore），不另起重复请求。
 * 当检测到本工程存在运行中的会话任务时，自动订阅该会话的毫秒级 SSE 进度流，
 * 让工作台在产出第一张样图之前与之后都能实时反映当前步骤、工具与叙述。</p>
 */
export function useActiveCreation(projectId: string | null | undefined): ActiveCreation | null {
  const subscribe = useCallback((cb: () => void) => (projectId ? watchCreation(projectId, null, cb) : () => {}), [projectId])
  const snap = useSyncExternalStore(subscribe, () => creationSnapshot(projectId))
  const active = projectId ? activeCreationOf(projectId, snap.jobs, snap.progress) : null
  const runningSessionId = active?.sessionId ?? null
  useEffect(() => {
    if (!projectId || !runningSessionId) return
    return watchCreation(projectId, runningSessionId, () => {})
  }, [projectId, runningSessionId])
  return active
}

function progressFrameUrl(projectId: string, requestId: string, frame: ProgressFrameMeta): string {
  const base = `${studioHttpApi().config.baseUrl}/projects/${encodeURIComponent(projectId)}/creation-jobs/${encodeURIComponent(requestId)}/progress-frame`
  const params = new URLSearchParams()
  params.set('v', frame.etag)
  if (frame.key) params.set('frame', frame.key)
  return `${base}?${params.toString()}`
}

function latestLineOf(raw: string | null | undefined): string | null {
  if (!raw || !raw.trim()) return null
  const cleaned = raw.replace(/<question-form[\s\S]*?<\/question-form>/gi, '').trim()
  if (!cleaned) return null
  const lines = cleaned.split(/\n+/).map((s) => s.trim()).filter(Boolean)
  return lines.length > 0 ? lines[lines.length - 1] : null
}

/** 纯函数，便于测试：取最近创建的一个运行中任务。 */
export function activeCreationOf(
  projectId: string,
  jobs: CreationJobLike[],
  progressBySession?: Record<string, CreationProgressLive>,
): ActiveCreation | null {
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
  const sid = running.sessionId ?? null
  const live = sid && progressBySession?.[sid]?.requestId === running.requestId ? progressBySession[sid] : null
  const liveActivity: ActiveCreationLiveActivity | null = queued ? null : {
    phase: running.phase ?? null,
    activeActivity: live?.activeActivity ?? null,
    activeToolName: live?.activeToolName ?? null,
    activeToolArgs: live?.activeToolArgs ?? null,
    activeDiagnosticKind: live?.activeDiagnosticKind ?? null,
    activeDiagnosticDetail: live?.activeDiagnosticDetail ?? null,
    toolCount: live?.toolCalls.length ?? 0,
    reasoningCount: live?.reasoningSegments.length ?? 0,
    latestNarration: latestLineOf(live?.text) ?? latestLineOf(running.narration),
  }
  return { requestId: running.requestId, sessionId: sid, queued, cancelling: running.state === 'cancelling', runStartedAt, frame, frameUrl, frames, liveActivity }
}

/** 「几分钟前」只在有过程帧时更新，避免播放帧率带着相对时间和整个控制台反复刷新。 */
export function useProgressClock(active: boolean) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    const tick = () => setNow(Date.now())
    const first = window.requestAnimationFrame(tick)
    const timer = window.setInterval(tick, 30000)
    return () => {
      window.cancelAnimationFrame(first)
      window.clearInterval(timer)
    }
  }, [active])
  return now
}
