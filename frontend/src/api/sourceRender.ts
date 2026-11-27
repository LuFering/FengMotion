import type { HttpClient } from './http'
import type { FilmRenderResult } from './workflowContext'

export interface SourceState {
  projectId: string
  version: number
  sourceHash: string
  renderedSourceHash: string | null
  dirty: boolean | null
  status: 'unrendered' | 'unknown' | 'dirty' | 'clean'
  operationBusy: boolean
  artifactPath: string | null
}

export interface SourceTarget { file: string; line: number; column: number; fileHash: string; code: string }
export interface SourceFrame {
  projectId: string; baseVersion: number; sourceHash: string; frame: number
  width: number; height: number; fps: number; dataUrl: string
}

/** 原生 iframe 无法在页面内截图时，核对工作稿前后指纹再返回后台实际渲染帧。 */
export async function captureWorktreeFrame(http: HttpClient, projectId: string, frame: number): Promise<SourceFrame> {
  if (!Number.isSafeInteger(frame) || frame < 0) throw new Error('当前帧位置无效，请重新选择。')
  const endpoint = `/projects/${encodeURIComponent(projectId)}/source`
  const before = await http.get<SourceState>(`${endpoint}/state`)
  if (before.projectId !== projectId || before.operationBusy) throw new Error('工作稿正在变化，请等本轮结束后重新选帧。')
  const result = await http.post<SourceFrame>(`${endpoint}/frame`, { baseVersion: before.version, sourceHash: before.sourceHash, frame }, { timeoutMs: 120000 })
  if (result.projectId !== projectId || result.baseVersion !== before.version || result.sourceHash !== before.sourceHash
    || result.frame !== frame || !result.dataUrl?.startsWith('data:image/png;base64,') || !(result.width > 0 && result.height > 0 && result.fps > 0)) {
    throw new Error('取帧结果与当前工作稿不一致，请重新选帧。')
  }
  const after = await http.get<SourceState>(`${endpoint}/state`)
  if (after.projectId !== projectId || after.version !== before.version || after.sourceHash !== before.sourceHash || after.operationBusy) {
    throw new Error('取帧期间工作稿已变化，请在新画面中重新选择。')
  }
  return result
}
export interface SourceTargetContext { projectId: string; baseVersion: number; sourceHash: string; target: SourceTarget }
export type LiveAiSubmit = (prompt: string, target?: SourceTargetContext) => Promise<boolean>

interface RenderRequest { requestId: string; baseVersion: number; sourceHash: string; prompt: string }
interface RenderJob {
  projectId: string; requestId: string; state: string
  result: FilmRenderResult | null; errorCode: string | null; error: string | null
}

const inFlight = new Map<string, Promise<FilmRenderResult>>()
const pending = new Map<string, RenderRequest>()
const storedKey = (projectId: string) => `fm-source-render:${projectId}`
const wait = () => new Promise(resolve => window.setTimeout(resolve, 1000))

function remember(projectId: string, request: RenderRequest | null) {
  if (request) pending.set(projectId, request)
  else pending.delete(projectId)
  try {
    if (request) sessionStorage.setItem(storedKey(projectId), JSON.stringify(request))
    else sessionStorage.removeItem(storedKey(projectId))
  } catch { }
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

/** 挂载时只查询已有请求；终态清理身份，不自动发起或重发任何渲染。 */
export async function settlePendingSourceRender(http: HttpClient, projectId: string): Promise<void> {
  const request = recalled(projectId)
  if (!request || inFlight.has(projectId)) return
  try {
    const job = await http.get<RenderJob>(`/projects/${encodeURIComponent(projectId)}/render-jobs/${encodeURIComponent(request.requestId)}`)
    if (job.projectId !== projectId || job.requestId !== request.requestId) throw new Error('出片返回的请求身份不一致')
    if (['rendered', 'failed', 'interrupted', 'cancelled'].includes(job.state)) remember(projectId, null)
  } catch (error) {
    if ((error as { httpStatus?: number }).httpStatus === 404) remember(projectId, null)
    else throw error
  }
}

export function renderWorktree(http: HttpClient, projectId: string, prompt = ''): Promise<FilmRenderResult> {
  const running = inFlight.get(projectId)
  if (running) return running
  const run = (async () => {
    const endpoint = `/projects/${encodeURIComponent(projectId)}/render-jobs`
    let request = recalled(projectId)
    if (!request) {
      const state = await http.get<SourceState>(`/projects/${encodeURIComponent(projectId)}/source/state`)
      if (state.projectId !== projectId) throw new Error('工作稿状态不属于当前项目')
      if (state.status === 'clean' && state.artifactPath) {
        throw Object.assign(new Error('当前工作稿已经出片，无需重复渲染'), { code: 'source_already_rendered' })
      }
      request = { requestId: crypto.randomUUID(), baseVersion: state.version, sourceHash: state.sourceHash, prompt }
      remember(projectId, request)
    }
    let job: RenderJob
    try { job = await http.post<RenderJob>(endpoint, request) }
    catch (failure) {
      try { job = await http.get<RenderJob>(`${endpoint}/${encodeURIComponent(request.requestId)}`) }
      catch {
        if ([400, 404, 409, 422].includes((failure as { httpStatus?: number }).httpStatus ?? 0)) remember(projectId, null)
        throw failure
      }
    }
    for (let attempt = 0; attempt < 1800; attempt++) {
      if (job.projectId !== projectId || job.requestId !== request.requestId) throw new Error('出片返回的请求身份不一致')
      if (job.state === 'rendered') {
        if (!job.result) throw new Error('出片已结束，但结果尚未读取完整；请接回原任务')
        remember(projectId, null)
        /* 恢复的旧任务可能早已完成，其后工作稿又变化；不能把旧片当作新稿结果。 */
        if (job.result.sourceHash) {
          const current = await http.get<SourceState>(`/projects/${encodeURIComponent(projectId)}/source/state`)
          if (current.projectId !== projectId || current.sourceHash !== job.result.sourceHash) {
            throw Object.assign(new Error('上一轮已出片，但当前工作稿还有新改动；请重新出片'), { code: 'source_render_outdated' })
          }
        }
        return job.result
      }
      if (['failed', 'interrupted', 'cancelled'].includes(job.state)) {
        remember(projectId, null)
        throw Object.assign(new Error(job.error || '本次未出片，工作稿仍保留'), { code: job.errorCode })
      }
      await wait()
      job = await http.get<RenderJob>(`${endpoint}/${encodeURIComponent(request.requestId)}`)
    }
    throw new Error('出片尚未确认结束，原请求已保留；请接回原任务，勿重复提交')
  })().finally(() => inFlight.delete(projectId))
  inFlight.set(projectId, run)
  return run
}
