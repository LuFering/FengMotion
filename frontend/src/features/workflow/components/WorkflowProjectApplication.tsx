import { errorMessage } from '@/shared/lib/errorMessage'
import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import { useLayoutEffect, useRef, useState } from 'react'
import { Button } from '@/shared/ui/button'
import { MenuSelect } from '@/shared/components/MenuSelect'
import { syncProjectWorkflowBySkill, type ProjectWorkflowBinding } from '@/api/projectWorkflowBindings'
import { refreshProjectSkill, refreshSkills, useEnabledSkills, useSkillsLoadError } from '@/features/skills/model/skillChoice'
import { loadMissingProjectWorkflow } from '@/shared/local-documents/localDocuments'
import { WorkflowProjectPicker } from './WorkflowProjectPicker'
import { useProjectWorkflowBinding } from '@/features/workflow/hooks/useProjectWorkflowBinding'
import { applyWorkflowToProject, WorkflowProjectApplyError, type WorkflowProjectApplyOutcome } from '@/features/workflow/services/workflowProjectBinding'
import type { WorkflowDef } from '@/features/workflow/model/workflowTypes'

function ProjectDefaultSkill({ projectId, binding, disabled, refresh }: {
  projectId: string
  binding: ProjectWorkflowBinding | null
  disabled: boolean
  refresh: () => Promise<void>
}) {
  const skills = useEnabledSkills()
  const loadError = useSkillsLoadError()
  const builtins = skills?.filter(skill => skill.builtin) ?? []
  const current = binding?.skillId ?? ''
  const [choice, setChoice] = useState(current)
  const [busy, setBusy] = useState(false)
  const [issue, setIssue] = useState('')
  const saving = useRef(false)
  const apply = async () => {
    if (disabled || saving.current || choice === current) return
    saving.current = true
    setBusy(true)
    setIssue('')
    try {
      const next = await syncProjectWorkflowBySkill(projectId, choice || null, binding?.workflowId ?? '')
      void refreshProjectSkill(projectId)
      if (next) await loadMissingProjectWorkflow(projectId, next.workflowId)
    } catch (error) {
      setIssue(errorMessage(error, '默认技能未能确认，请重新核对。'))
      await refresh()
    } finally {
      saving.current = false
      setBusy(false)
    }
  }
  return <div className="wfe-default-skill">
    <b>项目默认技能</b>
    {loadError ? <Button variant="outline" size="sm" onClick={() => void refreshSkills()}>重新读取技能</Button> :
      <MenuSelect label="" ariaLabel="项目默认技能" value={choice} disabled={disabled || busy || !skills}
        options={[
          { value: '', label: '不设默认技能' },
          ...(binding && !builtins.some(skill => skill.id === current)
            ? [{ value: current, label: binding.name || binding.workflowName }] : []),
          ...builtins.map(skill => ({ value: skill.id, label: skill.name })),
        ]}
        onChange={value => { setChoice(value); setIssue('') }} />}
    {choice !== current && <Button size="sm" className="wf-primary sm" disabled={busy || disabled} onClick={() => void apply()}>
      {busy ? '正在保存…' : !choice ? '解除默认' : binding ? '替换默认' : '设为默认'}
    </Button>}
    {issue && <p role="alert">{issue}</p>}
  </div>
}

export function WorkflowProjectApplication({ workflow, snapshot, disabled, dirty, onSaved, onOpenProject }: {
  workflow: WorkflowDef
  snapshot: () => WorkflowDef | null
  disabled: boolean
  dirty: boolean
  onSaved: (workflow: WorkflowDef, applied?: WorkflowDef) => void
  onOpenProject?: (projectId: string) => void
}) {
  const [projectId, setProjectId] = useState(workflow.projectId)
  const [applying, setApplying] = useState(false)
  const [error, setError] = useState('')
  const [errorOutcome, setErrorOutcome] = useState<WorkflowProjectApplyOutcome | null>(null)

  /* 应用是异步的：保留最新的 snapshot / onSaved，预检与绑定期间用户新编辑/保存的 B 由服务层对照基线拒绝或跳过回滚。 */
  const snapshotRef = useRef(snapshot)
  const onSavedRef = useRef(onSaved)
  useLayoutEffect(() => {
    snapshotRef.current = snapshot
    onSavedRef.current = onSaved
  }, [snapshot, onSaved])
  const { binding, loading, error: readError, refresh } = useProjectWorkflowBinding(projectId)
  const isSkillWorkflow = !!(workflow.sourceSkillId || workflow.skillPresetId)
  const matches = isSkillWorkflow && binding?.workflowId === workflow.id && binding.skillId === workflow.sourceSkillId
    && (binding.integrationRevision ?? undefined) === workflow.sourceIntegrationRevision
  const applied = !!projectId && workflow.projectId === projectId && (isSkillWorkflow ? matches && !readError && !loading : true)
  const unavailable = binding?.workflowId === workflow.id && binding.available === false
  const apply = async () => {
    const next = snapshot()
    if (!next || !projectId || applying) return
    setApplying(true)
    setError('')
    setErrorOutcome(null)

    try {
      await applyWorkflowToProject(next, projectId, (saved) => onSavedRef.current(saved, next), {
        expectedWorkflowId: binding?.workflowId ?? '',
        currentSnapshot: () => snapshotRef.current(),
      })
      await refresh()

    } catch (failure) {
      await refresh()
      setError(errorMessage(failure, '应用失败，请重试。'))
      setErrorOutcome(failure instanceof WorkflowProjectApplyError ? failure.outcome : 'not-applied')
    }
    finally { setApplying(false) }
  }
  const source = workflow.sourceSkillMeta
  return <div className="wfe-application" aria-label="应用工作流到项目">
    <div className="wfe-application-source">
      <b>{source?.name || (isSkillWorkflow ? '项目默认技能' : '制作项目')}</b>
      {source ? <span title={`${source.source} · ${source.commitSha} · ${source.skillPath}`}>{source.source} · {source.commitSha.slice(0, 7)} · {workflow.sourceIntegrationRevision ? '沿原技能步骤制作' : '创作会使用此技能'}</span>
        : <span>{workflow.skillPresetId ? '使用已审阅的技能预设' : '仅关联制作目标，保留项目的默认技能'}</span>}
    </div>
    <div className="wfe-application-actions">
      <WorkflowProjectPicker projectId={projectId} disabled={disabled || applying} onChange={(id) => { setProjectId(id); setError(''); setErrorOutcome(null) }} />
      {(!applied || dirty || isSkillWorkflow || error) && <Button variant={applied && !dirty ? 'outline' : 'default'} size="sm" disabled={disabled || applying || !projectId || (isSkillWorkflow && (loading || !!readError))} onClick={() => void apply()}>
        {applying ? '正在应用…' : error ? errorOutcome === 'preset-incomplete' ? '重试预设资料' : errorOutcome === 'binding-unconfirmed' ? '重试核对并应用' : '重试应用' : !isSkillWorkflow ? applied ? '保存关联' : '关联制作项目' : applied ? '更新项目默认' : binding ? '替换默认技能' : '设为项目默认'}
      </Button>}
      {applied && !error && !unavailable && onOpenProject && <Button variant="outline" size="sm" disabled={disabled || applying || dirty} onClick={() => onOpenProject(projectId!)}>去创作</Button>}
    </div>
    {applied && projectId && !isSkillWorkflow && !readError && !loading && workflow.path !== 'structured' &&
      <ProjectDefaultSkill key={projectId + ':' + (binding?.boundAt ?? '')} projectId={projectId} binding={binding}
        disabled={disabled || applying} refresh={refresh} />}
    {(error || (readError) || unavailable) ? (
      <NoticeBanner tone={unavailable && !error ? 'warn' : 'error'}
        title={error ? errorOutcome === 'preset-incomplete' ? '绑定已保存，预设资料应用未完成' : errorOutcome === 'binding-unconfirmed' ? '结果待核对' : '未应用' : unavailable ? '工作流不可用' : '无法确认项目工作流'}
        body={error || (unavailable ? `${binding?.unavailableReason || '源技能已删除或停用'}。请重新导入或启用后重试。` : readError)}
        action={readError && !error ? { label: '重新读取', disabled: applying, onClick: () => void refresh() } : undefined} />
    ) : applied && !dirty && !isSkillWorkflow && !loading && workflow.path !== 'structured' ? null : <p className="wfe-application-message" role="status">
      {applying ? '正在保存…' : loading && projectId ? '正在核对项目默认技能…'
        : !projectId ? '选择要制作的项目。'
        : applied && dirty ? '画布有未保存的更改。'
        : isSkillWorkflow && applied ? '已设为项目默认技能。'
        : binding ? `${applied ? '已关联。' : ''}项目默认技能：${binding.name || binding.workflowName}`
        : applied ? '已关联，项目未指定默认技能。' : '项目未指定默认技能。'}
    </p>}
  </div>
}
