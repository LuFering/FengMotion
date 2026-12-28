import { jobUpdates } from '@/shared/lib/jobUpdates'
import type { HttpClient } from './http'
import { ApiError } from './errors'
import type { FilmRenderResult } from './workflowContext'
import { studioHttpApi } from './index'

export interface SourceState {
  sourceTargetBatch?: boolean
  projectId: string
  version: number
  sourceHash: string
  renderedSourceHash: string | null
  dirty: boolean | null
  status: 'unrendered' | 'unknown' | 'dirty' | 'clean'
  operationBusy: boolean
  artifactPath: string | null
}

export interface SourceRecoveryStatus {
  sourceHash: string
  lock: { pid: number; token: string; alive: boolean } | null
  recoveries: { id: string; state: string; beforeHash: string; afterHash: string; ownerAlive: boolean }[]
}

export interface SourceRecoveryRequest {
  sourceHash: string
  lockToken?: string | null
  recoveryId?: string | null
}

const sourceRecoveryPath = (projectId: string) => `/projects/${encodeURIComponent(projectId)}/source/recovery`

export function readSourceRecovery(projectId: string): Promise<SourceRecoveryStatus> {
  return studioHttpApi().http.get<SourceRecoveryStatus>(sourceRecoveryPath(projectId))
}

export function recoverSource(projectId: string, body: SourceRecoveryRequest): Promise<SourceRecoveryStatus> {
  return studioHttpApi().http.post<SourceRecoveryStatus>(sourceRecoveryPath(projectId), body)
}

export interface SourceTarget { file: string; line: number; column: number; fileHash: string; code: string }
export interface SourceFrame {
  projectId: string; baseVersion: number; sourceHash: string; frame: number
  width: number; height: number; fps: number; dataUrl: string
}

/** 原生 iframe 无法在页面内截图时，核对工作稿前后指纹再返回后台实际渲染帧。 */
export async function captureWorktreeFrame(
  http: HttpClient,
  projectId: string,
  frame: number,
  options?: { signal?: AbortSignal } | AbortSignal,
): Promise<SourceFrame> {
  if (!Number.isSafeInteger(frame) || frame < 0) throw new Error('当前帧位置无效，请重新选择。')
  const signal =
    options && typeof options === 'object' && 'aborted' in options
      ? (options as AbortSignal)
      : (options as { signal?: AbortSignal } | undefined)?.signal
  if (signal?.aborted) throw ApiError.aborted()
  const endpoint = `/projects/${encodeURIComponent(projectId)}/source`
  const before = await http.get<SourceState>(`${endpoint}/state`, signal ? { signal } : undefined)
  if (signal?.aborted) throw ApiError.aborted()
  if (before.projectId !== projectId || before.operationBusy) throw new Error('工作稿正在变化，请等本轮结束后重新选帧。')
  const result = await http.post<SourceFrame>(
    `${endpoint}/frame`,
    { baseVersion: before.version, sourceHash: before.sourceHash, frame },
    signal ? { timeoutMs: 120000, signal } : { timeoutMs: 120000 },
  )
  if (signal?.aborted) throw ApiError.aborted()
  if (result.projectId !== projectId || result.baseVersion !== before.version || result.sourceHash !== before.sourceHash
    || result.frame !== frame || !result.dataUrl?.startsWith('data:image/png;base64,') || !(result.width > 0 && result.height > 0 && result.fps > 0)) {
    throw new Error('取帧结果与当前工作稿不一致，请重新选帧。')
  }
  const after = await http.get<SourceState>(`${endpoint}/state`, signal ? { signal } : undefined)
  if (signal?.aborted) throw ApiError.aborted()
  if (after.projectId !== projectId || after.version !== before.version || after.sourceHash !== before.sourceHash || after.operationBusy) {
    throw new Error('取帧期间工作稿已变化，请在新画面中重新选择。')
  }
  return result
}
export interface SourceTargetContext { projectId: string; baseVersion: number; sourceHash: string; target: SourceTarget }
export interface SourceNote { instruction: string; target: SourceTarget }
export type SourceModification =
  | (SourceTargetContext & { annotationLabel?: string; sourceTargets?: never })
  | (Omit<SourceTargetContext, 'target'> & { annotationLabel: string; sourceTargets: SourceNote[]; target?: never })
export type LiveAiSubmit = (prompt: string, target?: SourceTargetContext) => Promise<boolean>

interface RenderRequest { requestId: string; baseVersion: number; sourceHash: string; prompt: string }
export interface RenderUpdate {
  projectId: string
  requestId: string
  state: 'accepted' | 'running' | 'rendered' | 'settled' | 'cancelled' | 'failed' | 'unknown'
  startedAt?: string
}
const updates = jobUpdates<RenderUpdate>()
export const observeRenderJobs = updates.subscribe

export interface RenderJob {
  updatedAt?: string
  projectId: string; requestId: string; state: string
  result: FilmRenderResult | null; errorCode: string | null; error: string | null
  progressPercent?: number | null
}

export interface RenderFailureInfo {
  code: string | null
  message: string
  action: 'refresh_baseline' | 'wait' | 'recover_source' | null
}

const knownRenderFailures: Record<string, Omit<RenderFailureInfo, 'code'>> = {
  source_changed: { message: '工作稿已变化，请核对最新工作稿后重新出片。', action: 'refresh_baseline' },
  scene_version_conflict: { message: '项目版本已变化，请核对最新版本后重新出片。', action: 'refresh_baseline' },
  project_busy: { message: '项目正在执行其他操作，请等本轮结束后再出片。', action: 'wait' },
  source_recovery_required: { message: '工作稿存在未收尾写入，需先恢复工作稿。', action: 'recover_source' },
  source_busy: { message: '工作稿仍被占用或写入锁已变化，请稍后重新核对工作稿状态。', action: 'wait' },
  recovery_manual_required: { message: '工作稿有恢复日志之外的改动，现场已保留，请人工检查并恢复工作稿。', action: 'recover_source' },
  render_interrupted: { message: '出片已中断，工作稿仍保留，请核对版本后重新出片。', action: 'refresh_baseline' },
  render_timeout: { message: '这次出片超时了，工作稿已保留。可以关闭其他占用资源的程序后重新出片。', action: null },
  render_unavailable: { message: '出片服务暂不可用，请等本机服务恢复后重试。', action: 'wait' },
  render_cancelled: { message: '已取消出片，工作稿仍保留', action: null },
}

/** HTTP 保留后端原码，作业终态直接携带 errorCode。未知失败保留可用说明。 */
export function renderFailureInfo(error: unknown): RenderFailureInfo {
  const failure = error as {
    details?: { rawCode?: unknown } | null; code?: unknown; errorCode?: unknown
    state?: string; message?: unknown; error?: unknown
  } | null | undefined
  const value = failure?.details?.rawCode ?? failure?.code ?? failure?.errorCode
    ?? (failure?.state === 'interrupted' ? 'render_interrupted' : failure?.state === 'cancelled' ? 'render_cancelled' : null)
  const code = typeof value === 'string' && value.trim() ? value.trim() : null
  if (code && Object.hasOwn(knownRenderFailures, code)) return { code, ...knownRenderFailures[code]! }
  const message = failure?.message ?? failure?.error
  return {
    code,
    message: (typeof message === 'string' && message.trim()) || (failure?.state === 'failed'
      ? '本次未出片，工作稿仍保留' : '无法完成出片，请检查本机服务后重试。'),
    action: null,
  }
}

export type PendingSourceRender =
  | { status: 'none' | 'missing' | 'in_flight' | 'unconfirmed' }
  | { status: 'active' | 'terminal'; job: RenderJob }

const inFlight = new Map<string, Promise<FilmRenderResult>>()
// 工作台重挂载会接回已有轮询。只共享已核对身份的进行中样本，不把进度写进持久化的请求。
const progress = new Map<string, number>()
const progressListeners = new Set<() => void>()
export const sourceRenderProgress = (projectId: string) => progress.get(projectId) ?? null
export function subscribeRenderProgress(listener: () => void) {
  progressListeners.add(listener)
  return () => { progressListeners.delete(listener) }
}
function publishProgress(projectId: string, value: number | null) {
  if (value === sourceRenderProgress(projectId)) return
  if (value === null) progress.delete(projectId)
  else progress.set(projectId, value)
  for (const listener of progressListeners) listener()
}
const settling = new Map<string, Promise<PendingSourceRender>>()
const pending = new Map<string, RenderRequest>()
const storedKey = (projectId: string) => `fm-source-render:${projectId}`
const wait = () => new Promise(resolve => window.setTimeout(resolve, 1000))
const httpStatus = (error: unknown) => (error as { httpStatus?: number } | null | undefined)?.httpStatus
const isActiveJob = (state: string) => state === 'accepted' || state === 'running'
const isTerminalJob = (state: string) => ['rendered', 'failed', 'interrupted', 'cancelled'].includes(state)
const renderJobsPath = (projectId: string) => `/projects/${encodeURIComponent(projectId)}/render-jobs`
const renderJobPath = (projectId: string, requestId: string) => `${renderJobsPath(projectId)}/${encodeURIComponent(requestId)}`

function checkJobIdentity(job: RenderJob, projectId: string, requestId: string) {
  if (job.projectId !== projectId || job.requestId !== requestId) throw new Error('出片返回的请求身份不一致')
}

function remember(projectId: string, request: RenderRequest | null) {
  if (request) pending.set(projectId, request)
  else pending.delete(projectId)
  try {
    if (request) sessionStorage.setItem(storedKey(projectId), JSON.stringify(request))
    else sessionStorage.removeItem(storedKey(projectId))
  } catch { }
}

/** 只在当前记住的仍是这次请求时才清除，迟到的旧响应不能抹掉新请求的身份。 */
function forget(projectId: string, requestId: string) {
  if (recalled(projectId)?.requestId === requestId) remember(projectId, null)
}

function recalled(projectId: string): RenderRequest | null {
  const current = pending.get(projectId)
  if (current) return current
  try {
    const parsed = JSON.parse(sessionStorage.getItem(storedKey(projectId)) || 'null')
    if (parsed && typeof parsed.requestId === 'string' && typeof parsed.sourceHash === 'string'
      && Number.isSafeInteger(parsed.baseVersion) && typeof parsed.prompt === 'string') return parsed
  } catch { }
  return null
}

/** 页面切换/刷新后仍有已提交的请求身份，可接回同一出片任务。 */
export function hasPendingSourceRender(projectId: string): boolean {
  return recalled(projectId) !== null
}

/** 核对已有请求，前台恢复与多个入口共用同一个只读查询。 */
export function settlePendingSourceRender(http: HttpClient, projectId: string): Promise<PendingSourceRender> {
  const current = settling.get(projectId)
  if (current) return current
  if (inFlight.has(projectId)) return Promise.resolve({ status: 'in_flight' })
  const request = recalled(projectId)
  if (!request) return Promise.resolve({ status: 'none' })
  const check = (async (): Promise<PendingSourceRender> => {
    let job: RenderJob
    try {
      job = await http.get<RenderJob>(renderJobPath(projectId, request.requestId))
    } catch (error) {
      if (httpStatus(error) !== 404) throw error
      if (inFlight.has(projectId)) return { status: 'in_flight' }
      forget(projectId, request.requestId)
      return { status: hasPendingSourceRender(projectId) ? 'unconfirmed' : 'missing' }
    }
    checkJobIdentity(job, projectId, request.requestId)
    if (inFlight.has(projectId)) return { status: 'in_flight' }
    const latest = recalled(projectId)
    if (latest?.requestId !== request.requestId) return { status: latest ? 'unconfirmed' : 'none' }
    if (isTerminalJob(job.state)) {
      forget(projectId, request.requestId)
      // 接回只读查询没有复核当前工作稿指纹，不能宣称当前稿已出片。
      const state = job.state === 'rendered' ? (job.result?.artifactPath ? 'settled' : 'unknown')
        : job.state === 'cancelled' ? 'cancelled' : 'failed'
      updates.publish({ projectId, requestId: job.requestId, state })
      return { status: 'terminal', job }
    }
    return isActiveJob(job.state) ? { status: 'active', job } : { status: 'unconfirmed' }
  })().finally(() => settling.delete(projectId))
  settling.set(projectId, check)
  return check
}

/** 取消当前项目已记住的出片请求；没有进行中的请求时安全返回 null，不发任何请求。 */
export async function cancelWorktreeRender(http: HttpClient, projectId: string, expectedId?: string): Promise<RenderJob | null> {
  const request = recalled(projectId)
  if (!request) return null
  if (expectedId && request.requestId !== expectedId) throw new Error('出片任务已切换，请重新查看')
  const endpoint = `${renderJobPath(projectId, request.requestId)}/cancel`
  try {
    const job = await http.post<RenderJob>(endpoint)
    checkJobIdentity(job, projectId, request.requestId)
    if (isTerminalJob(job.state)) forget(projectId, request.requestId)
    return job
  } catch (error) {
    /* 404：提交可能还没被后端受理（取消先于提交到达）。保留请求身份，出片轮询仍能接回并再次取消。 */
    if (httpStatus(error) === 404) {
      throw Object.assign(new Error('出片请求还没被受理，请稍后再停止'), { code: 'render_cancel_not_ready' })
    }
    throw error
  }
}

export function renderWorktree(http: HttpClient, projectId: string, prompt = ''): Promise<FilmRenderResult> {
  return runRender(http, projectId, prompt, false)
}

/** 工作台重入只能查询此前受理的作业。即使身份丢失也不能转为新建。 */
export function resumeWorktreeRender(http: HttpClient, projectId: string, confirmedJob?: RenderJob) {
  return runRender(http, projectId, '', true, confirmedJob)
}

/** 初次接回或确认受理后的轮询，找不到原任务就清理身份；取消接口不使用此规则。 */
async function readRememberedRenderJob(http: HttpClient, projectId: string, requestId: string): Promise<RenderJob> {
  try {
    return await http.get<RenderJob>(renderJobPath(projectId, requestId))
  } catch (failure) {
    if (httpStatus(failure) !== 404) throw failure
    forget(projectId, requestId)
    throw Object.assign(new Error('未找到原出片任务，请核对版本后重新出片'), { code: 'render_job_missing' })
  }
}

function runRender(http: HttpClient, projectId: string, prompt: string, resumeOnly: boolean, confirmedJob?: RenderJob): Promise<FilmRenderResult> {
  const running = inFlight.get(projectId)
  if (running) return running
  let observed: RenderUpdate | undefined
  const run = (async () => {
    const endpoint = renderJobsPath(projectId)
    let request = recalled(projectId)
    let job: RenderJob
    if (resumeOnly) {
      if (!request) throw new Error('没有可接回的出片任务')
      job = confirmedJob ?? await readRememberedRenderJob(http, projectId, request.requestId)
    } else {
      if (!request) {
        const state = await http.get<SourceState>(`/projects/${encodeURIComponent(projectId)}/source/state`)
        if (state.projectId !== projectId) throw new Error('工作稿状态不属于当前项目')
        if (state.status === 'clean' && state.artifactPath) {
          throw Object.assign(new Error('当前工作稿已经出片，无需重复渲染'), { code: 'source_already_rendered' })
        }
        request = { requestId: crypto.randomUUID(), baseVersion: state.version, sourceHash: state.sourceHash, prompt }
        remember(projectId, request)
      }
      try { job = await http.post<RenderJob>(endpoint, request) }
      catch (failure) {
        try { job = await http.get<RenderJob>(renderJobPath(projectId, request.requestId)) }
        catch (probeError) {
          const status = httpStatus(failure) ?? 0
          const unavailable = status === 503 && renderFailureInfo(failure).code === 'render_unavailable'
          if ([400, 404, 409, 422].includes(status) || (unavailable && httpStatus(probeError) === 404)) {
            forget(projectId, request.requestId)
          }
          throw failure
        }
      }
    }
    // 长片的帧预算可能超过半小时。由后端限制总时长与无进度时长，客户端只跟踪已核对的活动作业。
    for (;;) {
      checkJobIdentity(job, projectId, request.requestId)
      if (job.state === 'rendered') {
        if (!job.result) throw new Error('出片已结束，但结果尚未读取完整；请接回原任务')
        /* 恢复的旧任务可能早已完成，其后工作稿又变化；不能把旧片当作新稿结果。 */
        if (job.result.sourceHash) {
          const current = await http.get<SourceState>(`/projects/${encodeURIComponent(projectId)}/source/state`)
          if (current.projectId !== projectId || current.sourceHash !== job.result.sourceHash) {
            forget(projectId, request.requestId)
            throw Object.assign(new Error('上一轮已出片，但当前工作稿还有新改动；请重新出片'), { code: 'source_render_outdated' })
          }
        }
        forget(projectId, request.requestId)
        updates.publish({ projectId, requestId: job.requestId, state: job.result.artifactPath ? 'rendered' : 'unknown' })
        return job.result
      }
      if (isTerminalJob(job.state)) {
        forget(projectId, request.requestId)
        updates.publish({ projectId, requestId: job.requestId, state: job.state === 'cancelled' ? 'cancelled' : 'failed' })
        observed = undefined
        const { code, message } = renderFailureInfo(job)
        throw Object.assign(new Error(message), { code })
      }
      if (!isActiveJob(job.state)) throw new Error('出片任务状态暂未确认，请接回原任务')
      if (observed?.state !== job.state) {
        const state = job.state === 'accepted' ? 'accepted' : 'running'
        observed = { projectId, requestId: job.requestId, state, startedAt: state === 'running' ? job.updatedAt : undefined }
        updates.publish(observed)
      }
      const percent = job.progressPercent
      if (job.state === 'running' && percent != null && Number.isInteger(percent) && percent >= 0 && percent <= 100) {
        publishProgress(projectId, percent)
      }
      await wait()
      job = await readRememberedRenderJob(http, projectId, request.requestId)
    }
    throw new Error('出片尚未确认结束，原请求已保留；请接回原任务，勿重复提交')
  })().catch(error => {
    if (observed) updates.publish({ ...observed, state: 'unknown' })
    throw error
  }).finally(() => {
    inFlight.delete(projectId)
    publishProgress(projectId, null)
  })
  inFlight.set(projectId, run)
  return run
}
