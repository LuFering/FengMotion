/**
 * Bot 域类型契约（P0：仅前端，本机持久化）。
 *
 * Bot = 可复用的手动创作配方：用途 + 输入变量 + 指令模板 + 引擎/模型 + 可选技能 + 输出方式 + 默认目标项目。
 * 运行不另造执行器：在目标项目下新建一条「Bot · 名称」会话 → 发送用户消息 → 带 sessionId/userMessageId
 * 调用既有创作作业（`submitCreation`），结果写进该会话，工作台可完整打开。
 *
 * 工作台自动派遣由后端创作回合管理，独立于这里的手动会话与运行记录。
 */
import type { HarnessSelection } from '@/features/harness/hooks/useHarnessSelection'

/** 输入变量：名称只允许字母数字下划线，指令模板里用 `{{key}}` 引用。 */
export interface BotInput {
  key: string
  label: string
  kind: 'text' | 'longtext'
  placeholder?: string
  required: boolean
}

/**
 * 输出方式（对齐后端 CreateRequest.outputMode）：
 * - `ask`   只回答，不改工程（默认，最安全）；
 * - `draft` 改工作稿，不出片（会改动目标项目源码，界面须显式警示）。
 * `render`（出片）P0 不开放。
 */
export type BotOutputMode = 'ask' | 'draft'

/**
 * 制作环节：Bot 在视频项目里负责哪一环。联系人列表与项目任务单按它分组。
 * 与工作流画布节点语义对应（前期 prompt/refs、制作 create、审看 review）。
 */
export type BotStage = 'plan' | 'copy' | 'post' | 'review'

export const BOT_STAGE_LABEL: Record<BotStage, string> = {
  plan: '前期 · 策划',
  copy: '前期 · 文案',
  post: '后期',
  review: '审看',
}

/** 职责图标键，对应 `SemIcons` 中已存在的图标。 */
export type BotIconKey = 'fileText' | 'text' | 'bot' | 'scan' | 'terminal'

export interface Bot {
  id: string
  name: string
  /** 一句话用途 */
  description: string
  icon: BotIconKey
  /** 0..5，对应 brand.css `.fm-project-tone[data-tone]` 低饱和色标 */
  tone: number
  /** 开场白；空白新建为通用一句 */
  greeting: string
  ideas: BotIdea[]
  /** 制作环节 */
  stage: BotStage
  /** 交付物名称（白话），如「分镜脚本」「口播稿」「字幕行」；采用到项目时作为小节标题 */
  deliverable: string
  /**
   * 每个项目各一条对话线：projectId → 该项目下的「Bot · 名称」会话。
   * 同一项目内追问沿用；切到别的项目各走各的。缺省 = 该项目还没开始。
   */
  threads: Record<string, string>
  /** 来源模板 id；空白新建为 null */
  templateId: string | null
  /** 空白配方可明确指定轨道执行职责。 */
  copyOfTemplate?: boolean
  trackRole?: import('./projectTasks').CrewRole
  inputs: BotInput[]
  /** 指令模板，`{{key}}` 运行时替换为输入值 */
  instruction: string
  /** null = 运行时使用全局当前引擎选择（readHarnessSelection） */
  engine: HarnessSelection | null
  /** 技能：'auto' 不带字段（后端沿用项目已选）；'none' 不用技能；其它为技能 id */
  skill: 'auto' | 'none' | string
  outputMode: BotOutputMode
  /** 默认目标项目；null = 运行前必须选 */
  projectId: string | null
  createdAt: string
  updatedAt: string
}

/** 单次运行状态（由 CreationJob.state 映射；`unknown` = 断线后读不到结果，不得当作完成或失败）。 */
export type BotRunState = 'submitting' | 'running' | 'completed' | 'awaiting_info' | 'failed' | 'cancelled' | 'unknown'

/** 并肩交接的本机来源，镜号可能重复，定位以原运行和行序为准。 */
export interface ShotSource {
  botId: string
  runId: string
  index: number
  number: string
  name: string
  scene: string
}

export interface BotRun {
  shot?: ShotSource
  /** = CreationJob.requestId */
  id: string
  botId: string
  projectId: string
  sessionId: string
  userMessageId: string
  /** 运行时的输入值快照（请求不可变） */
  inputs: Record<string, string>
  /** 实际发送的文本：首轮为渲染后的指令（+ 补充），追问轮为用户原话 */
  prompt: string
  /** 用户在对话里看到的「我说的话」：首轮为输入格摘要 + 补充，追问为原话 */
  userText: string
  /** 'brief' = 首轮按模板渲染；'followup' = 同一会话里的追问 */
  turn: 'brief' | 'followup'
  /** 运行中收到过的不同 phase 原文（按到达顺序，去重），用于「过程」层；不伪造 */
  phases: string[]
  engine: HarnessSelection | null
  outputMode: BotOutputMode
  state: BotRunState
  /** CreationJob.phase 原文，仅运行中显示 */
  phase: string | null
  /** 结果正文（FilmCreateResult.reply），未结束为 null */
  reply: string | null
  error: string | null
  startedAt: string
  finishedAt: string | null
}

/** 本机持久化文档（localStorage `fengmotion:bots:v1`）。 */
/**
 * 一次「采用到项目」：把某条运行的结果作为一节追加进项目 `decisions.md`（经工作稿接口，带 sha256 防并发）。
 * 记录只证明「这次写入成功」；项目里的事实以 decisions.md 文件为准。
 */
export interface BotAdoption {
  id: string
  botId: string
  projectId: string
  runId: string
  /** 写入的小节标题，如「## 脚本编导 · 分镜脚本 · 12月25日」 */
  heading: string
  adoptedAt: string
}

export interface BotStoreDoc {
  schemaVersion: 1
  bots: Bot[]
  /** 每个成员在各项目独立保留最近 20 轮，另保留进行中、状态未知和已采用的记录 */
  runs: BotRun[]
  /** 采用记录；旧文档缺省为 [] */
  adoptions: BotAdoption[]
}

/**
 * 某 Bot 在某项目下的任务状态（由运行与采用记录派生，不持久化，不编造进度）：
 * - `idle`     这个项目里还没开始
 * - `running`  有运行中的一轮
 * - `review`   最近一轮已有结果，还没采用到项目
 * - `adopted`  最近一次采用晚于最近一轮结果
 * - `attention` 最近一轮失败 / 状态未知 / 等补充
 */
export type BotTaskState = 'idle' | 'running' | 'review' | 'adopted' | 'attention'

/** 一条想法建议：label 显示在胶囊上，values 预填输入格，text 预填自由补充 */
export interface BotIdea {
  label: string
  values?: Record<string, string>
  text?: string
}

/** 模板：创建时复制为一个新 Bot（不含 id/时间/项目）。 */
export interface BotTemplate {
  id: string
  name: string
  /** 角色开场白（对话首条，第一人称一两句）。内置文案，不是模型输出 */
  greeting: string
  stage: BotStage
  deliverable: string
  /** 「想法」快捷建议：点击只把 values/text 填进输入区，不自动发送 */
  ideas: BotIdea[]
  description: string
  icon: BotIconKey
  tone: number
  inputs: BotInput[]
  instruction: string
  outputMode: BotOutputMode
  /** 能力说明，例如「自动转写未接入，需粘贴文本」；没有限制为 null */
  note: string | null
}

/** 工作台只传一次性的导航意图。成员、会话和镜头来源在 Bot 域内重新核对。 */
export interface CrewDestination {
  projectId: string
  sessionId?: string
  trackId?: string
  clipId?: string
  seconds?: number
  draft?: string
}

export type BotLaunch = { projectId: string } & (
  | { view: 'crew'; registryId: string; taskId?: string; configure?: boolean; trackId?: string; sessionId?: string }
  | { view: 'presets' }
  | { view: 'members'; assign?: boolean }
  | { view: 'chat'; botId: string }
  | { view: 'template'; templateId: string }
  | { view: 'pair' | 'flow' | 'history'; botId: string; runId: string }
)

/** App 注入给 Bot 页的上下文（Bot 页不直接依赖 app/ 层）。 */
export interface BotsPageProps {
  launch?: BotLaunch
  onLocate: (location: CrewDestination) => void
  onSkills: (packageId?: string) => void
  onProjectChange?: (projectId: string | null) => void
  workbench?: { projectId: string; onReturn: () => void }
  /** 真实项目列表（App 的 useProjects） */
  projects: { id: string; name: string; cover?: string; targetDuration?: number; settings?: { width: number; height: number; fps: number } }[]
  projectsLoading: boolean
  projectError: boolean
  onRetryProjects: () => void
  onHome: () => void
  /** 打开某次运行对应的项目会话（进入工作台） */
  onOpenRun: (projectId: string, sessionId: string) => void
  onOpenSettings: () => void
  /** Bot 在项目下新建会话后通知 App 刷新该项目的会话列表 */
  onSessionCreated: (projectId: string) => void
}

/**
 * Bot 派生状态（不持久化，优先级 running > failed > draft > blocked > ready）。
 * 映射到 shared/lib/status.ts 的 StatusKey，不改通用层。
 */
export type BotStatus = 'draft' | 'ready' | 'blocked' | 'running' | 'failed'

export interface BotStatusView {
  status: BotStatus
  /** 交给 .fm-dot[data-s] / .fm-tag[data-s] */
  s: 'done' | 'running' | 'waiting' | 'failed' | 'idle'
  label: string
  /** blocked / draft 时的原因句 */
  reason: string | null
}
