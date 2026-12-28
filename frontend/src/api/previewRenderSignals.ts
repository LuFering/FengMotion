import { publishSignal } from '@/shared/lib/islandSignals'
import type { RequestOptions } from './types'

/** 兼容支持工作稿代理的客户端，只观察已有请求。首次查询命中缓存不算刚完成的任务。 */
type PreviewStatus = {
  projectId?: string
  sourceHash?: string
  state?: string
  videoPath?: string
  progressPercent?: number
}

type Run = {
  task: { id: string; projectId: string; startedAt: number }
  hash: string
  signal?: AbortSignal
  stop: () => void
}

const active = new Map<string, Run>()

function settle(run: Run, status: 'cancelled' | 'failed' | 'done', stage: string) {
  const key = run.task.projectId
  if (active.get(key) !== run) return
  active.delete(key)
  run.signal?.removeEventListener('abort', run.stop)
  publishSignal({ ...run.task, source: 'proxy', status, stage, progress: status === 'done' ? 1 : undefined })
}

export function observePreviewRender(path: string, options: RequestOptions, data: unknown) {
  const value = data as PreviewStatus | null
  const projectId = value?.projectId
  const signal = options.signal
  if (signal?.aborted || !projectId || typeof projectId !== 'string'
      || path !== `/projects/${encodeURIComponent(projectId)}/preview-render`) return
  let run = active.get(projectId)
  if (run && run.signal === signal && (value.state === 'idle' || value.state === 'cancelled')) {
    run.stop()
    return
  }
  const hash = value.sourceHash
  if (typeof hash !== 'string' || !hash.trim() || (options.query?.sourceHash && options.query.sourceHash !== hash)) return
  if (value.state === 'rendering') {
    if (run && run.hash !== hash) {
      run.stop()
      run = undefined
    }
    if (!run) {
      const task = { id: `preview-render:${projectId}:${hash}`, projectId, startedAt: Date.now() }
      const current: Run = { task, hash, signal, stop: () => settle(current, 'cancelled', '已停止跟踪预渲染') }
      signal?.addEventListener('abort', current.stop, { once: true })
      active.set(projectId, current)
      run = current
    }
    const percent = value.progressPercent
    const progress = typeof percent === 'number' && Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) / 100 : undefined
    publishSignal({ ...run.task, source: 'proxy', status: 'running', stage: '正在预渲染流畅代理', progress })
  } else if (run?.hash === hash) {
    if (value.state === 'ready' && typeof value.videoPath === 'string' && value.videoPath.trim()) settle(run, 'done', '流畅代理已就绪')
    else if (value.state === 'cancelled' || value.state === 'idle') run.stop()
    else settle(run, 'failed', '流畅代理暂时不可用')
  }
}

export function previewReadFailed(path: string, signal?: AbortSignal) {
  for (const [projectId, run] of active) {
    if (path === `/projects/${encodeURIComponent(projectId)}/preview-render` && run.signal === signal) {
      settle(run, 'failed', '未能读取预渲染状态')
    }
  }
}
