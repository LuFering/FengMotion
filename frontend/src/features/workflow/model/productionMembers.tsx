import { PRODUCTION_NAMES } from './production'
import type { CrewRole } from '@/features/bots/model/projectTasks'
import { CrewFace } from '@/features/bots/components/CrewCards'
import { MemberPortrait } from '@/features/bots/components/BotParts'

export type ProductionRole = 'director' | CrewRole

export function ProductionFace({ role, name }: { role: ProductionRole; name?: string }) {
  return <span className="production-face" aria-label={name || PRODUCTION_NAMES[role]} title={name || PRODUCTION_NAMES[role]}>
    {role === 'director' ? <MemberPortrait portrait={null} icon="bot" tone={1} size={24} /> : <CrewFace role={role} />}
  </span>
}
