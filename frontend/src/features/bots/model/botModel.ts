/**
 * Bot 数据层的纯函数：占位符解析、指令渲染、配置校验与派生状态。
 *
 * 不依赖 React、不读写存储，可在 Node 中直接单测；持久化与网络执行分别放在
 * `botStore.ts` 与 `services/botRunner.ts`。
 */
import type { HarnessAvailability } from '@/features/harness/hooks/useHarnesses'
import { isFormAnswersMessage } from '@/features/chat/model/questionForm'
import { BOT_TEMPLATES } from './templates'
import type {
  Bot,
  BotAdoption,
  BotIdea,
  BotInput,
  BotRun,
  BotRunState,
  BotStage,
  BotStatusView,
  BotTaskState,
  BotTemplate,
} from './types'

/** 变量名：字母或下划线开头，后接字母/数字/下划线，最长 32 位（与模板占位符一致）。 */
export const BOT_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,31}$/

/** 指令里的 `{{ key }}` 占位符，允许花括号内侧有空白；不跨越花括号。 */
const PLACEHOLDER_SOURCE = '\\{\\{\\s*([^{}]+?)\\s*\\}\\}'

/** 选填变量为空时的渲染值。 */
const UNSPECIFIED = '未指定'

/** 空白新建 Bot 的通用开场白。 */
const BLANK_GREETING = '把你想让我做的事告诉我。'

/** 空白新建 Bot 的默认制作环节与交付物。 */
const DEFAULT_STAGE: BotStage = 'plan'
const DEFAULT_DELIVERABLE = '结果'
const BOT_STAGES: readonly BotStage[] = ['plan', 'copy', 'post', 'review']

/** 对话里展示输入摘要时，长文本的截断上限。 */
const BRIEF_VALUE_MAX_CHARS = 60

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isBotStage(value: unknown): value is BotStage {
  return typeof value === 'string' && (BOT_STAGES as readonly string[]).includes(value)
}

function placeholderRegex(): RegExp {
  return new RegExp(PLACEHOLDER_SOURCE, 'g')
}

/**
 * 指令中引用到的变量名（去重，按首次出现顺序）。
 *
 * 只要能写成 `{{ key }}` 就视为一次引用（包括尚未声明的名字），
 * 由 validateBot 报出「未声明变量」，避免用户写错变量名却静默失效。
 */
export function referencedKeys(instruction: string): string[] {
  const seen = new Set<string>()
  const keys: string[] = []
  for (const match of instruction.matchAll(placeholderRegex())) {
    const key = match[1].trim()
    if (key && !seen.has(key)) {
      seen.add(key)
      keys.push(key)
    }
  }
  return keys
}

/**
 * 把指令里的 `{{key}}` 替换成输入值。
 *
 * - 已声明的变量：去掉首尾空白后为空（或全是空白）时渲染为「未指定」；
 *   必填项在运行前会被 missingRequired 拦下，这里同样给出「未指定」以免留下空洞。
 * - 未声明的 `{{x}}` 原样保留：那是用户文本，不能悄悄吞掉。
 */
export function renderInstruction(
  instruction: string,
  inputs: BotInput[],
  values: Record<string, string>,
): string {
  const declared = new Set(inputs.map((input) => input.key))
  return instruction.replace(placeholderRegex(), (raw, captured: string) => {
    const key = captured.trim()
    if (!declared.has(key)) return raw
    const value = values[key]
    const trimmed = typeof value === 'string' ? value.trim() : ''
    return trimmed || UNSPECIFIED
  })
}

export interface BotValidationIssue {
  field: 'name' | 'instruction' | 'inputs' | 'engine'
  message: string
}

/** 配置校验：保存草稿可以不合规，但运行前必须全部通过。 */
export function validateBot(bot: Bot): BotValidationIssue[] {
  const issues: BotValidationIssue[] = []

  const name = bot.name.trim()
  if (!name) {
    issues.push({ field: 'name', message: '请填写 Bot 名称' })
  } else if (name.length > 40) {
    issues.push({ field: 'name', message: 'Bot 名称不能超过 40 个字' })
  }

  if (!bot.instruction.trim()) {
    issues.push({ field: 'instruction', message: '请填写指令模板' })
  }

  const seenKeys = new Set<string>()
  for (const input of bot.inputs) {
    if (!BOT_KEY_PATTERN.test(input.key)) {
      issues.push({
        field: 'inputs',
        message: `变量名「${input.key || '（空）'}」不合法：只能使用字母、数字、下划线，不能以数字开头，最长 32 位`,
      })
    } else if (seenKeys.has(input.key)) {
      issues.push({ field: 'inputs', message: `变量名「${input.key}」重复，请改用其他名称` })
    }
    seenKeys.add(input.key)
    if (!input.label.trim()) {
      issues.push({ field: 'inputs', message: `变量「${input.key || '（未命名）'}」缺少显示名称` })
    }
  }

  const instruction = bot.instruction.trim()
  if (instruction) {
    const refs = referencedKeys(bot.instruction)
    if (bot.inputs.length > 0 && refs.length === 0) {
      issues.push({ field: 'instruction', message: '指令至少要引用一个变量（例如 {{topic}}）' })
    }
    const declared = new Set(bot.inputs.map((input) => input.key))
    for (const key of refs) {
      if (!declared.has(key)) {
        issues.push({ field: 'instruction', message: `指令引用了未声明的变量：{{${key}}}` })
      }
    }
  }

  if (bot.engine !== null && !bot.engine.harness.trim()) {
    issues.push({ field: 'engine', message: '已指定引擎，但缺少引擎标识' })
  }

  return issues
}

/** 必填项缺失时返回它们的显示名（按变量声明顺序），供表单与运行前拦截提示。 */
export function missingRequired(inputs: BotInput[], values: Record<string, string>): string[] {
  return inputs
    .filter((input) => input.required && !(values[input.key] ?? '').trim())
    .map((input) => input.label)
}

/** 把后端 CreationJob.state 映射为 Bot 运行状态；未知状态一律视为运行中，不猜终态。 */
export function mapJobState(state: string): BotRunState {
  if (state === 'edited' || state === 'rendered') return 'completed'
  if (state === 'awaiting_info') return 'awaiting_info'
  if (state === 'failed' || state === 'interrupted') return 'failed'
  if (state === 'cancelled') return 'cancelled'
  return 'running'
}

/** 只读作业统一以 awaiting_info 结束。Bot 的交付取决于是否收到正文，提问卡仍等用户回答。 */
export function botReplyState(state: BotRunState, mode: BotRun['outputMode'], reply?: string | null): BotRunState {
  if (mode !== 'ask' || state !== 'awaiting_info' || !reply?.trim()) return state
  return /<(question-form|ask-question)\b/i.test(reply) ? 'awaiting_info' : 'completed'
}

const TERMINAL_RUN_STATES: ReadonlySet<BotRunState> = new Set<BotRunState>([
  'completed',
  'awaiting_info',
  'failed',
  'cancelled',
  'unknown',
])

/** unknown 也算终态：断线后读不到结果，不能继续当运行中，也不能当完成或失败。 */
export function isTerminal(state: BotRunState): boolean {
  return TERMINAL_RUN_STATES.has(state)
}

export interface BotStatusContext {
  issues: number
  engineState: HarnessAvailability | null
  engineNote: string | null
  lastRun: BotRun | null
}

/**
 * 派生 Bot 的展示状态，优先级：运行中 > 上次失败 > 草稿（配置未完成）> 受阻（引擎不可用）> 就绪。
 * 只返回语义键 s，颜色与样式由 .fm-dot / .fm-tag 决定，不在数据层拼类名。
 */
export function botStatusOf(bot: Bot, ctx: BotStatusContext): BotStatusView {
  // lastRun 必须属于这个 Bot；调用方传错记录时不把别的 Bot 的状态借过来。
  const lastRun = ctx.lastRun && ctx.lastRun.botId === bot.id ? ctx.lastRun : null
  if (lastRun && !isTerminal(lastRun.state)) {
    return { status: 'running', s: 'running', label: '运行中', reason: null }
  }
  if (lastRun && lastRun.state === 'failed') {
    return { status: 'failed', s: 'failed', label: '上次失败', reason: null }
  }
  if (ctx.issues > 0) {
    return { status: 'draft', s: 'idle', label: '草稿', reason: `还有 ${ctx.issues} 项配置未完成` }
  }
  if (ctx.engineState !== null && ctx.engineState !== 'available' && ctx.engineState !== 'checking') {
    return { status: 'blocked', s: 'waiting', label: '受阻', reason: ctx.engineNote }
  }
  return { status: 'ready', s: 'done', label: '就绪', reason: null }
}

function copyIdeas(ideas: BotIdea[]): BotIdea[] {
  return ideas.map((idea) => ({
    label: idea.label,
    ...(idea.values ? { values: { ...idea.values } } : {}),
    ...(idea.text !== undefined ? { text: idea.text } : {}),
  }))
}

/** 由模板（或 null = 空白 Bot）生成新 Bot；inputs 做深拷贝，避免与模板共享引用。 */
export function newBotFromTemplate(t: BotTemplate | null, nowIso: string, id: string): Bot {
  if (!t) {
    return {
      id,
      name: '未命名 Bot',
      description: '',
      icon: 'bot',
      tone: 1,
      greeting: BLANK_GREETING,
      ideas: [],
      stage: DEFAULT_STAGE,
      deliverable: DEFAULT_DELIVERABLE,
      threads: {},
      templateId: null,
      inputs: [{ key: 'content', label: '内容', kind: 'longtext', required: true }],
      instruction: '{{content}}',
      engine: null,
      skill: 'auto',
      outputMode: 'ask',
      projectId: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    }
  }
  return {
    id,
    name: t.name,
    description: t.description,
    icon: t.icon,
    tone: t.tone,
    greeting: t.greeting,
    ideas: copyIdeas(t.ideas),
    stage: t.stage,
    deliverable: t.deliverable,
    threads: {},
    templateId: t.id,
    inputs: t.inputs.map((input) => ({ ...input })),
    instruction: t.instruction,
    engine: null,
    skill: 'auto',
    outputMode: t.outputMode,
    projectId: null,
    createdAt: nowIso,
    updatedAt: nowIso,
  }
}

function clipBriefValue(value: string): string {
  const chars = Array.from(value)
  if (chars.length <= BRIEF_VALUE_MAX_CHARS) return value
  return `${chars.slice(0, BRIEF_VALUE_MAX_CHARS).join('')}…`
}

/**
 * 生成对话里「我说的话」：只列已填的输入（按声明顺序），长文本截到 60 字加 `…`；
 * 有补充要求时另起一行附上。
 */
export function briefUserText(
  inputs: BotInput[],
  values: Record<string, string>,
  extra = '',
): string {
  const parts: string[] = []
  for (const input of inputs) {
    const value = values[input.key]
    const trimmed = typeof value === 'string' ? value.trim() : ''
    if (!trimmed) continue
    parts.push(`${input.label}：${clipBriefValue(trimmed)}`)
  }
  const extraText = extra.trim()
  if (!extraText) return parts.join(' · ')
  const extraLine = `补充要求：${extraText}`
  return parts.length > 0 ? `${parts.join(' · ')}\n${extraLine}` : extraLine
}

/** 首轮实际发送的指令：渲染模板，并在有补充要求时追加到末尾。 */
export function renderBrief(bot: Bot, values: Record<string, string>, extra = ''): string {
  const base = renderInstruction(bot.instruction, bot.inputs, values)
  const extraText = extra.trim()
  return extraText ? `${base}\n\n补充要求：${extraText}` : base
}

/** 仅在当前指令能逐字还原原始要求时允许首轮重试，避免丢失补充要求或无意改写工作稿。 */
export function retryBriefExtra(bot: Bot, run: BotRun): string | null {
  if (run.turn !== 'brief' || run.outputMode !== bot.outputMode) return null
  const base = renderBrief(bot, run.inputs)
  if (run.prompt === base) return ''
  const prefix = base + '\n\n补充要求：'
  if (!run.prompt.startsWith(prefix)) return null
  const extra = run.prompt.slice(prefix.length)
  return renderBrief(bot, run.inputs, extra) === run.prompt ? extra : null
}

/** 仅供创作作业使用。会话消息、重试和本机运行记录保留原始输入。 */
export function botJobIntent(run: Pick<BotRun, 'prompt' | 'outputMode'>): string {
  if (run.outputMode !== 'ask' || isFormAnswersMessage(run.prompt)) return run.prompt
  return run.prompt + `

【Bot 对话规则】
这是文字创作对话，请在最终消息正文直接交付作品或建议，不写执行计划。用户让你推荐或代选时直接给建议。只有用户想自己选，或确实缺少关键决定时，才先请用户选择。
需要选择时，本轮只在最终回复中输出一张可点击的提问卡，等用户答完再继续。不要调用提问工具、列普通清单或使用代码围栏。按实际内容替换示例中的问题与选项：
<question-form id="direction" title="选个方向">
{"questions":[{"id":"choice","label":"你更喜欢哪种感觉？","type":"radio","required":true,"options":["方向一","方向二"]}]}
</question-form>`
}

/** 读取某个项目下的对话线会话 id；该项目还没开始或记录无效时返回 null。 */
export function threadOf(bot: Pick<Bot, 'threads'>, projectId: string): string | null {
  const sessionId = bot.threads?.[projectId]
  return typeof sessionId === 'string' && sessionId.trim() !== '' ? sessionId : null
}

/**
 * 能否在同一项目下的会话里继续追问：该项目的对话线存在，且该 Bot 在该项目下最近一轮已到终态。
 * 还没有运行记录时有对话线也可以继续；其它 Bot 或其它项目的运行不参与判断。
 */
export function canFollowUp(
  bot: Pick<Bot, 'id' | 'threads'>,
  runs: BotRun[],
  projectId: string,
): boolean {
  if (threadOf(bot, projectId) === null) return false
  let latest: BotRun | null = null
  let latestTime = -Infinity
  for (const run of runs) {
    if (run.botId !== bot.id || run.projectId !== projectId) continue
    const parsed = Date.parse(run.startedAt)
    const time = Number.isNaN(parsed) ? 0 : parsed
    if (!latest || time > latestTime) {
      latest = run
      latestTime = time
    }
  }
  return latest === null || isTerminal(latest.state)
}

interface LegacyBotThread {
  projectId: string
  sessionId: string
}

type LegacyBot = Omit<Bot, 'greeting' | 'ideas' | 'threads' | 'stage' | 'deliverable'> &
  Partial<Pick<Bot, 'greeting' | 'ideas' | 'threads' | 'stage' | 'deliverable'>> & {
    /** 旧版单一对话线；迁移为 threads 的一个项目项后不再保留 */
    thread?: LegacyBotThread | null
  }

/** 旧数据可能带单一 thread；新数据用按项目分开的 threads。合并时以 threads 已有项优先。 */
function normalizeThreads(rawThreads: unknown, legacyThread: unknown): Record<string, string> {
  const threads: Record<string, string> = {}
  if (isRecord(rawThreads)) {
    for (const [projectId, sessionId] of Object.entries(rawThreads)) {
      if (projectId && typeof sessionId === 'string' && sessionId.trim() !== '') {
        threads[projectId] = sessionId
      }
    }
  }
  if (isRecord(legacyThread)) {
    const projectId = legacyThread.projectId
    const sessionId = legacyThread.sessionId
    if (
      typeof projectId === 'string' &&
      projectId !== '' &&
      typeof sessionId === 'string' &&
      sessionId.trim() !== '' &&
      !(projectId in threads)
    ) {
      threads[projectId] = sessionId
    }
  }
  return threads
}

/**
 * 旧记录迁移：补齐 greeting / ideas / stage / deliverable / threads，并把旧 thread 迁成 threads。
 * 缺失项按 templateId 从模板补；模板找不到就用空白默认。
 */
export function normalizeBot(raw: LegacyBot): Bot {
  const template = raw.templateId
    ? (BOT_TEMPLATES.find((item) => item.id === raw.templateId) ?? null)
    : null
  const fallbackGreeting = template ? template.greeting : BLANK_GREETING
  const fallbackIdeas = template ? copyIdeas(template.ideas) : []
  const greeting = typeof raw.greeting === 'string' ? raw.greeting : fallbackGreeting
  const ideas = Array.isArray(raw.ideas) ? copyIdeas(raw.ideas) : fallbackIdeas
  const stage = isBotStage(raw.stage) ? raw.stage : (template?.stage ?? DEFAULT_STAGE)
  const deliverable =
    typeof raw.deliverable === 'string' && raw.deliverable.trim() !== ''
      ? raw.deliverable
      : (template?.deliverable ?? DEFAULT_DELIVERABLE)
  const { thread: legacyThread, threads: rawThreads, ...rest } = raw
  return {
    ...rest,
    greeting,
    ideas,
    stage,
    deliverable,
    threads: normalizeThreads(rawThreads, legacyThread),
  }
}

type LegacyRun = Omit<BotRun, 'userText' | 'turn' | 'phases'> &
  Partial<Pick<BotRun, 'userText' | 'turn' | 'phases'>>

/** 旧记录迁移：userText 缺失时取 prompt 首行，turn 补 brief，phases 补 phase 数组。 */
export function normalizeRun(raw: LegacyRun): BotRun {
  const userText =
    typeof raw.userText === 'string' ? raw.userText : (raw.prompt.split(/\r?\n/, 1)[0] ?? '').trim()
  const turn: BotRun['turn'] = raw.turn === 'followup' ? 'followup' : 'brief'
  const phases = Array.isArray(raw.phases)
    ? raw.phases.filter((phase): phase is string => typeof phase === 'string')
    : raw.phase
      ? [raw.phase]
      : []
  return {
    ...raw,
    state: botReplyState(raw.state, raw.outputMode, raw.reply),
    userText,
    turn,
    phases,
  }
}

function parseTime(value: string): number {
  const parsed = Date.parse(value)
  return Number.isNaN(parsed) ? 0 : parsed
}

function latestRunByStartedAt(runs: BotRun[]): BotRun | null {
  let latest: BotRun | null = null
  let latestTime = -Infinity
  for (const run of runs) {
    const time = parseTime(run.startedAt)
    if (!latest || time > latestTime) {
      latest = run
      latestTime = time
    }
  }
  return latest
}

function latestAdoptionByAdoptedAt(adoptions: BotAdoption[]): BotAdoption | null {
  let latest: BotAdoption | null = null
  let latestTime = -Infinity
  for (const adoption of adoptions) {
    const time = parseTime(adoption.adoptedAt)
    if (!latest || time > latestTime) {
      latest = adoption
      latestTime = time
    }
  }
  return latest
}

/**
 * 派生某 Bot 在某项目下的任务状态（只看真实运行与采用记录，不编造进度）：
 * 无运行 → idle；最近一轮非终态 → running；最近一轮 failed/unknown/awaiting_info → attention；
 * 最近一条已完成运行晚于最近一次采用对应的运行 → review；否则有采用记录 → adopted，没有 → review；
 * 没有已完成运行且不属于以上情况 → idle。
 */
export function taskStateOf(
  bot: Pick<Bot, 'id'>,
  projectId: string,
  runs: BotRun[],
  adoptions: BotAdoption[],
): BotTaskState {
  const projectRuns = runs.filter((run) => run.botId === bot.id && run.projectId === projectId)
  if (projectRuns.length === 0) return 'idle'

  const latest = latestRunByStartedAt(projectRuns)
  if (!latest) return 'idle'
  if (!isTerminal(latest.state)) return 'running'
  if (
    latest.state === 'failed' ||
    latest.state === 'unknown' ||
    latest.state === 'awaiting_info'
  ) {
    return 'attention'
  }

  const latestCompleted = latestRunByStartedAt(
    projectRuns.filter((run) => run.state === 'completed'),
  )
  if (!latestCompleted) return 'idle'

  const projectAdoptions = adoptions.filter(
    (adoption) => adoption.botId === bot.id && adoption.projectId === projectId,
  )
  if (projectAdoptions.length === 0) return 'review'

  const latestAdoption = latestAdoptionByAdoptedAt(projectAdoptions)
  if (!latestAdoption) return 'review'
  const adoptedRun = projectRuns.find((run) => run.id === latestAdoption.runId) ?? null
  /* 正常按对应运行的 startedAt 比较；运行记录已被清理时退回采用时间，不误判为已采用。 */
  const adoptedTime = adoptedRun
    ? parseTime(adoptedRun.startedAt)
    : parseTime(latestAdoption.adoptedAt)
  return parseTime(latestCompleted.startedAt) > adoptedTime ? 'review' : 'adopted'
}

export interface BotAdoptionSection {
  heading: string
  body: string
}

function monthDayFromIso(nowIso: string): string {
  const matched = /^(\d{4})-(\d{2})-(\d{2})/.exec(nowIso)
  if (matched) return `${Number(matched[2])}月${Number(matched[3])}日`
  const date = new Date(nowIso)
  if (Number.isNaN(date.getTime())) return nowIso
  return `${date.getUTCMonth() + 1}月${date.getUTCDate()}日`
}

/** 生成「采用到项目」追加进 decisions.md 的一节：小节标题与元数据 + 结果原文。 */
export function adoptionSection(
  bot: Pick<Bot, 'name' | 'deliverable'>,
  run: Pick<BotRun, 'id' | 'reply' | 'shot'>,
  nowIso: string,
): BotAdoptionSection {
  /* 三级标题：与 decisions.md 模板里「## 记录」下的 ### D-001 条目同级，不另起一个二级段落。 */
  const shot = run.shot ? ' · 镜头 ' + run.shot.number.replace(/\s+/g, ' ') : ''
  const heading = `### ${bot.name} · ${bot.deliverable}${shot} · ${monthDayFromIso(nowIso)}`
  const body = [
    `- time: ${nowIso}`,
    '- author: user（经 Bot 确认采用）',
    `- source: Bot「${bot.name}」· 请求 ${run.id}`,
    '- status: active',
    '',
    run.reply ?? '',
  ].join('\n')
  return { heading, body }
}

function appendBlock(current: string, block: string): string {
  if (!current) return block
  if (current.endsWith('\n\n')) return `${current}${block}`
  if (current.endsWith('\n')) return `${current}\n${block}`
  return `${current}\n\n${block}`
}

/**
 * 把一节追加到 decisions.md 当前内容末尾：已有「## 记录」行时直接追加，否则先在末尾补「## 记录」段。
 * 不改动已有内容的任何字符，只在其后拼接，并保证节与节之间空一行。
 */
export function appendSection(current: string, section: BotAdoptionSection): string {
  const block = `${section.heading}\n\n${section.body}`
  if (/^## 记录[ \t]*\r?$/m.test(current)) return appendBlock(current, block)
  return appendBlock(current, `## 记录\n\n${block}`)
}

/** 副本命名：`xx 副本`、`xx 副本 2`…，保证不与现有名称重复。 */
export function duplicateName(name: string, existing: string[]): string {
  const taken = new Set(existing)
  const base = name.trim() || '未命名 Bot'
  const first = `${base} 副本`
  if (!taken.has(first)) return first
  let n = 2
  while (taken.has(`${base} 副本 ${n}`)) n += 1
  return `${base} 副本 ${n}`
}

/** 每位 Bot 只取本项目最近一次采用的原文。若对应运行已被清理，不回退到旧稿。 */
export function adoptedSources(projectId: string, bots: Bot[], runs: BotRun[], adoptions: BotAdoption[]) {
  const seen = new Set<string>()
  const sources: { id: string; botId: string; label: string; text: string; at: string; voiceover: string | null }[] = []
  for (const entry of adoptions.filter((a) => a.projectId === projectId)
    .sort((a, b) => Date.parse(b.adoptedAt) - Date.parse(a.adoptedAt))) {
    if (seen.has(entry.botId)) continue
    seen.add(entry.botId)
    const bot = bots.find((b) => b.id === entry.botId)
    const run = runs.find((r) => r.id === entry.runId && r.projectId === projectId && r.botId === entry.botId)
    if (!bot || run?.state !== 'completed' || !run.reply?.trim()) continue
    sources.push({
      id: entry.runId, botId: bot.id, label: bot.deliverable || bot.name, text: run.reply, at: entry.adoptedAt,
      voiceover: bot.templateId === 'script' ? scriptVoiceover(run.reply) : null,
    })
  }
  return sources
}

/** 只识别脚本模板的单张标准表。结构不确定时仅提供全文，避免把拍摄提示当作台词。 */
export function scriptVoiceover(text: string): string | null {
  return scriptShots(text)?.map((shot) => shot.voice).join('\n') ?? null
}

export function scriptShots(text: string) {
  const lines = text.split(/\r?\n/).map((line) => line.trim())
  const cells = (line: string) => line.replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((cell) => cell.trim())
  const headers = lines.flatMap((line, i) => cells(line).join('|') === '镜号|画面|口播|时长' ? [i] : [])
  if (headers.length !== 1) return null
  const start = headers[0]
  const divider = cells(lines[start + 1] ?? '')
  if (divider.length !== 4 || !divider.every((part) => /^:?-+:?$/.test(part))) return null
  const shots = []
  for (const line of lines.slice(start + 2)) {
    if (!line.includes('|')) break
    const row = cells(line)
    if (row.length !== 4 || !row[2]) return null
    const [number, scene, voice, duration] = row.map((cell) => cell.replaceAll('\\|', '|'))
    shots.push({ number, scene, voice, duration })
  }
  return shots.length ? shots : null
}
