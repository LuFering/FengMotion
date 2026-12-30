import { isProjectTask } from '@/features/workbench/model/workbenchSession'
import type * as React from 'react'
import { clearSessionDraft, draftKey, getSessionDraft, setSessionDraft } from '@/features/chat/hooks/useDraftStore'
import { whenDraftImagesRestored } from '@/features/chat/model/draft/draftImages'
import { migrateScopedLibraryReferences, migrateScopedUploads } from '@/features/workbench/hooks/review/useReviewContext'
import type { ProjectSummary } from '@/features/project/model/projects'
import { useState, useEffect, useMemo } from 'react'
import { workflowService } from '@/features/workflow/services/workflowService'
import { useProjectWorkflowBinding } from '@/features/workflow/hooks/useProjectWorkflowBinding'
import type { WorkbenchProps } from '@/features/workbench/Workbench'

export interface UseBoundSessionArgs {
  boundSessionId: string | null
  onSelectSession: WorkbenchProps['onSelectSession']
  pendingSubmissionRef: React.RefObject<{ promptKey: string; idempotencyKey: string; sessionId: string; userMessageId?: string; taskId?: string; path?: 'main' | 'alt'; createdAt: number } | null>
  projectId: WorkbenchProps['projectId']
  projects: WorkbenchProps['projects']
  propSessionId: WorkbenchProps['sessionId']
  sessionPinned?: boolean
  setBoundSessionId: React.Dispatch<React.SetStateAction<string | null>>
  tasks: WorkbenchProps['tasks']
  threads: WorkbenchProps['threads']
}

/**
 * 按真实 `projectId` 解析当前项目：只在传入的真实项目目录中查找；
 * 找不到时构造绑定到真实 `projectId` 的诚实占位对象，绝不静默回退到演示种子项目 `PROJECTS[0]`。
 */
export function resolveBoundProject(
  projects: ProjectSummary[] | undefined,
  projectId: string,
): { catalog: ProjectSummary[]; project: ProjectSummary } {
  const catalog = projects ?? []
  const matched = catalog.find((p) => p.id === projectId)
  if (matched) return { catalog, project: matched }
  return {
    catalog,
    project: {
      id: projectId,
      name: '未命名项目',
      tagline: '',
      stage: 'draft',
      duration: 0,
      doneClips: 0,
      totalClips: 0,
      segments: 0,
      compositions: 0,
      cover: '',
      path: '',
      updatedAt: '',
    },
  }
}

/**
 * 会话换键时草稿跟着走：还没建会话时输入的内容存在 `项目:__draft__`，本地草稿会话转成服务端会话时
 * 换了会话 id。先把截图读取等完，再把整份草稿（文字、附件、目标与截图）写到新键并清掉旧键，
 * 未发送的上传与三库引用也从旧作用域搬到新会话 —— 否则首次发送时它们还留在旧桶里被过滤掉。
 * 真实会话之间的切换（A ↔ B）不调用它：那不是换键，而是换了一份草稿。
 */
export async function moveSessionDraft(projectId: string, fromSessionId: string | null, toSessionId: string, ensureText?: string): Promise<void> {
  if (fromSessionId === toSessionId) return
  getSessionDraft(projectId, fromSessionId)
  await whenDraftImagesRestored(draftKey(projectId, fromSessionId))
  const draft = getSessionDraft(projectId, fromSessionId)
  const text = ensureText ?? draft.text
  if (text || draft.attachments.length || draft.targetSnapshot || draft.pendingSubmission || draft.permissionMode || draft.intentAction || draft.continuationScopeMode) {
    setSessionDraft(projectId, toSessionId, { ...draft, text })
  }
  clearSessionDraft(projectId, fromSessionId, false)
  migrateScopedUploads(projectId, fromSessionId, toSessionId)
  migrateScopedLibraryReferences(projectId, fromSessionId, toSessionId)
}

/**
 * 工作台的项目与会话绑定：解析当前项目及其工作流，选定或自动选出本项目会话并拉取消息；
 * 发送前确保有服务端会话（没有就新建），并把在途提交记进 sessionStorage。
 */
export function resolveCurrentSession<T extends { id: string; updatedAt: number }>(sessions: T[], boundId: string | null, pinned = false): T | null {
  if (!boundId && pinned) return null
  if (!boundId) return [...sessions].sort((a, b) => b.updatedAt - a.updatedAt)[0] ?? null
  return sessions.find((session) => session.id === boundId) ?? null
}

export function useBoundSession({ boundSessionId, onSelectSession, pendingSubmissionRef, projectId, projects, propSessionId, sessionPinned = false, setBoundSessionId, tasks, threads }: UseBoundSessionArgs) {
  const projectBinding = useProjectWorkflowBinding(projectId)
  /** 打开的哪个项目 —— 从一级目录传下来的真实列表解析，绝不静默回退到演示种子。 */
  const { catalog, project } = useMemo(() => resolveBoundProject(projects, projectId), [projects, projectId])
  /* 项目明确绑定优先；读取未完成时不另建工作流，以免刷新或保存旧定义改变当前制作依据。 */
  const [workflowTick, setWorkflowTick] = useState(0)
  const workflow = useMemo(() => {
    void workflowTick
    if (!projectId || projectBinding.loading || projectBinding.error) return null
    const list = workflowService.listWorkflows().filter(w => w.projectId === projectId)
    return projectBinding.binding
      ? list.find(w => w.id === projectBinding.binding?.workflowId) ?? null
      : list[0] ?? null
  }, [projectId, projectBinding.binding, projectBinding.loading, projectBinding.error, workflowTick])
  const refreshWorkflow = () => {
    setWorkflowTick(value => value + 1)
  }
  const projectRecords = tasks.records.filter(record => isProjectTask(record, projectId))
  const projectTask = tasks.active && isProjectTask(tasks.active, projectId) ? tasks.active : null

  useEffect(() => {
    if (propSessionId !== undefined) {
      setBoundSessionId(propSessionId)
    }
  }, [propSessionId, setBoundSessionId])

  /** 当前项目名下的所有会话列表 */
  const projectSessions = useMemo(() => {
    if (!threads) return []
    return threads.sessions.filter((s) => s.projectId === projectId)
  }, [threads, projectId])

  /** 当前激活的具体会话对象 */
  const currentSession = useMemo(() => resolveCurrentSession(projectSessions, boundSessionId, sessionPinned),
    [projectSessions, boundSessionId, sessionPinned])

  // 当自动选出会话时，同步回 boundSessionId 与外层
  useEffect(() => {
    if (!boundSessionId && currentSession) {
      setBoundSessionId(currentSession.id)
      onSelectSession?.(currentSession.id)
    }
  }, [boundSessionId, currentSession, onSelectSession, setBoundSessionId])

  // 若服务端会话未加载过消息，自动触发拉取（加载失败时停止自动轮询，停在错误卡片等待用户手动重试）
  useEffect(() => {
    if (!currentSession || currentSession.origin !== 'server' || currentSession.messagesLoaded || currentSession.messagesError || !threads) return
    void threads.loadMessages(currentSession.id)
  }, [currentSession, threads])

  /** 确保当前有可用会话，无则自动为本项目创建服务端真实新会话（坚决不串用其他项目，草稿未同步绝不冒充，失败明确报错） */
  const ensureBoundSession = async (firstPrompt: string): Promise<{ sessionId: string | null; error?: string }> => {
    if (currentSession?.id) {
      if (currentSession.origin === 'local') {
        if (!threads) return { sessionId: null, error: '会话服务未就绪' }
        const res = await threads.retryCreate(currentSession.id)
        if (res.error || !res.session || res.session.origin !== 'server') {
          return { sessionId: null, error: res.error || '当前会话仅保存在本地草稿，未能同步至服务端，请重试' }
        }
        await moveSessionDraft(projectId, currentSession.id, res.session.id)
        setBoundSessionId(res.session.id)
        onSelectSession?.(res.session.id)
        return { sessionId: res.session.id }
      }
      return { sessionId: currentSession.id }
    }
    if (!threads) return { sessionId: null, error: '会话服务未就绪' }
    try {
      const res = await threads.create({
        projectId,
        firstText: firstPrompt,
      })
      if (res.error) {
        // 新建失败时会话列表仍会切到本地副本：整份草稿（含首轮要求、只读意图、目标与截图）搬到本地副本，供重试。
        if (res.session?.origin === 'local') {
          await moveSessionDraft(projectId, null, res.session.id, firstPrompt)
        }
        return { sessionId: null, error: res.error }
      }
      if (!res.session || res.session.origin !== 'server') {
        return { sessionId: null, error: '未能建立服务端会话，会话未保存' }
      }
      await moveSessionDraft(projectId, null, res.session.id)
      setBoundSessionId(res.session.id)
      onSelectSession?.(res.session.id)
      return { sessionId: res.session.id }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err)
      return { sessionId: null, error: msg }
    }
  }

  const updatePendingSubmission = (state: {
    promptKey: string
    idempotencyKey: string
    sessionId: string
    userMessageId?: string
    taskId?: string
    path?: 'main' | 'alt'
    createdAt: number
  } | null) => {
    pendingSubmissionRef.current = state
    try {
      if (!state) {
        sessionStorage.removeItem(`fm-pending-sub:${projectId}`)
      } else {
        sessionStorage.setItem(`fm-pending-sub:${projectId}`, JSON.stringify(state))
      }
    } catch {
      /* 存储不可用时忽略 */
    }
  }
  return { updatePendingSubmission, projectRecords, projectTask, workflow, refreshWorkflow, catalog, project, ensureBoundSession, currentSession, projectSessions }
}
