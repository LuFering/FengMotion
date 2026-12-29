import type { ScoutInput } from '@/api/projectEnvironments'
import { projectTaskActive } from '../model/projectTasks'
import { flushMemberProfiles } from '../services/memberProfiles'
import { type Crew, useCrewAction } from './crewContext'

export function useScoutOrder(crew: Crew, envId: string) {
  const { pending, error, run } = useCrewAction()
  const history = crew.items.filter(t => t.botId === 'environment' && t.envId === envId)
  const busy = pending || history.some(projectTaskActive)
  const send = (text: string, scout: Omit<ScoutInput, 'envId'>, done?: () => void) => run(async () => {
    await flushMemberProfiles()
    await crew.dispatch({ botId: 'environment', text, scout: { ...scout, envId } })
    done?.()
  })
  return { history, busy, error, send }
}
