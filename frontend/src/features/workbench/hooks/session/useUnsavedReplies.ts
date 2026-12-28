import type * as React from 'react'
import { useEffect } from 'react'
import { studioHttpApi } from '@/api'
import type { WorkbenchProps } from '@/features/workbench/Workbench'

export interface UseUnsavedRepliesArgs {
  boundSessionId: string | null
  projectId: WorkbenchProps['projectId']
  setNotice: React.Dispatch<React.SetStateAction<string>>
  setUnsavedReplies: React.Dispatch<React.SetStateAction<{ userMessageId: string; reply: string; sessionId: string; requestId?: string }[]>>
  threads: WorkbenchProps['threads']
  unsavedReplies: { userMessageId: string; reply: string; sessionId: string; requestId?: string }[]
}

/** 未能写回会话的 AI 回复：完全以服务端任务记录为唯一事实源，支持逐条或批量重试同步到会话。 */
export function useUnsavedReplies({ boundSessionId, projectId, setNotice, setUnsavedReplies, threads, unsavedReplies }: UseUnsavedRepliesArgs) {
  useEffect(() => {
    if (!projectId) return
    let active = true
    const loadUnsaved = async () => {
      try {
        const serverList = await studioHttpApi().workflowContext.unsavedReplies(projectId, boundSessionId ?? undefined)
        if (!active) return
        setUnsavedReplies(serverList.map((item) => ({
          userMessageId: item.userMessageId,
          reply: item.reply,
          sessionId: item.sessionId,
          requestId: item.requestId,
        })))
      } catch {
        if (active) setUnsavedReplies([])
      }
    }
    void loadUnsaved()
    return () => { active = false }
  }, [projectId, boundSessionId, setUnsavedReplies])

  const handleRetrySaveReply = async (targetItem?: { userMessageId: string; reply: string; sessionId: string; requestId?: string }) => {
    const item = targetItem ?? unsavedReplies[0]
    if (!item || !threads) return
    try {
      await threads.sendMessage(item.sessionId, item.reply, {
        role: 'assistant',
        taskId: item.userMessageId,
        idempotencyKey: `idem-reply-${item.userMessageId}`,
      })
      if (item.requestId) {
        try {
          await studioHttpApi().workflowContext.syncReply(projectId, item.requestId)
        } catch { /* 辅助标记失败不阻断 */ }
      }
      setUnsavedReplies(prev => prev.filter(r => r.userMessageId !== item.userMessageId))
      setNotice('该回复已成功同步到会话。')
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err)
      setNotice(`重试保存失败：${msg}`)
    }
  }

  const handleRetrySaveAllReplies = async () => {
    if (!unsavedReplies.length || !threads) return
    let count = 0
    for (const item of [...unsavedReplies]) {
      try {
        await threads.sendMessage(item.sessionId, item.reply, {
          role: 'assistant',
          taskId: item.userMessageId,
          idempotencyKey: `idem-reply-${item.userMessageId}`,
        })
        if (item.requestId) {
          try {
            await studioHttpApi().workflowContext.syncReply(projectId, item.requestId)
          } catch { /* 忽略同步辅助异常 */ }
        }
        count++
      } catch (err) {
        console.warn('批量补存中断：', err)
        break
      }
    }
    try {
      const remaining = await studioHttpApi().workflowContext.unsavedReplies(projectId, boundSessionId ?? undefined)
      setUnsavedReplies(remaining)
    } catch { /* 保留现状 */ }
    setNotice(`已完成 ${count} 条回复的同步保存。`)
  }
  return { handleRetrySaveReply, handleRetrySaveAllReplies }
}
