import { publishSignal } from '@/shared/lib/islandSignals'
import { publishSpeechReceipt } from '@/features/chat/services/runtimeSignals'
import type { HarnessSelection } from '@/features/harness/hooks/useHarnessSelection'
import { notifyTurn } from '@/features/settings/model/notifications'
import { jobUpdates } from '@/shared/lib/jobUpdates'
import { studioHttpApi } from '@/api'
import { projectNotFound } from '@/api/errors'
import { stableStringify } from '@/features/chat/model/sendFingerprint'
import { describeFailure } from '@/features/chat/model/creationTurn'
import type { AgentReference } from '@/api/studioApi'
import type { ApprovalDecision, ApprovalTarget, CreationScope, FilmCreateResult } from '@/api/workflowContext'
import type { SourceNote, SourceTarget } from '@/api/sourceRender'
export interface CreationInput {
  projectId: string; requestId: string; sessionId?: string; userMessageId?: string
  intent: string; references?: AgentReference[]; previewImage?: string; baseVersion?: number; correction?: string
  workflow?:{id:string;revision:number;nodeId:string;runId:string}
  selection?: HarnessSelection
  outputMode?: 'draft' | 'render' | 'ask'
  botDispatch?: boolean
  sourceHash?: string
  target?: SourceTarget
  sourceTargets?: SourceNote[]
  /** 结构化修改范围（契约 §12.2）；整片修改不带 */
  scope?: CreationScope
  /** 技能选择（契约 skills.md §3）：不带 = 自动（项目已选用的沿用）；'none' 不用；技能 id 强制 */
  skill?: string
}
export interface CreationJob { progressFrame?: import('@/features/chat/model/creationTurn').ProgressFrameMeta | null; projectId:string; requestId:string; sessionId:string|null; userMessageId:string|null;state:string;phase:string;result:FilmCreateResult|null;error:string|null;createdAt:string
  selection?: CreationInput['selection'] | null
  queued?: boolean | null
  queueAhead?: number | null
  startedAt?: string | null
  phaseStartedAt?: string | null
  /** 失败原因码（契约 skills.md §9.4 RC7），旧后端没有 */
  errorCode?:string|null
  /** true = 超时前做好的改动已写回工作稿，下一轮会接着做 */
  draftKept?:boolean|null }
const inFlight=new Map<string,{ fingerprint:string; promise:Promise<FilmCreateResult> }>()
const path=(p:string)=>`/projects/${encodeURIComponent(p)}/creation-jobs`
export function submitApproval(item: ApprovalTarget, decision: ApprovalDecision, reason = '') {
  const url = `${path(item.projectId)}/${encodeURIComponent(item.requestId)}/approvals/${encodeURIComponent(item.approvalId)}`
  return studioHttpApi().http.post<void>(url, { decision, ...(decision === 'deny' && reason.trim() ? { reason: reason.trim() } : {}) })
}

const signalWaiters = new Map<string, Set<() => void>>()
/** 供 SSE 进度流在收到 done 事件时立刻唤醒正在等待中的 pollCreationJob，消除 1.5s 轮询尾延迟。 */
export function notifyCreationJobSignal(projectId: string): void {
  const waiters = signalWaiters.get(projectId)
  if (!waiters || waiters.size === 0) return
  signalWaiters.delete(projectId)
  waiters.forEach((wake) => wake())
}
const wait=(projectId?: string)=>new Promise<void>(resolve=>{
  const timer = setTimeout(() => {
    if (projectId) signalWaiters.get(projectId)?.delete(wake)
    resolve()
  }, 1500)
  const wake = () => {
    clearTimeout(timer)
    resolve()
  }
  if (projectId) {
    let set = signalWaiters.get(projectId)
    if (!set) { set = new Set(); signalWaiters.set(projectId, set) }
    set.add(wake)
  }
})
export const readCreationJob=(projectId:string,id:string)=>studioHttpApi().http.get<CreationJob>(`${path(projectId)}/${encodeURIComponent(id)}`)
export const listCreationJobs=(projectId:string)=>studioHttpApi().http.get<CreationJob[]>(path(projectId))
export const cancelCreationJob=(projectId:string,id:string)=>studioHttpApi().http.post<CreationJob>(`${path(projectId)}/${encodeURIComponent(id)}/cancel`,{})
/** 运行中插话（steer）：delivered=false 表示本轮不在执行，调用方改为排队发送。 */
export const steerCreationJob=(projectId:string,id:string,text:string)=>studioHttpApi().http.post<{delivered:boolean}>(`${path(projectId)}/${encodeURIComponent(id)}/steer`,{text})
/** 停止后的如实文案（不承诺「已写入的更改仍保留」） */
export const CANCELLED_REPLY='已停止制作，本轮没有出片；工作稿是否有改动请以顶栏的工作稿状态为准。'
export class CreationOutcomeUnknown extends Error { readonly outcomeUnknown=true }
/** 是不是一个任务对象。http 层对 2xx 空体如实返回 undefined（任务刚受理、还没登记好时会遇到）：
    不判就直接读字段，用户看到的是「Cannot read properties of undefined (reading 'projectId')」 */
export const isCreationJob=(v:unknown):v is CreationJob=>typeof v==='object'&&v!==null&&typeof (v as {projectId?:unknown}).projectId==='string'&&typeof (v as {requestId?:unknown}).requestId==='string'
/** 连续读到空任务多少次才放弃（每次间隔 1.5s）；中间读到正常任务就清零 */
const EMPTY_JOB_TOLERANCE=5
const EMPTY_JOB_REPLY='制作已提交，但暂时读不到这次任务的状态，原请求已保留。稍后在项目里重新读取，勿重复制作。'

type PollInput = Pick<CreationInput, 'projectId' | 'requestId' | 'sessionId' | 'userMessageId' | 'outputMode' | 'workflow'>
export interface CreationUpdate {
  projectId: string
  requestId: string
  mode?: CreationInput['outputMode']
  workflowId?: string
  job: CreationJob | null
}
const updates = jobUpdates<CreationUpdate>()
export const observeCreationJobs = updates.subscribe

/**
 * 轮询已受理的 CreationJob（普通创作与多步工作流步骤共用）：实时回调 onState 驱动聊天/工作台流式进度，
 * 直至拿到真实 Agent 终态结果（不设 30 分钟前端硬截断）。
 */
export async function pollCreationJob(
  input: PollInput,
  onState?: (job: CreationJob) => void,
  initialJob?: CreationJob,
): Promise<FilmCreateResult> {
  const { projectId, requestId, outputMode: mode, workflow } = input
  const report = (job: CreationJob | null) => updates.publish({ projectId, requestId, mode, workflowId: workflow?.id, job })
  try {
    return await readUntilSettled(input, job => { report(job); onState?.(job) }, initialJob)
  } catch (error) {
    report(null)
    throw error
  }
}

async function readUntilSettled(input: PollInput, onState: (job: CreationJob) => void, initialJob?: CreationJob): Promise<FilmCreateResult> {
  let job = initialJob
  if (!job) {
    try { job = await readCreationJob(input.projectId, input.requestId) } catch (error) {
      if (projectNotFound(error)) throw error
    }
  }
  const readNext = async () => {
    try { return await readCreationJob(input.projectId, input.requestId) } catch (error) {
      if (projectNotFound(error)) throw error
      throw new CreationOutcomeUnknown('制作仍可能在后台执行，暂时读不到状态。请恢复连接后接回原运行。')
    }
  }
  let empty = 0
  for (;;) {
    if (!isCreationJob(job)) {
      /* 空体不是失败：按 requestId 再读；连续读不到才如实说「未确认」，不当成 JS 异常抛给界面 */
      if (++empty > EMPTY_JOB_TOLERANCE) throw new CreationOutcomeUnknown(EMPTY_JOB_REPLY)
      await wait(input.projectId)
      job = await readNext()
      continue
    }
    empty = 0
    if (job.projectId !== input.projectId || job.requestId !== input.requestId || input.sessionId && job.sessionId !== input.sessionId || input.userMessageId && job.userMessageId !== input.userMessageId) {
      throw new Error('制作返回的项目或会话身份不匹配，已停止接收。')
    }
    onState(job)
    if (job.state === 'edited' || job.state === 'rendered' || job.state === 'awaiting_info') {
      if (!job.result) throw new Error('制作结果尚未读取完整，请稍后重新读取原任务。')
      publishSpeechReceipt(input.projectId, input.requestId, job.result.resources)
      notifyTurn(input.projectId, input.requestId, job.result, { sessionId: job.sessionId, messageId: job.userMessageId })
      return job.result
    }
    /* R5 F3-6：取消时后端 error 写的是「已写入的工程更改仍保留」，实测取消后源码未变化 —— 不转述这句，如实说「已停止、没出片」，工作稿是否有改动以工作稿状态为准 */
    if (job.state === 'failed' || job.state === 'interrupted' || job.state === 'cancelled') {
      notifyTurn(input.projectId, input.requestId, { state: job.state }, { sessionId: job.sessionId, messageId: job.userMessageId })
      const code = job.errorCode ?? (job.state === 'cancelled' ? 'cancelled' : job.state === 'interrupted' ? 'shutdown' : undefined)
      const reason = job.state === 'cancelled' ? '已停止制作' : (job.error ?? '制作中断，请核对工程后重试')
      const failure = describeFailure(reason, code, job.draftKept === true)
      return { state: 'failed', reply: failure.text, agentMs: 0, artifactPath: null, version: null, durationInFrames: 0, width: 0, height: 0, fps: 0, resources: [], requestId: input.requestId, userMessageId: input.userMessageId }
    }
    await wait(input.projectId)
    job = await readNext()
  }
}

/** Exact request identities survive connection loss. Never silently fall back to legacy POST. */
export function submitCreation(input:CreationInput,onState?:(job:CreationJob)=>void):Promise<FilmCreateResult>{
  if(!input.requestId) return Promise.reject(new Error('制作请求缺少身份，请重新提交。'))
  const fingerprint=stableStringify(input), id=`${input.projectId}:${input.requestId}`, existing=inFlight.get(id)
  if(existing)return existing.fingerprint===fingerprint?existing.promise:Promise.reject(new Error('这次请求身份已用于不同内容，请重新提交。'))
  const promise=(async():Promise<FilmCreateResult>=>{
    const body={workflow:input.workflow,intent:input.intent,...input.selection,...(input.botDispatch ? {botDispatch:true} : {}),references:input.references,previewImage:input.previewImage,baseVersion:input.baseVersion,correction:input.correction,requestId:input.requestId,sessionId:input.sessionId,userMessageId:input.userMessageId,...(input.outputMode ? { outputMode:input.outputMode } : {}),...(input.sourceHash ? {sourceHash:input.sourceHash} : {}),...(input.target ? {target:input.target} : {}),...(input.sourceTargets ? {sourceTargets:input.sourceTargets} : {}),...(input.scope ? {scope:input.scope} : {}),...(input.skill ? {skill:input.skill} : {})}
    let job:CreationJob|undefined
    try{job=await studioHttpApi().http.post<CreationJob>(path(input.projectId),body)}
    catch(error){
      // 已明确拒绝的委托不能接回同编号旧作业。仅在送达情况不明时查询原请求。
      const failure = error as { code?: string; httpStatus?: number; details?: { rawCode?: string } } | null
      const code = failure?.details?.rawCode ?? failure?.code
      if ([400, 404, 409, 422].includes(failure?.httpStatus ?? 0) ||
          ['validation_error', 'task_idempotency_conflict', 'capability_unavailable', 'project_busy',
            'source_changed', 'source_target_invalid', 'version_conflict'].includes(code ?? '')) throw error
      try{job=await readCreationJob(input.projectId,input.requestId)}catch{
        throw new CreationOutcomeUnknown('制作请求是否送达尚未确认，原请求已保留。恢复连接后接回此轮，勿重复制作。')
      }
    }
    return pollCreationJob(input, onState, job)
  })().finally(()=>inFlight.delete(id))
  inFlight.set(id,{fingerprint,promise});return promise
}

export interface CompactSessionResult {
  compacted: boolean
  harness: string
  message: string
  promptTokens?: number | null
  contextWindow?: number | null
}

export interface SessionContextUsageResult {
  hasSession: boolean
  harness?: string | null
  promptTokens?: number | null
  cacheReadTokens?: number | null
  contextWindow?: number | null
}

/** 只读回查当前项目会话绑定的原生引擎上下文水位（兼容历史会话及无 contextWindow 代理模型）。 */
export function fetchSessionContextUsage(
  projectId: string,
  sessionId: string,
  harness?: string,
): Promise<SessionContextUsageResult> {
  return studioHttpApi().http.get<SessionContextUsageResult>(
    `/projects/${encodeURIComponent(projectId)}/chat-sessions/${encodeURIComponent(sessionId)}/context-usage`,
    { query: harness ? { harness } : undefined },
  )
}

/** 手动压缩当前项目会话的底层引擎上下文（Codex thread/compact/start 或 Claude /compact）。
 *  压缩 300K+ 上下文通常需要 40~90 秒，显式给 210 秒超时（略高于后端 3 分钟预算），避免被默认 15 秒超时提前掐断。 */
export function compactSession(
  projectId: string,
  sessionId: string,
  options?: { harness?: string; model?: string; reasoningEffort?: string },
): Promise<CompactSessionResult> {
  const task = { id: 'compact:' + sessionId, projectId, source: 'health', status: 'done' } as const
  publishSignal({ ...task, stage: '正在整理上下文' })
  return studioHttpApi().http.post<CompactSessionResult>(
    `/projects/${encodeURIComponent(projectId)}/chat-sessions/${encodeURIComponent(sessionId)}/compact`,
    options ?? {},
    { timeoutMs: 210_000 },
  ).then(result => {
    publishSignal({ ...task, stage: result?.compacted ? '上下文已整理' : '本次未压缩上下文' })
    return result
  }, error => {
    publishSignal({ ...task, stage: '未能整理上下文' })
    throw error
  })
}
