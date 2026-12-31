import type { StatusStyle } from '@/shared/lib/status'
import type { Bot } from './types'

/** 工作台派遣由后端持有，不能拿本机稿件的采用状态替代。 */
export type CrewRole = 'subtitle' | 'visual' | 'review' | 'script' | 'polish'
export type CrewMember = { botId: string; role: CrewRole; name: string; capability: string; description?: string; instruction?: string; harness?: string; model?: string }
export type TrackBinding = { trackId: string; botId: string; mode: 'advisory' | 'review' | 'auto'; maxChars: number; track?: string }
export type HelperMount = { botId: string; skillId: string; revision: number; name: string; packageId: string }
export type Roster = { environment?: { botId: 'environment'; role: 'environment'; name: string; capability: 'env.scout.v1' }; assigned?: number; detached?: string[]; helpers?: HelperMount[]; members: CrewMember[]; bindings: TrackBinding[] }
export type CrewDispatch = { scout?: import('@/api/projectEnvironments').ScoutInput; reasoningEffort?: string; botId: string; trackId?: string; maxChars?: number; text?: string; harness?: string; model?: string
  answer?: string; previousTaskId?: string; selection?: object }

export interface ProjectBotTask {
  refreshDiff?: import('@/api/projectEnvironments').RefreshDiff
  sourceId?: string
  environmentName?: string
  displaySource?: string
  manifestPath?: string
  liveUrl?: string
  syncedAt?: string
  fileCount?: number
  routeCount?: number
  componentCount?: number
  assetCount?: number
  envId?: string
  reasoningEffort?: string
  capturePlan?: import('@/api/projectEnvironments').CaptureStep[]
  liveCaptures?: import('@/api/projectEnvironments').EnvironmentLiveCapture[]
  authority?: 'fact' | 'advisory' | 'candidate_patch'
  upstreamInput?: {
    mode?: string; sourceId?: string; requirement?: string; text?: string; sourceHash?: string; baseVersion?: number; previousTaskId?: string
    track?: string; targetFile?: string; targetFiles?: string[]; entry?: string; missing?: string; replacement?: string
    manifestPath?: string; syncedAt?: string; liveUrl?: string; url?: string; envId?: string; skillId?: string
    steps?: import('@/api/projectEnvironments').CaptureStep[]
  }
  evidence?: string[]
  downstreamArtifacts?: string[]
  engine?: string
  model?: string
  phase?: string
  partial?: string
  elapsedMs?: number
  startedAt?: number
  finishedAt?: number
  mentionedBotId?: string
  scope?: { atMs?: number; startMs?: number }
  sampleMs?: number
  selection?: { timeRange?: { startMs: number; endMs: number }; atSeconds?: number; clipId?: string; workflowId?: string; nodeId?: string; sourceHash?: string; helperId?: string; helperRevision?: number; reviewTaskId?: string; pinIndex?: number }
  helper?: HelperMount
  helperAdvice?: string
  taskId: string
  projectId: string
  sessionId: string
  requestId: string
  botId: string
  role?: CrewRole | 'architect' | 'environment'
  botName?: string
  trackId?: string
  manual?: boolean
  mode?: TrackBinding['mode']
  advisory?: boolean
  targetFile?: string
  targetFiles?: string[]
  baseVersion?: number
  userMessageId?: string
  previewCount?: number
  captionWarning?: string
  captionFrames?: number
  entryTaskId?: string
  beforeRender?: boolean
  field?: string
  copy?: string
  diff?: { time: number; before: string; after: string }[]
  reflowed?: number
  pins?: { time: number; end: number; label: string; kind: string; track?: string }[]
  capability: string
  state: 'queued' | 'running' | 'cancelling' | 'cancelled' | 'failed' | 'interrupted' | 'awaiting_info' | 'delivered' | 'applied' | 'unchanged' | 'reviewed'
  summary: string
  updatedAt: string
  changedFiles?: string[] | null
  track?: string | null
  maxChars?: number | null
  replacement?: string | null
  match?: 'replacement' | 'expectedSha256' | null
  sha256?: string | null
  question?: string | null
  choices?: string[] | null
  error?: string | null
  frames?: number[] | null
  sourceHash?: string | null
  candidateHash?: string | null
  afterHash?: string | null
  appliedFromHash?: string | null
  previousTaskId?: string | null
  /** 当前项目的同源后续任务已经带回答案，由列表关系推导，服务端原状态不变。 */
  answered?: boolean
}

const states: Record<ProjectBotTask['state'], StatusStyle> = {
  queued: { s: 'running', label: '排队中' },
  running: { s: 'running', label: '执行中' },
  cancelling: { s: 'running', label: '正在停止' },
  cancelled: { s: 'idle', label: '已停止' },
  failed: { s: 'failed', label: '执行失败' },
  interrupted: { s: 'failed', label: '执行中断' },
  awaiting_info: { s: 'waiting', label: '等你确认' },
  delivered: { s: 'waiting', label: '已交付 · 待应用' },
  applied: { s: 'done', label: '已应用到工作稿' },
  reviewed: { s: 'done', label: '已交付建议' },
  unchanged: { s: 'done', label: '已检查 · 无改动' },
}

export const projectTaskState = (task: ProjectBotTask): StatusStyle => task.answered && task.state === 'awaiting_info'
  ? { s: 'done', label: '已回答' } : task.state === 'reviewed' && task.authority === 'fact' ? { s: 'done', label: '已核验事实' } : states[task.state] ?? { s: 'waiting', label: '状态未知' }
export const projectTaskActive = (task: ProjectBotTask) => projectTaskState(task).s === 'running'
export const canCancelTask = (task: ProjectBotTask) => task.state === 'queued' || task.state === 'running'
export const canApplyTask = (task: ProjectBotTask) => task.state === 'delivered' && !task.advisory && !!task.sourceHash?.trim()
const capabilities = {
  environment: { id: 'env.scout.v1', title: '环境勘景', description: '整理授权环境事实和交互状态。' },
  architect: { id: 'skill.inspect.v1', title: '技能核验', description: '核对技能来源与接入条件。' },
  script: { id: 'script.outline.v1', title: '分镜编排', description: '按要求整理镜头与口播提纲。' },
  polish: { id: 'copy.polish.v1', title: '口播润色', description: '在保留原意的基础上润色文案。' },
  subtitle: { id: 'subtitle.reflow.v1', title: '字幕语义断行', description: '调整视频中带时间码的字幕断点，保留原文和时间。' },
  visual: { id: 'asset.repair.v1', title: '素材缺件修复', description: '查找缺失的图片。找不到原件时，先和你确认替代素材。' },
  review: { id: 'render.repair.v1', title: '试渲与入口修复', description: '试渲工程并修复失效的入口或合成。多个合成可用时，先和你确认。' },
} as const
export const trackRoleOf = (bot: Bot): CrewRole | null => bot.templateId === 'architect' || bot.templateId === 'environment' ? null
  : bot.trackRole ?? (bot.templateId && Object.hasOwn(capabilities, bot.templateId) ? bot.templateId as CrewRole : 'polish')
export const projectTaskAbility = (bot: Bot) => {
  const role = trackRoleOf(bot)
  return role ? capabilities[role] : null
}
export const roleFor = (task: ProjectBotTask) => (task.botId?.startsWith('member-') ? task.role : task.botId) as keyof typeof capabilities
export const knownProjectTask = (task: ProjectBotTask) => !!task.botId && Object.hasOwn(capabilities, roleFor(task))
  && capabilities[roleFor(task)].id === task.capability
export const roleTitle = (role: keyof typeof capabilities) => capabilities[role]?.title
export const projectTaskSource = (task: ProjectBotTask) => task.botId === 'environment' && task.manual && !task.mentionedBotId ? '环境勘景' : task.manual && !task.mentionedBotId && task.trackId ? '轨道委派' : '工作台派遣'
export const projectTaskTitle = (task: ProjectBotTask) => roleTitle(roleFor(task)) || '工作台任务'

/** 仅缩写后端为本任务生成的字幕副本。原始相对路径保留在文件详情。 */
export function projectFileLabel(task: ProjectBotTask, file: string) {
  if (roleFor(task) === 'subtitle') {
    const name = 'public/captions/reflow-' + task.taskId
    if (file === name + '.json') return '新版字幕轨 · JSON'
    if (file === name + '.srt') return '外挂字幕 · SRT'
  }
  return file
}

export function markAnsweredTasks(items: ProjectBotTask[]) {
  const byId = new Map(items.map((item) => [item.taskId, item]))
  const answered = new Set<string>()
  for (const item of items) {
    const prior = item.previousTaskId && byId.get(item.previousTaskId)
    if (prior && prior.state === 'awaiting_info' && prior.sessionId === item.sessionId && prior.botId === item.botId && prior.capability === item.capability
        && prior.projectId === item.projectId && prior.taskId !== item.taskId) answered.add(prior.taskId)
  }
  return items.map((item) => answered.has(item.taskId) ? { ...item, answered: true } : item)
}

/** 只从已按更新时间降序排列的同项目任务里挑选。执行和未答优先于历史成果。 */
export const featuredTask = (items: ProjectBotTask[]) => items.find(projectTaskActive)
  ?? items.find((item) => item.state === 'awaiting_info' && !item.answered) ?? items[0]

/** 只关联明确的轨道身份。已答复的追问、已采用或已关闭的任务不占用轨头。 */
export function trackLinks(roster: Roster | undefined, items: ProjectBotTask[]) {
  const links = new Map<string, { binding?: TrackBinding; tasks: ProjectBotTask[] }>()
  const hidden = new Set(roster?.detached)
  for (const binding of roster?.bindings ?? []) links.set(binding.trackId, { binding, tasks: [] })
  for (const task of items) {
    if (!task.trackId || hidden.has(task.taskId) || task.answered) continue
    if (!projectTaskActive(task) && projectTaskState(task).s !== 'waiting' && task.state !== 'reviewed') continue
    const link = links.get(task.trackId) ?? { tasks: [] as ProjectBotTask[] }
    link.tasks.push(task)
    links.set(task.trackId, link)
  }
  return links
}

/** 工作台按内置角色派遣。用户复制成员后，任务仍只挂在最先创建的那位成员名下。 */
export function tasksByMember(projectId: string | null, members: Bot[], tasks: ProjectBotTask[]) {
  const owners = new Map<string, Bot>()
  for (const member of members) {
    if (!member.templateId || member.copyOfTemplate) continue
    const previous = owners.get(member.templateId)
    if (!previous || member.createdAt < previous.createdAt) owners.set(member.templateId, member)
  }
  const results = new Map<string, ProjectBotTask[]>()
  for (const task of tasks) {
    const member = members.find(m => 'member-' + m.id === task.botId) ?? owners.get(roleFor(task))
    if (task.projectId !== projectId || !member || !knownProjectTask(task)) continue
    const group = results.get(member.id) ?? []
    group.push(task)
    results.set(member.id, group)
  }
  return results
}

/** 追问产生新的任务。只跟随同一成员、项目和会话中最新的一条续答。 */
export function latestTask(items: ProjectBotTask[], taskId: string) {
  let current = items.find(t => t.taskId === taskId)
  const seen = new Set<string>()
  while (current && current.state === 'awaiting_info' && !seen.has(current.taskId)) {
    const prior = current
    seen.add(prior.taskId)
    const next = items.find(t => t.previousTaskId === prior.taskId && t.botId === prior.botId
      && t.projectId === prior.projectId && t.sessionId === prior.sessionId && t.capability === prior.capability)
    if (!next) break
    current = next
  }
  return current
}
