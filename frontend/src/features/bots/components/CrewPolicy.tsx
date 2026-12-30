import { statusOf } from '@/shared/lib/status'
import { DOMAINS } from '../agents/catalog'
import { useAgents } from '../agents/context'

export function CrewPolicy({ domain, projectId, ceiling }: { ceiling?: 'ask' | 'deny'; domain: 'studio' | 'environment'; projectId?: string }) {
  const specialist = useAgents().specialists[domain]
  const assigned = !!projectId && specialist.projects.includes(projectId)
  const deny = specialist.policy === 'deny' || ceiling === 'deny'
  const green = !ceiling && assigned && (specialist.policy === 'allow' || specialist.greenProjects.includes(projectId!))
  return <span className="bt-crew-policy">
    <span>{DOMAINS[domain].name}</span>
    <i className="fm-dot" data-s={statusOf(deny ? 'idle' : green ? 'done' : 'waiting').s} aria-hidden="true" />
    {deny ? '已禁用' : green ? '已开绿灯' : '操作前审批'}
  </span>
}
