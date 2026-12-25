import type * as React from 'react'
import { useEffect, useLayoutEffect } from 'react'
import { useStageTimeRange } from '@/features/workbench/hooks/stage/useStageTimeRange'
import { useDraftText } from '@/features/workbench/hooks/session/useDraftText'
import { useTimelineManifest } from '@/features/workbench/hooks/modify-target/useTimelineManifest'
import { useVisualSelection } from '@/features/workbench/hooks/stage/useVisualSelection'
import type { WorkbenchProps } from '@/features/workbench/Workbench'
import type { AgentReference } from '@/api/studioApi'
import { isTransientPreviewTarget } from '../../model/draftReferences'

export interface UseProblemTrackingArgs {
  capturedPreview: React.RefObject<{ id: string; image: string } | null>
  pendingPlayback: { version: number; start: number } | null
  previewMediaRef: React.RefObject<HTMLVideoElement | HTMLImageElement | null>
  previewReady: boolean
  projectId: WorkbenchProps['projectId']
  range: ReturnType<typeof useStageTimeRange>
  rangeVisual: React.RefObject<string | null>
  references: AgentReference[]
  sessionDraft: ReturnType<typeof useDraftText>['sessionDraft']
  setExpandedProblemId: React.Dispatch<React.SetStateAction<string | null>>
  setLoopSpan: React.Dispatch<React.SetStateAction<boolean>>
  setNotice: React.Dispatch<React.SetStateAction<string>>
  setPendingPlayback: React.Dispatch<React.SetStateAction<{ version: number; start: number } | null>>
  setPreviewDuration: React.Dispatch<React.SetStateAction<number>>
  setPreviewLocation: React.Dispatch<React.SetStateAction<{ visualId: string; timeSeconds?: number; bbox?: { x: number; y: number; w: number; h: number } } | null>>
  setPreviewReady: React.Dispatch<React.SetStateAction<boolean>>
  setPreviewTime: React.Dispatch<React.SetStateAction<number>>
  setReferences: React.Dispatch<React.SetStateAction<AgentReference[]>>
  setSequenceMovePending: ReturnType<typeof useTimelineManifest>['setSequenceMovePending']
  viewedPreview: ReturnType<typeof useVisualSelection>['viewedPreview']
}

/**
 * 监看区的预览定位与换版善后：新版本等播放器就绪后再定位到原修改位置；
 * 切换预览版本时重置时间选区并撤下失效的画面引用。另提供问题条目的展开切换。
 */
export function useProblemTracking({ capturedPreview: capturedPreviewRef, pendingPlayback, previewMediaRef, previewReady, projectId, range, rangeVisual: rangeVisualRef, references, sessionDraft, setExpandedProblemId, setLoopSpan, setNotice, setPendingPlayback, setPreviewDuration, setPreviewLocation, setPreviewReady, setPreviewTime, setReferences, setSequenceMovePending, viewedPreview }: UseProblemTrackingArgs) {
  /* 新版本可能在播放器已经 ready 后才进入视图；不依赖 onReady 事件的触发顺序。 */
  useEffect(() => {
    if (!pendingPlayback || !previewReady || viewedPreview?.origin !== 'scene' || viewedPreview.revision !== pendingPlayback.version) return
    const media = previewMediaRef.current
    if (!(media instanceof HTMLVideoElement) || !Number.isFinite(media.duration)) return
    media.currentTime = Math.min(pendingPlayback.start, media.duration)
    setPreviewTime(media.currentTime)
    setPendingPlayback(null)
    setNotice('已定位到新版本的原修改位置，可播放并对比检查。')
  }, [pendingPlayback, previewReady, previewMediaRef, viewedPreview?.origin, viewedPreview?.revision, setPreviewTime, setPendingPlayback, setNotice])

  // 在浏览器派发新视频的 loadedmetadata 前重置。缓存命中时异步 effect 会把刚读到的时长清零。
  useLayoutEffect(() => {
    const identity = viewedPreview ? `${projectId}:${viewedPreview.id}` : null
    if (rangeVisualRef.current !== identity) {
      rangeVisualRef.current = identity
      range.reset()
      setLoopSpan(false)
      // 工作稿的实时批注不能用成片 ID 判定过期。
      const staleTarget = references.find(ref => ref.kind === 'preview' && ref.source.visualId !== viewedPreview?.id
        && isTransientPreviewTarget(ref, sessionDraft.draft.targetSnapshot))
      if (staleTarget) {
        setReferences((old) => old.filter((ref) => ref.id !== staleTarget.id))
        capturedPreviewRef.current = null
        setPreviewLocation(null)
        sessionDraft.updateDraft({ targetSnapshot: null })
        setNotice('预览版本已变化，之前的画面或时间引用已移除，请重新选择修改目标。')
      }
      setSequenceMovePending(null)
      setPreviewDuration(0)
      setPreviewReady(false)
    }
  }, [projectId, viewedPreview, range, rangeVisualRef, capturedPreviewRef, references, sessionDraft, setLoopSpan, setReferences, setPreviewLocation, setNotice, setSequenceMovePending, setPreviewDuration, setPreviewReady])
  const toggleProblem = (id: string) => setExpandedProblemId((cur) => (cur === id ? null : id))
  return { toggleProblem }
}
