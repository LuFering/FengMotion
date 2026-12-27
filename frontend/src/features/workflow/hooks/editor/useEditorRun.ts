import { errorMessage } from '@/shared/lib/errorMessage'
import type * as React from 'react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { documentsStatus, flushLocalDocuments } from '@/shared/local-documents/localDocuments'
import { workflowService, startDemoRun, startSingleNodeRun, type DemoRunHandle, type WorkflowRun, type WfArtifact, type WorkflowDef } from '@/features/workflow/services/workflowService'
import { activeWorkflowRun } from '@/features/workflow/services/workflow/demoRun'
import { getProjectWorkflowBinding, type ProjectWorkflowBinding } from '@/api/projectWorkflowBindings'
import { studioHttpApi } from '@/api'
import type { WorkflowLegacyDrafts } from '@/features/workflow/model/workflowTemplates'
import { useUnsavedEditor } from '@/shared/navigation/navigationGuardContext'
import { workflowGraphProblems } from '@/features/workflow/services/workflowGraph'
import type { TaskEvent } from '@/api/studioApi'
import type { FmNode } from '@/features/workflow/model/editorNodes'
import { roomForRunLog } from '@/features/workflow/hooks/editor/canvasFrame'

/**
 * 运行启动的同步互斥锁。
 *
 * <p>`running` 要等 React 下一次渲染才生效；项目预检 `await` 期间双击运行，
 * 两次调用都会看到 `running === false`，各自发起预检并各自写出运行记录。
 * 锁必须在点击的同步阶段占用，预检失败/被拒或本次运行结束后释放。</p>
 */
export class RunStartGate {
  private busy = false
  tryAcquire(): boolean {
    if (this.busy) return false
    this.busy = true
    return true
  }
  release(): void { this.busy = false }
  get held(): boolean { return this.busy }
}

export interface GuardedRunLaunch {
  gate: RunStartGate
  /** 同步阶段校验（未保存修改、已有运行等）；返回 false 放弃启动并释放锁 */
  canStart: () => boolean
  /** 异步预检（读取关联项目等）；返回 false 或抛错时释放锁并放弃启动 */
  precheck?: () => Promise<boolean>
  /** 预检后的同步校验（如工作流图校验）；返回 false 放弃启动并释放锁 */
  validate?: () => boolean
  /** 启动前同步准备界面状态（清空日志、标记运行中）；紧接着调用 start */
  beforeStart?: () => void
  start: () => DemoRunHandle
  onStarted: (handle: DemoRunHandle) => void
  onError?: (error: unknown) => void
}

/**
 * 一次性受锁保护的运行启动：先同步占锁，再执行可选的异步预检，最后才真正 start；
 * 未启动或预检失败时释放锁，成功启动后等本次运行结束才释放。
 */
export async function launchGuardedRun(args: GuardedRunLaunch): Promise<DemoRunHandle | null> {
  if (!args.gate.tryAcquire()) return null
  let handedOff = false
  let started: DemoRunHandle | null = null
  try {
    if (!args.canStart()) return null
    if (args.precheck) {
      let allowed = true
      try { allowed = await args.precheck() }
      catch (error) { args.onError?.(error); return null }
      if (!allowed) return null
    }
    if (args.validate && !args.validate()) return null
    args.beforeStart?.()
    started = args.start()
    args.onStarted(started)
    handedOff = true
    const release = () => args.gate.release()
    void started.done.then(release, release)
    return started
  } catch (error) {
    if (started && !handedOff) void started.done.then(() => {}, () => {})
    args.onError?.(error)
    return null
  } finally {
    if (!handedOff) args.gate.release()
  }
}

export interface UseEditorRunArgs {
  beforeBlocked: boolean
  expectedBinding: ProjectWorkflowBinding | null
  skipDefault: boolean
  clearOverride: () => void
  dirty: boolean
  legacyDrafts: WorkflowLegacyDrafts | undefined
  markDirty: () => void
  name: string
  running: boolean
  setActiveRunLabel: React.Dispatch<React.SetStateAction<string>>
  setDirty: React.Dispatch<React.SetStateAction<boolean>>
  setDrawerOpen: React.Dispatch<React.SetStateAction<boolean>>
  setDrawerTab: React.Dispatch<React.SetStateAction<'events' | 'outputs' | 'artifacts' | 'history'>>
  setLastRun: React.Dispatch<React.SetStateAction<WorkflowRun | null>>
  setLegacyDrafts: React.Dispatch<React.SetStateAction<WorkflowLegacyDrafts | undefined>>
  setLiveEvents: React.Dispatch<React.SetStateAction<TaskEvent[]>>
  setNodes: React.Dispatch<React.SetStateAction<FmNode[]>>
  setRunNotice: React.Dispatch<React.SetStateAction<string>>
  setRunning: React.Dispatch<React.SetStateAction<boolean>>
  setViewing: React.Dispatch<React.SetStateAction<WfArtifact | null>>
  setWorkflow: React.Dispatch<React.SetStateAction<WorkflowDef | null>>
  snapshot: () => WorkflowDef | null
  workflow: WorkflowDef | null
}

/**
 * 工作流编辑器的保存与运行：保存（含 Ctrl+S 与离开前提示）、整图运行与单节点运行；
 * 另检查项目原始需求文件的完整性，并清理旧版草稿字段。
 */
export function useEditorRun({ beforeBlocked, expectedBinding, skipDefault, clearOverride, dirty, legacyDrafts, markDirty, name, running, setActiveRunLabel, setDirty, setDrawerOpen, setDrawerTab, setLastRun, setLegacyDrafts, setLiveEvents, setNodes, setRunNotice, setRunning, setViewing, setWorkflow, snapshot, workflow }: UseEditorRunArgs) {
  const [blockedProject, setBlockedProject] = useState<string | null>(null)
  const needsEngineCheck = !!blockedProject && blockedProject === workflow?.projectId
  const [runGate] = useState(() => new RunStartGate())
  const runHandle = useRef<DemoRunHandle | null>(null)
  const workflowId = workflow?.id
  const projectId = workflow?.projectId
  const [integrity, setIntegrity] = useState<{ id: string; warning: string } | null>(null)
  const integrityWarn = integrity?.id === projectId ? integrity?.warning : undefined
  const dismissIntegrity = () => setIntegrity(null)
  // 当前编辑器关闭、切换项目或有新编辑后，不再执行先前发起的预检。
  const current = useRef<WorkflowDef | null>(null)
  useLayoutEffect(() => {
    current.current = dirty ? null : workflow
    return () => { current.current = null }
  }, [dirty, workflow])
  const [runStarting, setRunStarting] = useState(false)
  const cancelRun = useCallback(() => {
    const active = (workflowId ? activeWorkflowRun(workflowId) : undefined) ?? runHandle.current
    active?.cancel()
  }, [workflowId])

  const doSave = useCallback(() => {
    if(documentsStatus().error){setRunNotice('本机记录尚有保存冲突，请先导出副本并重新核对。');return false}
    const snap = snapshot()
    if (!snap) return false
    try {
      const saved = workflowService.saveWorkflow(snap.id, {
        name: snap.name, production: snap.production,
        projectId: snap.projectId,
        nodes: snap.nodes,
        edges: snap.edges,
        legacyDrafts: legacyDrafts ?? null,
      })
      if (!saved) { setRunNotice('工作流已不存在，无法保存。请返回工作流首页核对。'); return false }
      setWorkflow(saved)
      setLegacyDrafts(saved.legacyDrafts)
      setDirty(false)
      setRunNotice('')
      return true
    } catch (error) { setRunNotice(errorMessage(error, '保存失败，请重试。')); return false }
  }, [snapshot, legacyDrafts, setWorkflow, setLegacyDrafts, setDirty, setRunNotice])

  useEffect(() => {
    const pid = projectId
    if (!pid) return
    let alive = true
    void studioHttpApi().workflowContext.state(pid)
      .then((st) => {
        if (!alive) return
        if (st.originalIntegrity === 'suspect') {
          setIntegrity({ id: pid, warning: st.originalIntegrityReasons?.length ? st.originalIntegrityReasons.join('；') : '检测到 prompt.original.md 疑似存在重复段落或模板标题混入（只报告不自动修改）。' })
        } else {
          setIntegrity(null)
        }
      })
      .catch(() => { if (alive) setIntegrity(null) })
    return () => { alive = false }
  }, [projectId])

  const clearLegacyDraftKey = useCallback((key: keyof WorkflowLegacyDrafts) => {
    if (!legacyDrafts) return
    const next = { ...legacyDrafts }
    delete next[key]
    const normalized = next.lookdev?.trim() || next.filmplan?.trim() ? next : undefined
    // 持久化放在事件中，避免严格模式重复调用 state 更新函数导致重复写入。
    if (!dirty && workflow) {
      const snap = snapshot()
      if (!snap) return
      try {
        const saved = workflowService.saveWorkflow(snap.id, {
          name: snap.name, production: snap.production,
          projectId: snap.projectId,
          nodes: snap.nodes,
          edges: snap.edges,
          legacyDrafts: normalized ?? null,
        })
        if (!saved) throw new Error('工作流已不存在，旧工作稿已保留。')
        setWorkflow(saved)
      } catch (error) {
        setRunNotice(errorMessage(error, '旧工作稿未能清除，请重试。'))
        return
      }
    } else {
      markDirty()
    }
    setLegacyDrafts(normalized)
  }, [dirty, legacyDrafts, workflow, snapshot, markDirty, setWorkflow, setRunNotice, setLegacyDrafts])

  useUnsavedEditor({ name, dirty, canSave: !running && !runStarting, save:async()=>{if(!doSave())return false;try{await flushLocalDocuments();return true}catch(error){setDirty(true);throw error}} })

  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        if (dirty && !running && !runStarting) doSave()
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [doSave, dirty, running, runStarting])

  /* 运行失败：选中卡住的节点（画布会平移露出它），提示条写最后一条报错，抽屉切到节点状态。
     三处都取自同一条运行记录，状态文字、高亮和日志不会对不上。 */
  const revealFailure = useCallback((run: WorkflowRun) => {
    const failedId = Object.entries(run.nodeStatus).find(([, s]) => s === 'failed')?.[0]
    const lastError = [...run.events].reverse().find((e) => e.kind === 'error')?.message
    setRunNotice(`${run.demo ? '演示运行' : '运行'}失败${lastError ? `：${lastError}` : '，详见运行记录。'}`)
    setDrawerOpen((open) => open || roomForRunLog())
    setDrawerTab('outputs')
    if (failedId) setNodes((prev) => prev.map((n) => ({ ...n, selected: n.id === failedId })))
  }, [setRunNotice, setDrawerOpen, setDrawerTab, setNodes])

  /** 整图、单节点、继续和交付共用归还句柄的路径。旧运行的回执不能结束新运行。 */
  const observeRun = useCallback((handle: DemoRunHandle, completedTab?: 'events' | 'artifacts') => {
    runHandle.current = handle
    void handle.done.then((run) => {
      if (runHandle.current !== handle) return
      runHandle.current = null
      setLastRun(run)
      setRunning(false)
      if (run.status === 'failed') revealFailure(run)
      else if (run.status === 'cancelled' && run.executionMode === 'project') setRunNotice('本轮已停止，已保存的需求仍保留在项目中。')
      else if (run.status === 'awaiting_info' && Object.values(run.nodeIO ?? {}).some(io =>
        (io.outputs.render as { state?: string } | undefined)?.state === 'awaiting_info'
      )) setRunNotice('本轮制作等待补充信息。请核对制作节点的输出，补充需求后再制作。')
      else if (run.status === 'running') setRunNotice('制作结果待确认，请接回原运行，避免重复提交。')
      else if (completedTab && run.status === 'completed') setDrawerTab(completedTab)
    }, (error) => {
      if (runHandle.current !== handle) return
      runHandle.current = null
      setRunning(false)
      setRunNotice(errorMessage(error, '运行失败，请重试。'))
    })
  }, [setLastRun, setRunning, revealFailure, setDrawerTab, setRunNotice])

  const canResume = () => !runGate.held && !runHandle.current

  const doRun = useCallback(async () => {
    const snap = snapshot()
    if (!snap || running) return
    const realRun = !!snap.projectId && snap.path !== 'structured' && snap.nodes.some(n => n.type === 'create')
    if (realRun && beforeBlocked) { setRunNotice('请先完成前置制片节点。'); return }
    const launched = await launchGuardedRun({
      gate: runGate,
      canStart: () => {
        if (dirty) { setRunNotice('请先保存工作流，再运行当前版本。'); return false }
        if (runHandle.current) return false
        setRunStarting(true)
        return true
      },
      ...(snap.projectId ? {
        precheck: async () => {
          try { await studioHttpApi().projects.get(snap.projectId!) }
          catch { setRunNotice('关联项目暂时无法读取。请在「关联项目」重新选择，保存后再运行。'); return false }
          if (!realRun) return true
          await flushLocalDocuments()
          const [binding, caps] = await Promise.all([
            getProjectWorkflowBinding(snap.projectId!),
            studioHttpApi().http.get<{ nodeType: string; execution: string; available: boolean; reason?: string }[]>('/workflow/node-capabilities', {
              query: { projectId: snap.projectId!, path: snap.path },
            }),
          ])
          if (!skipDefault && (binding?.workflowId !== expectedBinding?.workflowId || binding?.boundAt !== expectedBinding?.boundAt || binding?.available === false)) {
            setRunNotice('项目默认技能已变化或不可用，请重新打开关联项目核对。')
            return false
          }
          const create = caps.find(item => item.nodeType === 'create')
          if (!create?.available || create.execution !== 'agent') {
            setBlockedProject(snap.projectId!)
            setRunNotice(create?.reason || '无法确认制作能力，请检查引擎后重试。')
            return false
          }
          if (needsEngineCheck) {
            setBlockedProject(null)
            setRunNotice('')
            return false
          }
          return true
        },
      } : {}),
      validate: () => {
        if (runHandle.current || !current.current || current.current.id !== snap.id ||
          current.current.projectId !== snap.projectId || current.current.revision !== snap.revision) {
          setRunNotice('工作流已变化，请核对并重新运行。')
          return false
        }
        const problems = workflowGraphProblems(snap.nodes, snap.edges, { validateInputs: snap.path !== 'structured' })
        if (problems.length) {
          setRunNotice(problems[0].message)
          if (problems[0].nodeId) setNodes((prev) => prev.map((n) => ({ ...n, selected: n.id === problems[0].nodeId })))
          return false
        }
        return true
      },
      beforeStart: () => {
        setRunNotice('')
        setRunStarting(false)
        if (realRun && skipDefault) clearOverride()
        setRunning(true)
        setActiveRunLabel(`${snap.path === 'structured' ? '状态评估' : snap.projectId ? '项目运行' : '演示运行'} · 工作流 v${snap.revision}`)
        setLiveEvents([])
        setViewing(null)
        setDrawerOpen((open) => open || roomForRunLog())
        setDrawerTab('events')
        setNodes((prev) => prev.map((n) => (n.type === 'fm' ? { ...n, data: { ...n.data, status: 'pending' as const } } : n)))
      },
      start: () => startDemoRun(realRun && skipDefault ? { ...snap, omitDefaultSkill: true } : snap, {
        onEvent: (e) => setLiveEvents((prev) => [...prev, e]),
        onNodeStatus: (nodeId, status) =>
          setNodes((prev) => prev.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, status } } : n))),
        /* 工作流自带所属项目：编辑器里跑的时候也要真实建立创作上下文，
           否则「在工作流里创作」与「在工作台里创作」会是两种行为。
           prompt 必须一起带上 ——「创作需求」节点的文本就是用户的原始需求，
           只传 projectId 会让后端收到空需求，运行直接被拒。 */
        projectId: snap.projectId ?? undefined,
        prompt: String(snap.nodes.find((n) => n.type === 'prompt')?.params.text ?? '') || undefined,
      }),
      onStarted: (handle) => observeRun(handle, 'artifacts'),
      onError: (error) => {
        setRunStarting(false)
        setRunning(false)
        setRunNotice(errorMessage(error, '运行失败，请重试。'))
      },
    })
    /* 锁仍被另一次在途预检持有时，第二次点击不能把“正在检查”状态提前关掉。 */
    if (!launched && !runGate.held) setRunStarting(false)
  }, [snapshot, running, dirty, beforeBlocked, runGate, needsEngineCheck, observeRun, expectedBinding, skipDefault, clearOverride, setRunNotice, setNodes, setRunning,
    setActiveRunLabel, setLiveEvents, setViewing, setDrawerOpen, setDrawerTab])


  /* 单节点运行（检查器「只运行此节点 / 评估此节点」） */
  const doRunNode = useCallback(
    (nodeId: string) => {
      const snap = snapshot()
      if (!snap || running) return
      void launchGuardedRun({
        gate: runGate,
        canStart: () => {
          if (dirty) { setRunNotice('请先保存工作流，再运行当前版本。'); return false }
          if (runHandle.current) return false
          return true
        },
        beforeStart: () => {
          setRunNotice('')
          setRunStarting(false)
          setRunning(true)
          setActiveRunLabel(`${snap.path === 'structured' ? '状态评估' : '单节点演示'} · 工作流 v${snap.revision}`)
          setLiveEvents([])
          setDrawerOpen((open) => open || roomForRunLog())
          setDrawerTab('events')
          setViewing(null)
          setNodes((prev) => prev.map((n) => ({ ...n, data: { ...n.data, status: 'idle' as const } })))
        },
        start: () => startSingleNodeRun(snap, nodeId, {
          onEvent: (e) => setLiveEvents((prev) => [...prev, e]),
          onNodeStatus: (id, status) =>
            setNodes((prev) => prev.map((n) => (n.id === id ? { ...n, data: { ...n.data, status } } : n))),
        }),
        onStarted: (handle) => observeRun(handle),
        onError: (error) => {
          setRunning(false)
          setRunNotice(errorMessage(error, '运行失败，请重试。'))
        },
      })
    },
    [snapshot, running, dirty, runGate, observeRun, setRunNotice, setNodes, setRunning,
    setActiveRunLabel, setLiveEvents, setViewing, setDrawerOpen, setDrawerTab],
  )
  return { doSave, doRun, doRunNode, needsEngineCheck, clearLegacyDraftKey, runStarting, cancelRun, canResume, observeRun, integrityWarn, dismissIntegrity }
}
