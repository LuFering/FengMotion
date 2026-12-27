import type { Replacement } from '../../model/annotationItems'
import { prepareTimelineNotes } from '../../model/timelineNotes'
import type * as React from 'react'
import { useMemo, useRef, useEffect, useEffectEvent } from 'react'
import type { AgentReference, TaskRequest, PreviewSource, ModificationConstraints } from '@/api/studioApi'
import type { StageVisual } from '@/features/workbench/model/stageVisual'
import { formatTenths, formatSelectionRange } from '@/shared/lib/time'
import type { TimeSpan } from '@/features/workbench/model/timeRange'
import { versionSeriesOf, type ProjectVersionInfo } from '@/features/workbench/model/versionIdentity'
import { useStageTimeRange } from '@/features/workbench/hooks/stage/useStageTimeRange'
import { useSessionDraft } from '@/features/chat/hooks/useDraftStore'
import type { ProjectSummary } from '@/features/project/model/projects'
import type { WorkbenchProps } from '@/features/workbench/Workbench'
import type { SideTab } from '@/features/workbench/model/workbenchConsole'
import {
  buildClipTargetId,
  clipTargetLabel,
  extractSavedClipIdentity,
  reconstructClipTargetReference,
  targetStillApplies,
  validateClipTargetInManifest,
  type ClipManifestLike,
  type LiveClipTimeline,
  liveVisualId,
} from '@/features/workbench/services/workbenchTargetEvaluator'

function seekMedia(media: HTMLVideoElement, seconds: number) {
  media.currentTime = seconds
}

/** 从时间线选定轨道片段时附带的片段身份（#08）。 */
export interface ClipTargetSelection {
  live?: boolean
  clipId: string
  trackId: string
  trackName?: string
  clipName?: string
  label?: string
  sourceHash?: string | null
}

export type DraftTargetRestorePlan =
  | { kind: 'noop' }
  | { kind: 'restore'; reference: AgentReference | null; rangeSpan: TimeSpan | null }
  | { kind: 'invalidate'; reason: string }

/**
 * 纯函数：根据草稿快照、当前预览画面与轨道清单，决定草稿恢复时是原样还原（含 clip: 身份），
 * 等待清单加载，还是作废过期/已变更目标（#08）。
 */
export function planDraftTargetRestore(args: {
  snapshot: import('@/features/chat/model/draft/draftTypes').TargetSnapshot | null | undefined
  projectId: string
  viewedPreview: StageVisual | null
  previewSource: (visual: StageVisual) => PreviewSource
  previewDuration: number
  timelineManifest?: ClipManifestLike | null
  manifestStatus?: 'loading' | 'missing' | 'invalid' | 'ready' | 'error'
  sourceHash?: string | null
}): DraftTargetRestorePlan {
  const { snapshot, projectId, viewedPreview, previewSource, previewDuration, timelineManifest, manifestStatus, sourceHash } = args
  if (snapshot?.timelineNotes?.entries.at(-1)?.capture?.source === 'live') {
    const entry = snapshot.timelineNotes.entries.at(-1)!
    return entry.source?.projectId === projectId && entry.source.visualId === liveVisualId(projectId)
      ? { kind: 'restore', reference: entry as AgentReference, rangeSpan: null }
      : { kind: 'invalidate', reason: '实时画面不属于当前项目，请重新选择。' }
  }
  if (snapshot?.liveFrame || snapshot?.liveRangeHash) {
    const ref = snapshot.references?.find(r => r.role === 'target' && r.kind === 'preview') as AgentReference | undefined
    return ref?.kind === 'preview' && ref.source?.projectId === projectId && ref.source.visualId === liveVisualId(projectId)
      ? { kind: 'restore', reference: ref, rangeSpan: snapshot.rangeSpan ?? null }
      : { kind: 'invalidate', reason: '实时引用不属于当前项目，请重新选择。' }
  }
  if (snapshot?.annotation?.source) return { kind: 'noop' } // 源码批注在发送时独立校验，无需成片身份。
  // 工作稿没有 MP4 身份，挂载时先还原引用。每次提交再按当前运行轨道、指纹和工作稿版本复核。
  if (snapshot && extractSavedClipIdentity(snapshot)?.visualId === liveVisualId(projectId)) {
    const reference = reconstructClipTargetReference(snapshot)
    return reference?.kind === 'preview' && reference.source.projectId === projectId
      ? { kind: 'restore', reference, rangeSpan: snapshot.rangeSpan ?? null }
      : { kind: 'invalidate', reason: '工作稿片段不属于当前项目，请重新选择。' }
  }
  if (!snapshot || !viewedPreview) return { kind: 'noop' }
  const pinnedRef = snapshot.references?.find((r) => r.role === 'target' && r.kind === 'preview') as { source?: { projectId?: string; visualId?: string } } | undefined
  if (!pinnedRef && snapshot.scope === 'project') return { kind: 'noop' }
  const applies = targetStillApplies(
    { projectId: pinnedRef?.source?.projectId, visualId: pinnedRef?.source?.visualId, version: snapshot.version },
    { projectId, visualId: viewedPreview.id, version: viewedPreview.revision ?? null },
  )
  if (!applies) {
    return {
      kind: 'invalidate',
      reason: `上次选的目标（${snapshot.label ?? '画面目标'}）不属于当前画面${viewedPreview.revision ? ` v${viewedPreview.revision}` : ''}，已作废；如需局部修改请重新选择。`,
    }
  }
  const savedClip = extractSavedClipIdentity(snapshot)
  if (savedClip) {
    const reconstructed = reconstructClipTargetReference(snapshot, previewSource(viewedPreview))
    if (!reconstructed) {
      return { kind: 'invalidate', reason: '上次选的片段目标信息不完整，已作废；请重新在时间线中选择片段。' }
    }
    if (manifestStatus && manifestStatus !== 'loading') {
      const checked = validateClipTargetInManifest({
        clip: savedClip,
        viewedPreview,
        previewDuration,
        timelineManifest,
        rangeSpan: snapshot.rangeSpan ?? (
          reconstructed.kind === 'preview' && typeof reconstructed.timeSeconds === 'number' && typeof reconstructed.endTimeSeconds === 'number'
            ? { start: reconstructed.timeSeconds, end: reconstructed.endTimeSeconds }
            : null
        ),
        currentSourceHash: sourceHash ?? timelineManifest?.sourceHash ?? null,
      })
      if (!checked.ok) {
        return { kind: 'invalidate', reason: checked.reason }
      }
    }
    return {
      kind: 'restore',
      reference: reconstructed,
      rangeSpan: snapshot.rangeSpan ?? null,
    }
  }
  const ref = snapshot.references?.find((r) => r.role === 'target' && r.kind === 'preview') as AgentReference | undefined
  return {
    kind: 'restore',
    reference: ref ?? null,
    rangeSpan: snapshot.rangeSpan ?? null,
  }
}

export interface UseTimeRangeTargetArgs {
  liveTimeline?: LiveClipTimeline | null
  previewMediaRef: React.RefObject<HTMLVideoElement | HTMLImageElement | null>
  previewTime: number
  previewDuration?: number
  project: ProjectSummary
  projectId: WorkbenchProps['projectId']
  projectVersion: ProjectVersionInfo
  range: ReturnType<typeof useStageTimeRange>
  references: AgentReference[]
  /** 用户本地修改/选定目标标记（#07：选时间段或切目标时置真，防止异步恢复冲掉局部目标） */
  referencesEdited?: React.RefObject<boolean>
  /** 目标切换/清空时推进单调代际，作废在途截帧（#06） */
  onTargetEpochBump?: () => void
  timelineManifest?: ClipManifestLike | null
  manifestStatus?: 'loading' | 'missing' | 'invalid' | 'ready' | 'error'
  sourceHash?: string | null
  sessionDraft: ReturnType<typeof useSessionDraft>
  setConstraints: React.Dispatch<React.SetStateAction<ModificationConstraints>>
  setEditMode: React.Dispatch<React.SetStateAction<boolean>>
  setLoopSpan: React.Dispatch<React.SetStateAction<boolean>>
  /** 目标无法记录 / 旧目标作废时给用户一句话（R5 F3-2/F3-3） */
  setNotice: React.Dispatch<React.SetStateAction<string>>
  setPreviewTime: React.Dispatch<React.SetStateAction<number>>
  setReferences: React.Dispatch<React.SetStateAction<AgentReference[]>>
  setRegionMode: React.Dispatch<React.SetStateAction<boolean>>
  setScope: React.Dispatch<React.SetStateAction<'project' | 'scene' | 'selection'>>
  setSideTab: React.Dispatch<React.SetStateAction<SideTab>>
  setTaskReturnTab: React.Dispatch<React.SetStateAction<SideTab>>
  sideTab: SideTab
  stageLead: StageVisual | null
  viewedPreview: StageVisual | null
}

/**
 * 修改目标与时间段选择：给出默认目标（当前画面或整片）与作用域；圈选时间段时跳到起点、截取画面并固化进草稿，
 * 可清除，重进时从草稿恢复。另含把内容单元设为修改范围、打开任务记录。
 */
export function useTimeRangeTarget({ liveTimeline, setNotice, previewMediaRef, previewTime, previewDuration = 0, project, projectId, projectVersion, range, references, referencesEdited: referencesEditedRef, onTargetEpochBump, timelineManifest, manifestStatus, sourceHash, sessionDraft, setConstraints, setEditMode, setLoopSpan, setPreviewTime, setReferences, setRegionMode, setScope, setSideTab, setTaskReturnTab, sideTab, stageLead, viewedPreview }: UseTimeRangeTargetArgs) {
  const currentProjectRef = useMemo<AgentReference>(() => ({
    id: `project:${projectId}`, role: 'target', kind: 'project', projectId,
    label: `整片 · ${project.name}`,
  }), [projectId, project.name])
  const scopeFromReferences = (refs: AgentReference[]): TaskRequest['scope'] => {
    const target = refs.find((ref) => ref.role === 'target')
    if (!target || target.kind === 'project' || target.kind === 'artifact' || target.kind === 'preview') return 'project'
    return 'scene'
  }
  const previewSource = (visual: StageVisual): PreviewSource => ({ projectId, visualId: visual.id, artifactId: visual.artifactId, workflowId: visual.workflowId || undefined, assetId: visual.assetId, origin: visual.origin, runId: visual.runId, revision: visual.revision, file: visual.file, media: visual.media })
  /* 默认目标也要带「停在哪一帧」：文档第 7 节要求请求里有时间位置，
     而用户不一定每次都先点「引用此帧」。图片没有时间概念，就不编一个 0 出来。 */
  const currentPreviewTime = viewedPreview?.media === 'video' ? previewTime : undefined
  const currentPreviewRef: AgentReference | null = viewedPreview ? {
    id: `preview:${viewedPreview.id}:${currentPreviewTime === undefined ? 'image' : currentPreviewTime.toFixed(3)}`,
    role: 'target',
    kind: 'preview',
    source: previewSource(viewedPreview),
    ...(currentPreviewTime === undefined ? {} : { timeSeconds: currentPreviewTime }),
    label: `${viewedPreview.name}${currentPreviewTime === undefined ? '' : ` · ${formatTenths(currentPreviewTime)}`}`,
  } : null
  const defaultTarget = currentPreviewRef ?? currentProjectRef
  const effectiveTarget = references.find((ref) => ref.role === 'target') ?? defaultTarget
  /* 占位文案用短名：整片 / 03 S03 / 当前画面 */
  const scopeShort = effectiveTarget.kind === 'project' ? '整片'
    : effectiveTarget.kind === 'scene' || effectiveTarget.kind === 'shot' ? effectiveTarget.label
    : effectiveTarget.kind === 'artifact' ? effectiveTarget.label : effectiveTarget.kind === 'preview' ? effectiveTarget.label : '当前画面'

  const setTargetReference = (ref: AgentReference) => {
    if (referencesEditedRef) referencesEditedRef.current = true
    onTargetEpochBump?.()
    if (ref.kind !== 'preview' || ref.endTimeSeconds === undefined) { range.reset(); setLoopSpan(false) }
    setConstraints((old) => ({ ...old, limitToSelection: ref.kind !== 'project' }))
    setScope(ref.kind === 'project' || ref.kind === 'artifact' ? 'project' : ref.kind === 'preview' ? 'selection' : 'scene')
    setReferences((old) => [ref, ...old.filter((item) => item.role !== 'target')])
    if (ref.kind === 'project') {
      sessionDraft.updateDraft({ targetSnapshot: null })
    }
  }
  const activeSeekRef = useRef<{
    token: number
    cleanup?: () => void
    targetId: string
    visualId: string
    span: TimeSpan
  } | null>(null)

  const selectTimeRange = (span: TimeSpan, clip?: ClipTargetSelection, note?: { liveHash?: string; text: string; append?: boolean; reselect?: (text: string, target: Replacement) => void }) => {
    /* R5 F3-2：原先没有可用预览时静默返回，界面上的选区与实际提交的目标就此分叉。
       时间段目标本身不依赖截帧（截帧只是附图，稍后异步补上），但必须知道是**哪条视频**的时间段；
       连视频身份都没有时明确报错并撤掉选区，不留一个不会被提交的选区。 */
    const liveHash = clip?.live ? clip.sourceHash : note?.liveHash
    const live = liveHash ? liveTimeline : null
    if ((clip?.live || liveHash) && (!live || live.sourceHash !== liveHash || span.end > live.duration + 1e-6)) {
      setNotice('工作稿正在更新，请等待实时预览就绪后重新选择片段或选区。')
      return false
    }
    const source: PreviewSource | null = live
      ? { projectId, visualId: liveVisualId(projectId), revision: live.version, file: '', media: 'video' }
      : viewedPreview ? previewSource(viewedPreview) : null
    if (!source) {
      range.reset()
      setNotice('当前没有可用的视频画面，时间段无法作为修改目标；请等画面加载后重新拖选。')
      return false
    }
    if (referencesEditedRef) referencesEditedRef.current = true
    const media = live || note?.append ? null : previewMediaRef.current

    // 辅助函数：从当前已渲染的视频/图片节点提取合规 JPEG 图像
    const captureJpegFromMedia = (el: HTMLVideoElement | HTMLImageElement): string | null => {
      try {
        const w = el instanceof HTMLVideoElement ? el.videoWidth : el.naturalWidth
        const h = el instanceof HTMLVideoElement ? el.videoHeight : el.naturalHeight
        if (w && h) {
          const scale = Math.min(1, 1200 / Math.max(w, h))
          const canvas = document.createElement('canvas')
          canvas.width = Math.max(1, Math.round(w * scale))
          canvas.height = Math.max(1, Math.round(h * scale))
          const ctx = canvas.getContext('2d')
          if (ctx) {
            ctx.drawImage(el, 0, 0, canvas.width, canvas.height)
            return canvas.toDataURL('image/jpeg', 0.82)
          }
        }
      } catch {}
      return null
    }

    const targetVersion = source.revision ?? stageLead?.revision ?? null
    const tierLabel = live ? '工作稿' : viewedPreview?.tierLabel
    const targetLabel = clip?.label
      ?? (clip
        ? `${tierLabel} · ${clipTargetLabel(clip.trackName ?? clip.trackId, clip.clipName ?? clip.clipId)} · ${formatSelectionRange(span.start, span.end)}`
        : `${tierLabel} · ${formatSelectionRange(span.start, span.end)}`)
    const targetId = clip
      ? buildClipTargetId(source.visualId, clip.trackId, clip.clipId)
      : `preview:${source.visualId}:${span.start}:${span.end}`
    const targetRef: AgentReference = {
      id: targetId,
      role: 'target', kind: 'preview', source,
      timeSeconds: span.start, endTimeSeconds: span.end,
      label: targetLabel,
    }
    const persistedTargetRef = clip
      ? {
          ...targetRef,
          clipIdentity: {
            clipId: clip.clipId,
            trackId: clip.trackId,
            clipLabel: targetLabel,
            ...(clip.trackName ? { trackName: clip.trackName } : {}),
            ...(clip.clipName ? { clipName: clip.clipName } : {}),
            visualId: source.visualId,
            version: targetVersion,
            sourceHash: clip.sourceHash ?? sourceHash ?? timelineManifest?.sourceHash ?? null,
          },
        }
      : targetRef
    const hash = live?.sourceHash ?? clip?.sourceHash ?? sourceHash ?? timelineManifest?.sourceHash
    if (note?.reselect) {
      note.reselect(note.text, { entry: persistedTargetRef, version: targetVersion, sourceHash: hash })
      return { reselected: true }
    }
    const notes = note && prepareTimelineNotes(sessionDraft.draft, persistedTargetRef, targetVersion, hash, note.text, note.append)
    range.setSpan(span)
    setRegionMode(false)
    setTargetReference(targetRef)

    // 清理并作废之前的未决 seek 回调
    if (activeSeekRef.current?.cleanup) {
      activeSeekRef.current.cleanup()
    }
    const token = (activeSeekRef.current?.token ?? 0) + 1

    // 只有当播放头当前已经处于选区起点（误差 < 0.05s）时，才提取当前帧；
    // 否则绝不拿未跳转完成的旧帧当选区画面，必须等待 seeked 真正完成！
    let initialJpeg: string | null = null
    if (media) {
      const isAlreadyAtStart = media instanceof HTMLVideoElement
        ? Math.abs(media.currentTime - span.start) < 0.05
        : true
      if (isAlreadyAtStart && (media instanceof HTMLVideoElement ? media.readyState >= 2 : media.complete && media.naturalWidth > 0)) {
        initialJpeg = captureJpegFromMedia(media)
      }
    }

    if (media instanceof HTMLVideoElement) {
      media.pause()
      const onSeeked = () => {
        // 1. 核对 token 确保是最新的 seek 操作
        if (activeSeekRef.current?.token !== token || Math.abs(media.currentTime - span.start) >= 0.05) return
        const frame = captureJpegFromMedia(media)
        if (frame) {
          sessionDraft.updateDraft((prev) => {
            const curSnap = prev.targetSnapshot
            if (!curSnap) return {}
            // 2. 严格核对目标身份：时间范围、目标引用必须完全一致，防止快速切目标回填错图
            if (
              curSnap.rangeSpan?.start !== span.start ||
              curSnap.rangeSpan?.end !== span.end ||
              !curSnap.references?.some((r) => r.id === targetRef.id)
            ) {
              return {}
            }
            return {
              targetSnapshot: {
                ...curSnap,
                previewImage: frame,
              },
            }
          })
        }
      }
      media.addEventListener('seeked', onSeeked, { once: true })
      activeSeekRef.current = {
        token,
        cleanup: () => media.removeEventListener('seeked', onSeeked),
        targetId: targetRef.id,
        visualId: source.visualId,
        span,
      }
      seekMedia(media, span.start)
      setPreviewTime(span.start)
    }

    // 固化目标快照：基准版本锁定为当前选定时的版本，不随后续预览切换自动偷换
    sessionDraft.updateDraft({
      ...(note ? { intentAction: 'modify', continuationScopeMode: null } : {}),
      targetSnapshot: {
        ...(notes ? { timelineNotes: notes.snapshot } : {}),
        ...(note?.append ? { noteImages: sessionDraft.draft.targetSnapshot?.noteImages } : {}),
        ...(!clip && live ? { liveRangeHash: live.sourceHash } : {}),
        version: targetVersion,
        /* 来源与「是否已确认」必须与版本号一起固化：
           之后用户切换预览，也不能用新预览的来源去解释这个旧数字。 */
        versionSeries: live ? null : versionSeriesOf(viewedPreview),
        versionConfirmed: projectVersion.authoritative,
        scope: 'selection',
        rangeSpan: { start: span.start, end: span.end },
        bbox: null,
        label: targetLabel,
        previewImage: initialJpeg,
        references: [persistedTargetRef, ...references.filter((r) => r.role !== 'target')],
        pinned: true,
        /* 意图继承顺序：旧快照的意图 → 用户刚在无目标状态下选的草稿级意图 → 默认修改。
           少了中间这一层，「先选『关于此提问』再圈时间段/框选画面」会被改回修改，
           用户的提问就变成了真实改工程。 */
        intentAction: note ? 'modify' : sessionDraft.draft.targetSnapshot?.intentAction
          ?? sessionDraft.draft.intentAction
          ?? 'modify',
      },
    })
    return notes?.text ?? true
  }

  const clearTimeRange = () => {
    if (referencesEditedRef) referencesEditedRef.current = true
    onTargetEpochBump?.()
    if (activeSeekRef.current?.cleanup) {
      activeSeekRef.current.cleanup()
      activeSeekRef.current = null
    }
    setLoopSpan(false)
    range.reset()
    setReferences((old) => old.filter((ref) => !(ref.role === 'target' && ref.kind === 'preview' && ref.endTimeSeconds !== undefined)))
    sessionDraft.updateDraft({
      targetSnapshot: null,
    })
  }

  /* R5 F3-3 + #08：旧选区不复活，片段目标跨刷新保留 clip: 身份并核验轨道/片段/指纹存在性。
     草稿里的画面目标（时间段 / 片段 / 框选 / 帧 / 元素）只在**同一项目、同一视频、同一版本**下恢复；
     从草稿恢复（换会话 / 重进工作台）或切版本/轨道变化后对不上，就作废并提示，胶囊随之回到「vN 整片」。 */
  // 核对由会话、视频与轨道变化触发。读取最新草稿，避免每次输入或拖动时重新应用旧选区。
  const reconcileTarget = useEffectEvent(() => {
    const plan = planDraftTargetRestore({
      snapshot: sessionDraft.draft.targetSnapshot,
      projectId,
      viewedPreview,
      previewSource,
      previewDuration,
      timelineManifest,
      manifestStatus,
      sourceHash,
    })
    if (plan.kind === 'noop') return
    if (plan.kind === 'restore') {
      if (plan.rangeSpan && !range.active) range.setSpan(plan.rangeSpan)
      /* 从草稿恢复时把这条目标放回引用列表（含重建的 clip: 引用），提交评估器才认得出它 */
      const ref = plan.reference
      if (ref) setReferences((old) => (old.some((r) => r.id === ref.id) ? old : [ref, ...old.filter((r) => r.role !== 'target')]))
      return
    }
    // 保留失效片段快照，阻止下一次发送静默扩大到整片。用户可重选或明确移除引用。
    if (sessionDraft.draft.targetSnapshot?.liveFrame || sessionDraft.draft.targetSnapshot?.annotation || sessionDraft.draft.targetSnapshot?.rangeSpan || extractSavedClipIdentity(sessionDraft.draft.targetSnapshot)) {
      setNotice(plan.reason)
      return
    }
    onTargetEpochBump?.()
    if (activeSeekRef.current?.cleanup) { activeSeekRef.current.cleanup(); activeSeekRef.current = null }
    range.reset()
    setLoopSpan(false)
    setReferences((old) => old.filter((ref) => !(ref.role === 'target' && ref.kind !== 'project')))
    setScope('project')
    setConstraints((old) => ({ ...old, limitToSelection: false }))
    sessionDraft.updateDraft({ targetSnapshot: null })
    setNotice(plan.reason)
  })
  useEffect(() => {
    reconcileTarget()
  }, [sessionDraft.key, viewedPreview?.id, viewedPreview?.revision, projectId, timelineManifest, manifestStatus, sourceHash, previewDuration])
  const openTaskRecords = () => {
    setTaskReturnTab(sideTab)
    setEditMode(false)
    setSideTab('task')
  }
  return { previewSource, setTargetReference, currentProjectRef, defaultTarget, scopeFromReferences, clearTimeRange, effectiveTarget, openTaskRecords, scopeShort, selectTimeRange }
}
