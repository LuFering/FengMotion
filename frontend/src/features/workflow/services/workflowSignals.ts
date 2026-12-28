import { getSkillWorkflow, type SkillWorkflowState, type SkillWorkflowSummary } from '@/api/skillWorkflow'
import { publishSignal, type IslandSignal } from '@/shared/lib/islandSignals'

type Ledger = SkillWorkflowState | SkillWorkflowSummary
type Observation = {
  revision: number
  signal: IslandSignal
  timer?: ReturnType<typeof setTimeout>
}
const observations = new Map<string, Observation>()
// 编辑器、工作台和总览的读取可以交错。终态退出跟踪后仍保留少量版本号，阻止迟到的旧快照重新点亮。
const revisions = new Map<string, number>()
const BACKGROUND_MS = 7000

/** 步数只取真实台账。总览没有请求号，不能据此合成可停止的任务。 */
export function workflowSignal(value: Ledger, previous?: IslandSignal): IslandSignal | null {
  const { projectId, workflowId, skillId, integrationRevision, steps } = value
  if (!integrationRevision || !steps?.length) return null
  const id = JSON.stringify([workflowId, skillId, integrationRevision])
  const completed = steps.filter(step => step.status === 'completed').length
  const running = steps.find(step => step.status === 'running')
    ?? ('activeRequestId' in value && value.activeRequestId ? value.steps.find(step => step.requestId === value.activeRequestId) : undefined)
  const step = running ?? steps.find(step => step.status === 'needs_input')
    ?? steps.find(step => step.status === 'failed' || step.status === 'cancelled')
    ?? steps.findLast(step => step.status === 'completed')
  if (!step) return null
  const index = steps.findIndex(item => item.id === step.id)
  const current = index + 1
  const status = running ? 'running' : step.status === 'needs_input' ? 'waiting' : step.status === 'completed' ? 'done'
    : step.status === 'failed' || step.status === 'cancelled' ? step.status : 'running'
  const label = { running: '正在执行', waiting: '等你补充', failed: '执行失败', cancelled: '已停止', done: '已完成' }[status]
  const stage = `第 ${current}/${steps.length} 步 · ${label}`
  const sameStep = previous?.id === id && previous.stage === stage
  const requestId = 'activeRequestId' in value
    ? value.steps[index]?.requestId ?? value.activeRequestId ?? undefined
    : sameStep ? previous.requestId : undefined
  return {
    id, source: 'workflow', projectId, workflowId, requestId,
    status, stage, progress: completed / steps.length, executing: status === 'running', destination: 'production',
    startedAt: status === 'running' ? (sameStep && previous.requestId === requestId ? previous.startedAt : Date.now()) : undefined,
  }
}

/** 首次打开列表只提示进行中/待补充。编辑器和总览的 GET 会推迟补读，切页后只跟踪正在运行的步骤。 */
export function reportWorkflow(value: Ledger, submittedId?: string) {
  const previous = observations.get(value.projectId)
  const next = workflowSignal(value, previous?.revision === value.revision ? previous.signal : undefined)
  if (!next) return
  const key = JSON.stringify([value.projectId, next.id])
  const same = previous?.signal.id === next.id
  if ((revisions.get(key) ?? -1) > value.revision || (same && previous.revision > value.revision)) return
  if (revisions.size >= 128 && !revisions.has(key)) revisions.delete(revisions.keys().next().value!)
  revisions.set(key, value.revision)
  const active = next.status === 'running' || next.status === 'waiting'
  if (previous?.timer) clearTimeout(previous.timer)
  if (previous && !same) {
    observations.delete(value.projectId)
    publishSignal({ ...previous.signal, status: 'cancelled' })
  }
  if (!active && !same && (!submittedId || submittedId !== next.requestId)) return
  const current: Observation = { revision: value.revision, signal: next }
  if (active) observations.set(value.projectId, current)
  else observations.delete(value.projectId)
  if (!same || previous.signal.stage !== next.stage || previous.signal.requestId !== next.requestId || previous.signal.progress !== next.progress) {
    publishSignal(next)
  }
  if (next.status !== 'running' || typeof window === 'undefined') return
  const resume = async () => {
    if (observations.get(value.projectId) !== current) return
    if (document.hidden) { current.timer = setTimeout(resume, BACKGROUND_MS); return }
    try {
      const state = await getSkillWorkflow(value.projectId)
      if (observations.get(value.projectId) !== current) return
      if (state.projectId === value.projectId && state.workflowId === value.workflowId && state.skillId === value.skillId
        && state.integrationRevision === value.integrationRevision && state.revision >= value.revision && workflowSignal(state)) {
        reportWorkflow(state)
        return
      }
    } catch {
      if (observations.get(value.projectId) !== current) return
    }
    observations.delete(value.projectId)
    publishSignal({ ...next, status: 'failed', stage: '未能确认工作流进度', executing: false })
  }
  current.timer = setTimeout(resume, BACKGROUND_MS)
}
