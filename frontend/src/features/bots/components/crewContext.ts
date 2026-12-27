import { createContext, useContext, useState } from 'react'
import { errorMessage } from '@/shared/lib/errorMessage'
import type { useProjectTasks } from './useProjectTasks'

export type Crew = ReturnType<typeof useProjectTasks> & {
  preflight?: boolean
  setPreflight?: (enabled: boolean) => void
  seek?: (seconds: number) => void
  append?: (text: string) => void
}
export const CrewContext = createContext<Crew | null>(null)
export const useCrew = () => useContext(CrewContext)

export function useCrewAction() {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const run = async (action: () => Promise<unknown>) => {
    if (pending) return
    setPending(true)
    setError('')
    try { await action() }
    catch (reason) { setError(errorMessage(reason, '委托未完成，请重新核对')) }
    finally { setPending(false) }
  }
  return { pending, run, error }
}
