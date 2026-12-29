import { reportWorkflow } from '../services/workflowSignals'
import { PRODUCTION_NAMES } from '../model/production'
import { useEffect, useState } from 'react'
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
import { productionProgress, resolveProduction } from '../model/production'
import { useProductionFacts } from '../hooks/useProduction'
import { extractProduction } from '../services/extractProduction'
import { ProductionFace } from '../model/productionMembers'
import '../styles/production-strip.css'

const labels: Record<string, string> = { prompt: '需求', refs: '素材', capability: '技法', create: '制作', review: '审片', delivery: '出片' }
interface ProductionProps {
  chosen?: string; onChoose: (id: string) => void
  projectId: string; workflows: WorkflowDef[]; bindingId?: string; ledger: SkillWorkflowState | null
  tasks: ProjectBotTask[]; onOpen: (launch: WorkflowLaunch) => void; revision: number; version: number; busy: boolean
}

export function ProductionActions({ projectId, workflows, bindingId, chosen, onChoose, onOpen, version, busy }:
  Omit<ProductionProps, 'ledger' | 'tasks' | 'revision'>) {
  const [saving, setSaving] = useState(false)
  const wf = resolveProduction(workflows, projectId, bindingId, chosen)
  const available = workflows.filter(w => w.projectId === projectId && w.path !== 'structured' && (!w.sourceSkillId || w.id === bindingId))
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
  return <>
    {available.length && (available.length > 1 || !wf) ? <MenuSelect label="" ariaLabel="查看制片线" value={wf?.id ?? ''} onChange={onChoose}
      options={[...(!wf ? [{ value: '', label: '选择制片线' }] : []), ...available.map(w => ({ value: w.id, label: w.name }))]} /> : wf && <Button size="xs" variant="ghost" title={wf.name}
        onClick={() => onOpen({ projectId, workflowId: wf.id })}>制片线</Button>}
    {version > 0 && <Button variant="ghost" size="xs" disabled={saving || busy} title="析木只提炼需求结构、素材槽位、技能和成员分工。保留当前项目。" onClick={() => void save()}>{saving ? '正在提炼…' : '存为工作流'}</Button>}
  </>
}

export function ProductionStrip(props: ProductionProps) {
  const { projectId, workflows, bindingId, chosen, ledger, tasks, onOpen, revision, version, busy } = props
  const wf = resolveProduction(workflows, projectId, bindingId, chosen)
  const { facts, failed } = useProductionFacts(wf ? projectId : null, [revision, busy, version, tasks[0]?.updatedAt].join('/'))
  useEffect(() => {
    if (wf && ledger?.projectId === projectId && ledger.workflowId === wf.id && ledger.skillId === wf.sourceSkillId
      && ledger.integrationRevision === wf.sourceIntegrationRevision) reportWorkflow(ledger)
  }, [wf, projectId, ledger])
  if (!wf) return null
  const progress = productionProgress(wf, facts, tasks, ledger)
  const stations = wf?.production?.stations ?? []
  const node = (s: ProductionStation) => ({ id: s.id, label: s.member && s.member.role !== 'director' ? roleTitle(s.member.role) : '人工确认', member: s.member })
  const steps = wf?.sourceIntegrationRevision && ledger?.workflowId === wf.id && ledger.integrationRevision === wf.sourceIntegrationRevision
    ? ledger.steps.map(step => ({ id: 'skill-step:' + step.id, type: 'skill-step', params: { title: step.title } })) : wf?.nodes ?? []
  const runningMember = (nodeId: string) => {
    const active = tasks.find(t => t.projectId === projectId && t.selection?.workflowId === wf.id
      && t.selection.nodeId === nodeId && projectTaskState(t).s === 'running')
    if (!active) return
    const role = roleFor(active)
    return role === 'environment' || role === 'architect' ? undefined : { role, name: active.botName }
  }
  const cells = [
    ...stations.filter(s => s.side === 'before').map(node),
    ...steps.filter(n => n.type !== 'delivery' && n.type !== 'lane').map(n => ({ id: n.id,
      label: labels[n.type] || String(n.params.title || '制作步骤'), member: wf.production?.members[n.id] })),
    ...stations.filter(s => s.side === 'after').map(node),
    ...steps.filter(n => n.type === 'delivery').map(n => ({ id: n.id, label: '出片', member: undefined })),
  ]
  return <nav className="production-strip" aria-label="项目制片线">
    <ProductionActions {...props} />
    <div className="production-strip-steps">
      {failed && <span role="status">进度待核对</span>}
      {cells.map(c => {
        const state = statusOf(progress[c.id] ?? 'idle')
        const member = runningMember(c.id) ?? c.member
        const role = member?.role
        const label = c.label + (role ? ' · ' + (member?.name || PRODUCTION_NAMES[role]) : '') + ' · ' + state.label
        return <Button size="xs" variant="outline" key={c.id} title={label} aria-label={label} data-s={state.s} onClick={() => onOpen({ projectId, workflowId: wf.id, nodeId: c.id,
          ...(c.id.startsWith('skill-step:') && wf.sourceSkillId && wf.sourceIntegrationRevision ? { step: { id: c.id.slice(11), skillId: wf.sourceSkillId, integrationRevision: wf.sourceIntegrationRevision } } : {}),
        })}>{role && <ProductionFace role={role} />}<span>{c.label}</span><i className="fm-dot" data-s={state.s} />{state.s === 'done' ? '✓' : state.s !== 'idle' ? state.label : ''}</Button>
      })}
    </div>
  </nav>
}
