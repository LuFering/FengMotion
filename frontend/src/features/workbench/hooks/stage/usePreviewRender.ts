import { useCallback, useLayoutEffect, useMemo, useState } from 'react'
import { ApiError } from '@/api/errors'
import { newIdempotencyKey, studioHttpApi } from '@/api'
import {
  cancelPreviewRender,
  getPreviewRender,
  previewRenderVideoUrl,
  startPreviewRender,
  type PreviewRenderStatus,
} from '@/api/previewRender'

const DEBOUNCE_MS = 1_700
const POLL_MS = 700

export interface CachedPreviewVideo {
  projectId: string
  sourceHash: string
  url: string
  durationSeconds: number | null
  width: number | null
  height: number | null
  fps: number | null
}

export interface UsePreviewRenderArgs {
  projectId: string
  enabled: boolean
  currentSourceHash: string | null
  draftDirty: boolean | null
  /** 对应当前工作稿的最新正式成片，历史版本不传入。 */
  filmUrl: string | null
  liveMode: boolean
  invalidationBusy: boolean
  refreshWorktree?: () => Promise<unknown>
}

export interface PreviewRenderControl {
  video: CachedPreviewVideo | null
  mediaError: () => void
  rendering: boolean
  progressPercent: number | null
  /** 切换本次工作台会话的后台预览开关，失败时重试。 */
  trigger: () => void
  disabled: boolean
  failed: boolean
}

/** 将后端状态映射为前端缓存视频描述。 */
export function toCachedPreviewVideo(
  status: PreviewRenderStatus,
  urlFor: (path: string) => string,
): CachedPreviewVideo | null {
  if (status.state !== 'ready' || !status.videoPath?.trim() || !status.sourceHash?.trim()) return null
  return {
    projectId: status.projectId,
    sourceHash: status.sourceHash,
    url: urlFor(status.videoPath),
    durationSeconds: status.durationSeconds,
    width: status.width,
    height: status.height,
    fps: status.fps,
  }
}

interface PreviewRun {
  projectId: string
  sourceHash: string
  attempt: number
}

type PreviewResult =
  | { state: 'waiting' }
  | { state: 'rendering'; progressPercent: number | null }
  | { state: 'ready'; video: CachedPreviewVideo }
  | { state: 'failed' }

/** 每轮只有一个等待中的定时器或请求。先查缓存，已在渲染的同稿只跟踪进度。 */
function schedulePreviewRender(
  { projectId, sourceHash }: PreviewRun,
  publish: (result: PreviewResult) => void,
  refreshWorktree: UsePreviewRenderArgs['refreshWorktree'],
) {
  const { http } = studioHttpApi()
  const controller = new AbortController()
  const { signal } = controller
  let requestId: string | null = null

  function cancelOwnedTask() {
    if (!requestId) return
    void cancelPreviewRender(http, projectId, { requestId }).catch(() => {})
    requestId = null
  }

  function yieldToForeground() {
    requestId = null
    publish({ state: 'waiting' })
    // 其他窗口、Bot 或 API 可先于工作台状态流取得写权。立刻重读，忙碌期间由上层停止调度。
    void refreshWorktree?.().catch(() => undefined)
    timer = setTimeout(() => void inspect(true), DEBOUNCE_MS)
  }

  function fail() {
    cancelOwnedTask()
    publish({ state: 'failed' })
  }

  const matches = (status: PreviewRenderStatus) => status.projectId === projectId && status.sourceHash === sourceHash

  async function inspect(first: boolean) {
    if (signal.aborted) return
    try {
      let status = await getPreviewRender(http, projectId, signal)
      if (signal.aborted) return
      if (!matches(status)) return fail()

      if (first && (status.state === 'idle' || status.state === 'cancelled' || status.state === 'failed')) {
        // POST 尚未返回时也能按 requestId 撤销，服务端可识别先到的 DELETE。
        requestId = newIdempotencyKey()
        status = await startPreviewRender(http, projectId, { sourceHash, requestId, signal })
        if (signal.aborted) return
        if (!matches(status)) return fail()
      }

      if (status.state === 'rendering') {
        publish({ state: 'rendering', progressPercent: status.progressPercent ?? null })
        timer = setTimeout(() => void inspect(false), POLL_MS)
        return
      }
      if (status.state === 'cancelled' && (!first || requestId)) return yieldToForeground()
      requestId = null
      const video = toCachedPreviewVideo(status, path => previewRenderVideoUrl(http, path))
      publish(video ? { state: 'ready', video } : { state: 'failed' })
    } catch (error) {
      if (signal.aborted) return
      if (error instanceof ApiError && (error.details?.rawCode ?? error.code) === 'project_busy') {
        return yieldToForeground()
      }
      fail()
    }
  }

  let timer = setTimeout(() => void inspect(true), DEBOUNCE_MS)
  return () => {
    clearTimeout(timer)
    controller.abort()
    cancelOwnedTask()
  }
}

/** 只准备当前工作稿的播放源，播放和暂停由监视器决定。 */
export function usePreviewRender({
  projectId,
  enabled,
  currentSourceHash,
  draftDirty,
  filmUrl,
  liveMode,
  invalidationBusy,
  refreshWorktree,
}: UsePreviewRenderArgs): PreviewRenderControl {
  const [disabled, setDisabled] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [snapshot, setSnapshot] = useState<{ run: PreviewRun; result: PreviewResult } | null>(null)

  const eligible = enabled && liveMode && !invalidationBusy && !disabled && projectId.trim()
  const sourceHash = eligible && currentSourceHash?.trim() && currentSourceHash !== 'files=0;sha256=empty'
    ? currentSourceHash : null
  const cleanFilmUrl = draftDirty === false && filmUrl?.trim() ? filmUrl : null
  const film = useMemo<CachedPreviewVideo | null>(() => sourceHash && cleanFilmUrl ? {
    projectId, sourceHash, url: cleanFilmUrl,
    durationSeconds: null, width: null, height: null, fps: null,
  } : null, [projectId, sourceHash, cleanFilmUrl])

  // 每次恢复、重试或切回同一份源码都产生独立调度，渲染当帧就隔离上一轮快照。
  const run = useMemo(() => sourceHash && !film ? { projectId, sourceHash, attempt } : null,
    [projectId, sourceHash, film, attempt])
  useLayoutEffect(() => {
    if (!run) return
    const cancel = schedulePreviewRender(run, result => setSnapshot({ run, result }), refreshWorktree)
    const resume = (event: PageTransitionEvent) => {
      if (event.persisted) setAttempt(n => n + 1)
    }
    window.addEventListener('pagehide', cancel)
    window.addEventListener('pageshow', resume)
    return () => {
      window.removeEventListener('pagehide', cancel)
      window.removeEventListener('pageshow', resume)
      cancel()
    }
  }, [run, refreshWorktree])

  const result = snapshot?.run === run ? snapshot.result : null
  const [broken, setBroken] = useState<CachedPreviewVideo | null>(null)
  const video = result?.state === 'ready' ? result.video : film
  const failed = result?.state === 'failed' || (!!video && broken === video)
  const trigger = useCallback(() => {
    if (failed) {
      setBroken(null)
      setAttempt(n => n + 1)
    } else setDisabled(value => !value)
  }, [failed])

  return {
    video: failed ? null : video,
    mediaError: () => setBroken(video),
    rendering: result?.state === 'rendering',
    progressPercent: result?.state === 'rendering' ? result.progressPercent : null,
    trigger,
    disabled,
    failed,
  }
}
