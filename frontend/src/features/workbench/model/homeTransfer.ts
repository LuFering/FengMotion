import type { HarnessSelection } from '@/features/harness/hooks/useHarnessSelection'
import type { AgentReference } from '@/api/studioApi'
import { hasDraftTextChangedSince } from '@/features/chat/model/draft/draftStore'

export interface PendingWorkbenchHomeAutoSend {
  sessionId: string
  text: string
  baselineText: string
  baselineTextVersion: number
  expectedIds: string[]
  engine?: HarnessSelection
  cancelOnSwitch?: boolean
}

/**
 * 判定工作台首页交接自动发送的当下动作（#09）：
 * 若用户在慢上传期间改写了输入框内容（cancelled 或草稿文本/版本偏离基线），
 * 返回 'cancel'，绝不用旧提示 A 覆盖或清空用户的新文本 B。
 */
export function decideWorkbenchHomeAutoSend(args: {
  pending: PendingWorkbenchHomeAutoSend | null
  projectId: string
  activeSessionId: string | null
  cancelled: boolean
  uploadBusy: boolean
  engineeringBusy: boolean
  replyStreamActive: boolean
  stopping: boolean
  references: AgentReference[]
}): 'idle' | 'wait' | 'cancel' | 'send' {
  const { pending, projectId, activeSessionId, cancelled, uploadBusy, engineeringBusy, replyStreamActive, stopping, references } = args
  if (!pending) return 'idle'
  if (activeSessionId !== pending.sessionId) return pending.cancelOnSwitch ? 'cancel' : 'wait'
  if (
    cancelled ||
    hasDraftTextChangedSince(projectId, pending.sessionId, {
      text: pending.baselineText,
      textVersion: pending.baselineTextVersion,
    })
  ) {
    return 'cancel'
  }
  if (uploadBusy || engineeringBusy || replyStreamActive || stopping) return 'wait'
  if (!pending.expectedIds.every((id) => references.some((ref) => ref.id === id))) return 'wait'
  return 'send'
}
