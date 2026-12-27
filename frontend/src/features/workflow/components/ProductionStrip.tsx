import { PRODUCTION_NAMES } from '../model/production'
import { useState } from 'react'
import { Button } from '@/shared/ui/button'
import { MenuSelect } from '@/shared/components/MenuSelect'
import { toast } from '@/shared/lib/toast'
import { errorMessage } from '@/shared/lib/errorMessage'
import { statusOf } from '@/shared/lib/status'
import type { SkillWorkflowState } from '@/api/skillWorkflow'
import type { ProjectBotTask } from '@/features/bots/model/projectTasks'
import { roleTitle, projectTaskState, roleFor } from '@/features/bots/model/projectTasks'
import type { WorkflowLaunch } from '../Workflow'
import type { ProductionStation, WorkflowDef } from '../model/workflowTypes'
import { appliedInCurrentDraft, productionProgress, resolveProduction } from '../model/production'
import { useProductionFacts } from '../hooks/useProduction'
import { extractProduction } from '../services/extractProduction'
import { ProductionFace } from '../model/productionMembers'
import '../styles/production-strip.css'

const labels: Record<string, string> = { prompt: '需求', refs: '素材', capability: '技法', create: '制作', review: '审片', delivery: '出片' }
export function ProductionStrip({ projectId, workflows, bindingId, chosen, onChoose, ledger, tasks, onOpen, revision, version, busy }: {
  chosen?: string; onChoose: (id: string) => void
  projectId: string; workflows: WorkflowDef[]; bindingId?: string; ledger: SkillWorkflowState | null
  tasks: ProjectBotTask[]; onOpen: (launch: WorkflowLaunch) => void; revision: number; version: number; busy: boolean
}) {
  const [saving, setSaving] = useState(false)
  const wf = resolveProduction(workflows, projectId, bindingId, chosen)
  const available = workflows.filter(w => w.projectId === projectId && w.path !== 'structured' && (!w.sourceSkillId || w.id === bindingId))
  const { facts, failed } = useProductionFacts(wf ? projectId : null, [revision, busy, version, tasks[0]?.updatedAt].join('/'))
  if (!wf && !version && !available.length) return null
  const progress = wf ? productionProgress(wf, facts, tasks, ledger) : {}
  const stations = wf?.production?.stations ?? []
  const node = (s: ProductionStation) => ({ id: s.id, label: s.member && s.member.role !== 'director' ? roleTitle(s.member.role) : '人工确认', member: s.member })
  const steps = wf?.sourceIntegrationRevision && ledger?.workflowId === wf.id && ledger.integrationRevision === wf.sourceIntegrationRevision
    ? ledger.steps.map(step => ({ id: 'skill-step:' + step.id, type: 'skill-step', params: { title: step.title } })) : wf?.nodes ?? []
  const trackTasks = tasks.filter((task, index) => task.trackId && !task.selection?.workflowId && !task.answered && task.projectId === projectId &&
    !stations.some(s => s.member?.botId === task.botId) && tasks.findIndex(t => !t.answered && t.trackId === task.trackId && t.botId === task.botId) === index &&
    (projectTaskState(task).s === 'running' || appliedInCurrentDraft(task, tasks, facts?.source)))
  const cells = [
    ...stations.filter(s => s.side === 'before').map(node),
    ...steps.filter(n => n.type !== 'delivery' && n.type !== 'lane').map(n => ({ id: n.id,
      label: labels[n.type] || String(n.params.title || '制作步骤'), member: wf?.production?.members[n.id] ?? (n.type === 'create' ? { role: 'director' as const } : n.type === 'review' ? { role: 'review' as const } : undefined) })),
    ...stations.filter(s => s.side === 'after').map(node),
    ...steps.filter(n => n.type === 'delivery').map(n => ({ id: n.id, label: '出片', member: undefined })),
  ]
  const save = async () => {
    if (saving || !version) return
    setSaving(true)
    try {
      const template = await extractProduction(projectId, version)
      toast('已存为可复用的工作流，原项目保持不变')
      onOpen({ projectId, templateId: template.id })
    } catch (cause) { toast(errorMessage(cause, '工作流提炼失败，请重试。')) }
    finally { setSaving(false) }
  }
  return <nav className="production-strip" aria-label="项目制片线">
    {available.length && (available.length > 1 || !wf) ? <MenuSelect label="" ariaLabel="查看制片线" value={wf?.id ?? ''} onChange={onChoose}
      options={[...(!wf ? [{ value: '', label: '选择制片线' }] : []), ...available.map(w => ({ value: w.id, label: w.name }))]} /> : wf && <Button size="xs" variant="ghost" title={wf.name}
        onClick={() => onOpen({ projectId, workflowId: wf.id })}>制片线</Button>}
    <div className="production-strip-steps">
      {failed && <span role="status">进度待核对</span>}
      {wf && cells.map(c => {
        const state = statusOf(progress[c.id] ?? 'idle')
        const role = c.member?.role
        const label = c.label + (role ? ' · ' + (c.member && 'name' in c.member && c.member.name || PRODUCTION_NAMES[role]) : '') + ' · ' + state.label
        return <Button size="xs" variant="outline" key={c.id} title={label} aria-label={label} data-s={state.s} onClick={() => onOpen({ projectId, workflowId: wf.id, nodeId: c.id,
          ...(c.id.startsWith('skill-step:') && wf.sourceSkillId && wf.sourceIntegrationRevision ? { step: { id: c.id.slice(11), skillId: wf.sourceSkillId, integrationRevision: wf.sourceIntegrationRevision } } : {}),
        })}>{role && <ProductionFace role={role} />}<span>{c.label}</span><i className="fm-dot" data-s={state.s} />{state.s === 'done' ? '✓' : state.s !== 'idle' ? state.label : ''}</Button>
      })}
      {wf && trackTasks.map(task => <span key={task.taskId} title={task.summary}>
        <ProductionFace role={roleFor(task)} />{roleTitle(roleFor(task))} · {projectTaskState(task).label}
      </span>)}
    </div>
    {version > 0 && <Button variant="ghost" size="xs" disabled={saving || busy} title="析木只提炼需求结构、素材槽位、技能和成员分工。保留当前项目。" onClick={() => void save()}>{saving ? '正在提炼…' : '存为工作流'}</Button>}
  </nav>
}
