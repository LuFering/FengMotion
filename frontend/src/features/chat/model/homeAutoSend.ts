/**
 * 首页「开始」后的自动发送：就绪判定 + 只发一次的闸门（纯函数，不碰 React）。
 *
 * 首页点「开始」即视为用户显式发送（契约 frontend-cross-module §6.1，2026-11-26 作者裁决）。
 * 对话页消费交接时只写草稿、入队附件、记下待发送；真正发送要等下面全部就绪：
 * 当前会话就是交接会话、会话消息已装载、草稿文本已就位、交接附件全部上传完成。
 * 引擎不可用、输入被任务锁住、附件失败或发送报错时停下，草稿与附件原样保留。
 *
 * 附件类型口径与发送键（useSendMessage）、后端 UploadReferences 白名单一致：
 * 改工程按用途放进 public/uploads/，只提问一律按「仅参考」放进 reference-uploads/，
 * 两种模式收的类型相同，所以这里不按模式分开判断。
 */
import { isSupportedUploadAttachment } from '@/features/chat/model/sendRequest'

/** 一次待自动发送：在消费交接时登记，发送结束（成功或停下）后清掉。 */
export interface HomeAutoSendPending {
  sessionId: string
  /** 首页带来的文字（只用来判断「草稿是否已就位」与「有没有文字」） */
  expectedText: string
  /** 首页带来的文件数：附件异步进入输入框，数量没到齐之前不能发 */
  expectedFiles: number
  /** 已经调用过发送：之后只等结果（出现用户消息 = 成功；出现发送错误 = 停下） */
  fired: boolean
}

/** 判定所需的界面现状（全部是调用方当下读到的值）。 */
export interface HomeAutoSendEnv {
  activeSessionId: string | null
  /** 当前会话是否已保存到服务端（本地草稿会话带不了附件） */
  isServerSession: boolean
  messagesLoaded: boolean
  userMessageCount: number
  /** 当前会话草稿里的文字 */
  draftText: string
  attachments: ReadonlyArray<{
    name?: string
    assetId?: string
    source?: string
    uploading?: boolean
    uploadError?: string
    fileId?: string
    mimeType?: string
  }>
  /** 之前某次判定里交接附件已经到齐过（之后用户移除也不再等） */
  filesArrived: boolean
  engine: { checking: boolean; unavailable: string | null }
  /** locked：回复在跑 / 正在停止，输入被任务锁住；settling：提交或建项目在途，等一下即可 */
  busy: { locked: boolean; settling: boolean }
  sendError: string | null
}

export type HomeAutoSendDecision =
  | { kind: 'idle' }
  | { kind: 'wait'; filesArrived: boolean; waitingFor: 'session' | 'messages' | 'draft' | 'engine' | 'busy' | 'upload' | 'result' }
  | { kind: 'send'; text: string }
  /** shownInComposer：原因已经由输入框红字（sendError）显示，调用方不要再在上方重复一遍 */
  | { kind: 'stop'; reason: string; shownInComposer?: boolean }
  | { kind: 'done' }

/**
 * 一次 submit 的同步结果（与 useSendMessage.send 同口径）：
 * started = 已经发出（之后等用户消息或 sendError）；
 * rejected = 发送前校验拦下，原因已写进 sendError；
 * skipped = 没发也没说原因（输入忙、会话未就绪、文字为空）。
 */
export type HomeAutoSendSubmitResult = 'started' | 'rejected' | 'skipped'

/**
 * submit 返回后立刻核对：没发出就停下，不等下一次判定。
 * 不能只靠下一次 effect：rejected 时 sendError 若与原值相同不会触发重判；
 * skipped 时根本没有任何状态变化，自动发送会永远停在「等结果」。
 */
export function afterHomeAutoSubmit(result: HomeAutoSendSubmitResult): Extract<HomeAutoSendDecision, { kind: 'stop' }> | null {
  if (result === 'started') return null
  if (result === 'rejected') return { kind: 'stop', reason: '发送前校验未通过', shownInComposer: true }
  return { kind: 'stop', reason: '发送时输入框正忙或会话未就绪' }
}


/** 只有真实文件素材需要上传；参考片段与技法没有文件（与 useSendMessage 同口径）。 */
const fileAttachmentsOf = (list: HomeAutoSendEnv['attachments']) =>
  list.filter((a) => !a.assetId && (a.source ?? 'asset') === 'asset')

const trimReason = (text: string) => text.trim().replace(/[。.！!]+$/u, '')

/** 停下时显示的那一句。 */
export function homeAutoSendNote(reason: string): string {
  return `没有自动发送：${trimReason(reason)}。确认后可手动发送。`
}

/**
 * 判定此刻该做什么。顺序即优先级：先认会话，再看结果/锁/引擎，最后看草稿与附件。
 * 只读不写：发送与「只发一次」由调用方配合 {@link createHomeAutoSendGate} 完成。
 */
export function decideHomeAutoSend(pending: HomeAutoSendPending | null, env: HomeAutoSendEnv): HomeAutoSendDecision {
  if (!pending || pending.sessionId !== env.activeSessionId) return { kind: 'idle' }
  const filesArrivedNow = env.filesArrived || fileAttachmentsOf(env.attachments).length >= pending.expectedFiles

  if (pending.fired) {
    if (env.userMessageCount > 0) return { kind: 'done' }
    if (env.sendError) return { kind: 'stop', reason: env.sendError, shownInComposer: true }
    return { kind: 'wait', filesArrived: filesArrivedNow, waitingFor: 'result' }
  }

  if (!env.messagesLoaded) return { kind: 'wait', filesArrived: filesArrivedNow, waitingFor: 'messages' }
  /* 这条会话里已经有用户消息（例如用户抢先手动发了）：自动发送没有意义了 */
  if (env.userMessageCount > 0) return { kind: 'done' }
  if (env.busy.locked) return { kind: 'stop', reason: '当前会话有任务在运行，输入被锁住' }
  if (env.engine.unavailable) return { kind: 'stop', reason: env.engine.unavailable }
  if (env.engine.checking) return { kind: 'wait', filesArrived: filesArrivedNow, waitingFor: 'engine' }
  if (!pending.expectedText.trim()) return { kind: 'stop', reason: '首页没有填写文字，附件需要配一句说明' }
  if (!env.draftText.trim()) return { kind: 'wait', filesArrived: filesArrivedNow, waitingFor: 'draft' }

  const files = fileAttachmentsOf(env.attachments)
  const failed = files.find((a) => a.uploadError)
  if (failed) return { kind: 'stop', reason: `附件「${failed.name ?? '文件'}」没有准备好（${trimReason(failed.uploadError ?? '上传失败')}）` }
  if (!filesArrivedNow) return { kind: 'wait', filesArrived: false, waitingFor: 'upload' }
  if (files.some((a) => a.uploading || !a.fileId)) return { kind: 'wait', filesArrived: true, waitingFor: 'upload' }
  if (files.length > 0 && !env.isServerSession) return { kind: 'stop', reason: '当前对话未保存到项目，附件无法随消息发送' }
  const unsupported = files.find((a) => !isSupportedUploadAttachment(a))
  if (unsupported) return { kind: 'stop', reason: `附件「${unsupported.name ?? '文件'}」不是支持的格式（PNG/JPEG/WebP/GIF 图片、MP4/MOV/WebM 视频、MP3/WAV/M4A/FLAC/OGG/AAC 音频、SRT/LRC 字幕歌词、MD/TXT 文档）` }
  if (env.busy.settling) return { kind: 'wait', filesArrived: true, waitingFor: 'busy' }
  return { kind: 'send', text: env.draftText }
}

/**
 * 按 sessionId 绑定的闸门：同一会话只放行一次。
 * StrictMode 下 effect 双跑、依赖跳变、视图重挂载都只会让 claim 第一次返回 true。
 */
export function createHomeAutoSendGate() {
  const claimed = new Set<string>()
  return {
    claim(sessionId: string): boolean {
      if (claimed.has(sessionId)) return false
      claimed.add(sessionId)
      return true
    },
    has: (sessionId: string) => claimed.has(sessionId),
  }
}

/** 模块级闸门：与 MODULE_SERVED_IDS 同理，组件重挂载后仍记得哪条会话已经自动发过。 */
export const HOME_AUTO_SEND_GATE = createHomeAutoSendGate()
