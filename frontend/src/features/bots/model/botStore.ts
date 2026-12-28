/**
 * 成员定义由服务端管理。运行、会话和成员离线快照（localStorage `fengmotion:bots:v1`）。
 *
 * 模块级 store + useSyncExternalStore：页面与后台运行器订阅同一份快照。
 * 读取损坏或版本不符时按空文档显示并给出 saveError（不静默吞掉）；
 * 写入失败时保留内存态并给出 saveError，下一次写入成功才清除。
 */
import { readShotSource } from './pair'
import { normalizeHarnessId } from '@/features/harness/model/harnesses'
import { useSyncExternalStore } from 'react'
import { errorMessage } from '@/shared/lib/errorMessage'
import { duplicateName, isTerminal, newBotFromTemplate, normalizeBot, normalizeRun } from './botModel'
import type {
  Bot,
  BotAdoption,
  BotIconKey,
  BotIdea,
  BotInput,
  BotRun,
  BotRunState,
  BotStage,
  BotStoreDoc,
  BotTemplate,
} from './types'

const STORAGE_KEY = 'fengmotion:bots:v1'
const SCHEMA_VERSION: BotStoreDoc['schemaVersion'] = 1
const RECENT_RUNS_PER_PROJECT = 20
const READ_ERROR_PREFIX = '本机 Bot 数据读取失败，已按空列表显示：'
const WRITE_ERROR_PREFIX = 'Bot 未能保存到本机：'

export interface BotStoreSnapshot {
  bots: Bot[]
  runs: BotRun[]
  adoptions: BotAdoption[]
  saveError: string | null
}

const listeners = new Set<() => void>()
let storeSnapshot: BotStoreSnapshot | null = null

function emit(): void {
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isString(value: unknown): value is string {
  return typeof value === 'string'
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string'
}

const BOT_ICONS = ['fileText', 'text', 'bot', 'scan', 'terminal'] as const
const BOT_STAGES: readonly BotStage[] = ['plan', 'copy', 'post', 'review']
const RUN_STATES: readonly BotRunState[] = [
  'submitting',
  'running',
  'completed',
  'awaiting_info',
  'failed',
  'cancelled',
  'unknown',
]

function isBotIconKey(value: unknown): value is BotIconKey {
  return typeof value === 'string' && (BOT_ICONS as readonly string[]).includes(value)
}

function isRunState(value: unknown): value is BotRunState {
  return typeof value === 'string' && (RUN_STATES as readonly string[]).includes(value)
}

function isBotStage(value: unknown): value is BotStage {
  return typeof value === 'string' && (BOT_STAGES as readonly string[]).includes(value)
}

function parseInput(value: unknown, label: string): BotInput {
  if (!isRecord(value)) throw new Error(`${label}不是有效对象`)
  if (!isString(value.key)) throw new Error(`${label}缺少变量名`)
  if (!isString(value.label)) throw new Error(`${label}缺少显示名称`)
  const kind = value.kind
  if (kind !== 'text' && kind !== 'longtext') throw new Error(`${label}的类型无效`)
  const required = value.required
  if (typeof required !== 'boolean') throw new Error(`${label}的必填标记无效`)
  if (value.placeholder !== undefined && !isString(value.placeholder)) {
    throw new Error(`${label}的占位提示无效`)
  }
  return {
    key: value.key,
    label: value.label,
    kind,
    ...(isString(value.placeholder) ? { placeholder: value.placeholder } : {}),
    required,
  }
}

function parseEngine(value: unknown, label: string): Bot['engine'] {
  if (value === null) return null
  if (!isRecord(value)) throw new Error(`${label}的引擎设置无效`)
  if (!isString(value.harness) || !value.harness.trim()) throw new Error(`${label}的引擎缺少 harness`)
  if (value.model !== undefined && !isString(value.model)) throw new Error(`${label}的引擎模型无效`)
  if (value.reasoningEffort !== undefined && !isString(value.reasoningEffort)) {
    throw new Error(`${label}的引擎思考强度无效`)
  }
  return {
    harness: normalizeHarnessId(value.harness),
    ...(isString(value.model) ? { model: value.model } : {}),
    ...(isString(value.reasoningEffort) ? { reasoningEffort: value.reasoningEffort } : {}),
  }
}

function parseIdea(value: unknown, label: string): BotIdea {
  if (!isRecord(value)) throw new Error(`${label}不是有效对象`)
  if (!isString(value.label)) throw new Error(`${label}缺少名称`)
  let values: Record<string, string> | undefined
  if (value.values !== undefined) {
    if (!isRecord(value.values)) throw new Error(`${label}的预填值无效`)
    values = {}
    for (const [key, item] of Object.entries(value.values)) {
      if (!isString(item)) throw new Error(`${label}的预填值无效`)
      values[key] = item
    }
  }
  if (value.text !== undefined && !isString(value.text)) {
    throw new Error(`${label}的补充文本无效`)
  }
  return {
    label: value.label,
    ...(values ? { values } : {}),
    ...(isString(value.text) ? { text: value.text } : {}),
  }
}

interface LegacyThread {
  projectId: string
  sessionId: string
}

function parseThread(value: unknown, label: string): LegacyThread | null | undefined {
  if (value === undefined) return undefined
  if (value === null) return null
  if (!isRecord(value)) throw new Error(`${label}的对话线无效`)
  if (!isString(value.projectId) || !isString(value.sessionId)) {
    throw new Error(`${label}的对话线无效`)
  }
  return { projectId: value.projectId, sessionId: value.sessionId }
}

function parseThreads(value: unknown, label: string): Bot['threads'] | undefined {
  if (value === undefined) return undefined
  if (!isRecord(value)) throw new Error(`${label}的项目对话线无效`)
  const threads: Record<string, string> = {}
  for (const [projectId, sessionId] of Object.entries(value)) {
    if (!isString(sessionId)) throw new Error(`${label}的项目对话线无效`)
    threads[projectId] = sessionId
  }
  return threads
}

function parseAdoption(value: unknown, index: number): BotAdoption {
  const label = `第 ${index + 1} 条采用记录`
  if (!isRecord(value)) throw new Error(`${label}不是有效对象`)
  if (!isString(value.id) || !value.id) throw new Error(`${label}缺少 id`)
  if (!isString(value.botId)) throw new Error(`${label}缺少 botId`)
  if (!isString(value.projectId)) throw new Error(`${label}缺少 projectId`)
  if (!isString(value.runId)) throw new Error(`${label}缺少 runId`)
  if (!isString(value.heading)) throw new Error(`${label}缺少小节标题`)
  if (!isString(value.adoptedAt)) throw new Error(`${label}缺少采用时间`)
  return {
    id: value.id,
    botId: value.botId,
    projectId: value.projectId,
    runId: value.runId,
    heading: value.heading,
    adoptedAt: value.adoptedAt,
  }
}

export function parseBot(value: unknown, index: number): Bot {
  const label = `第 ${index + 1} 个 Bot`
  if (!isRecord(value)) throw new Error(`${label}不是有效对象`)
  if (!isString(value.id) || !value.id) throw new Error(`${label}缺少 id`)
  if (!isString(value.name)) throw new Error(`${label}缺少名称`)
  if (!isString(value.description)) throw new Error(`${label}缺少用途说明`)
  if (!isBotIconKey(value.icon)) throw new Error(`${label}的图标无效`)
  const tone = value.tone
  if (typeof tone !== 'number' || !Number.isFinite(tone)) throw new Error(`${label}的色调无效`)
  if (!isNullableString(value.templateId)) throw new Error(`${label}的模板来源无效`)
  if (!Array.isArray(value.inputs)) throw new Error(`${label}的输入变量不是数组`)
  const inputs = value.inputs.map((input, inputIndex) =>
    parseInput(input, `${label}的第 ${inputIndex + 1} 个变量`),
  )
  if (!isString(value.instruction)) throw new Error(`${label}缺少指令模板`)
  const engine = parseEngine(value.engine, label)
  if (!isString(value.skill)) throw new Error(`${label}的技能设置无效`)
  const outputMode = value.outputMode
  if (outputMode !== 'ask' && outputMode !== 'draft') throw new Error(`${label}的输出方式无效`)
  if (!isNullableString(value.projectId)) throw new Error(`${label}的默认项目无效`)
  if (!isString(value.createdAt) || !isString(value.updatedAt)) throw new Error(`${label}的时间戳无效`)
  const greeting = value.greeting
  if (greeting !== undefined && !isString(greeting)) throw new Error(`${label}的开场白无效`)
  let ideas: BotIdea[] | undefined
  if (value.ideas !== undefined) {
    if (!Array.isArray(value.ideas)) throw new Error(`${label}的想法建议不是数组`)
    ideas = value.ideas.map((idea, ideaIndex) =>
      parseIdea(idea, `${label}的第 ${ideaIndex + 1} 条想法`),
    )
  }
  const stage = value.stage
  if (stage !== undefined && !isBotStage(stage)) throw new Error(`${label}的环节无效`)
  const deliverable = value.deliverable
  if (deliverable !== undefined && !isString(deliverable)) {
    throw new Error(`${label}的交付物无效`)
  }
  const threads = parseThreads(value.threads, label)
  const thread = parseThread(value.thread, label)
  return normalizeBot({
    id: value.id,
    name: value.name,
    description: value.description,
    icon: value.icon,
    tone,
    ...(isString(greeting) ? { greeting } : {}),
    ...(ideas ? { ideas } : {}),
    ...(isBotStage(stage) ? { stage } : {}),
    ...(isString(deliverable) ? { deliverable } : {}),
    ...(threads !== undefined ? { threads } : {}),
    ...(thread !== undefined ? { thread } : {}),
    templateId: value.templateId,
    ...(value.copyOfTemplate === true ? { copyOfTemplate: true } : {}),
    ...(typeof value.trackRole === 'string' && ['script', 'polish', 'review', 'subtitle', 'visual'].includes(value.trackRole)
      ? { trackRole: value.trackRole as Bot['trackRole'] } : {}),
    inputs,
    instruction: value.instruction,
    engine,
    skill: value.skill,
    outputMode,
    projectId: value.projectId,
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
  })
}

function parseRun(value: unknown, index: number): BotRun {
  const label = `第 ${index + 1} 条运行记录`
  if (!isRecord(value)) throw new Error(`${label}不是有效对象`)
  if (!isString(value.id) || !value.id) throw new Error(`${label}缺少 id`)
  if (!isString(value.botId)) throw new Error(`${label}缺少 botId`)
  if (!isString(value.projectId)) throw new Error(`${label}缺少 projectId`)
  if (!isString(value.sessionId)) throw new Error(`${label}缺少 sessionId`)
  if (!isString(value.userMessageId)) throw new Error(`${label}缺少 userMessageId`)
  if (!isRecord(value.inputs)) throw new Error(`${label}的输入快照无效`)
  const inputs: Record<string, string> = {}
  for (const [key, item] of Object.entries(value.inputs)) {
    if (!isString(item)) throw new Error(`${label}的输入快照无效`)
    inputs[key] = item
  }
  if (!isString(value.prompt)) throw new Error(`${label}缺少指令原文`)
  const engine = parseEngine(value.engine, label)
  const outputMode = value.outputMode
  if (outputMode !== 'ask' && outputMode !== 'draft') throw new Error(`${label}的输出方式无效`)
  if (!isRunState(value.state)) throw new Error(`${label}的状态无效`)
  if (!isNullableString(value.phase)) throw new Error(`${label}的阶段无效`)
  if (!isNullableString(value.reply)) throw new Error(`${label}的结果正文无效`)
  if (!isNullableString(value.error)) throw new Error(`${label}的错误信息无效`)
  if (!isString(value.startedAt)) throw new Error(`${label}的开始时间无效`)
  if (!isNullableString(value.finishedAt)) throw new Error(`${label}的结束时间无效`)
  const userText = value.userText
  if (userText !== undefined && !isString(userText)) throw new Error(`${label}的用户文本无效`)
  const turn = value.turn
  if (turn !== undefined && turn !== 'brief' && turn !== 'followup') {
    throw new Error(`${label}的轮次无效`)
  }
  let phases: string[] | undefined
  if (value.phases !== undefined) {
    if (!Array.isArray(value.phases)) throw new Error(`${label}的阶段记录不是数组`)
    phases = value.phases.map((item, phaseIndex) => {
      if (!isString(item)) throw new Error(`${label}的第 ${phaseIndex + 1} 个阶段无效`)
      return item
    })
  }
  const shot = readShotSource(value.shot)
  return normalizeRun({
    ...(shot ? { shot } : {}),
    id: value.id,
    botId: value.botId,
    projectId: value.projectId,
    sessionId: value.sessionId,
    userMessageId: value.userMessageId,
    inputs,
    prompt: value.prompt,
    ...(isString(userText) ? { userText } : {}),
    ...(turn === 'brief' || turn === 'followup' ? { turn } : {}),
    ...(phases ? { phases } : {}),
    engine,
    outputMode,
    state: value.state,
    phase: value.phase,
    reply: value.reply,
    error: value.error,
    startedAt: value.startedAt,
    finishedAt: value.finishedAt,
  })
}

function parseDoc(value: unknown): BotStoreDoc {
  if (!isRecord(value)) throw new Error('数据不是有效对象')
  if (value.schemaVersion !== SCHEMA_VERSION) {
    const actual = value.schemaVersion === undefined ? '缺失' : String(value.schemaVersion)
    throw new Error(`数据版本不符（期望 ${SCHEMA_VERSION}，实际 ${actual}）`)
  }
  if (!Array.isArray(value.bots)) throw new Error('bots 字段不是数组')
  if (!Array.isArray(value.runs)) throw new Error('runs 字段不是数组')
  let adoptions: BotAdoption[] = []
  if (value.adoptions !== undefined) {
    if (!Array.isArray(value.adoptions)) throw new Error('adoptions 字段不是数组')
    adoptions = value.adoptions.map((item, index) => parseAdoption(item, index))
  }
  return {
    schemaVersion: SCHEMA_VERSION,
    bots: value.bots.map((item, index) => parseBot(item, index)),
    runs: value.runs.map((item, index) => parseRun(item, index)),
    adoptions,
  }
}

function loadFromStorage(): BotStoreSnapshot {
  let storage: Storage | null = null
  try {
    storage = typeof localStorage === 'undefined' ? null : localStorage
  } catch (error) {
    return {
      bots: [],
      runs: [],
      adoptions: [],
      saveError: `${READ_ERROR_PREFIX}${errorMessage(error, '无法访问本地存储')}`,
    }
  }
  if (!storage) return { bots: [], runs: [], adoptions: [], saveError: null }
  let raw: string | null
  try {
    raw = storage.getItem(STORAGE_KEY)
  } catch (error) {
    return {
      bots: [],
      runs: [],
      adoptions: [],
      saveError: `${READ_ERROR_PREFIX}${errorMessage(error, '无法读取本地存储')}`,
    }
  }
  if (raw === null) return { bots: [], runs: [], adoptions: [], saveError: null }
  try {
    const doc = parseDoc(JSON.parse(raw) as unknown)
    return { bots: doc.bots, runs: doc.runs, adoptions: doc.adoptions, saveError: null }
  } catch (error) {
    return {
      bots: [],
      runs: [],
      adoptions: [],
      saveError: `${READ_ERROR_PREFIX}${errorMessage(error, '数据格式无法识别')}`,
    }
  }
}

function persist(bots: Bot[], runs: BotRun[], adoptions: BotAdoption[]): string | null {
  const doc: BotStoreDoc = { schemaVersion: SCHEMA_VERSION, bots, runs, adoptions }
  try {
    if (typeof localStorage === 'undefined') throw new Error('当前环境没有本地存储')
    localStorage.setItem(STORAGE_KEY, JSON.stringify(doc))
    return null
  } catch (error) {
    return `${WRITE_ERROR_PREFIX}${errorMessage(error, '写入本地存储失败')}`
  }
}

function ensureLoaded(): BotStoreSnapshot {
  if (!storeSnapshot) storeSnapshot = loadFromStorage()
  return storeSnapshot
}

function commit(bots: Bot[], runs: BotRun[], adoptions: BotAdoption[]): void {
  const saveError = persist(bots, runs, adoptions)
  storeSnapshot = { bots, runs, adoptions, saveError }
  emit()
}

/** 仅替换成员定义，保留本机对话锚点和历史记录。 */
export function installMemberCatalog(members: Bot[]): void {
  const { bots, runs, adoptions } = ensureLoaded()
  const threads = new Map(bots.map(bot => [bot.id, bot.threads]))
  commit(members.map(bot => ({ ...bot, threads: threads.get(bot.id) ?? {} })), runs, adoptions)
}

function byStartedAtDesc(a: BotRun, b: BotRun): number {
  const ta = Date.parse(a.startedAt)
  const tb = Date.parse(b.startedAt)
  return (Number.isNaN(tb) ? 0 : tb) - (Number.isNaN(ta) ? 0 : ta)
}

/** 稳定快照：只有数据真的变化才换新对象，useSyncExternalStore 不会死循环。 */
export function getBotStoreSnapshot(): BotStoreSnapshot {
  return ensureLoaded()
}

export function useBotStore(): BotStoreSnapshot {
  return useSyncExternalStore(subscribe, getBotStoreSnapshot, getBotStoreSnapshot)
}

/** 新建 Bot 并插到列表最前；template 为 null 时创建空白 Bot。 */
export function createBot(template: BotTemplate | null, id: string = crypto.randomUUID()): Bot {
  const state = ensureLoaded()
  const existing = state.bots.find((b) => b.id === id)
  if (existing) return existing
  const bot = newBotFromTemplate(template, new Date().toISOString(), id)
  commit([bot, ...state.bots], state.runs, state.adoptions)
  return bot
}

/** 局部更新 Bot 并刷新 updatedAt；id 与 createdAt 不允许被 patch 改掉。 */
export function updateBot(id: string, patch: Partial<Bot>): void {
  const state = ensureLoaded()
  const index = state.bots.findIndex((bot) => bot.id === id)
  if (index < 0) return
  const current = state.bots[index]
  // 忽略显式传入的 undefined，避免把已有字段意外抹掉
  const safePatch = Object.fromEntries(
    Object.entries(patch).filter(([, value]) => value !== undefined),
  ) as Partial<Bot>
  const next: Bot = {
    ...current,
    ...safePatch,
    id: current.id,
    createdAt: current.createdAt,
    updatedAt: new Date().toISOString(),
  }
  if (safePatch.inputs) next.inputs = safePatch.inputs.map((input) => ({ ...input }))
  if (safePatch.engine !== undefined) next.engine = safePatch.engine ? { ...safePatch.engine } : null
  const bots = state.bots.slice()
  bots[index] = next
  commit(bots, state.runs, state.adoptions)
}

/** 记录或清除 Bot 在某个项目下的对话线；不算用户编辑配方，因此不刷新 updatedAt。 */
export function setBotThread(id: string, projectId: string, sessionId: string | null): void {
  const state = ensureLoaded()
  const index = state.bots.findIndex((bot) => bot.id === id)
  if (index < 0) return
  const current = state.bots[index]
  const currentSession = current.threads[projectId] ?? null
  const nextSession = sessionId && sessionId.trim() !== '' ? sessionId : null
  if (currentSession === nextSession) return
  const threads = { ...current.threads }
  if (nextSession) threads[projectId] = nextSession
  else delete threads[projectId]
  const bots = state.bots.slice()
  bots[index] = { ...current, threads }
  commit(bots, state.runs, state.adoptions)
}

/** 记录一次成功的「采用到项目」；同一 id 重复写入时覆盖旧记录。 */
export function recordAdoption(adoption: BotAdoption): void {
  const state = ensureLoaded()
  const adoptions = [
    ...state.adoptions.filter((item) => item.id !== adoption.id),
    { ...adoption },
  ]
  commit(state.bots, state.runs, adoptions)
}

/** 取某个 Bot 在某个项目下的采用记录（保持记录顺序）。 */
export function adoptionsOf(
  adoptions: BotAdoption[],
  botId: string,
  projectId: string,
): BotAdoption[] {
  return adoptions.filter(
    (adoption) => adoption.botId === botId && adoption.projectId === projectId,
  )
}

/**
 * 默认打开哪个 Bot：最近一次运行所属的 Bot；
 * 没有运行记录时取 updatedAt 最新的 Bot；都没有则返回 null。
 */
export function lastUsedBotId(bots: Bot[], runs: BotRun[]): string | null {
  let latestRun: BotRun | null = null
  let latestRunTime = -Infinity
  for (const run of runs) {
    const parsed = Date.parse(run.startedAt)
    const time = Number.isNaN(parsed) ? 0 : parsed
    if (!latestRun || time > latestRunTime) {
      latestRun = run
      latestRunTime = time
    }
  }
  if (latestRun) return latestRun.botId

  let latestBot: Bot | null = null
  let latestUpdated = -Infinity
  for (const bot of bots) {
    const parsed = Date.parse(bot.updatedAt)
    const time = Number.isNaN(parsed) ? 0 : parsed
    if (!latestBot || time > latestUpdated) {
      latestBot = bot
      latestUpdated = time
    }
  }
  return latestBot ? latestBot.id : null
}

/** 复制 Bot（含 inputs 深拷贝与不冲突的副本名），新副本插到最前；不复制运行记录、采用记录与对话线。 */
export function duplicateBot(id: string): Bot | null {
  const state = ensureLoaded()
  const source = state.bots.find((bot) => bot.id === id)
  if (!source) return null
  const nowIso = new Date().toISOString()
  const copy: Bot = {
    ...source,
    id: crypto.randomUUID(),
    copyOfTemplate: !!source.templateId,
    name: duplicateName(source.name, state.bots.map((bot) => bot.name)),
    ideas: source.ideas.map((idea) => ({
      label: idea.label,
      ...(idea.values ? { values: { ...idea.values } } : {}),
      ...(idea.text !== undefined ? { text: idea.text } : {}),
    })),
    threads: {},
    inputs: source.inputs.map((input) => ({ ...input })),
    engine: source.engine ? { ...source.engine } : null,
    createdAt: nowIso,
    updatedAt: nowIso,
  }
  commit([copy, ...state.bots], state.runs, state.adoptions)
  return copy
}

/** 删除 Bot 及其运行与采用记录，返回快照供撤销（restoreBot）。 */
export function deleteBot(
  id: string,
): { bot: Bot; runs: BotRun[]; adoptions: BotAdoption[] } | null {
  const state = ensureLoaded()
  const bot = state.bots.find((item) => item.id === id)
  if (!bot) return null
  const removedRuns = state.runs.filter((run) => run.botId === id)
  const nextRuns = state.runs.filter((run) => run.botId !== id)
  const removedAdoptions = state.adoptions.filter((adoption) => adoption.botId === id)
  const nextAdoptions = state.adoptions.filter((adoption) => adoption.botId !== id)
  commit(
    state.bots.filter((item) => item.id !== id),
    nextRuns,
    nextAdoptions,
  )
  return { bot, runs: removedRuns, adoptions: removedAdoptions }
}

/** 每个成员在各项目独立保留最近 20 轮。更早但仍可接回或已采用的原文也要保留。 */
function retainRuns(runs: BotRun[], adoptions: BotAdoption[]): BotRun[] {
  const adopted = new Set(adoptions.map((a) => a.runId))
  const counts = new Map<string, number>()
  return runs.sort(byStartedAtDesc).filter((run) => {
    const key = JSON.stringify([run.botId, run.projectId])
    const count = counts.get(key) ?? 0
    counts.set(key, count + 1)
    return count < RECENT_RUNS_PER_PROJECT || !isTerminal(run.state) || run.state === 'unknown' || adopted.has(run.id)
  })
}

/** 撤销删除时同时恢复运行和采用记录。 */
export function restoreBot(snapshot: {
  bot: Bot
  runs: BotRun[]
  adoptions?: BotAdoption[]
}): void {
  if (!snapshot || !snapshot.bot || !snapshot.bot.id) return
  const state = ensureLoaded()
  const bot = snapshot.bot
  const exists = state.bots.some((item) => item.id === bot.id)
  const bots = exists
    ? state.bots.map((item) => (item.id === bot.id ? bot : item))
    : [bot, ...state.bots]
  const knownRunIds = new Set(state.runs.map((run) => run.id))
  const restored = snapshot.runs.filter((run) => run.botId === bot.id && !knownRunIds.has(run.id))
  const snapshotAdoptions = Array.isArray(snapshot.adoptions) ? snapshot.adoptions : []
  const knownAdoptionIds = new Set(state.adoptions.map((adoption) => adoption.id))
  const restoredAdoptions = snapshotAdoptions.filter(
    (adoption) => adoption.botId === bot.id && !knownAdoptionIds.has(adoption.id),
  )
  const adoptions = [...state.adoptions, ...restoredAdoptions]
  commit(bots, retainRuns([...state.runs, ...restored], adoptions), adoptions)
}

/** 写入或更新一条运行记录。 */
export function upsertRun(run: BotRun): void {
  const state = ensureLoaded()
  /* Bot 已删除时不再写回：后台轮询晚到的结果不能留下没有归属的记录、占用本机配额。 */
  if (!state.bots.some((bot) => bot.id === run.botId)) return
  const withoutSame = state.runs.filter((item) => item.id !== run.id)
  const runs = retainRuns([...withoutSame, run], state.adoptions)
  commit(state.bots, runs, state.adoptions)
}

/** 取某个 Bot 的运行记录（按 startedAt 倒序，最新在前）。 */
export function runsOf(runs: BotRun[], botId: string): BotRun[] {
  return runs.filter((run) => run.botId === botId).sort(byStartedAtDesc)
}
