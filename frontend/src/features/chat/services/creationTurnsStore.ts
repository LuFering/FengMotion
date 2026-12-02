import { listCreationJobs, cancelCreationJob } from '@/features/creation/services/creationClient'
import { studioHttpApi } from '@/api'
import type { CreationProgressSnapshot } from '@/api/workflowContext'
import { notifyProjectRendered } from '@/features/project/services/projectRenderEvents'
import { isRunningState, type CreationJobLike, type RenderOutcome } from '@/features/chat/model/creationTurn'

/**
 * 创作任务的共享读数：按项目一份，对话页与工作台左栏订阅同一份，不各自轮询。
 *
 * <p>有任务在跑时 2 秒一读（含运行中会话的阶段说明、思考段与工具调用过程），空闲 8 秒一读 ——
 * 别处（工作台提交、另一个窗口）发起的创作也能在对话里出现。没有订阅者就停；
 * 页面隐藏时也停，回到前台立刻补读一次。</p>
 *
 * <p>出片通知（notifyProjectRendered）按 requestId 去重：本页亲眼看到它从运行中变成已出片，
 * 或发送流程拿到了出片结果，都只通知一次，目标胶囊与工作台据此刷新版本。</p>
 */

export interface CreationProgressLive {
  requestId: string
  text: string
  toolCalls: NonNullable<CreationProgressSnapshot['toolCalls']>
  reasoningSegments: NonNullable<CreationProgressSnapshot['reasoningSegments']>
  activeActivity: string | null
  activeToolName: string | null
  activeToolArgs: string | null
}

export interface CreationSnapshot {
  jobs: CreationJobLike[]
  /** 运行中会话的实时过程（creation-progress：公开叙述、思考段与工具调用），按会话 id */
  progress: Record<string, CreationProgressLive>
  loaded: boolean
}

const EMPTY: CreationSnapshot = { jobs: [], progress: {}, loaded: false }

interface Entry {
  snap: CreationSnapshot
  subs: Set<() => void>
  sessions: Map<string, number>
  timer: ReturnType<typeof setTimeout> | null
  busy: boolean
  again: boolean
  seenRunning: Set<string>
  /** 本页刚提交、列表里还读不到的任务（POST 已回的那份） */
  local: Map<string, CreationJobLike>
}

const entries = new Map<string, Entry>()
const announced = new Set<string>()

export function announceRendered(projectId: string, requestId: string, version?: number | null): void {
  const k = `${projectId}:${requestId}`
  if (announced.has(k)) return
  announced.add(k)
  notifyProjectRendered(projectId, version ?? undefined)
}

function entryOf(projectId: string): Entry {
  let e = entries.get(projectId)
  if (!e) {
    e = { snap: EMPTY, subs: new Set(), sessions: new Map(), timer: null, busy: false, again: false, seenRunning: new Set(), local: new Map() }
    entries.set(projectId, e)
  }
  return e
}

function publish(e: Entry, next: CreationSnapshot): void {
  if (JSON.stringify(next) === JSON.stringify(e.snap)) return
  e.snap = next
  e.subs.forEach((f) => f())
}

function merged(e: Entry, jobs: CreationJobLike[]): CreationJobLike[] {
  const out = [...jobs]
  for (const [id, job] of e.local) {
    if (out.some((j) => j.requestId === id)) e.local.delete(id)
    else out.push(job)
  }
  return out
}

async function tick(projectId: string): Promise<void> {
  const e = entries.get(projectId)
  if (!e) return
  if (e.busy) { e.again = true; return }
  e.busy = true
  try {
    const listed = await listCreationJobs(projectId)
    const jobs = merged(e, Array.isArray(listed) ? (listed as CreationJobLike[]) : [])
    const progress: CreationSnapshot['progress'] = {}
    for (const sid of e.sessions.keys()) {
      if (!jobs.some((j) => j.sessionId === sid && isRunningState(j.state))) continue
      try {
        const p = await studioHttpApi().workflowContext.creationProgress(projectId, sid)
        const toolCalls = Array.isArray(p.toolCalls) ? p.toolCalls : []
        const reasoningSegments = Array.isArray(p.reasoningSegments) ? p.reasoningSegments : []
        const hasAny = Boolean(p.text?.trim()) || toolCalls.length > 0 || reasoningSegments.length > 0 || Boolean(p.activeActivity)
        if (p.requestId && hasAny) {
          progress[sid] = {
            requestId: p.requestId,
            text: p.text ?? '',
            toolCalls,
            reasoningSegments,
            activeActivity: p.activeActivity ?? null,
            activeToolName: p.activeToolName ?? null,
            activeToolArgs: p.activeToolArgs ?? null,
          }
        }
      } catch { /* 阶段说明读不到：头部仍按真实阶段显示 */ }
    }
    for (const j of jobs) {
      if (isRunningState(j.state)) e.seenRunning.add(j.requestId)
      else if (e.seenRunning.delete(j.requestId) && (j.state === 'rendered' || j.result?.state === 'rendered')) {
        announceRendered(projectId, j.requestId, j.result?.version)
      }
    }
    publish(e, { jobs, progress, loaded: true })
  } catch {
    /* 读不到保持旧值；第一次就失败也要标「读过了」，免得界面一直等 */
    if (!e.snap.loaded) publish(e, { ...e.snap, loaded: true })
  } finally {
    e.busy = false
    if (e.again) { e.again = false; void tick(projectId) } else schedule(projectId)
  }
}

function schedule(projectId: string): void {
  const e = entries.get(projectId)
  if (!e) return
  if (e.timer) clearTimeout(e.timer)
  e.timer = null
  if (e.subs.size === 0) return
  /* 页面隐藏时不排下一次：回到前台由 visibilitychange 立刻补读（出片通知靠 seenRunning 补发） */
  if (pageHidden()) return
  const running = e.snap.jobs.some((j) => isRunningState(j.state))
  e.timer = setTimeout(() => { e.timer = null; void tick(projectId) }, running ? 2000 : 8000)
}

function pageHidden(): boolean {
  return typeof document !== 'undefined' && document.hidden
}

let wakeInstalled = false
/** 回到前台：有订阅者的项目立刻读一次，之后回到 2 秒 / 8 秒节奏。全局只装一次。 */
function installWake(): void {
  if (wakeInstalled || typeof document === 'undefined') return
  wakeInstalled = true
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      /* 已排好的下一次也撤掉；正在进行的那次读完后 schedule 会看到隐藏而停 */
      for (const e of entries.values()) {
        if (e.timer) { clearTimeout(e.timer); e.timer = null }
      }
      return
    }
    for (const [projectId, e] of entries) {
      if (e.subs.size > 0) void tick(projectId)
    }
  })
}

/** 订阅一个项目的创作任务；sessionId 用于决定读哪条会话的阶段说明。 */
export function watchCreation(projectId: string, sessionId: string | null | undefined, onChange: () => void): () => void {
  installWake()
  const e = entryOf(projectId)
  e.subs.add(onChange)
  if (sessionId) e.sessions.set(sessionId, (e.sessions.get(sessionId) ?? 0) + 1)
  /* 新订阅（或新会话）立刻读一次：tick 在忙时只记「再读一次」，不会并发 */
  if (!e.timer || sessionId) void tick(projectId)
  return () => {
    e.subs.delete(onChange)
    if (sessionId) {
      const n = (e.sessions.get(sessionId) ?? 1) - 1
      if (n <= 0) e.sessions.delete(sessionId)
      else e.sessions.set(sessionId, n)
    }
    if (e.subs.size === 0 && e.timer) { clearTimeout(e.timer); e.timer = null }
  }
}

export function creationSnapshot(projectId: string | null | undefined): CreationSnapshot {
  return projectId ? entries.get(projectId)?.snap ?? EMPTY : EMPTY
}

/** 立刻重读（提交、停止之后）。 */
export function refreshCreation(projectId: string | null | undefined): void {
  if (projectId && entries.has(projectId)) void tick(projectId)
}

/** 发送流程拿到的任务状态（POST 返回 / 轮询到的）先放进来：回合立刻进入运行态，不等下一次列表读取。 */
export function upsertCreationJob(projectId: string, job: CreationJobLike): void {
  const e = entryOf(projectId)
  e.local.set(job.requestId, job)
  if (isRunningState(job.state)) e.seenRunning.add(job.requestId)
  const jobs = [...e.snap.jobs.filter((j) => j.requestId !== job.requestId), job]
  publish(e, { ...e.snap, jobs })
}

export async function cancelCreationTurn(projectId: string, requestId: string): Promise<void> {
  try {
    const job = await cancelCreationJob(projectId, requestId)
    if (job && typeof job === 'object') upsertCreationJob(projectId, job as CreationJobLike)
  } finally {
    refreshCreation(projectId)
  }
}

/* ── 流式回复的出片结论（render 帧）：按「项目:会话:触发的用户消息」记 ── */

const streamOutcomes = new Map<string, RenderOutcome>()
const streamSubs = new Set<() => void>()
let streamVersion = 0

const streamKey = (p: string, s: string, u: string) => `${p}:${s}:${u}`

export function setStreamOutcome(projectId: string, sessionId: string, userMessageId: string, outcome: RenderOutcome): void {
  streamOutcomes.set(streamKey(projectId, sessionId, userMessageId), outcome)
  streamVersion += 1
  streamSubs.forEach((f) => f())
}

export function streamOutcomeOf(projectId: string | null | undefined, sessionId: string | null | undefined, userMessageId: string | null | undefined): RenderOutcome | null {
  if (!projectId || !sessionId || !userMessageId) return null
  return streamOutcomes.get(streamKey(projectId, sessionId, userMessageId)) ?? null
}

export function watchStreamOutcomes(onChange: () => void): () => void {
  streamSubs.add(onChange)
  return () => { streamSubs.delete(onChange) }
}

export const streamOutcomesVersion = () => streamVersion
