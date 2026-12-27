import { useCallback, useEffect, useRef, useState } from 'react'
import { studioHttpApi } from '@/api'
import {
  cancelPreviewRender,
  getPreviewRender,
  previewRenderVideoUrl,
  startPreviewRender,
  type PreviewRenderStatus,
} from '@/api/previewRender'
import { errorMessage } from '@/shared/lib/errorMessage'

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
  /** 当前工作台是否具备快速预渲染入口（工程源码就绪、非对比/非编辑/非历史版本） */
  enabled: boolean
  /** 当前实时工作稿指纹（用于缓存失效判定） */
  currentSourceHash: string | null
  /** 当前工作稿相对最新正式成片是否有未出片改动 */
  draftDirty: boolean | null
  /** 当前是否已有最新正式成片视频 */
  hasRenderedFilm: boolean
  /** 当前是否处于实时预览模式 */
  liveMode: boolean
  /** 无需重渲时直接切到最新正式成片并从 0 播放 */
  onSwitchToFilmAndPlay: () => void
  /** 启动预渲染/播放前暂停实时预览，避免叠音 */
  onPauseLive: () => void
  /** 提示用户状态或失败原因 */
  onNotice: (message: string) => void
  /** 正在创作/改稿/正式出片时自动退出过期预渲染态 */
  invalidationBusy: boolean
}

export interface PreviewRenderControl {
  /** 是否正在预览区播放预渲染缓存 MP4 */
  active: boolean
  /** 是否正在后台快速预渲染 */
  rendering: boolean
  /** 预渲染百分比进度（0-100） */
  progressPercent: number | null
  /** 当前命中的预渲染视频元数据 */
  video: CachedPreviewVideo | null
  /** 点击播控栏「渲染播放」按钮：启动 / 取消 / 返回实时 / 秒切正式成片 */
  trigger: () => void
  /** 退出预渲染播放态，切回实时预览 */
  exit: () => void
  /** 一次性消费自动播放标记（供监视器在 <video> 就绪时从 0 起播） */
  consumeAutoplay: () => boolean
}

/** 判定预渲染缓存态是否因项目切换、功能禁用、忙状态或源码变化而失效。 */
export function shouldInvalidatePreviewRender(args: {
  active: boolean
  video: Pick<CachedPreviewVideo, 'projectId' | 'sourceHash'> | null
  projectId: string
  enabled: boolean
  invalidationBusy: boolean
  currentSourceHash: string | null
}): boolean {
  const { active, video, projectId, enabled, invalidationBusy, currentSourceHash } = args
  if (!active || !video) return false
  if (!enabled || invalidationBusy || video.projectId !== projectId) return true
  if (currentSourceHash && currentSourceHash !== video.sourceHash) return true
  return false
}

/** 将后端状态映射为前端缓存视频描述。 */
export function toCachedPreviewVideo(
  status: PreviewRenderStatus,
  urlFor: (path: string) => string,
): CachedPreviewVideo | null {
  if (status.state !== 'ready' || !status.videoPath || !status.sourceHash) return null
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

interface PreviewRenderSnapshot {
  projectId: string
  active: boolean
  rendering: boolean
  progressPercent: number | null
  video: CachedPreviewVideo | null
}

const EMPTY_STATE = (projectId: string): PreviewRenderSnapshot => ({
  projectId,
  active: false,
  rendering: false,
  progressPercent: null,
  video: null,
})

/**
 * 工作台视频预览区「渲染后播放」控制器：
 * - 优先复用同 sourceHash 的预渲染缓存 MP4，无改动且已有成片时秒切正式成片；
 * - 渲染中支持进度轮询与点击取消；
 * - 完成后自动切入原生 `<video>` 从 0 播放，并在源码变化/开始修改时自动失效回到实时编辑。
 */
export function usePreviewRender({
  projectId,
  enabled,
  currentSourceHash,
  draftDirty,
  hasRenderedFilm,
  liveMode,
  onSwitchToFilmAndPlay,
  onPauseLive,
  onNotice,
  invalidationBusy,
}: UsePreviewRenderArgs): PreviewRenderControl {
  const [snapshot, setSnapshot] = useState<PreviewRenderSnapshot>(() => EMPTY_STATE(projectId))

  const autoplayRef = useRef(false)
  const pollTimerRef = useRef<number | null>(null)
  const pollAbortRef = useRef<AbortController | null>(null)
  const reqSeqRef = useRef(0)
  const projectIdRef = useRef(projectId)

  useEffect(() => {
    projectIdRef.current = projectId
  }, [projectId])

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current)
      pollTimerRef.current = null
    }
    if (pollAbortRef.current) {
      pollAbortRef.current.abort()
      pollAbortRef.current = null
    }
  }, [])

  // 切换项目或卸载时清理轮询与自动播放标记（展示态由 projectId 派生隔离，无需 effect 内同步 setState）
  useEffect(() => {
    reqSeqRef.current += 1
    autoplayRef.current = false
    stopPolling()
    return () => {
      stopPolling()
    }
  }, [projectId, stopPolling])

  const matchesProject = snapshot.projectId === projectId
  const video = matchesProject ? snapshot.video : null
  const rawActive = matchesProject && snapshot.active
  const rendering = matchesProject && snapshot.rendering && enabled && !invalidationBusy
  const progressPercent = rendering ? snapshot.progressPercent : null
  const invalidated = shouldInvalidatePreviewRender({
    active: rawActive,
    video,
    projectId,
    enabled,
    invalidationBusy,
    currentSourceHash,
  })
  const active = rawActive && !invalidated
  // 一旦失效就丢弃快照。忙态结束、撤销源码或切回项目都不能自动重开旧视频。
  if (!matchesProject || invalidated) setSnapshot(EMPTY_STATE(projectId))

  useEffect(() => {
    if (invalidated) {
      autoplayRef.current = false
    }
  }, [invalidated])

  const enterReady = useCallback((status: PreviewRenderStatus, ticket: number) => {
    if (ticket !== reqSeqRef.current || status.projectId !== projectIdRef.current) return false
    const http = studioHttpApi().http
    const next = toCachedPreviewVideo(status, (p) => previewRenderVideoUrl(http, p))
    if (!next) return false
    stopPolling()
    autoplayRef.current = true
    onPauseLive()
    setSnapshot({
      projectId: status.projectId,
      active: true,
      rendering: false,
      progressPercent: 100,
      video: next,
    })
    return true
  }, [onPauseLive, stopPolling])

  const schedulePoll = useCallback((ticket: number, targetProjectId: string) => {
    const step = () => {
      if (ticket !== reqSeqRef.current || targetProjectId !== projectIdRef.current) return
      const controller = new AbortController()
      pollAbortRef.current = controller
      void getPreviewRender(studioHttpApi().http, targetProjectId, controller.signal)
        .then((status) => {
          if (ticket !== reqSeqRef.current || targetProjectId !== projectIdRef.current) return
          if (status.state === 'ready') {
            if (!enterReady(status, ticket)) {
              setSnapshot((prev) => ({
                ...(prev.projectId === targetProjectId ? prev : EMPTY_STATE(targetProjectId)),
                rendering: false,
                progressPercent: null,
              }))
              onNotice('预渲染已完成，但未能读取缓存视频地址。')
            }
            return
          }
          if (status.state === 'rendering') {
            setSnapshot((prev) => ({
              ...(prev.projectId === targetProjectId ? prev : EMPTY_STATE(targetProjectId)),
              rendering: true,
              progressPercent: status.progressPercent ?? 0,
            }))
            pollTimerRef.current = window.setTimeout(step, POLL_MS)
            return
          }
          stopPolling()
          setSnapshot((prev) => ({
            ...(prev.projectId === targetProjectId ? prev : EMPTY_STATE(targetProjectId)),
            rendering: false,
            progressPercent: null,
          }))
          if (status.state === 'cancelled') {
            onNotice('已取消预渲染')
          } else if (status.state === 'failed') {
            onNotice(`预渲染失败：${status.error || '请检查工作稿源码后重试'}`)
          }
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted || ticket !== reqSeqRef.current || targetProjectId !== projectIdRef.current) return
          stopPolling()
          setSnapshot((prev) => ({
            ...(prev.projectId === targetProjectId ? prev : EMPTY_STATE(targetProjectId)),
            rendering: false,
            progressPercent: null,
          }))
          onNotice(`无法查询预渲染状态：${errorMessage(error, '请检查本地服务')}`)
        })
    }
    pollTimerRef.current = window.setTimeout(step, POLL_MS)
  }, [enterReady, onNotice, stopPolling])

  const exit = useCallback(() => {
    autoplayRef.current = false
    setSnapshot((prev) => ({ ...prev, active: false }))
  }, [])

  const trigger = useCallback(() => {
    if (!enabled) return
    // 1. 渲染中：再次点击取消预渲染
    if (rendering) {
      const targetProjectId = projectIdRef.current
      const ticket = ++reqSeqRef.current
      stopPolling()
      setSnapshot((prev) => ({
        ...(prev.projectId === targetProjectId ? prev : EMPTY_STATE(targetProjectId)),
        rendering: false,
        progressPercent: null,
      }))
      void cancelPreviewRender(studioHttpApi().http, targetProjectId)
        .then(() => {
          if (ticket === reqSeqRef.current) onNotice('已取消预渲染')
        })
        .catch(() => {
          // 后端可能已结束，忽略重复取消错误
        })
      return
    }
    // 2. 已在播放预渲染：点击返回实时
    if (active) {
      exit()
      return
    }
    // 3. 实时模式下工作稿无改动且已有正式成片：直接秒切正式成片从 0 播放
    if (liveMode && draftDirty === false && hasRenderedFilm) {
      onPauseLive()
      onSwitchToFilmAndPlay()
      return
    }
    // 4. 启动快速预渲染（同 sourceHash 命中缓存会立即返回 ready）
    const targetProjectId = projectIdRef.current
    const ticket = ++reqSeqRef.current
    stopPolling()
    onPauseLive()
    setSnapshot({
      projectId: targetProjectId,
      active: false,
      rendering: true,
      progressPercent: 0,
      video: video,
    })
    void startPreviewRender(studioHttpApi().http, targetProjectId)
      .then((status) => {
        if (ticket !== reqSeqRef.current || targetProjectId !== projectIdRef.current) return
        if (status.state === 'ready') {
          if (!enterReady(status, ticket)) {
            setSnapshot((prev) => ({
              ...(prev.projectId === targetProjectId ? prev : EMPTY_STATE(targetProjectId)),
              rendering: false,
              progressPercent: null,
            }))
            onNotice('预渲染缓存不可用，请重试。')
          }
          return
        }
        if (status.state === 'rendering') {
          setSnapshot((prev) => ({
            ...(prev.projectId === targetProjectId ? prev : EMPTY_STATE(targetProjectId)),
            rendering: true,
            progressPercent: status.progressPercent ?? 0,
          }))
          schedulePoll(ticket, targetProjectId)
          return
        }
        setSnapshot((prev) => ({
          ...(prev.projectId === targetProjectId ? prev : EMPTY_STATE(targetProjectId)),
          rendering: false,
          progressPercent: null,
        }))
        if (status.state === 'failed') {
          onNotice(`预渲染失败：${status.error || '请检查工作稿源码后重试'}`)
        }
      })
      .catch((error: unknown) => {
        if (ticket !== reqSeqRef.current || targetProjectId !== projectIdRef.current) return
        setSnapshot((prev) => ({
          ...(prev.projectId === targetProjectId ? prev : EMPTY_STATE(targetProjectId)),
          rendering: false,
          progressPercent: null,
        }))
        onNotice(`无法启动预渲染：${errorMessage(error, '请检查本地服务与工程配置')}`)
      })
  }, [active, draftDirty, enabled, enterReady, exit, hasRenderedFilm, liveMode, onNotice, onPauseLive, onSwitchToFilmAndPlay, rendering, schedulePoll, stopPolling, video])

  const consumeAutoplay = useCallback(() => {
    if (!autoplayRef.current) return false
    autoplayRef.current = false
    return true
  }, [])

  return { active, rendering, progressPercent, video, trigger, exit, consumeAutoplay }
}
