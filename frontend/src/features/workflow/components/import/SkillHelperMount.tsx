import { useEffect, useState } from 'react'
import { studioHttpApi } from '@/api'
import type { AvailableSkill } from '@/api/skills'
import type { SkillIntegration } from '@/api/skillIntegrations'
import type { Roster } from '@/features/bots/model/projectTasks'
import { projectPath } from '@/features/bots/services/projectTasks'
import { useCrewAction } from '@/features/bots/components/crewContext'
import { MenuSelect } from '@/shared/components/MenuSelect'
import { Button } from '@/shared/ui/button'
import { errorMessage } from '@/shared/lib/errorMessage'

export function SkillHelperMount({ skill, integration, projects, disabled, onChanged }: {
  skill: AvailableSkill; integration: SkillIntegration; projects: { id: string; name: string }[]; disabled: boolean; onChanged?: () => void
}) {
  const [project, setProject] = useState(projects.length === 1 ? projects[0].id : '')
  const [bot, setBot] = useState('')
  const [roster, setRoster] = useState<Roster>()
  const [failure, setFailure] = useState('')
  const { run, pending, error } = useCrewAction()
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    if (!project) return
    const abort = new AbortController()
    void studioHttpApi().http.get<Roster>(projectPath(project) + '/crew', { signal: abort.signal })
      .then(value => { if (!abort.signal.aborted) { setRoster(value); setFailure('') } })
      .catch(reason => { if (!abort.signal.aborted) setFailure(errorMessage(reason, '成员读取失败')) })
    return () => abort.abort()
  }, [project, retry])
  const recommended = integration.spec.steps.map(step => step.recommendedBot).filter(r => r === 'subtitle' || r === 'visual')
  const members = roster?.members.filter(m => (m.role === 'subtitle' || m.role === 'visual') && (!recommended.length || recommended.includes(m.role))) ?? []
  const botId = bot || members[0]?.botId || ''
  const installed = roster?.helpers?.find(m => m.botId === botId && m.skillId === skill.id)
  const current = installed?.revision === integration.revision
  if (!projects.length) return <p>先新建一个项目，再将辅助技能挂载到项目成员。</p>
  return <div className="gi-review-actions">
    <MenuSelect label="项目" ariaLabel="挂载项目" disabled={pending} value={project} options={[{ value: '', label: '选择项目' }, ...projects.map(p => ({ value: p.id, label: p.name }))]}
      onChange={id => { setProject(id); setRoster(undefined); setBot(''); setFailure('') }} />
    {members.length > 0 && <MenuSelect label="成员" ariaLabel="挂载成员" value={botId} disabled={pending} onChange={setBot} options={members.map(m => ({ value: m.botId, label: m.name }))} />}
    <Button size="sm" variant={current ? 'outline' : 'default'} disabled={!project || !botId || disabled || pending} onClick={() => void run(async () => {
      const result = await studioHttpApi().http.post<Roster>(projectPath(project) + '/helpers', { botId, skillId: skill.id, revision: integration.revision, remove: current })
      setRoster(result); onChanged?.()
    })}>{current ? '已挂载 · 解除' : installed ? '更新挂载' : '挂载到成员'}</Button>
    {current && <small>在工作台轨头选择该成员即可使用。</small>}
    {failure && <Button size="sm" variant="outline" onClick={() => setRetry(n => n + 1)}>重读成员</Button>}
    {(error || failure) && <p role="alert">{error || failure}</p>}
  </div>
}
