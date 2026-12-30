import type { SessionsState } from '@/features/chat/hooks/useSessions'
import { currentFieldVersions, setSessionDraft } from '@/features/chat/model/draft/draftStore'
import { readHarnessSelection } from '@/features/harness/hooks/useHarnessSelection'
import { prepareEngineSelection } from '@/features/harness/model/selection'
import type { WorkbenchHomeTransfer } from '../Workbench'

export interface DraftReveal {
  projectId: string
  sessionId: string | null
}

/** 未建会话时仍沿用工作台的项目草稿。仅追加文字，保留原有附件、目标和权限。 */
export function appendDirectorDraft(target: DraftReveal, text: string) {
  setSessionDraft(target.projectId, target.sessionId, draft => ({
    text: draft.text ? draft.text + '\n\n' + text : text,
  }))
}

/** 预检只使用当前引擎和逐次审批。异步等待中离开原会话，不能激活新会话或排队发送。 */
export async function prepareDirectorStart(projectId: string, text: string, options: {
  create: SessionsState['create']
  checkCurrent: () => void
  step: (text: string) => void
}): Promise<WorkbenchHomeTransfer> {
  const { step, create, checkCurrent } = options
  step('确认引擎、模型与审批能力')
  const resolved = await prepareEngineSelection({ ...readHarnessSelection(), permissionMode: 'approval_required' })
  checkCurrent()
  if (!resolved || resolved.blockReason || resolved.submission.permissionMode !== 'approval_required') {
    throw new Error(resolved?.blockReason || '无法确认工作台审批能力，未发起制作。')
  }
  step('准备项目会话')
  const { session, error } = await create({ projectId, projectSetup: 'create' })
  checkCurrent()
  if (error || !session || session.origin !== 'server' || session.projectId !== projectId) {
    throw new Error(error || '工作台会话创建失败，未发起制作。')
  }
  const sessionId = session.id
  setSessionDraft(projectId, sessionId, { text, intentAction: 'modify', permissionMode: 'approval_required' })
  return {
    projectId, sessionId, draft: text, files: [], intent: 'create', engine: resolved.submission,
    agentTextVersion: currentFieldVersions(projectId, sessionId).text,
  }
}
