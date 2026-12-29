import { useEffect, useState } from 'react'
import { errorMessage } from '@/shared/lib/errorMessage'
import { studioHttpApi } from '@/api'
import type { CheckpointRecord } from '@/api/checkpoints'

// 一个线程只读一次项目检查点，轮次归属由调用方按 requestId 与 sessionId 核对。
export function useCheckpoints(projectId: string | null, refreshSignal: number) {
  const [data, setData] = useState<{ projectId: string; items: CheckpointRecord[]; error?: string }>()
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    if (!projectId) return
    const controller = new AbortController()
    void studioHttpApi().checkpoints.list(projectId, { signal: controller.signal }).then((res) => {
      if (controller.signal.aborted) return
      if (res.projectId !== projectId || !Array.isArray(res.items)) throw new Error('未收到当前项目的检查点。')
      setData({ projectId, items: res.items })
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) setData(previous => ({
        projectId, items: previous?.projectId === projectId ? previous.items : [],
        error: errorMessage(reason, '工程改动暂时无法更新。'),
      }))
    })
    return () => controller.abort()
  }, [projectId, refreshSignal, retry])
  return { data: data?.projectId === projectId ? data : undefined, refresh: () => setRetry(n => n + 1) }
}
