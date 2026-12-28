import { errorMessage } from '@/shared/lib/errorMessage'
import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import { useEffect, useState } from 'react'
import { Button } from '@/shared/ui/button'
import { getSkillIntegration, getSkillIntegrationRevision, getProjectSkillIntegration, checkProjectSkillIntegration, type ProjectSkillIntegration, type SkillIntegration } from '@/api/skillIntegrations'
import type { WorkflowDef } from '@/features/workflow/model/workflowTypes'
import { SkillIntegrationPanel } from './import/SkillIntegrationPanel'

/** The graph orchestrates production; original skill steps remain inspectable instead of being flattened into node prompts. */
export function WorkflowSkillConnection({ workflow }: { workflow: WorkflowDef }) {
  const [data,setData]=useState<{key:string;value:SkillIntegration|null;error:string}|null>(null)
  const [error,setError]=useState('')
  const [open,setOpen]=useState(false)
  const [tick,setTick]=useState(0)
  const [project,setProject]=useState<ProjectSkillIntegration|null>(null)
  const [checking,setChecking]=useState(false)
  const id = workflow.sourceSkillMeta?.builtin || workflow.sourceSkillMeta?.commitSha === 'builtin' ? undefined : workflow.sourceSkillId
  const key=JSON.stringify([id, workflow.sourceIntegrationRevision, tick])
  useEffect(()=>{
    if(!id)return
    let active=true
    const read=workflow.sourceIntegrationRevision?getSkillIntegrationRevision(id,workflow.sourceIntegrationRevision):getSkillIntegration(id)
    void read.then(value => { if (active) setData({ key, value, error: '' }) })
      .catch(e => { if (active) setData({ key, value: null, error: errorMessage(e, '接入说明暂时读不到') }) })
    return()=>{active=false}
  },[id,workflow.sourceIntegrationRevision,key])
  useEffect(()=>{
    let active=true
    if(!id || !workflow.projectId)return
    void getProjectSkillIntegration(workflow.projectId).then(result=>{if(active)setProject(result)}).catch(()=>{if(active)setProject(null)})
    return()=>{active=false}
  },[id,workflow.projectId,tick])
  if(!id||!workflow.sourceSkillMeta)return null
  const fact=data?.key===key?data.value:null
  const readError = data?.key===key ? data.error : ''
  const current=project?.projectId===workflow.projectId?project:null
  const check=async()=>{
    if(!workflow.projectId||checking)return
    setChecking(true);setError('')
    try{await checkProjectSkillIntegration(workflow.projectId);setTick(t=>t+1)}catch(e){setError(errorMessage(e, '工程检查失败'))}finally{setChecking(false)}
  }
  return <section className="wfe-skill-connection" aria-label="来源技能的完整制作步骤">
    <details>
      <summary>技能制作步骤 <span>{fact?.spec.steps.length ?? '…'} 项{workflow.sourceIntegrationRevision?` · 接入说明 v${workflow.sourceIntegrationRevision}`:' · 尚未固定接入说明'}</span></summary>
      <p>原始技能完整保留。主流程按这些步骤推进，组件、动画和风格仍可在制作中检索使用。</p>
      {error && <NoticeBanner tone="error" title={error} action={{ label: '重新检查', onClick: () => void check() }} />}
      {readError?<NoticeBanner tone="error" title={readError} action={{ label: '重新读取', onClick: () => setTick(t => t + 1) }} />:fact?<ol>
        {fact.spec.steps.map(step=><li key={step.id}><strong>{step.title}</strong><p>{step.instruction}</p><small>原文：{step.sourceRef}</small></li>)}
      </ol>:<p role="status">正在读取…</p>}
      {fact&&<p>{fact.executionReady?'基础运行条件已核对；按需使用的分支和实际作品仍需验证。':'接入说明尚待核对，不能据此认定完整可用。'} 修改说明后需重新应用到项目才生效。</p>}
      {current?.progress&&<p>当前步骤：{fact?.spec.steps.find(s=>s.id===current.progress?.stepId)?.title||current.progress.stepId} · {current.progress.state==='awaiting_user'?'需要补充信息':current.progress.state==='ready'?'AI已交出本轮成果':'制作中'}（不是质量验收结论）</p>}
      {current?.runtime&&<div role="status"><p>{current.runtime.stale?'工程已经变化，上次技术检查已过期。':'工程技术检查记录'}</p><ul>{current.runtime.checks.map((c,i)=><li key={i}>{c.label}：{c.status==='passed'?'已通过':c.status==='missing'?'待处理':'未核实'} · {c.message}</li>)}</ul></div>}
      {!!current?.usageRecords?.length&&<details><summary>辅助能力采用记录（AI说明，需审片核对）</summary><ul>{current.usageRecords.map((u,i)=><li key={i}>{u.id} → {u.file}：{u.reason}</li>)}</ul></details>}
      <Button variant="outline" size="sm" onClick={()=>setOpen(true)}>查看和编辑接入说明</Button>
      {workflow.projectId&&<Button variant="outline" size="sm" disabled={checking} onClick={()=>void check()}>{checking?'正在试运行…':'检查已生成工程'}</Button>}
    </details>
    {open&&<SkillIntegrationPanel skillId={id} skillName={workflow.sourceSkillMeta.name} skillPath={workflow.sourceSkillMeta.skillPath} mode="dialog" onClose={()=>{setOpen(false);setTick(t=>t+1)}}/>}
  </section>
}
