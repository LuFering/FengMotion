import { publishSignal } from '@/shared/lib/islandSignals'
import { publishDiagnostic, publishSpeechReceipt } from './runtimeSignals'
import { loadSettings } from '@/features/settings/model/settings-model'
import { nativeTaskAlerts, notifyTask, notifyTurn } from '@/features/settings/model/notifications'
import { publishBotProgress } from './botProgress'
import { listCreationJobs, cancelCreationJob, notifyCreationJobSignal } from '@/features/creation/services/creationClient'
import { projectNotFound } from '@/api/errors'
import { ApiError, studioHttpApi } from '@/api'
import { readSseMessages } from '@/api/sse'
import type { CreationProgressDiagnostic, CreationProgressSnapshot, CreationProgressStreamEvent } from '@/api/workflowContext'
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
  pendingApprovals?: CreationProgressSnapshot['pendingApprovals']
  requestId: string
  text: string
  toolCalls: NonNullable<CreationProgressSnapshot['toolCalls']>
  reasoningSegments: NonNullable<CreationProgressSnapshot['reasoningSegments']>
  activeActivity: string | null
  activeToolName: string | null
  activeToolArgs: string | null
  diagnostics?: CreationProgressDiagnostic[]
  activeDiagnosticKind?: string | null
  activeDiagnosticDetail?: string | null
}

export interface CreationSnapshot {
  jobs: CreationJobLike[]
  /** 运行中会话的实时过程（creation-progress：公开叙述、思考段与工具调用），按会话 id */
  progress: Record<string, CreationProgressLive>
  loaded: boolean
  /** 读取失败时保留上次数据，区分空列表与无法读取。 */
  loadFailed?: boolean
}

const EMPTY: CreationSnapshot = { jobs: [], progress: {}, loaded: false }

interface ProgressStreamHandle {
  abort: AbortController
  open: boolean
  lastEventId: string | null
}

interface Entry {
  snap: CreationSnapshot
  subs: Set<() => void>
  sessions: Map<string, number>
  streams: Map<string, ProgressStreamHandle>
  timer: ReturnType<typeof setTimeout> | null
  writes: number
  missing?: boolean
  busy: boolean
  again: boolean
  seenRunning: Set<string>
  /** 本页刚提交、列表里还读不到的任务（POST 已回的那份） */
  local: Map<string, CreationJobLike>
  /** 上次列表快照的轻量摘要签名（避免每帧对 200 条完整任务做 O(N²) JSON.stringify） */
  lastJobsSig: string
}

const entries = new Map<string, Entry>()
const announced = new Set<string>()
/** 最近已结束/刚停止任务的实时过程快照缓存（上限 16 条）：防止停止瞬间在 loadMessages 返回前过程闪烁蒸发。 */
const lastLiveByTurn = new Map<string, CreationProgressLive>()

function rememberLiveProgress(projectId: string, sessionId: string, live: CreationProgressLive | null | undefined): void {
  if (!live?.requestId) return
  const key = JSON.stringify([projectId, sessionId, live.requestId])
  if (lastLiveByTurn.size >= 16 && !lastLiveByTurn.has(key)) {
    const oldest = lastLiveByTurn.keys().next().value
    if (oldest) lastLiveByTurn.delete(oldest)
  }
  // Historical progress may outlive the turn. Approval controls must never come from this cache.
  for (const item of live.pendingApprovals ?? []) notifyTask(projectId, live.requestId + ':' + item.approvalId, 'attention', { sessionId, approvalId: item.approvalId })
  lastLiveByTurn.set(key, live.pendingApprovals?.length ? { ...live, pendingApprovals: [] } : live)
}

export function lastLiveProgressOf(projectId: string | null | undefined, sessionId: string | null | undefined, requestId: string): CreationProgressLive | null {
  if (!projectId || !sessionId || !requestId) return null
  return lastLiveByTurn.get(JSON.stringify([projectId, sessionId, requestId])) ?? null
}

export function announceRendered(projectId: string, requestId: string, version?: number | null): void {
  const k = `${projectId}:${requestId}`
  if (announced.has(k)) return
  announced.add(k)
  notifyProjectRendered(projectId, version ?? undefined)
}

function entryOf(projectId: string): Entry {
  let e = entries.get(projectId)
  if (!e) {
    // 淘汰无订阅且无活跃流的旧项目缓存，防止长期切换项目无限增长
    if (entries.size > 32) {
      for (const [k, existing] of entries) {
        if (existing.subs.size === 0 && existing.streams.size === 0 && !existing.timer) {
          entries.delete(k)
          if (entries.size <= 32) break
        }
      }
    }
    e = { snap: EMPTY, subs: new Set(), sessions: new Map(), streams: new Map(), timer: null, writes: 0, busy: false, again: false, seenRunning: new Set(), local: new Map(), lastJobsSig: '' }
    entries.set(projectId, e)
  }
  return e
}

function normalizeDiagnosticKind(kind: string | null | undefined): CreationProgressDiagnostic['kind'] {
  if (kind === 'compaction' || kind === 'compacted') return 'compaction'
  if (kind === 'selection' || kind === 'session_reset' || kind === 'permission') return kind
  if (kind === 'max-tokens' || kind === 'interrupted') return kind
  return 'retry'
}

function normalizeDiagnostics(raw: CreationProgressSnapshot['diagnostics']): CreationProgressDiagnostic[] {
  if (!Array.isArray(raw) || raw.length === 0) return []
  const out: CreationProgressDiagnostic[] = []
  for (const item of raw) {
    if (!item) continue
    const kind = normalizeDiagnosticKind(item.kind)
    const detail = item.detail && item.detail.trim() ? item.detail.trim() : undefined
    const rest = out.filter((d) => d.kind !== kind)
    out.length = 0
    out.push(...rest, detail ? { kind, detail } : { kind })
  }
  return out
}

function toProgressLive(p: CreationProgressSnapshot | null | undefined): CreationProgressLive | null {
  if (!p?.requestId) return null
  const toolCalls = Array.isArray(p.toolCalls) ? p.toolCalls : []
  const reasoningSegments = Array.isArray(p.reasoningSegments) ? p.reasoningSegments : []
  const diagnostics = normalizeDiagnostics(p.diagnostics)
  const pendingApprovals = p.pendingApprovals?.filter(item => item.requestId === p.requestId) ?? []
  const hasAny = pendingApprovals.length > 0 || Boolean(p.text?.trim()) || toolCalls.length > 0 || reasoningSegments.length > 0 || diagnostics.length > 0 || Boolean(p.activeActivity)
  if (!hasAny) return null
  return {
    requestId: p.requestId,
    ...(pendingApprovals.length ? { pendingApprovals } : {}),
    text: p.text ?? '',
    toolCalls,
    reasoningSegments,
    activeActivity: p.activeActivity ?? null,
    activeToolName: p.activeToolName ?? null,
    activeToolArgs: p.activeToolArgs ?? null,
    ...(diagnostics.length ? { diagnostics } : {}),
    activeDiagnosticKind: p.activeDiagnosticKind ?? null,
    activeDiagnosticDetail: p.activeDiagnosticDetail ?? null,
  }
}

export function applyProgressStreamEvent(
  prev: CreationProgressLive | undefined,
  ev: CreationProgressStreamEvent,
): CreationProgressLive | null {
  if (!ev || !ev.type) return prev ?? null
  if (ev.type === 'snapshot') {
    return toProgressLive(ev.snapshot)
  }
  const reqId = ev.requestId ?? prev?.requestId ?? null
  if (!reqId) return prev ?? null
  const base: CreationProgressLive = prev && prev.requestId === reqId
    ? prev
    : { requestId: reqId, text: '', toolCalls: [], reasoningSegments: [], activeActivity: null, activeToolName: null, activeToolArgs: null }

  if (ev.type === 'text') {
    const delta = ev.delta ?? ''
    if (!delta) return base
    return {
      ...base,
      text: base.text + delta,
      activeActivity: delta.trim() ? 'text' : base.activeActivity,
      ...(delta.trim() ? { activeDiagnosticKind: null, activeDiagnosticDetail: null } : {}),
    }
  }
  if (ev.type === 'thinking') {
    const delta = ev.delta ?? ''
    if (!delta) return base
    const order = ev.order ?? base.reasoningSegments.length
    const textOffset = ev.textOffset ?? base.text.length
    const nextSegments = [...base.reasoningSegments]
    const idx = nextSegments.findIndex((s) => s.order === order)
    if (idx >= 0) {
      nextSegments[idx] = { ...nextSegments[idx], text: nextSegments[idx].text + delta }
    } else {
      nextSegments.push({ text: delta, textOffset, order })
    }
    return { ...base, reasoningSegments: nextSegments, activeActivity: 'thinking', activeDiagnosticKind: null, activeDiagnosticDetail: null }
  }
  if (ev.type === 'tool_call' && ev.toolCall) {
    const tc = ev.toolCall
    const exists = tc.callId ? base.toolCalls.some((c) => c.callId === tc.callId) : false
    const nextTools = exists ? base.toolCalls : [...base.toolCalls, tc]
    return {
      ...base,
      toolCalls: nextTools,
      activeActivity: 'tool',
      activeToolName: tc.name,
      activeToolArgs: tc.arguments ?? null,
      activeDiagnosticKind: null,
      activeDiagnosticDetail: null,
    }
  }
  if (ev.type === 'tool_result') {
    const nextTools = base.toolCalls.map((c) =>
      (ev.callId && c.callId === ev.callId) ? { ...c, done: true, isError: Boolean(ev.isError) } : c,
    )
    return {
      ...base,
      toolCalls: nextTools,
      activeActivity: ev.activeActivity ?? null,
      activeToolName: ev.activeToolName ?? null,
      activeToolArgs: ev.activeToolArgs ?? null,
    }
  }
  if (ev.type === 'diagnostic') {
    const kind = normalizeDiagnosticKind(ev.diagnosticKind)
    const detail = ev.diagnosticDetail && ev.diagnosticDetail.trim() ? ev.diagnosticDetail.trim() : undefined
    const rest = (base.diagnostics ?? []).filter((d) => d.kind !== kind)
    const nextDiagnostics: CreationProgressDiagnostic[] = [...rest, detail ? { kind, detail } : { kind }]
    return {
      ...base,
      diagnostics: nextDiagnostics,
      activeActivity: 'diagnostic',
      activeDiagnosticKind: kind,
      activeDiagnosticDetail: detail ?? null,
    }
  }
  if (ev.type === 'done') {
    return { ...base, ...(base.pendingApprovals ? { pendingApprovals: [] } : {}), activeActivity: null, activeToolName: null, activeToolArgs: null, activeDiagnosticKind: null, activeDiagnosticDetail: null }
  }
  return base
}

function closeStream(e: Entry, sid: string): void {
  const handle = e.streams.get(sid)
  if (!handle) return
  e.streams.delete(sid)
  try { handle.abort.abort() } catch { /* 忽略已中止连接 */ }
}

function closeAllStreams(e: Entry): void {
  for (const sid of [...e.streams.keys()]) closeStream(e, sid)
}

function publishNewDiagnostic(projectId: string, live: CreationProgressLive, prev?: CreationProgressLive) {
  if (live.activeActivity !== 'diagnostic') return
  if (prev?.requestId === live.requestId && prev.activeActivity === 'diagnostic'
      && prev.activeDiagnosticKind === live.activeDiagnosticKind && prev.activeDiagnosticDetail === live.activeDiagnosticDetail) return
  publishDiagnostic(projectId, live.requestId, live.activeDiagnosticKind, live.activeDiagnosticDetail, true)
}

function ensureProgressStream(projectId: string, e: Entry, sid: string): void {
  if (typeof fetch === 'undefined' || pageHidden()) return
  if (e.streams.has(sid)) return
  const abort = new AbortController()
  const handle: ProgressStreamHandle = { abort, open: false, lastEventId: null }
  e.streams.set(sid, handle)

  const path = `/projects/${encodeURIComponent(projectId)}/workflow/creation-progress/stream?sessionId=${encodeURIComponent(sid)}`

  void (async () => {
    let attempt = 0
    const reconnectLimit = 4
    while (!abort.signal.aborted && e.streams.get(sid) === handle) {
      try {
        const api = studioHttpApi()
        const response = await api.http.openEventStream(path, {
          signal: abort.signal,
          lastEventId: handle.lastEventId ?? undefined,
        })
        handle.open = true
        attempt = 0
        for await (const message of readSseMessages(response, {
          signal: abort.signal,
          idleTimeoutMs: api.config.streamIdleTimeoutMs,
        })) {
          if (abort.signal.aborted || e.streams.get(sid) !== handle) return
          if (message.id) handle.lastEventId = message.id
          if (!message.data.trim()) continue
          let ev: CreationProgressStreamEvent
          try { ev = JSON.parse(message.data) as CreationProgressStreamEvent } catch { continue }
          const prevLive = e.snap.progress[sid]
          const nextLive = applyProgressStreamEvent(prevLive, ev)
          if (nextLive !== prevLive) {
            if (nextLive) {
              rememberLiveProgress(projectId, sid, nextLive)
              if (ev.type === 'diagnostic') publishDiagnostic(projectId, nextLive.requestId, ev.diagnosticKind, ev.diagnosticDetail, true)
              else if (ev.type === 'snapshot') publishNewDiagnostic(projectId, nextLive, prevLive)
              if (nextLive.toolCalls !== prevLive?.toolCalls) publishBotProgress(projectId, sid, nextLive)
            }
            const nextProgress = { ...e.snap.progress }
            if (nextLive) nextProgress[sid] = nextLive
            else delete nextProgress[sid]
            // SSE 增量事件直接按不可变引用发布，零全量 JSON.stringify
            publishDirect(e, { ...e.snap, progress: nextProgress })
          }
          if (ev.type === 'done') {
            closeStream(e, sid)
            // 立刻唤醒在途 pollCreationJob 并刷新终态，不再干等 1.5s/2s 轮询
            notifyCreationJobSignal(projectId)
            void tick(projectId)
            return
          }
        }
        handle.open = false
      } catch (err) {
        handle.open = false
        if (abort.signal.aborted) return
        if (projectNotFound(err)) return stopMissingProject(e)
        if (err instanceof ApiError && (err.httpStatus === 401 || err.httpStatus === 403)) {
          closeStream(e, sid)
          return
        }
      }
      attempt += 1
      if (attempt > reconnectLimit) {
        closeStream(e, sid)
        return
      }
      if (abort.signal.aborted || e.streams.get(sid) !== handle) return
      publishSignal({ id: 'sse:' + sid, projectId, source: 'health', status: 'done',
        monitorRetry: true, stage: `进度流重连中 ${attempt}/${reconnectLimit}` })
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, Math.min(1000 * attempt, 4000))
        abort.signal.addEventListener('abort', () => { clearTimeout(t); resolve() }, { once: true })
      })
    }
  })()
}

function speechSignature(job: CreationJobLike) {
  const resources = job.result?.resources
  if (!Array.isArray(resources)) return ''
  return resources.filter(r => r?.kind === 'upload' && r.speech).map(r => {
    const speech = r.speech!
    return [r.id, r.label, speech.source, speech.status, speech.reason, speech.captionCount, speech.sentenceCount].join(':')
  }).join('|')
}

/** 轻量任务列表摘要：只比关键状态字段，不把 200 条完整 result/narration 全量序列化。 */
function jobsSignature(jobs: CreationJobLike[]): string {
  return jobs
    .map((j) => `${j.requestId}:${j.state}:${j.phase}:${j.queued ?? ''}:${j.queueAhead ?? ''}:${j.phaseStartedAt ?? ''}:${j.error ?? ''}:${j.result?.state ?? ''}:${j.result?.version ?? ''}:${j.progressFrames?.length ?? 0}:${j.progressFrame?.updatedAt ?? ''}:${j.narration?.length ?? 0}:${j.errorCode ?? ''}:${j.draftKept ?? ''}:${speechSignature(j)}`)
    .join('|')
}

function progressSummary(progress: CreationSnapshot['progress']): string {
  const keys = Object.keys(progress)
  if (keys.length === 0) return ''
  return keys.sort().map((k) => {
    const p = progress[k]
    return `${k}:${p.pendingApprovals?.map(a => a.approvalId).join(',') ?? ''}:${p.requestId}:${p.text.length}:${p.toolCalls.length}:${p.reasoningSegments.length}:${p.activeActivity ?? ''}:${p.activeToolName ?? ''}:${p.diagnostics?.length ?? 0}:${p.activeDiagnosticDetail ?? ''}`
  }).join('|')
}

function publishDirect(e: Entry, next: CreationSnapshot): void {
  e.snap = next
  e.subs.forEach((f) => f())
}

function publish(e: Entry, next: CreationSnapshot): void {
  const nextJobsSig = jobsSignature(next.jobs)
  const prevProgSig = progressSummary(e.snap.progress)
  const nextProgSig = progressSummary(next.progress)
  if (next.loaded === e.snap.loaded && next.loadFailed === e.snap.loadFailed && nextJobsSig === e.lastJobsSig && nextProgSig === prevProgSig) return
  e.lastJobsSig = nextJobsSig
  publishDirect(e, next)
}

function merged(e: Entry, jobs: CreationJobLike[]): CreationJobLike[] {
  const out = [...jobs]
  for (const [id, job] of e.local) {
    const at = out.findIndex(j => j.requestId === id)
    if (at < 0) out.push(job)
    else if (isRunningState(out[at].state) && (!isRunningState(job.state) || job.state === 'cancelling')) out[at] = job
    else e.local.delete(id)
  }
  return out
}

/** 是否需要打开实时 Agent 进度 SSE：进入 rendering 阶段后 Agent 已结束，不再反复重开无事件的进度 SSE。 */
export function needsProgressStream(jobs: readonly CreationJobLike[], sessionId: string): boolean {
  return jobs.some((j) => j.sessionId === sessionId && isRunningState(j.state) && j.phase !== 'rendering')
}

function stopMissingProject(e: Entry) {
  e.writes++
  e.again = false
  e.missing = true
  closeAllStreams(e)
  if (e.timer) clearTimeout(e.timer)
  e.timer = null
  e.local.clear()
  e.seenRunning.clear()
  publish(e, { ...EMPTY, loaded: true, loadFailed: true })
}

async function tick(projectId: string): Promise<void> {
  const e = entries.get(projectId)
  if (!e) return
  if (e.missing) return
  if (e.busy) { e.again = true; return }
  e.busy = true
  const writes = e.writes
  try {
    const listed = await listCreationJobs(projectId)
    // 查询飞行期间收到更新的提交或取消结果，旧列表不能把终态回滚到排队中。
    if (e.writes !== writes) { e.again = true; return }
    const jobs = merged(e, Array.isArray(listed) ? (listed as CreationJobLike[]) : [])
    const progress: CreationSnapshot['progress'] = {}
    const activeStreamSessions = new Set<string>()
    const sessions = new Set(pageHidden() ? [] : e.sessions.keys())
    if (nativeTaskAlerts()) {
      for (const job of jobs) if (job.sessionId && isRunningState(job.state)) sessions.add(job.sessionId)
    }
    for (const sid of sessions) {
      const runningForSession = jobs.filter((j) => j.sessionId === sid && isRunningState(j.state))
      if (runningForSession.length === 0) continue
      const shouldStream = needsProgressStream(runningForSession, sid)
      if (shouldStream) {
        activeStreamSessions.add(sid)
        ensureProgressStream(projectId, e, sid)
      }
      const stream = e.streams.get(sid)
      /* SSE 正常连通或已进入 rendering 阶段时沿用已有进度快照，不再反复开无事件 SSE 或覆盖最新 delta */
      if ((stream?.open || !shouldStream) && e.snap.progress[sid]) {
        progress[sid] = e.snap.progress[sid]
        continue
      }
      if (!shouldStream) continue
      try {
        const before = e.snap.progress[sid]
        const p = await studioHttpApi().workflowContext.creationProgress(projectId, sid)
        // A slow fallback GET cannot restore a card that SSE has already settled.
        const live = before === e.snap.progress[sid] ? toProgressLive(p) : e.snap.progress[sid]
        if (live) {
          rememberLiveProgress(projectId, sid, live)
          progress[sid] = live
        }
      } catch (error) {
        if (projectNotFound(error)) return stopMissingProject(e)
      }
    }
    if (e.writes !== writes) { e.again = true; return }
    for (const [sid, live] of Object.entries(progress)) {
      publishNewDiagnostic(projectId, live, e.snap.progress[sid])
      if (live && live.toolCalls !== e.snap.progress[sid]?.toolCalls) publishBotProgress(projectId, sid, live)
    }
    for (const sid of [...e.streams.keys()]) {
      if (!activeStreamSessions.has(sid)) closeStream(e, sid)
    }
    for (const j of jobs) {
      if (isRunningState(j.state)) e.seenRunning.add(j.requestId)
      else if (e.seenRunning.delete(j.requestId)) {
        if (j.state === 'rendered' || j.result?.state === 'rendered') announceRendered(projectId, j.requestId, j.result?.version)
        if (j.state === 'failed' || j.state === 'interrupted') notifyTurn(projectId, j.requestId, { state: j.state }, { sessionId: j.sessionId, messageId: j.userMessageId })
        if (j.result) {
          publishSpeechReceipt(projectId, j.requestId, j.result.resources)
          notifyTurn(projectId, j.requestId, j.result, { sessionId: j.sessionId, messageId: j.userMessageId })
        }
      }
    }
    publish(e, { jobs, progress, loaded: true })
  } catch (error) {
    if (projectNotFound(error)) return stopMissingProject(e)
    if (e.writes !== writes) { e.again = true; return }
    /* 读不到保持旧值；第一次就失败也要标「读过了」，免得界面一直等 */
    publish(e, { ...e.snap, loaded: true, loadFailed: true })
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
  if (e.subs.size === 0 && !nativeTaskAlerts()) return
  // 允许后台完成通知时只轮询任务列表，不保留隐藏页面的进度流。
  if (pageHidden() && !nativeTaskAlerts() && !loadSettings().notifyOnComplete) return
  const running = e.snap.jobs.some((j) => isRunningState(j.state))
  /* 空闲时零后台轮询流量（新订阅/提交/停止/切回前台会自动刷新一次）；
     运行中若实时 SSE 已连通则放宽列表心跳至 3.5s，未连通时保持 2s 兜底。 */
  if (!running) return
  const hasOpenStream = [...e.streams.values()].some((s) => s.open)
  e.timer = setTimeout(() => { e.timer = null; void tick(projectId) }, hasOpenStream ? 3500 : 2000)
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
      /* 已排好的下一次也撤掉，并断开实时 SSE；回到前台再自动恢复 */
      for (const [projectId, e] of entries) {
        if (e.timer) { clearTimeout(e.timer); e.timer = null }
        closeAllStreams(e)
        schedule(projectId)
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
      if (n <= 0) {
        e.sessions.delete(sessionId)
        closeStream(e, sessionId)
      } else e.sessions.set(sessionId, n)
    }
    if (e.subs.size === 0 && !nativeTaskAlerts()) {
      if (e.timer) { clearTimeout(e.timer); e.timer = null }
      closeAllStreams(e)
    }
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
  const previous = e.snap.jobs.find(j => j.requestId === job.requestId)
  if (previous && isRunningState(job.state) && (!isRunningState(previous.state)
      || (previous.state === 'cancelling' && job.state !== 'cancelling'))) return
  e.writes += 1
  e.local.set(job.requestId, job)
  if (isRunningState(job.state)) e.seenRunning.add(job.requestId)
  const jobs = [...e.snap.jobs.filter((j) => j.requestId !== job.requestId), job]
  publish(e, { ...e.snap, jobs })
  if (isRunningState(job.state)) {
    if (job.sessionId && e.sessions.has(job.sessionId)) {
      if (needsProgressStream(jobs, job.sessionId)) ensureProgressStream(projectId, e, job.sessionId)
      else closeStream(e, job.sessionId)
    }
    schedule(projectId)
  }
}

// 监看区和对话区能同时发起停止。一个项目的一次请求只发一条取消命令，失败后可重试。
const cancelling = new Map<string, Promise<void>>()
export function cancelCreationTurn(projectId: string, requestId: string): Promise<void> {
  const key = JSON.stringify([projectId, requestId])
  const current = cancelling.get(key)
  if (current) return current
  const pending = cancelCreationJob(projectId, requestId).then(job => {
    if (!job || job.projectId !== projectId || job.requestId !== requestId || !job.state) {
      throw new Error('暂时无法确认任务是否停止。')
    }
    upsertCreationJob(projectId, job)
  }).finally(() => {
    cancelling.delete(key)
    refreshCreation(projectId)
  })
  cancelling.set(key, pending)
  return pending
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
