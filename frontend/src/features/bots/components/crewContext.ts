import { createContext, useContext, useState } from 'react'
import { errorMessage } from '@/shared/lib/errorMessage'
import type { ClipSelection } from '@/features/workbench/services/workbenchTargetEvaluator'
import type { useProjectTasks } from './useProjectTasks'

export type CrewClip = ClipSelection & { span: { start: number; end: number } }

export type Crew = ReturnType<typeof useProjectTasks> & {
  projectId?: string
  openMember?: (id: string, taskId?: string, configure?: boolean, trackId?: string) => void
  openPresets?: () => void
  destination?: import('../model/types').CrewDestination
  located?: () => void
  timeline?: { origin: 'film' | 'live'; sourceHash: string; version: number }
  picked?: CrewClip
  setPicked?: (clip?: CrewClip) => void
  workflowActions?: React.ReactNode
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
