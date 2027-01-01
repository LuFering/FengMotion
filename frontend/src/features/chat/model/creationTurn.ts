import type { HarnessSelection } from '@/features/harness/hooks/useHarnessSelection'
import type { FilmCreateResult } from '@/api/workflowContext'
import { speechSummary, type SpeechSummary } from './speechSummary'

/**
 * 创作任务回合：把后台创作任务（/creation-jobs）折算成「对话里的一轮 AI 回复」。
 *
 * <p>为什么要有这一层：创作任务与流式回复是同一个 Agent 的同一轮，界面只能有一套渲染。
 * 这里只做纯数据换算 —— 任务 → 回合状态、出片结论、元信息文案 —— 由同一个 AI 回合组件去画。
 * 不依赖 React，也不发请求，便于单测。</p>
 */

/** 与 creationClient 的 CreationJob 同形（只取这里用到的字段），避免 model 层反向依赖 services。 */
export interface CreationJobLike {
  requestId: string
  /** 失败原因码与「工作稿已保留」（契约 skills.md §9.4 RC7）；旧后端没有 */
  errorCode?: string | null
  draftKept?: boolean | null
  sessionId: string | null
  selection?: HarnessSelection | null
  userMessageId: string | null
  state: string
  phase: string
  result: {
    state?: string
    reply?: string | null
    artifactPath?: string | null
    version?: number | null
    width?: number
    height?: number
    fps?: number
    durationInFrames?: number
    /** 需求核对（契约 §14）；这一轮没做核对或旧后端时缺省 */
    checks?: unknown
    resources?: FilmCreateResult['resources']
    /** 本轮实际按哪个技能做（契约 skills.md §4）；没用技能缺省 */
    skill?: { id: string; name: string; mode: 'forced' | 'kept' | 'default' | 'auto' } | null
    /** 只提问轮次的方向样帧（契约 skills.md §5） */
    sketches?: { id: string; label: string; description?: string }[] | null
  } | null
  error: string | null
  createdAt: string
  /** 已受理、还没开跑（契约 §13）；旧后端没有这些字段 */
  queued?: boolean | null
  /** 排在前面、同样还没开跑的任务数 */
  queueAhead?: number | null
  /** 真正开跑的时间；排队时为 null */
  startedAt?: string | null
  /** 最近一次自检帧的元信息 */
  progressFrame?: ProgressFrameMeta | null
  /** 本轮最近产出的过程画面列表（最新在前，最多 12 张）；旧后端没有 */
  progressFrames?: ProgressFrameMeta[] | null
  /** 这一轮 Agent 的过程叙述（Agent 结束后保留、终态时落盘）；旧后端没有 */
  narration?: string | null
  /** 当前阶段开始的时间（后端时间）；不在执行中为 null，旧后端没有 */
  phaseStartedAt?: string | null
}

export interface ProgressFrameMeta {
  /** 第几轮自检（qa/passes 目录号；外部技能视觉产物为 0） */
  pass: number
  frame: string
  updatedAt: string
  etag: string
  /** 可读中文标签（如「角色设定表」「画面样图 05」）；Remotion 标准帧为 null */
  label?: string | null
  /** 任务内安全帧标识（用于 ?frame=<key> 精确读图） */
  key?: string | null
}

/** 单项需求核对：passed 已满足 / missing 未找到 / unverifiable 无法自动核对 */
export interface RequirementCheckItem {
  kind: string
  label: string
  status: 'passed' | 'missing' | 'unverifiable'
  detail: string
}

/** 出片前的需求核对汇总（契约 §14） */
export interface RequirementChecks {
  total: number
  passed: number
  missing: string[]
  unverifiable: string[]
  items: RequirementCheckItem[]
  /** 已把缺失项回灌给 Agent 补过一轮 */
  followUp: boolean
}

/** 一轮的出片结论。null = 这一轮没有出片相关的结论（还在跑、只提问、或普通对话）。 */
export type RenderOutcome =
  | { kind: 'rendered'; version: number | null; artifactPath: string; width?: number; height?: number; fps?: number; durationInFrames?: number; checks?: RequirementChecks | null }
  | { kind: 'edited' }
  | { kind: 'failed'; reason: string; errorCode?: string | null; draftKept?: boolean }

export interface CreationTurn {
  selection?: HarnessSelection | null
  userMessageId: string
  requestId: string
  /** 后端还在执行（accepted / running） */
  running: boolean
  /** 后端真实阶段（analyzing / rendering …）；不按时长猜 */
  phase: string | null
  /** 任务创建时间（毫秒）：这一轮在线程里的时间 */
  startedAt: number | null
  /** 排队中：已受理、还没开跑（计时不走） */
  queued: boolean
  /** 排队时前面还有几个；不知道为 null */
  queueAhead: number | null
  /** 制作计时起点（毫秒）：真正开跑的时间；排队时 null；旧后端退回创建时间 */
  runStartedAt: number | null
  /** 当前阶段的计时起点（毫秒，后端时间）：渲染阶段从这里算，不把 Agent 写代码的时间算进「正在渲染」；没有为 null */
  phaseStartedAt: number | null
  /** 最近一次自检帧；没有为 null */
  frame: ProgressFrameMeta | null
  /** 完成后的回复正文（后端已保存进会话的那份） */
  reply: string | null
  /** 这一轮的过程叙述：渲染阶段继续显示，结束后收进「制作过程」；没有为 null */
  narration: string | null
  /** 本轮实际按哪个技能做（任务结果里的 skill）；会话里的回复还没读回时，标注靠它；没用技能为 null */
  skill: { id: string; name: string; mode: 'forced' | 'kept' | 'default' | 'auto' } | null
  /** 本轮方向样帧（任务结果里的 sketches）；同上，回复读回前靠它；没有为 null */
  sketches: { id: string; label: string; description?: string }[] | null
  /** 用户主动停止了这一轮 */
  cancelled?: boolean
  awaitingInfo?: boolean
  outcome: RenderOutcome | null
  speech?: SpeechSummary | null
}

const RUNNING = new Set(['accepted', 'running', 'queued', 'cancelling'])
const FAILED = new Set(['failed', 'interrupted', 'cancelled'])

export function isRunningState(state: string): boolean {
  return RUNNING.has(state)
}

export function jobToTurn(job: CreationJobLike): CreationTurn | null {
  if (!job.userMessageId) return null
  const t = Date.parse(job.createdAt)
  const running = isRunningState(job.state)
  let outcome: RenderOutcome | null = null
  if (!running) {
    const r = job.result
    if (FAILED.has(job.state) || r?.state === 'failed') {
      outcome = { kind: 'failed', reason: job.state === 'cancelled' ? '已停止制作' : (job.error?.trim() || r?.reply?.trim() || '制作中断，请核对工程后重试'),
        /* 只在后端真给了才带上：旧后端 / 旧记录的结论形状不变 */
        ...(job.errorCode ? { errorCode: job.errorCode } : {}), ...(job.draftKept === true ? { draftKept: true } : {}) }
    } else if (job.state === 'rendered' || r?.state === 'rendered') {
      outcome = r?.artifactPath
        ? { kind: 'rendered', version: r.version ?? null, artifactPath: r.artifactPath, width: r.width, height: r.height, fps: r.fps, durationInFrames: r.durationInFrames, ...withChecks(parseRequirementChecks(r.checks)) }
        : { kind: 'failed', reason: '任务报告已出片，但没有返回成片文件' }
    } else if (job.state === 'edited' || r?.state === 'edited') {
      outcome = { kind: 'edited' }
    }
  }
  const created = Number.isFinite(t) ? t : null
  /* 排队：后端明说 queued，或旧后端 state=queued。cancelling 不算排队（已在停） */
  const queued = running && job.state !== 'cancelling' && (job.queued === true || job.state === 'queued')
  const began = job.startedAt ? Date.parse(job.startedAt) : NaN
  const frame = running && !queued && job.progressFrame && typeof job.progressFrame.pass === 'number' && job.progressFrame.etag
    ? job.progressFrame : null
  return {
    userMessageId: job.userMessageId,
    requestId: job.requestId,
    ...(job.selection ? { selection: job.selection } : {}),
    running,
    phase: running ? (job.phase || null) : null,
    startedAt: created,
    queued,
    queueAhead: queued && typeof job.queueAhead === 'number' && job.queueAhead >= 0 ? job.queueAhead : null,
    /* 新后端：开跑时间；还没写进来（刚出队）就用创建时间；旧后端没有该字段也退回创建时间 */
    runStartedAt: !running || queued ? null : Number.isFinite(began) ? began : created,
    phaseStartedAt: (() => {
      if (!running || queued || !job.phaseStartedAt) return null
      const t = Date.parse(job.phaseStartedAt)
      return Number.isFinite(t) ? t : null
    })(),
    frame,
    reply: job.result?.reply ?? null,
    narration: typeof job.narration === 'string' && job.narration.trim() ? job.narration : null,
    skill: job.result?.skill && typeof job.result.skill.name === 'string' ? job.result.skill : null,
    sketches: Array.isArray(job.result?.sketches) && job.result.sketches.length > 0 ? job.result.sketches : null,
    cancelled: job.state === 'cancelled',
    ...(job.state === 'awaiting_info' ? { awaitingInfo: true } : {}),
    speech: running || job.state === 'cancelled' ? null : speechSummary(job.result?.resources),
    outcome,
  }
}

/** 本会话每条用户消息对应的创作回合；同一条消息多次任务时取最新创建的那次。 */
export function turnsForSession(jobs: CreationJobLike[], sessionId: string | null | undefined): Map<string, CreationTurn> {
  const out = new Map<string, CreationTurn>()
  if (!sessionId) return out
  const sorted = [...jobs].filter((j) => j.sessionId === sessionId)
    .sort((a, b) => (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0))
  for (const job of sorted) {
    const turn = jobToTurn(job)
    if (turn) out.set(turn.userMessageId, turn)
  }
  return out
}

/** 运行中、渲染期或刚停止时，同一请求已保存的公开叙述继续显示，不让过程消失。 */
export function creationProgressText(turn: CreationTurn | null, live?: { requestId: string; text: string }): string | null {
  if (!turn) return null
  if (!turn.running && !turn.cancelled) return null
  if (live?.requestId === turn.requestId && live.text.trim()) return live.text
  return turn.narration?.trim() ? turn.narration : null
}

/** 聊天流 render 帧 → 出片结论。rendering / skipped 不产生结论。 */
export function outcomeFromRenderFrame(frame: { state: string; version?: number; artifactPath?: string; message?: string }): RenderOutcome | null {
  if (frame.state === 'rendered') {
    return frame.artifactPath
      ? { kind: 'rendered', version: frame.version ?? null, artifactPath: frame.artifactPath }
      : { kind: 'failed', reason: '渲染报告完成，但没有返回成片文件' }
  }
  if (frame.state === 'edited') return { kind: 'edited' }
  if (frame.state === 'failed') return { kind: 'failed', reason: frame.message?.trim() || '渲染失败' }
  return null
}

/** 历史消息里落库的出片结论 → 成片卡结论（与 render 帧同一套规则；skipped / 缺失 → null）。 */
export function outcomeFromStoredRender(render: { state: string; version?: number; artifactPath?: string; message?: string } | null | undefined): RenderOutcome | null {
  return render ? outcomeFromRenderFrame(render) : null
}

/** 「v1 · 0:05 · 1920×1080」：缺哪项就不写哪项，不拿 0 充数。 */
export function renderMeta(o: { version?: number | null; durationInFrames?: number; fps?: number; width?: number; height?: number }): string {
  const parts: string[] = []
  if (typeof o.version === 'number') parts.push(`v${o.version}`)
  if (o.durationInFrames && o.fps && o.fps > 0) {
    const secs = Math.round(o.durationInFrames / o.fps)
    parts.push(`${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`)
  }
  if (o.width && o.height) parts.push(`${o.width}×${o.height}`)
  return parts.join(' · ')
}

/** 运行中头部文案：只认后端真实阶段。 */
export function creationPhaseLabel(phase: string | null): string {
  if (phase === 'analyzing') return '正在读需求'
  if (phase === 'working') return '正在执行步骤与命令'
  if (phase === 'editing') return '正在写画面'
  if (phase === 'checking') return '正在截帧检查画面'
  if (phase === 'rendering') return '正在渲染视频'
  return '正在准备制作'
}

/** 将创作任务的实时活跃活动（正在思考 / 正在调用工具 / 连接重试等诊断）映射为 LiveRunStatus 可直接渲染的阶段。 */
export function creationLiveAgentPhase(live: {
  pendingApprovals?: readonly unknown[]
  activeActivity?: string | null
  activeToolName?: string | null
  activeToolArgs?: string | null
  activeDiagnosticKind?: string | null
  activeDiagnosticDetail?: string | null
} | null | undefined): { phase: string; label?: string; arguments?: string } | null {
  if (!live) return null
  if (live.pendingApprovals?.length) return { phase: 'diagnostic', label: '等待审批' }
  if (live.activeActivity === 'tool' && live.activeToolName) {
    return {
      phase: 'tool',
      label: live.activeToolName,
      ...(live.activeToolArgs ? { arguments: live.activeToolArgs } : {}),
    }
  }
  if (live.activeActivity === 'diagnostic') {
    const fallback = live.activeDiagnosticKind === 'compaction'
      ? '正在自动压缩整理上下文'
      : live.activeDiagnosticKind === 'interrupted'
        ? '引擎报告连接异常'
        : live.activeDiagnosticKind === 'session_reset'
          ? '引擎会话已失效，本轮重新开始会话'
          : live.activeDiagnosticKind === 'effort'
            ? '推理强度已按模型支持的档位调整'
            : '模型连接波动，正在自动重试'
    return {
      phase: 'diagnostic',
      label: live.activeDiagnosticKind === 'retry' ? '网络波动，正在自动重试…' : live.activeDiagnosticDetail?.trim() || fallback,
    }
  }
  if (live.activeActivity === 'thinking') {
    return { phase: 'thinking' }
  }
  return null
}

/** 运行中回合头部：排队时说前面还有几个，否则是真实阶段。 */
export function creationRunLabel(turn: Pick<CreationTurn, 'queued' | 'queueAhead' | 'phase'>): string {
  if (turn.queued) {
    if (turn.queueAhead === null) return '排队中'
    return turn.queueAhead > 0 ? `排队中 · 前面还有 ${turn.queueAhead} 个` : '排队中 · 下一个就是你'
  }
  return creationPhaseLabel(turn.phase)
}

/** 制作超过这个时长，给一句温和提示 */
export const LONG_RUN_MS = 10 * 60 * 1000

/** 运行中回合下方的说明：排队 / 长时间制作各一句；其他情况不说话。 */
export function creationRunHint(turn: Pick<CreationTurn, 'queued' | 'runStartedAt'> & Partial<Pick<CreationTurn, 'phase'>>, now: number): string | null {
  if (turn.queued) return '前面的制作完成后会自动开始，可以先去做别的。'
  /* 不报「10–20 分钟」这种固定数：15 秒的片和 3 分钟的片差很多，后端也没有渲染进度可依，只说实话 */
  if (turn.runStartedAt !== null && now - turn.runStartedAt >= LONG_RUN_MS) {
    return turn.phase === 'rendering'
      ? '正在把画面逐帧渲染成视频，片子越长越久；完成后会在这里出现，可以先去做别的。'
      : '这一轮做得比较久，可以先去做别的，完成后会在这里出现。'
  }
  return null
}

/** 状态行计时起点：渲染阶段从渲染开始算（后端 phaseStartedAt），其余从开跑算；排队不计时 */
export function creationTimerStart(turn: Pick<CreationTurn, 'queued' | 'phase' | 'runStartedAt' | 'phaseStartedAt'>): number | null {
  if (turn.queued) return null
  if (turn.phase === 'rendering' && turn.phaseStartedAt !== null) return turn.phaseStartedAt
  return turn.runStartedAt
}

/** 「角色设定表 · 刚刚」或「第 2 轮检查 · 刚刚」：帧时间按相对时间说，不足一分钟说「刚刚」。 */
export function progressFrameCaption(frame: Pick<ProgressFrameMeta, 'pass' | 'updatedAt' | 'label'>, now: number): string {
  const at = Date.parse(frame.updatedAt)
  const mins = Number.isFinite(at) ? Math.floor(Math.max(0, now - at) / 60000) : 0
  const when = mins < 1 ? '刚刚' : mins < 60 ? `${mins} 分钟前` : `${Math.floor(mins / 60)} 小时前`
  const title = typeof frame.label === 'string' && frame.label.trim()
    ? frame.label.trim()
    : `第 ${Math.max(1, frame.pass)} 轮检查`
  return `${title} · ${when}`
}

/** 同一轮在两处界面（对话页 / 工作台左栏）用同一个 key：运行中占位与最终回复是同一条，原地过渡不重挂载。 */
export function turnKey(userMessageId: string): string {
  return `turn:${userMessageId}`
}

const CHECK_STATUSES = new Set(['passed', 'missing', 'unverifiable'])

/** 后端 result.checks → 需求核对；形状不对或没有项时为 null（不显示核对行，也不编造「全部通过」）。 */
export function parseRequirementChecks(value: unknown): RequirementChecks | null {
  if (!value || typeof value !== 'object') return null
  const v = value as Record<string, unknown>
  const strings = (x: unknown) => Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string') : []
  const items: RequirementCheckItem[] = Array.isArray(v.items)
    ? v.items.flatMap((raw) => {
      if (!raw || typeof raw !== 'object') return []
      const i = raw as Record<string, unknown>
      if (typeof i.label !== 'string' || typeof i.status !== 'string' || !CHECK_STATUSES.has(i.status)) return []
      return [{ kind: typeof i.kind === 'string' ? i.kind : 'text', label: i.label, status: i.status as RequirementCheckItem['status'], detail: typeof i.detail === 'string' ? i.detail : '' }]
    })
    : []
  if (items.length === 0) return null
  return {
    total: items.length,
    passed: items.filter((i) => i.status === 'passed').length,
    missing: strings(v.missing).length ? strings(v.missing) : items.filter((i) => i.status === 'missing').map((i) => i.label),
    unverifiable: strings(v.unverifiable).length ? strings(v.unverifiable) : items.filter((i) => i.status === 'unverifiable').map((i) => i.label),
    items,
    followUp: v.followUp === true,
  }
}

/** 核对行文案与状态：缺失 → failed（需处理）；全部满足 → done；只有无法核对的 → idle。 */
export function checksSummary(c: RequirementChecks): { text: string; status: 'done' | 'failed' | 'idle' } {
  if (c.missing.length > 0) {
    const shown = c.missing.slice(0, 2).join('、')
    const more = c.missing.length > 2 ? ` 等 ${c.missing.length} 项` : ''
    return { text: `需求核对 ${c.passed}/${c.total} · 缺：${shown}${more}`, status: 'failed' }
  }
  if (c.passed === c.total) return { text: '需求核对全部通过', status: 'done' }
  return { text: `需求核对 ${c.passed}/${c.total} · ${c.unverifiable.length} 项无法自动核对`, status: 'idle' }
}

/** 单项状态的中文 */
export const CHECK_ITEM_LABEL: Record<RequirementCheckItem['status'], string> = {
  passed: '已满足', missing: '未找到', unverifiable: '无法自动核对',
}

/**
 * 未满足项的白话原因（成片卡直接列出，不用点开）。
 *
 * <p>后端 label 已是给人看的写法（「…」/ 120万 / 时长 10 秒 / 画幅 9:16），detail 对时长、画幅是实际值，
 * 对文字是技术说明。这里按 kind 拼成「缺：…」「时长不对：…」，不把「源码」之类的词给用户看。</p>
 */
export function missingReason(item: RequirementCheckItem): string {
  const actual = item.detail.match(/实际\s*([^（(]+)/)?.[1]?.trim()
  switch (item.kind) {
    case 'duration': {
      const want = item.label.replace(/^时长\s*/, '')
      return actual ? `时长不对：要 ${want}，实际 ${actual}` : `时长不对：要 ${want}`
    }
    case 'aspect': {
      const want = item.label.replace(/^画幅\s*/, '')
      return actual ? `画幅不对：要 ${want}，实际 ${actual}` : `画幅不对：要 ${want}`
    }
    case 'number':
      return `缺：画面文字里没有数字 ${item.label}`
    case 'text':
      return `缺：画面文字里没有${item.label}`
    case 'frames':
      return item.detail.trim() || item.label
    case 'audio':
      return item.detail.includes('引用') ? '还未确认使用了你提供的音频' : '还未加入需要的音轨'
    case 'captions':
      return /不加|不要|无字幕/.test(item.label) ? '要求不加字幕，但仍发现字幕内容' : '还未加入需要的字幕'
    case 'duration_kept': {
      const before = item.label.match(/改动前\s*([\d.]+)\s*秒/)?.[1]
      const current = actual || item.detail.match(/现在\s*([^（(]+)/)?.[1]?.trim()
      return before && current ? `片长改变了：改动前 ${before} 秒，实际 ${current}`
        : current ? `片长没有保持不变，实际 ${current}` : '片长没有保持不变'
    }
    default:
      return item.detail.trim() ? `${item.label}：${item.detail.trim()}` : item.label
  }
}

/** 所有「未找到」项的白话原因，按核对顺序。 */
export function missingReasons(c: RequirementChecks): string[] {
  return c.items.filter((i) => i.status === 'missing').map(missingReason)
}

/** 失败原因的分类。优先按后端 errorCode（N-SK-FLOW RC7）判定；旧后端 / 旧记录没有错误码时按原文判定。 */
export type FailureKind = 'payload' | 'timeout' | 'render' | 'start' | 'agent' | 'shutdown' | 'stopped' | 'other'

export interface FailureCopy {
  kind: FailureKind
  /** 给用户看的一句白话 */
  text: string
  /** 重试按钮文案。保留了工作稿（draftKept）时叫「继续这一轮」：后端下一轮会接着做，重发同样的要求即可 */
  retryLabel: string
  /** 后端原文，只放在悬停提示里供排查 */
  raw: string
}

/**
 * 失败原文 → 白话说法。
 *
 * <p>关键是不把超时说成「无法启动」：后端把 Agent 回合超时的 IOException
 * 也包成了「无法启动创作 agent：等待 Agent 完成超时（N 秒）」，所以超时要先于启动失败判定。</p>
 */
export function describeFailure(reason: string, errorCode?: string | null, draftKept?: boolean): FailureCopy {
  const raw = (reason || '').trim()
  const kept = draftKept === true
  const mk = (kind: FailureKind, text: string, retryLabel = '用同样的要求重试') => kept
    ? { kind, text: `${text}，已经做好的部分保留在工作稿里`, retryLabel: '继续这一轮', raw }
    : { kind, text, retryLabel, raw }
  /* 后端给了错误码就按码说，不再猜原文 */
  switch (errorCode) {
    case 'payload_too_large':
      return { ...mk('payload', '本轮对话里的图片或上下文体积超出了通道限制'), retryLabel: '压缩上下文并继续' }
    case 'agent_timeout': {
      const seconds = raw.match(/(\d+)\s*(?:秒|分钟)/)
      const minutes = seconds ? (raw.includes('分钟') ? Number(seconds[1]) : Math.max(1, Math.round(Number(seconds[1]) / 60))) : null
      return mk('timeout', minutes ? `这一轮做了 ${minutes} 分钟还没完成，已自动停下` : '这一轮做了太久还没完成，已自动停下')
    }
    case 'agent_start_failed': return mk('start', '创作 Agent 没能启动，这一轮没有开始')
    case 'agent_failed': return mk('agent', '创作 Agent 中途出错，这一轮没有做完')
    case 'render_failed':
    case 'render_check_failed': return mk('render', '渲染成片时出错了，这一轮没有出片')
    /* 停止 / 后台重启：工作稿里有没有留下改动只认 draftKept === true（mk 会补「已经做好的部分保留在工作稿里」）。
       后端取消时写的「已写入的工程更改仍保留」实测不成立（见 creationClient 的 CANCELLED_REPLY），这里不替它承诺。 */
    case 'shutdown': return mk('shutdown', '后台重启，这一轮中断了')
    case 'cancelled': return mk('stopped', '你停止了这一轮', '重新做这一轮')
    default: break
  }
  if (raw === '已停止制作' || raw.includes('制作已取消')) return mk('stopped', '你停止了这一轮', '重新做这一轮')
  if (raw.includes('后台重启')) return mk('shutdown', '后台重启，这一轮中断了')
  if (raw.includes('JSON-RPC 响应超时')) return mk('start', '创作 Agent 没有响应，这一轮没能开始')
  const agentTimeout = raw.match(/等待 Agent 完成超时（(\d+)\s*秒）/)
  if (agentTimeout || /超时|timed?\s*out/i.test(raw)) {
    if (/渲染|render/i.test(raw) && !agentTimeout) return mk('timeout', '渲染成片太久没完成，已自动停下')
    const minutes = agentTimeout ? Math.max(1, Math.round(Number(agentTimeout[1]) / 60)) : null
    return mk('timeout', minutes ? `这一轮做了 ${minutes} 分钟还没完成，已自动停下` : '这一轮做了太久还没完成，已自动停下')
  }
  if (/渲染|render_failed|出片失败/i.test(raw)) return mk('render', '渲染成片时出错了，这一轮没有出片')
  if (/无法启动|启动失败/.test(raw)) return mk('start', '创作 Agent 没能启动，这一轮没有开始')
  if (/执行失败|create_agent_failed/.test(raw)) return mk('agent', '创作 Agent 中途出错，这一轮没有做完')
  return mk('other', raw || '这一轮没有完成')
}

/** 判定「这一轮之后出过哪一版」用到的场景版本字段：工作台左栏的版本条、对话页读到的场景版本都满足。 */
export interface ShippableVersion {
  revision: number
  /** 版本生成时间（ISO）；没有或读不懂时，它与这一轮的先后不明 */
  createdAt?: string | null
  /** 回退出来的版本：内容是旧版 */
  restored?: boolean
  /** 这一版的成片文件。没有（null / 空串 / 不传）就不算出过片：只有确有成片的版本才说「已出片」 */
  artifactPath?: string | null
}

/* 回复时间是毫秒数，看不出原始精度（可能由只到秒的时间换算而来），按 1 秒算：同一秒内分不清先后 */
const REPLY_PRECISION_MS = 1000

/** ISO 时间串本身的精度（毫秒）：带小数秒按位数算，只到秒为 1000，只到分为 60000，没有时刻为一天 */
function isoPrecisionMs(iso: string): number {
  const m = iso.match(/T\d{2}:\d{2}(:\d{2}(\.\d+)?)?/)
  if (!m) return 86400000
  if (m[2]) return 10 ** Math.max(0, 4 - m[2].length)
  return m[1] ? 1000 : 60000
}

/** 一个版本相对这一轮回复的先后：时间缺失、读不懂，或与回复落在同一个时间格里分不清时为 unknown */
function sideOfReply(createdAt: string | null | undefined, repliedAt: number): 'before' | 'after' | 'unknown' {
  const t = Date.parse(createdAt ?? '')
  if (!createdAt || !Number.isFinite(t)) return 'unknown'
  if (t + isoPrecisionMs(createdAt) <= repliedAt) return 'before'
  if (t >= repliedAt + REPLY_PRECISION_MS) return 'after'
  return 'unknown'
}

/**
 * 修改轮（edited）之后紧接着出的是哪一版。对话页历史与工作台左栏都按这一条说，两边才一致。
 *
 * <p>修改轮只改工作稿；之后从顶栏 / 工作台出片走独立的出片任务，不会回写这一轮的结论，落库的 render 永远停在 edited。
 * 这里只按时间认定「这一轮之后出过 vN」这件事实，不保证 vN 含这一轮的全部改动（之后的纠正、重做都可能覆盖），
 * 所以界面说「随后已出片 vN」，不说「修改已随 vN 出片」。</p>
 *
 * <p>版本号按生成先后递增：时间不明的版本若排在某个确定早于回复的版本之前，也就早于回复，不影响判定；
 * 紧接在这一轮之后的那一版若时间不明、是回退出来的旧内容，或没有成片文件，就到此为界，不越过它去关联更晚的版本。</p>
 *
 * @returns 这一轮之后紧接着出的那一版；确知之后还没出过片为 null；不是修改轮或这一轮还在跑也为 null。
 *          版本没读到、回复没有时间、先后分不清、之后先遇到回退或无成片的版本时无从判断，返回 undefined —— 界面不下结论。
 */
export function shippedInVersion<V extends ShippableVersion>(
  turn: { outcome: RenderOutcome | null | undefined; repliedAt: number | null | undefined; running?: boolean },
  versions: readonly V[] | null | undefined,
): V | null | undefined {
  if (turn.outcome?.kind !== 'edited' || turn.running) return null
  const repliedAt = turn.repliedAt
  if (typeof repliedAt !== 'number' || !Number.isFinite(repliedAt) || !versions) return undefined
  const sorted = [...versions].sort((a, b) => a.revision - b.revision)
  const sides = sorted.map((v) => sideOfReply(v.createdAt, repliedAt))
  const lastBefore = sides.lastIndexOf('before')
  /* 版本号更小的反倒晚于回复：时间对不上，不下结论 */
  if (sides.slice(0, Math.max(0, lastBefore)).includes('after')) return undefined
  const next = sorted[lastBefore + 1]
  if (!next) return null
  /* 紧接的那一版须时间确定在回复之后、不是回退、确有成片文件；否则到此为界，不越过它去关联更晚的版本 */
  return sides[lastBefore + 1] === 'after' && !next.restored && Boolean(next.artifactPath) ? next : undefined
}

/** 通过率低于这个比例且有缺失项时，成片卡醒目提示。 */
export const CHECKS_WARN_RATIO = 0.8

/** 比例低时的醒目提示；没有缺失或比例够高时为 null。 */
export function checksWarning(c: RequirementChecks): string | null {
  if (c.missing.length === 0 || c.total === 0) return null
  if (c.passed / c.total >= CHECKS_WARN_RATIO) return null
  return '这一版可能没达到你的要求'
}

/* 只在确实做过核对时带 checks 键：没核对的结论与旧形状一致，界面据此不显示核对行。 */
function withChecks(checks: RequirementChecks | null): { checks?: RequirementChecks } {
  return checks ? { checks } : {}
}

/**
 * 「制作过程」要显示的叙述：去掉结尾和回复重复的那段。
 *
 * <p>Agent 边做边说的话里，最后一段往往就是给用户的回复本身；回复已在正文显示，
 * 收进「制作过程」再写一遍既重复又啰嗦。比较时忽略空白差异（换行、缩进可能不同）。
 * 去掉后不剩内容（叙述就是回复）返回 null，不显示「制作过程」。</p>
 */
export function narrationWithoutReply(narration: string, reply: string): string | null {
  const n = narration.trim()
  const r = reply.trim()
  if (!n) return null
  if (!r) return n
  const squash = (s: string) => s.replace(/\s+/g, '')
  const rs = squash(r)
  if (squash(n) === rs) return null
  if (!squash(n).endsWith(rs)) return n
  /* 从后往前数够回复的非空白字符数，切在那里 */
  let need = rs.length
  let i = n.length
  while (i > 0 && need > 0) {
    i -= 1
    if (!/\s/.test(n[i])) need -= 1
  }
  const head = n.slice(0, i).trim()
  return head || null
}
