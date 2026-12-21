import type * as React from 'react'
import { useWorkbenchSplit } from '@/features/workbench/hooks/useWorkbenchSplit'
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
 * 工作台的项目与会话绑定：解析当前项目及其工作流，选定或自动选出本项目会话并拉取消息；
 * 发送前确保有服务端会话（没有就新建），并把在途提交记进 sessionStorage。
 */
export function useBoundSession({ boundSessionId, onSelectSession, pendingSubmissionRef, projectId, projects, propSessionId, setBoundSessionId, tasks, threads }: UseBoundSessionArgs) {
  const split = useWorkbenchSplit()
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
  /* 待你决定：本项目所有工作流里真正等你拍板的节点。
     Prompt-first 的看片结论 + Structured 的门禁（Gate，pending 态）。
     没有数据就不出现，不编造待办；结论写回各自节点，与工作流编辑器
     读同一份状态。上一版堆叠把 Gate 的结论写进了 status 字段，
     而 evaluateGate 只读 decision——通过后卡片根本不会离开待办，
     这次按 decision/confirmedFor 写，与编辑器确认卡同一口径。
     渲染里不直接读存储：快照 state 由决定写回时刷新，视图切换重挂载
     时重取，计算本身是快照的纯函数。 */
  /* id 必须带上工作流：节点 id 在各自图里唯一，但跨工作流会重名（每个 prompt-first
     图都叫 n-review）。牌堆是按 id 认卡的，重名会让两张卡被当成同一张、只渲染出一张。
     写回工作流时要的是原始 nodeId，所以两个字段分开存，不要合成一个。 */
  const projectRecords = tasks.records.filter((r) => !r.request?.projectId || r.request.projectId === projectId)
  const projectTask = tasks.active && (!tasks.active.request?.projectId || tasks.active.request.projectId === projectId) ? tasks.active : null

  useEffect(() => {
    if (propSessionId !== undefined) {
      setBoundSessionId(propSessionId)
    }
  }, [propSessionId])

  /** 当前项目名下的所有会话列表 */
  const projectSessions = useMemo(() => {
    if (!threads) return []
    return threads.sessions.filter((s) => s.projectId === projectId)
  }, [threads, projectId])

  /** 当前激活的具体会话对象 */
  const currentSession = useMemo(() => {
    if (!boundSessionId) {
      // 若当前未指定会话，但该项目已有会话，默认选用最新的一条
      return [...projectSessions].sort((a, b) => b.updatedAt - a.updatedAt)[0] ?? null
    }
    return projectSessions.find((s) => s.id === boundSessionId) ?? null
  }, [projectSessions, boundSessionId])

  // 当自动选出会话时，同步回 boundSessionId 与外层
  useEffect(() => {
    if (!boundSessionId && currentSession) {
      setBoundSessionId(currentSession.id)
      onSelectSession?.(currentSession.id)
    }
  }, [boundSessionId, currentSession, onSelectSession])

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
        return { sessionId: null, error: res.error }
      }
      if (!res.session || res.session.origin !== 'server') {
        return { sessionId: null, error: '未能建立服务端会话，会话未保存' }
      }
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
  return { updatePendingSubmission, projectRecords, projectTask, workflow, refreshWorkflow, catalog, project, ensureBoundSession, currentSession, split, projectSessions }
}
