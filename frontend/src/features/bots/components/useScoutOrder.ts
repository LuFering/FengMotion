import type { ScoutInput } from '@/api/projectEnvironments'
import { projectTaskActive } from '../model/projectTasks'
import { type Crew, useCrewAction } from './crewContext'

export function useScoutOrder(crew: Crew, envId: string, name?: string) {
  const { pending, error, run } = useCrewAction()
  const history = crew.items.filter(t => t.botId === 'environment' && t.envId === envId)
  const busy = pending || history.some(projectTaskActive)
  const send = (text: string, scout: Omit<ScoutInput, 'envId'>, done?: () => void) => run(async () => {
    await crew.dispatch({ botId: 'environment', text, scout: { ...scout, envId } }, undefined, name)
    done?.()
  })
  return { history, busy, error, send }
}
