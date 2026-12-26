/**
 * 工作台主画面的可用性、实时预览故障与待确认问题判定（纯函数，便于单测）。
 *
 * 原则：
 * 1. 服务断开、版本读取失败、会话历史读取失败都不得伪装成「空项目」或「等待首版画面」。
 * 2. 实时预览启动失败时，有成片回看须明示正在回看哪一版（以及是否未包含最新工作稿改动），
 *    无成片时须提供重启预览与直接生成成片出口，不能卡在无限加载或退回空项目。
 * 3. 普通只读讨论（ask）结束返回 awaiting_info 不等于「待补充制作要求」；
 *    只有未作答的提问卡或非只读制作提问才切换为待确认状态。
 */

import { isQuestionToolName, recommendedQuestions } from '@/features/chat/model/questionForm'

export interface StageAvailabilityIssue {
  kind: 'offline' | 'load_error'
  title: string
  detail: string
  actionLabel: string
}

export interface LivePreviewFailureNotice {
  title: string
  detail: string
  note: string
  hasFilm: boolean
  dirty: boolean | null
}

export interface PendingQuestionInfo {
  messageId: string
  title: string
}

const QUESTION_TAG_RE = /<(question-form|ask-question)\b([^>]*)>([\s\S]*?)<\/\1>/i

/** 判断当前无画面时是否属于服务断开或数据读取失败，避免误显空项目。 */
export function stageAvailabilityOf(args: {
  backendStatus: 'checking' | 'ready' | 'unsupported' | 'connection_error'
  backendError?: string
  versionsLoadError?: string | null
  messagesError?: string | null
}): StageAvailabilityIssue | null {
  if (args.backendStatus === 'connection_error') {
    return {
      kind: 'offline',
      title: '连不上本地服务',
      detail: args.backendError?.trim() || '暂时无法连接到本地创作服务，已保留当前草稿与项目文件。',
      actionLabel: '重新连接',
    }
  }
  const detail = args.versionsLoadError?.trim() || args.messagesError?.trim() || ''
  if (detail) {
    return {
      kind: 'load_error',
      title: '项目数据读取失败',
      detail,
      actionLabel: '重新加载',
    }
  }
  return null
}

/** 实时预览启动失败时的清晰说明（区分有成片回看与仅工作稿无成片两种场景）。 */
export function livePreviewFailureOf(args: {
  enabled: boolean
  status: 'off' | 'starting' | 'ready' | 'unavailable'
  message?: string
  hasFilm: boolean
  filmLabel?: string
  dirty: boolean | null
}): LivePreviewFailureNotice | null {
  if (!args.enabled || args.status !== 'unavailable') return null
  const detail = args.message?.trim() || '本地实时预览服务未能启动。'
  if (args.hasFilm) {
    const label = args.filmLabel?.trim() || '上一版成片'
    return {
      title: '实时预览启动失败',
      detail,
      note: args.dirty
        ? `当前回看 ${label}（未包含最新工作稿改动）`
        : `当前回看 ${label}`,
      hasFilm: true,
      dirty: args.dirty,
    }
  }
  return {
    title: '实时预览启动失败',
    detail,
    note: args.dirty ? '当前工作稿源码已保留，可重启预览或直接生成成片。'
      : '请重启预览并核对工作稿状态。',
    hasFilm: false,
    dirty: args.dirty,
  }
}

/**
 * 识别当前会话末尾是否存在尚未作答的 AI 提问表单（`<question-form>` 或结构化提问工具）。
 * 只要该 AI 消息之后已有新的用户消息，就视为已回应，不再重复提示。
 */
export function pendingQuestionOf(
  messages: readonly { id: string; role: 'user' | 'ai'; text?: string; streaming?: boolean; failed?: boolean | string; stopped?: boolean; executedTools?: readonly { name: string }[] }[],
  awaitingInfo = false,
): PendingQuestionInfo | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (m.role === 'user') return null
    if (m.streaming || m.failed || m.stopped) return null
    const text = m.text ?? ''
    const match = QUESTION_TAG_RE.exec(text)
    const hasToolForm = Boolean(m.executedTools?.some((t) => isQuestionToolName(t.name)))
    const choices = awaitingInfo && !match && !hasToolForm ? recommendedQuestions(text) : null
    if (choices) return { messageId: m.id, title: choices.form.title }
    if (!match && !hasToolForm) return null
    const titleMatch = match?.[2]?.match(/\btitle\s*=\s*["']([^"']+)["']/i)
    return {
      messageId: m.id,
      title: titleMatch?.[1]?.trim() || 'AI 需要你确认几个选项',
    }
  }
  return null
}

/**
 * 判断 `awaiting_info` 是否属于「只读讨论结束」（未改动工程且无提问卡/样图）。
 * 此类情况不应把空项目画布顶替成「等待补充制作要求」。
 */
export function isPlainAskTurn(
  messages: readonly { role: 'user' | 'ai'; mode?: 'ask' }[],
  hasPendingQuestion: boolean,
  hasAwaitingSketch: boolean,
): boolean {
  if (hasPendingQuestion || hasAwaitingSketch) return false
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user') return messages[i].mode === 'ask'
  }
  return false
}
