import { jobUpdates } from './jobUpdates'

export interface IslandSignal {
  id: string
  source: 'proxy' | 'skill' | 'workflow' | 'health' | 'media' | 'system'
  projectId?: string | null
  workflowId?: string
  requestId?: string
  monitorRetry?: boolean
  stage: string
  status: 'running' | 'done' | 'waiting' | 'failed' | 'cancelled'
  progress?: number
  executing?: boolean
  startedAt?: number
  thumb?: string
  destination?: 'methods' | 'assets' | 'reference' | 'production' | 'update'
}
const signals = jobUpdates<IslandSignal>()
export const publishSignal = signals.publish
export const observeSignals = signals.subscribe
