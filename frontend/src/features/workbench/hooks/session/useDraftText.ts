import { useSessionDraft } from '@/features/chat/hooks/useDraftStore'
import { useHarnessSelection } from '@/features/harness/hooks/useHarnessSelection'
import { useResolvedEngineSelection } from '@/features/harness/model/selection'
import { useCallback } from 'react'
import type { WorkbenchProps } from '@/features/workbench/Workbench'

export interface UseDraftTextArgs {
  boundSessionId: string | null
  chat: WorkbenchProps['chat']
  projectId: WorkbenchProps['projectId']
}

/** 工作台输入草稿与提交引擎：程序化写入或追加草稿，并用统一解析函数得出本次提交用的引擎载荷（失效模型绝不静默替换）。 */
export function useDraftText({ boundSessionId, chat, projectId }: UseDraftTextArgs) {
  const sessionDraft = useSessionDraft(projectId, boundSessionId)
  const engineSelection = useHarnessSelection()
  const { resolved: resolvedEngine } = useResolvedEngineSelection({ ...engineSelection, permissionMode: sessionDraft.draft.permissionMode })
  const submissionEngine = resolvedEngine.submission

  // 统一程序化草稿写入：同时更新 React 状态与 sessionDraft 统一草稿库
  const setWorkbenchDraftText = useCallback((text: string) => {
    chat.setDraft(text)
    sessionDraft.updateDraft({ text })
  }, [chat, sessionDraft])

  const appendWorkbenchDraftText = useCallback((extra: string) => {
    // 截帧是异步的，以写入时的最新草稿为准，保留等待期间新增的文字。
    const next = sessionDraft.updateDraft(({ text }) => ({ text: text.trim() ? `${text}\n${extra}` : extra }))
    chat.setDraft(next.text)
  }, [chat, sessionDraft])
  return { sessionDraft, appendWorkbenchDraftText, submissionEngine, resolvedEngine, setWorkbenchDraftText }
}
