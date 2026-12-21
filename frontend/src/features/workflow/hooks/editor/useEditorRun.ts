import type * as React from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { documentsStatus, flushLocalDocuments } from '@/shared/local-documents/localDocuments'
import { workflowService, startDemoRun, startSingleNodeRun, type DemoRunHandle, type WorkflowRun, type WfArtifact, type WorkflowDef } from '@/features/workflow/services/workflowService'
import { activeWorkflowRun } from '@/features/workflow/services/workflow/demoRun'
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
  dirty: boolean
  legacyDrafts: WorkflowLegacyDrafts | undefined
  markDirty: () => void
  name: string
  runHandle: React.RefObject<{ cancel: () => void } | null>
  running: boolean
  setActiveRunLabel: React.Dispatch<React.SetStateAction<string>>
  setDirty: React.Dispatch<React.SetStateAction<boolean>>
  setDrawerOpen: React.Dispatch<React.SetStateAction<boolean>>
  setDrawerTab: React.Dispatch<React.SetStateAction<'events' | 'outputs' | 'artifacts' | 'history'>>
  setIntegrityWarn: React.Dispatch<React.SetStateAction<string | null>>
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
export function useEditorRun({ dirty, legacyDrafts, markDirty, name, runHandle, running, setActiveRunLabel, setDirty, setDrawerOpen, setDrawerTab, setIntegrityWarn, setLastRun, setLegacyDrafts, setLiveEvents, setNodes, setRunNotice, setRunning, setViewing, setWorkflow, snapshot, workflow }: UseEditorRunArgs) {
  const runGate = useRef(new RunStartGate()).current
  const [runStarting, setRunStarting] = useState(false)
  const cancelRun = useCallback(() => {
    const active = (workflow?.id ? activeWorkflowRun(workflow.id) : undefined) ?? runHandle.current
    active?.cancel()
  }, [runHandle, workflow?.id])

  const doSave = useCallback(() => {
    if(documentsStatus().error){setRunNotice('本机记录尚有保存冲突，请先导出副本并重新核对。');return false}
    const snap = snapshot()
    if (!snap) return false
    try {
      const saved = workflowService.saveWorkflow(snap.id, {
        name: snap.name,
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
    } catch (error) { setRunNotice(error instanceof Error ? error.message : '保存失败，请重试。'); return false }
  }, [snapshot, legacyDrafts])

  useEffect(() => {
    const pid = workflow?.projectId
    if (!pid) { setIntegrityWarn(null); return }
    let alive = true
    void studioHttpApi().workflowContext.state(pid)
      .then((st) => {
        if (!alive) return
        if (st.originalIntegrity === 'suspect') {
          setIntegrityWarn(st.originalIntegrityReasons?.length ? st.originalIntegrityReasons.join('；') : '检测到 prompt.original.md 疑似存在重复段落或模板标题混入（只报告不自动修改）。')
        } else {
          setIntegrityWarn(null)
        }
      })
      .catch(() => { if (alive) setIntegrityWarn(null) })
    return () => { alive = false }
  }, [workflow?.projectId])

  const clearLegacyDraftKey = useCallback((key: keyof WorkflowLegacyDrafts) => {
    setLegacyDrafts((prev) => {
      if (!prev) return undefined
      const next: WorkflowLegacyDrafts = { ...prev }
      delete next[key]
      const normalized = next.lookdev?.trim() || next.filmplan?.trim() ? next : undefined
      if (!dirty && workflow) {
        const snap = snapshot()
        if (snap) {
          try {
            const saved = workflowService.saveWorkflow(snap.id, {
              name: snap.name,
              projectId: snap.projectId,
              nodes: snap.nodes,
              edges: snap.edges,
              legacyDrafts: normalized ?? null,
            })
            if (saved) setWorkflow(saved)
          } catch { /* ignore */ }
        }
      } else {
        markDirty()
      }
      return normalized
    })
  }, [dirty, workflow, snapshot, markDirty])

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
  }, [])

  const doRun = useCallback(async () => {
    const snap = snapshot()
    if (!snap || running) return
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
          try { await studioHttpApi().projects.get(snap.projectId!); return true }
          catch { setRunNotice('关联项目暂时无法读取。请在「关联项目」重新选择，保存后再运行。'); return false }
        },
      } : {}),
      validate: () => {
        /* 异步预检期间可能已从「接回上次运行 / 重试失败节点」启动了另一条运行 */
        if (runHandle.current) return false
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
        setRunning(true)
        setActiveRunLabel(`${snap.path === 'structured' ? '状态评估' : snap.projectId ? '项目运行' : '演示运行'} · 工作流 v${snap.revision}`)
        setLiveEvents([])
        setViewing(null)
        setDrawerOpen((open) => open || roomForRunLog())
        setDrawerTab('events')
        setNodes((prev) => prev.map((n) => (n.type === 'fm' ? { ...n, data: { ...n.data, status: 'pending' as const } } : n)))
      },
      start: () => startDemoRun(snap, {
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
      onStarted: (handle) => {
        runHandle.current = handle
        void handle.done.then((run) => {
          setLastRun(run)
          setRunning(false)
          if (runHandle.current === handle) runHandle.current = null
          if (run.status === 'completed') setDrawerTab('artifacts')
          else if (run.status === 'failed') revealFailure(run)
        }, (error) => {
          setRunning(false)
          if (runHandle.current === handle) runHandle.current = null
          setRunNotice(error instanceof Error ? error.message : '运行失败，请重试。')
        })
      },
      onError: (error) => {
        setRunStarting(false)
        setRunning(false)
        setRunNotice(error instanceof Error ? error.message : '运行失败，请重试。')
      },
    })
    /* 锁仍被另一次在途预检持有时，第二次点击不能把“正在检查”状态提前关掉。 */
    if (!launched && !runGate.held) setRunStarting(false)
  }, [snapshot, running, dirty, revealFailure, runHandle])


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
        onStarted: (handle) => {
          runHandle.current = handle
          void handle.done.then((run) => {
            setLastRun(run)
            setRunning(false)
            if (runHandle.current === handle) runHandle.current = null
            if (run.status === 'failed') revealFailure(run)
          }, (error) => {
            setRunning(false)
            if (runHandle.current === handle) runHandle.current = null
            setRunNotice(error instanceof Error ? error.message : '运行失败，请重试。')
          })
        },
        onError: (error) => {
          setRunning(false)
          setRunNotice(error instanceof Error ? error.message : '运行失败，请重试。')
        },
      })
    },
    [snapshot, running, dirty, revealFailure, runHandle],
  )
  return { doSave, doRun, doRunNode, clearLegacyDraftKey, runStarting, cancelRun }
}
