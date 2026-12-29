import { useEffect, useState } from 'react'
import { studioHttpApi } from '@/api'
import type { ProjectArtifact } from '@/api/artifacts'

export function useProjectFiles(projectId: string) {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<{ items: ProjectArtifact[]; error?: boolean } | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    void studioHttpApi().artifacts.list(projectId, { signal }).then(({ items }) => {
      if (!signal.aborted) setResult({ items })
    }).catch(() => {
      if (!signal.aborted) setResult({ items: [], error: true })
    })
    return () => controller.abort()
  }, [projectId, attempt])
  return { result, refresh: () => { setResult(null); setAttempt(n => n + 1) } }
}
