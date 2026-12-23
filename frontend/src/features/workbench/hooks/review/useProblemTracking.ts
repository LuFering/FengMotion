import type * as React from 'react'
import { useEffect } from 'react'
import { useStageTimeRange } from '@/features/workbench/hooks/stage/useStageTimeRange'
import { useDraftText } from '@/features/workbench/hooks/session/useDraftText'
import { useTimelineManifest } from '@/features/workbench/hooks/modify-target/useTimelineManifest'
import { useVisualSelection } from '@/features/workbench/hooks/stage/useVisualSelection'
import type { WorkbenchProps } from '@/features/workbench/Workbench'
import type { AgentReference } from '@/api/studioApi'

export interface UseProblemTrackingArgs {
  capturedPreview: React.RefObject<{ id: string; image: string } | null>
  pendingPlayback: { version: number; start: number } | null
  pendingReviewLocate: { visualId: string; timeSeconds?: number; span?: { start: number; end: number }; bbox?: { x: number; y: number; w: number; h: number }; noticeText: string } | null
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
  setPendingReviewLocate: React.Dispatch<React.SetStateAction<{ visualId: string; timeSeconds?: number; span?: { start: number; end: number }; bbox?: { x: number; y: number; w: number; h: number }; noticeText: string } | null>>
  setPreviewDuration: React.Dispatch<React.SetStateAction<number>>
  setPreviewLocation: React.Dispatch<React.SetStateAction<{ visualId: string; timeSeconds?: number; bbox?: { x: number; y: number; w: number; h: number } } | null>>
  setPreviewReady: React.Dispatch<React.SetStateAction<boolean>>
  setPreviewTime: React.Dispatch<React.SetStateAction<number>>
  setReferences: React.Dispatch<React.SetStateAction<AgentReference[]>>
  setSequenceMovePending: ReturnType<typeof useTimelineManifest>['setSequenceMovePending']
  viewedPreview: ReturnType<typeof useVisualSelection>['viewedPreview']
}

/**
 * 监看区的预览定位与换版善后：新版本或审阅意见等播放器就绪后再定位时间、选区与高亮框；
 * 切换预览版本时重置时间选区并撤下失效的画面引用。另提供问题条目的展开切换。
 */
export function useProblemTracking({ capturedPreview: capturedPreviewRef, pendingPlayback, pendingReviewLocate, previewMediaRef, previewReady, projectId, range, rangeVisual: rangeVisualRef, references, sessionDraft, setExpandedProblemId, setLoopSpan, setNotice, setPendingPlayback, setPendingReviewLocate, setPreviewDuration, setPreviewLocation, setPreviewReady, setPreviewTime, setReferences, setSequenceMovePending, viewedPreview }: UseProblemTrackingArgs) {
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

  /* 审阅意见定位：等待目标版本的播放器真正就绪后再定位时间、选区与高亮框，彻底杜绝切版竞态与旧播放器赋值 */
  useEffect(() => {
    if (!pendingReviewLocate || !previewReady || viewedPreview?.id !== pendingReviewLocate.visualId) return
    const media = previewMediaRef.current
    if (media instanceof HTMLVideoElement && Number.isFinite(media.duration)) {
      if (typeof pendingReviewLocate.timeSeconds === 'number') {
        const targetTime = Math.min(pendingReviewLocate.timeSeconds, media.duration)
        media.currentTime = targetTime
        setPreviewTime(targetTime)
      }
    } else if (typeof pendingReviewLocate.timeSeconds === 'number') {
      setPreviewTime(pendingReviewLocate.timeSeconds)
    }
    if (pendingReviewLocate.span) {
      range.setSpan(pendingReviewLocate.span)
    }
    if (pendingReviewLocate.bbox) {
      setPreviewLocation({ visualId: pendingReviewLocate.visualId, timeSeconds: pendingReviewLocate.timeSeconds, bbox: pendingReviewLocate.bbox })
    }
    setNotice(pendingReviewLocate.noticeText)
    setPendingReviewLocate(null)
  }, [pendingReviewLocate, previewReady, previewMediaRef, viewedPreview?.id, range, setPreviewTime, setNotice, setPendingReviewLocate, setPreviewLocation])
  useEffect(() => {
    const identity = viewedPreview ? `${projectId}:${viewedPreview.id}` : null
    if (rangeVisualRef.current !== identity) {
      rangeVisualRef.current = identity
      const isTargetPending = pendingReviewLocate && pendingReviewLocate.visualId === viewedPreview?.id
      if (!isTargetPending) {
        range.reset()
        setLoopSpan(false)
        const staleTarget = references.find((ref) => ref.role === 'target' && ref.kind === 'preview' && ref.source.visualId !== viewedPreview?.id)
        if (staleTarget) {
          setReferences((old) => old.filter((ref) => ref.id !== staleTarget.id))
          capturedPreviewRef.current = null
          setPreviewLocation(null)
          sessionDraft.updateDraft({ targetSnapshot: null })
          setNotice('预览版本已变化，之前的画面或时间引用已移除，请重新选择修改目标。')
        }
      }
      setSequenceMovePending(null)
      setPreviewDuration(0)
      setPreviewReady(false)
    }
  }, [projectId, viewedPreview, range, pendingReviewLocate, rangeVisualRef, capturedPreviewRef, references, sessionDraft, setLoopSpan, setReferences, setPreviewLocation, setNotice, setSequenceMovePending, setPreviewDuration, setPreviewReady])
  const toggleProblem = (id: string) => setExpandedProblemId((cur) => (cur === id ? null : id))
  return { toggleProblem }
}
