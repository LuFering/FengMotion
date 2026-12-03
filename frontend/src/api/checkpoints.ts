import type { HttpClient } from './http'

export interface CheckpointFileChange {
  path: string
  status: 'added' | 'modified' | 'deleted'
  addedLines: number
  deletedLines: number
}

export interface CheckpointRecord {
  id: string
  sessionId: string | null
  requestId: string | null
  prompt: string
  createdAt: string
  beforeSnapshot: string
  beforeHash: string
  afterHash: string
  files: CheckpointFileChange[]
}

export interface CheckpointFileDiff {
  path: string
  status: 'added' | 'modified' | 'deleted'
  addedLines: number
  deletedLines: number
  binary: boolean
  patch: string
}

export interface CheckpointDiffResponse {
  checkpointId: string
  prompt: string
  createdAt: string
  files: CheckpointFileDiff[]
}

export interface CheckpointRevertResponse {
  checkpointId: string
  restoredHash: string
  restoredAt: string
  safetyCheckpointId: string | null
}

export interface CheckpointsResource {
  list(projectId: string, options?: { signal?: AbortSignal }): Promise<{ projectId: string; items: CheckpointRecord[] }>
  diff(projectId: string, checkpointId: string, options?: { signal?: AbortSignal }): Promise<CheckpointDiffResponse>
  revert(projectId: string, checkpointId: string): Promise<CheckpointRevertResponse>
}

export function createCheckpointsResource(http: HttpClient): CheckpointsResource {
  return {
    list(projectId, options = {}) {
      return http.get(`/projects/${encodeURIComponent(projectId)}/checkpoints`, { signal: options.signal })
    },
    diff(projectId, checkpointId, options = {}) {
      return http.get(
        `/projects/${encodeURIComponent(projectId)}/checkpoints/${encodeURIComponent(checkpointId)}/diff`,
        { signal: options.signal },
      )
    },
    revert(projectId, checkpointId) {
      return http.post(
        `/projects/${encodeURIComponent(projectId)}/checkpoints/${encodeURIComponent(checkpointId)}/revert`,
        {},
      )
    },
  }
}
