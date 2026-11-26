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
  sessionId: string | null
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
  } | null
  error: string | null
  createdAt: string
}

/** 一轮的出片结论。null = 这一轮没有出片相关的结论（还在跑、只提问、或普通对话）。 */
export type RenderOutcome =
  | { kind: 'rendered'; version: number | null; artifactPath: string; width?: number; height?: number; fps?: number; durationInFrames?: number }
  | { kind: 'edited' }
  | { kind: 'failed'; reason: string }

export interface CreationTurn {
  userMessageId: string
  requestId: string
  /** 后端还在执行（accepted / running） */
  running: boolean
  /** 后端真实阶段（analyzing / rendering …）；不按时长猜 */
  phase: string | null
  /** 任务创建时间（毫秒），运行中头部的计时起点 */
  startedAt: number | null
  /** 完成后的回复正文（后端已保存进会话的那份） */
  reply: string | null
  outcome: RenderOutcome | null
}

const RUNNING = new Set(['accepted', 'running', 'queued'])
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
      outcome = { kind: 'failed', reason: job.state === 'cancelled' ? '已停止制作' : (job.error || r?.reply || '制作中断，请核对工程后重试') }
    } else if (job.state === 'rendered' || r?.state === 'rendered') {
      outcome = r?.artifactPath
        ? { kind: 'rendered', version: r.version ?? null, artifactPath: r.artifactPath, width: r.width, height: r.height, fps: r.fps, durationInFrames: r.durationInFrames }
        : { kind: 'failed', reason: '任务报告已出片，但没有返回成片文件' }
    } else if (job.state === 'edited' || r?.state === 'edited') {
      outcome = { kind: 'edited' }
    }
  }
  return {
    userMessageId: job.userMessageId,
    requestId: job.requestId,
    running,
    phase: running ? (job.phase || null) : null,
    startedAt: Number.isFinite(t) ? t : null,
    reply: job.result?.reply ?? null,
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

/** 聊天流 render 帧 → 出片结论。rendering / skipped 不产生结论。 */
export function outcomeFromRenderFrame(frame: { state: string; version?: number; artifactPath?: string; message?: string }): RenderOutcome | null {
  if (frame.state === 'rendered') {
    return frame.artifactPath
      ? { kind: 'rendered', version: frame.version ?? null, artifactPath: frame.artifactPath }
      : { kind: 'failed', reason: '渲染报告完成，但没有返回成片文件' }
  }
  if (frame.state === 'edited') return { kind: 'edited' }
  if (frame.state === 'failed') return { kind: 'failed', reason: frame.message || '渲染失败' }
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
  if (phase === 'editing') return '正在写画面'
  if (phase === 'checking') return '正在截帧检查画面'
  if (phase === 'rendering') return '正在渲染视频'
  return '正在准备制作'
}

/** 同一轮在两处界面（对话页 / 工作台左栏）用同一个 key：运行中占位与最终回复是同一条，原地过渡不重挂载。 */
export function turnKey(userMessageId: string): string {
  return `turn:${userMessageId}`
}
