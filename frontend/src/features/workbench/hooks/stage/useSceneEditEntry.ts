import type * as React from 'react'
import { scenePreviewOffset } from '@/features/workbench/model/workbenchSession'
import { resolveDirectEditTarget, documentContentFingerprint, evaluateDirectEditCapability } from '@/features/workbench/services/workbenchCapabilityEvaluator'
import { readDocuments } from '@/features/scene-editor/services/sceneEditorService'
import { readEditorRenders } from '@/features/scene-editor/services/sceneRender'
import { useRef } from 'react'
import { useTimelineManifest } from '@/features/workbench/hooks/modify-target/useTimelineManifest'
import { useVisualSelection } from '@/features/workbench/hooks/stage/useVisualSelection'
import type { WorkbenchProps } from '@/features/workbench/Workbench'
import type { StageVisual } from '@/features/workbench/model/stageVisual'
import type { SideTab } from '@/features/workbench/model/workbenchConsole'
import type { ContentOutline, ContentRow } from '@/features/workbench/model/contentOutline'

export interface UseSceneEditEntryArgs {
  directEditCapability: ReturnType<typeof useTimelineManifest>['directEditCapability']
  isHistoricalVersion: ReturnType<typeof useTimelineManifest>['isHistoricalVersion']
  previewMediaRef: React.RefObject<HTMLVideoElement | HTMLImageElement | null>
  projectId: WorkbenchProps['projectId']
  resumeFrameRef: React.RefObject<number>
  sceneFilmMeta: ReturnType<typeof useVisualSelection>['sceneFilmMeta']
  setComparison: React.Dispatch<React.SetStateAction<[StageVisual, StageVisual] | null>>
  setDocumentsTick: React.Dispatch<React.SetStateAction<number>>
  setEditMode: React.Dispatch<React.SetStateAction<boolean>>
  setEditorDocumentId: React.Dispatch<React.SetStateAction<string | null>>
  setEditorNotice: React.Dispatch<React.SetStateAction<string>>
  setNotice: React.Dispatch<React.SetStateAction<string>>
  setPanelOpen: React.Dispatch<React.SetStateAction<boolean>>
  onSeekScene?: (seconds: number) => void
  setRegionMode: React.Dispatch<React.SetStateAction<boolean>>
  setRegionRect: React.Dispatch<React.SetStateAction<{ x: number; y: number; w: number; h: number } | null>>
  setSelectedId: React.Dispatch<React.SetStateAction<string>>
  setSideTab: React.Dispatch<React.SetStateAction<SideTab>>
  totalFrames: ReturnType<typeof useVisualSelection>['totalFrames']
  viewedPreview: ReturnType<typeof useVisualSelection>['viewedPreview']
  /** 真实内容大纲；不传时无法定位内容单元，明确提示不可用 */
  outline?: ContentOutline
  /** 当前播放帧率（优先于场景版本 film 帧率，用于把真实秒数换算成帧号） */
  timelineFps?: number | null
}

export interface SceneLocateResolution {
  /** 匹配到的真实内容行；没有真实结构时为 null */
  row: ContentRow | null
  /** 可定位的帧号；缺时间或真实帧率时为 null（明确不定位） */
  frame: number | null
}

/**
 * 用真实内容大纲解析场景定位目标。没有真实场景结构、缺少时间或真实帧率时只返回已匹配的行，
 * 不拿演示镜头表或固定 30fps 猜位置。
 */
export function resolveSceneLocate({ outline, sceneId, fps, totalFrames }: {
  outline?: ContentOutline
  sceneId: string
  fps?: number | null
  totalFrames?: number | null
}): SceneLocateResolution {
  const row = outline?.rows.find((item) =>
    item.id === sceneId || item.ref.id === sceneId || item.ref.sceneId === sceneId) ?? null
  if (!row) return { row: null, frame: null }
  if (!row.span) return { row, frame: null }
  const validFps = typeof fps === 'number' && Number.isFinite(fps) && fps > 0 ? fps : null
  if (validFps === null) return { row, frame: null }
  const startFrames = row.span.from * validFps
  const durationFrames = row.span.duration * validFps
  if (!Number.isFinite(startFrames) || !Number.isFinite(durationFrames) || startFrames < 0 || durationFrames < 0) {
    return { row, frame: null }
  }
  const target = Math.round(startFrames) + scenePreviewOffset(durationFrames, validFps)
  const limit = typeof totalFrames === 'number' && Number.isFinite(totalFrames) && totalFrames > 0
    ? Math.round(totalFrames) : null
  return { row, frame: limit === null ? target : Math.max(0, Math.min(limit - 1, target)) }
}

/**
 * 场景选择与直接编辑的进出：选中场景时跳到有画面的代表帧，进入编辑前重新核对画面对应的场景文档，
 * 退出后让文档与画面的一致性重新判定。另管项目切换菜单的点外与 Esc 收起。
 */
export function useSceneEditEntry({ directEditCapability, isHistoricalVersion, previewMediaRef, projectId, resumeFrameRef, sceneFilmMeta, setComparison, setDocumentsTick, setEditMode, setEditorDocumentId, setEditorNotice, setNotice, setPanelOpen, onSeekScene, setRegionMode, setRegionRect, setSelectedId, setSideTab, totalFrames, viewedPreview, outline, timelineFps }: UseSceneEditEntryArgs) {
  /* 进入编辑前控制台是否打开：编辑态需要控制台承载编辑页签，返回时按它还原。
     否则窄窗（控制台是浮在画面上的抽屉，默认收起）从编辑器回来后抽屉会一直盖住画面。 */
  const panelBeforeEdit = useRef<boolean | null>(null)
  const selectScene = (id: string) => {
    const located = resolveSceneLocate({
      outline,
      sceneId: id,
      fps: timelineFps ?? sceneFilmMeta?.fps,
      totalFrames,
    })
    if (!located.row) {
      setNotice('暂无可定位的真实场景数据，无法定位到该场景。')
      return
    }
    setSelectedId(located.row.ref.sceneId)
    setEditMode(false)
    if (located.frame === null) {
      setNotice(`已选中「${located.row.name}」，但该场景缺少真实帧率或时间数据，未移动画面定位。`)
      return
    }
    resumeFrameRef.current = located.frame
    const fps = timelineFps ?? sceneFilmMeta?.fps
    if (fps) onSeekScene?.(located.frame / fps)
  }
  const openEdit = () => {
    if (!directEditCapability.allowed) {
      setNotice(directEditCapability.reason || '当前版本不支持直接编辑')
      return
    }
    /* 打开前重新读一遍文档与渲染快照再核对：缓存只是「上次算过」，
       而用户在编辑器里改过并保存后，画面与文档可能已经不一致了。
       这里以存储里的当前内容为准，绝不把旧的 versionConfirmed 直接带到打开动作上。 */
    const freshTarget = resolveDirectEditTarget({
      preview: viewedPreview
        ? { origin: viewedPreview.origin, artifactId: viewedPreview.artifactId, runId: viewedPreview.runId }
        : null,
      previewSourceHash: sceneFilmMeta?.sourceHash ?? null,
      docs: readDocuments(projectId).map((doc) => ({
        id: doc.id,
        sourceId: doc.source?.id,
        sourceHash: doc.source?.sourceHash,
        contentFingerprint: documentContentFingerprint(doc),
      })),
      renders: readEditorRenders(projectId).map((item) => ({
        id: item.id,
        sceneId: item.sceneId,
        documentId: item.document?.id,
        snapshotFingerprint: item.document ? documentContentFingerprint(item.document) : undefined,
      })),
    })
    /* 打开的就是重新核对过的那份文档：判定与打开用同一个来源，
       不会再出现「判定用 A、打开用 B」。 */
    if (!freshTarget.docId) {
      setNotice(freshTarget.reason || '未确认到与该画面一致的场景文档')
      return
    }
    const freshCapability = evaluateDirectEditCapability({
      projectId,
      isHistorical: isHistoricalVersion,
      hasPreview: Boolean(viewedPreview),
      target: freshTarget,
    })
    setEditorDocumentId(freshTarget.docId)
    /* 提醒交给编辑器显示：进入编辑后监看区被替换，写在那里的提示用户看不到。 */
    setEditorNotice(freshCapability.note ?? '')
    setComparison(null)
    if (previewMediaRef.current instanceof HTMLVideoElement) previewMediaRef.current.pause()
    setRegionMode(false)
    setRegionRect(null)
    setPanelOpen((prev) => { if (panelBeforeEdit.current === null) panelBeforeEdit.current = prev; return true })
    setEditMode(true)
    setSideTab('edit')
  }
  const closeEdit = () => {
    if (panelBeforeEdit.current !== null) {
      const restore = panelBeforeEdit.current
      panelBeforeEdit.current = null
      setPanelOpen(restore)
    }
    setEditMode(false)
    setSideTab('chat')
    /* 编辑器里可能保存过：让「文档与画面是否一致」的判定下次重新计算。 */
    setDocumentsTick((n) => n + 1)
  }
  return { openEdit, closeEdit, selectScene }
}
