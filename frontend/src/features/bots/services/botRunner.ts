/**
 * Bot 运行器：不另造执行器，复用既有创作链路。
 *
 * 顺序：渲染指令 → 在目标项目新建「Bot · 名称」会话 → 发送用户消息 →
 * 登记一条 running 运行记录并返回 → 后台带 sessionId/userMessageId 调 submitCreation，
 * 结果由既有创作任务写回该会话，工作台可完整打开。
 *
 * 运行记录是本次运行的事实记录：建会话/发消息失败时不写入任何记录；
 * 取消时只通知后端停止，状态以后端轮询终态为准，不在本地假装已停止。
 */
import { useSyncExternalStore } from 'react'
import { upsertCreationJob } from '@/features/chat/services/creationTurnsStore'
import { ApiError, studioHttpApi } from '@/api'
import type { FilmCreateResult } from '@/api/workflowContext'
import {
  CreationOutcomeUnknown,
  cancelCreationJob,
  pollCreationJob,
  submitCreation,
  type CreationJob,
} from '@/features/creation/services/creationClient'
import { readHarnessSelection } from '@/features/harness/hooks/useHarnessSelection'
import { prepareEngineSelection } from '@/features/harness/model/selection'
import { errorMessage } from '@/shared/lib/errorMessage'
import {
  adoptionSection,
  appendSection,
  botJobIntent,
  botReplyState,
  briefUserText,
  canFollowUp,
  isTerminal,
  mapJobState,
  missingRequired,
  renderBrief,
  threadOf,
} from '../model/botModel'
import type { BotAdoptionSection } from '../model/botModel'
import { getBotStoreSnapshot, recordAdoption, setBotThread, upsertRun } from '../model/botStore'
import type { Bot, BotAdoption, BotRun, BotRunState } from '../model/types'

/** 正在「建会话 → 发消息 → 登记运行」之间、尚未落成运行记录的 Bot，防止并发重复发起。 */
const startingBotIds = new Set<string>()
/** 已接上的运行 id（含本次启动与恢复）：模块级去重，同一 run 只接一次轮询。 */
const attachedRunIds = new Set<string>()
/** 正在写入项目的采用操作：同一个 run 采用进行中时拒绝重复调用。 */
const adoptingRunIds = new Set<string>()
/** 每次运行保留的阶段原文上限。 */
const MAX_RUN_PHASES = 12

let stoppingRunIds: ReadonlySet<string> = new Set<string>()
const stoppingListeners = new Set<() => void>()

function getStoppingSnapshot(): ReadonlySet<string> {
  return stoppingRunIds
}

function subscribeStopping(listener: () => void): () => void {
  stoppingListeners.add(listener)
  return () => {
    stoppingListeners.delete(listener)
  }
}

function setStopping(id: string): void {
  if (stoppingRunIds.has(id)) return
  const next = new Set(stoppingRunIds)
  next.add(id)
  stoppingRunIds = next
  stoppingListeners.forEach((listener) => listener())
}

function clearStopping(id: string): void {
  if (!stoppingRunIds.has(id)) return
  const next = new Set(stoppingRunIds)
  next.delete(id)
  stoppingRunIds = next
  stoppingListeners.forEach((listener) => listener())
}

/** 正在请求停止（已点停止、后端尚未回报终态）的运行 id。 */
export function useStoppingRunIds(): ReadonlySet<string> {
  return useSyncExternalStore(subscribeStopping, getStoppingSnapshot, getStoppingSnapshot)
}

function getStoredRun(id: string): BotRun | null {
  return getBotStoreSnapshot().runs.find((run) => run.id === id) ?? null
}

/** 只更新仍然存在的运行记录：Bot 被删除后后台结果不再写回，避免留下孤立记录。 */
function updateStoredRun(id: string, patch: Partial<BotRun>): void {
  const current = getStoredRun(id)
  if (!current) return
  const changed = Object.entries(patch).some(([key, value]) => current[key as keyof BotRun] !== value)
  if (!changed) return
  upsertRun({ ...current, ...patch })
}

function applyJobState(run: BotRun, job: CreationJob): void {
  const runId = run.id
  if (job.projectId !== run.projectId || job.requestId !== runId || job.sessionId !== run.sessionId ||
      job.userMessageId !== run.userMessageId) return
  // 与工作台共享订阅。首轮列表可能先于提交返回，此时直接用已受理的作业开启增量读取。
  upsertCreationJob(run.projectId, job)
  const nextState = mapJobState(job.state)
  // 回复与终态一并保存，避免刷新时留下没有结果且不会再接回的记录。
  if (isTerminal(nextState) && nextState !== 'cancelled') return
  const nextPhase = typeof job.phase === 'string' && job.phase.trim() ? job.phase : null
  const current = getStoredRun(runId)
  const prevPhases = current?.phases ?? []
  const lastPhase = prevPhases[prevPhases.length - 1]
  const appendPhase = nextPhase !== null && nextPhase !== lastPhase
  const phases = appendPhase ? [...prevPhases, nextPhase].slice(-MAX_RUN_PHASES) : prevPhases
  updateStoredRun(runId, {
    state: nextState,
    phase: nextPhase,
    ...(appendPhase ? { phases } : {}),
  })
  if (isTerminal(nextState)) clearStopping(runId)
}

function finalizeFromResult(runId: string, result: FilmCreateResult): void {
  const stored = getStoredRun(runId)
  /* pollCreationJob 会把后端的 cancelled 折算成 state='failed' 的 FilmCreateResult；
     onState 已把记录标成 cancelled，这里保留它，不把用户主动停止显示成失败。 */
  const keepCancelled = result.state === 'failed' && stored?.state === 'cancelled'
  const state: BotRunState = keepCancelled
    ? 'cancelled'
    : result.state === 'edited' || result.state === 'rendered'
      ? 'completed'
      : result.state === 'awaiting_info'
        ? 'awaiting_info'
        : 'failed'
  updateStoredRun(runId, {
    state: stored ? botReplyState(state, stored.outputMode, result.reply) : state,
    phase: null,
    reply: result.reply ?? null,
    error: state === 'failed' ? result.reply || '制作失败，请稍后重试' : null,
    finishedAt: new Date().toISOString(),
  })
}

function finalizeFromError(runId: string, error: unknown): void {
  if (error instanceof CreationOutcomeUnknown) {
    /* 允许之后用「重新读取状态」再接一次：结果未知不等于这条运行已结束。 */
    attachedRunIds.delete(runId)
    updateStoredRun(runId, {
      state: 'unknown',
      phase: null,
      error: errorMessage(error, '暂时读不到这次运行的结果，请稍后接回。'),
      finishedAt: new Date().toISOString(),
    })
    return
  }
  /* 「结果尚未读取完整」时后端任务可能仍在跑：标 unknown，交给「重新读取状态」按原请求查询；
     标 failed 会诱导用户用新 requestId 重发，与仍在运行的旧任务撞在同一会话里。 */
  const message = errorMessage(error, '制作失败，请稍后重试')
  if (message.includes('尚未读取完整')) {
    updateStoredRun(runId, { state: 'unknown', phase: null, error: message, finishedAt: new Date().toISOString() })
    return
  }
  updateStoredRun(runId, {
    state: 'failed',
    phase: null,
    error: message,
    finishedAt: new Date().toISOString(),
  })
}

async function runCreationJob(run: BotRun, bot: Bot): Promise<void> {
  try {
    const result = await submitCreation(
      {
        projectId: run.projectId,
        requestId: run.id,
        sessionId: run.sessionId,
        userMessageId: run.userMessageId,
        intent: botJobIntent(run),
        outputMode: run.outputMode,
        selection: run.engine ?? readHarnessSelection(),
        ...(bot.skill === 'auto' ? {} : { skill: bot.skill }),
      },
      (job) => applyJobState(run, job),
    )
    finalizeFromResult(run.id, result)
  } catch (error) {
    finalizeFromError(run.id, error)
  } finally {
    clearStopping(run.id)
    /* 轮询已结束：放开这条 run，之后「重新读取」或页面重开可以再接一次 */
    attachedRunIds.delete(run.id)
  }
}

async function resumeCreationJob(run: BotRun): Promise<void> {
  try {
    const result = await pollCreationJob(
      {
        projectId: run.projectId,
        requestId: run.id,
        sessionId: run.sessionId,
        userMessageId: run.userMessageId,
      },
      (job) => applyJobState(run, job),
    )
    finalizeFromResult(run.id, result)
  } catch (error) {
    finalizeFromError(run.id, error)
  } finally {
    clearStopping(run.id)
    /* 轮询已结束：放开这条 run，之后「重新读取」或页面重开可以再接一次 */
    attachedRunIds.delete(run.id)
  }
}

/** 同一 Bot 在同一项目里一次只跑一轮；不同项目各自独立（对话线与任务状态都按项目分开）。 */
function assertBotIdle(botId: string, projectId: string): void {
  const hasActiveRun = getBotStoreSnapshot().runs.some(
    (run) => run.botId === botId && run.projectId === projectId && !isTerminal(run.state),
  )
  if (hasActiveRun || startingBotIds.has(startingKey(botId, projectId))) {
    throw new Error('这个 Bot 在当前项目里正在运行，请等它结束或先停止')
  }
}

function startingKey(botId: string, projectId: string): string {
  return `${botId}\u0000${projectId}`
}

async function sendUserMessage(projectId: string, sessionId: string, bot: Bot, text: string): Promise<string> {
  const message = await studioHttpApi().chat.sendMessage(
    sessionId,
    { text, ...(bot.outputMode === 'ask' ? { mode: 'ask' as const } : {}) },
    { projectId, idempotencyKey: crypto.randomUUID() },
  )
  if (!message || !message.id) throw new Error('服务端没有返回消息 id')
  return message.id
}

function isMissingSessionError(error: unknown): boolean {
  if (error instanceof ApiError) {
    return error.httpStatus === 404 || error.code === 'not_found'
  }
  if (error instanceof Error) {
    const message = error.message
    return (
      message.includes('404') ||
      message.includes('会话不存在') ||
      /not[ _]?found/i.test(message)
    )
  }
  return false
}

export interface SendToBotArgs {
  direct?: boolean
  shot?: BotRun['shot']
  bot: Bot
  projectId: string
  mode: 'brief' | 'followup'
  values?: Record<string, string>
  extra?: string
  text?: string
  onSessionCreated?: (projectId: string) => void
}

/**
 * 向 Bot 发一条消息：
 * - brief：校验必填、新建「Bot · 名称」会话并记下对话线；
 * - followup：沿用现有对话线在同一会话里追问，不新建会话。
 * 无论哪种模式都在同一目标项目下登记一条运行记录，再交给既有创作作业执行。
 */
export async function sendToBot(args: SendToBotArgs): Promise<BotRun> {
  const { bot, projectId, mode, onSessionCreated } = args
  const values = mode === 'brief' ? (args.values ?? {}) : {}
  const extra = mode === 'brief' ? (args.extra ?? '') : ''

  let followupText: string | null = null
  if (mode === 'followup') {
    const text = (args.text ?? '').trim()
    if (!text) throw new Error('请先写下你想说的话')
    if (!canFollowUp(bot, getBotStoreSnapshot().runs, projectId)) {
      throw new Error('这段对话已结束，请重新开始')
    }
    followupText = text
  }

  assertBotIdle(bot.id, projectId)

  const selectedEngine = { ...(bot.engine ?? readHarnessSelection()) }

  let prompt: string
  let userText: string
  let turn: BotRun['turn']
  if (followupText !== null) {
    prompt = followupText
    userText = followupText
    turn = 'followup'
  } else {
    const missing = missingRequired(bot.inputs, values)
    if (!args.direct && missing.length > 0) {
      throw new Error(`还有必填项没有填写：${missing.join('、')}`)
    }
    prompt = renderBrief(bot, values, extra)
    userText = briefUserText(bot.inputs, values, extra)
    if (args.direct) {
      userText = args.text?.trim() ?? ''
      if (!userText) throw new Error('请先写下你想说的话')
      if (!prompt.includes(userText)) prompt += '\n' + userText
    }
    turn = 'brief'
  }

  startingBotIds.add(startingKey(bot.id, projectId))
  try {
    const resolvedEngine = await prepareEngineSelection(selectedEngine)
    if (!resolvedEngine || resolvedEngine.blockReason) throw new Error(resolvedEngine?.blockReason || '无法确认所选引擎。')
    if (bot.outputMode === 'ask' && !resolvedEngine.readOnlyPlan) throw new Error(resolvedEngine.readOnlyPlanReason || '当前引擎暂不支持只读模式。')
    let sessionId: string
    /* brief 模式新建的会话：首条用户消息发成功后才算这段对话的开始 */
    let createdSessionId: string | null = null
    if (mode === 'followup') {
      const existingSessionId = threadOf(bot, projectId)
      if (!existingSessionId) throw new Error('这段对话已结束，请重新开始')
      sessionId = existingSessionId
    } else {
      try {
        const session = await studioHttpApi().chat.createSession(projectId, {
          projectId,
          title: 'Bot · ' + bot.name,
        })
        if (!session || !session.id) throw new Error('服务端没有返回会话 id')
        sessionId = session.id
        createdSessionId = sessionId
      } catch (error) {
        throw new Error(`未能在目标项目新建对话：${errorMessage(error, '请检查本地服务后重试')}`)
      }
    }

    let userMessageId: string
    try {
      userMessageId = await sendUserMessage(projectId, sessionId, bot, prompt)
    } catch (error) {
      if (mode === 'followup' && isMissingSessionError(error)) {
        setBotThread(bot.id, projectId, null)
        throw new Error('当前项目找不到原对话，已保留草稿，请重新发送')
      }
      if (createdSessionId) {
        // 首条消息没有发出去：刚建的会话里一条消息都没有，删掉它，也不记入对话线；
        // 否则会话列表里会留下一条空的「Bot · ××」，下次追问还会发进这条空会话。
        void studioHttpApi().chat.deleteSession(createdSessionId).catch(() => { /* 删除失败只留下一条空会话，不影响重试 */ })
      }
      const prefix = mode === 'followup' ? '追问没有发出去' : '指令没有发出去'
      throw new Error(`${prefix}：${errorMessage(error, '请稍后重试')}`)
    }
    if (createdSessionId) {
      setBotThread(bot.id, projectId, sessionId)
      onSessionCreated?.(projectId)
    }

    const requestId = crypto.randomUUID()
    const engine = resolvedEngine.submission
    const run: BotRun = {
      id: requestId,
      ...(args.shot ? { shot: args.shot } : {}),
      botId: bot.id,
      projectId,
      sessionId,
      userMessageId,
      inputs: { ...values },
      prompt,
      userText,
      turn,
      phases: [],
      engine,
      outputMode: bot.outputMode,
      state: 'running',
      phase: null,
      reply: null,
      error: null,
      startedAt: new Date().toISOString(),
      finishedAt: null,
    }
    upsertRun(run)
    attachedRunIds.add(requestId)
    void runCreationJob(run, bot)
    return run
  } finally {
    startingBotIds.delete(startingKey(bot.id, projectId))
  }
}

/** 界面「新对话」：清掉该 Bot 在指定项目的对话线，下次发送会在目标项目新建会话。 */
export function resetBotThread(botId: string, projectId: string): void {
  setBotThread(botId, projectId, null)
}

function workflowErrorCode(error: unknown): string | null {
  if (error instanceof ApiError) {
    const rawCode = error.details?.rawCode
    if (typeof rawCode === 'string' && rawCode !== '') return rawCode
    return error.code
  }
  return null
}

function isWorkflowError(error: unknown, code: string): boolean {
  if (workflowErrorCode(error) === code) return true
  return error instanceof Error && error.message.includes(code)
}

export function adoptErrorMessage(error: unknown): string {
  if (isWorkflowError(error, 'draft_conflict')) return '项目笔记刚被改过，请稍后再采用'
  if (isWorkflowError(error, 'project_busy')) return '项目正在制作，等这一轮结束再采用'
  if (isWorkflowError(error, 'workflow_not_initialized')) {
    return '这个项目还没写下原始需求，先去工作台开始创作'
  }
  if (isWorkflowError(error, 'draft_unsafe')) {
    return '项目笔记文件是符号链接，已拒绝写入，请在项目目录里改成普通文件后再采用'
  }
  return `没能写进项目：${errorMessage(error, '请稍后重试')}`
}

/** 读取 decisions.md → 追加一节 → 带 baseSha256 写回；冲突时重新读取并只重试一次。 */
async function writeAdoption(projectId: string, section: BotAdoptionSection): Promise<void> {
  const workflow = studioHttpApi().workflowContext
  const draft = await workflow.getDraft(projectId, 'decisions')
  try {
    await workflow.saveDraft(projectId, 'decisions', {
      content: appendSection(draft.content ?? '', section),
      baseSha256: draft.sha256,
    })
  } catch (error) {
    if (!isWorkflowError(error, 'draft_conflict')) throw error
    // 只重试一次：冲突说明期间有人改过 decisions.md，重新取最新内容与 sha 后再追加
    const latest = await workflow.getDraft(projectId, 'decisions')
    await workflow.saveDraft(projectId, 'decisions', {
      content: appendSection(latest.content ?? '', section),
      baseSha256: latest.sha256,
    })
  }
}

export interface AdoptRunArgs {
  bot: Bot
  run: BotRun
}

/**
 * 采用一条已完成的运行：把结果作为一节追加进项目 decisions.md，写入成功才记录采用。
 * 同一个 run 正在采用时拒绝重复调用；草稿冲突只重试一次，其余错误转成白话提示。
 */
export async function adoptRun(args: AdoptRunArgs): Promise<BotAdoption> {
  const { bot, run } = args
  if (run.state !== 'completed' || typeof run.reply !== 'string' || run.reply.trim() === '') {
    throw new Error('这条结果还没完成，不能采用')
  }
  if (adoptingRunIds.has(run.id)) {
    throw new Error('这条结果正在采用，请稍候')
  }
  adoptingRunIds.add(run.id)
  try {
    const nowIso = new Date().toISOString()
    const section = adoptionSection(bot, run, nowIso)
    try {
      await writeAdoption(run.projectId, section)
    } catch (error) {
      throw new Error(adoptErrorMessage(error))
    }
    const adoption: BotAdoption = {
      id: crypto.randomUUID(),
      botId: bot.id,
      projectId: run.projectId,
      runId: run.id,
      heading: section.heading,
      adoptedAt: nowIso,
    }
    recordAdoption(adoption)
    return adoption
  } finally {
    adoptingRunIds.delete(run.id)
  }
}

/** 兼容旧调用：按 brief 模式发起一次新的 Bot 运行。 */
export function startBotRun(args: {
  bot: Bot
  projectId: string
  values: Record<string, string>
  extra?: string
  onSessionCreated?: (projectId: string) => void
}): Promise<BotRun> {
  return sendToBot({ ...args, mode: 'brief' })
}

/** 把仍处非终态的运行接回轮询（刷新页面/重开应用后调用）；同一 run 只接一次。 */
export function resumeBotRuns(runs: BotRun[]): void {
  for (const run of runs) {
    if (isTerminal(run.state)) continue
    if (attachedRunIds.has(run.id)) continue
    attachedRunIds.add(run.id)
    void resumeCreationJob(run)
  }
}

/** 重新读取一条「状态未知」的运行：按原 requestId 只查询不重发，读不到时仍保持 unknown。 */
export function rereadBotRun(run: BotRun): void {
  if (run.state !== 'unknown' || attachedRunIds.has(run.id)) return
  attachedRunIds.add(run.id)
  updateStoredRun(run.id, { state: 'running', error: null, finishedAt: null })
  void resumeCreationJob(run)
}

/** 请求后端停止运行：只标记 stopping 并调取消接口，最终状态以后端轮询为准。 */
export async function cancelBotRun(run: BotRun): Promise<void> {
  setStopping(run.id)
  try {
    await cancelCreationJob(run.projectId, run.id)
  } catch (error) {
    clearStopping(run.id)
    throw new Error(`没能停止这次运行：${errorMessage(error, '请稍后重试')}`)
  }
  // 记录已不存在或已终态时不会再有轮询回报，这里清掉 stopping 防止界面一直显示「正在停止」
  const stored = getStoredRun(run.id)
  if (!stored || isTerminal(stored.state)) clearStopping(run.id)
}
