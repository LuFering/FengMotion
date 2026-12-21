import type * as React from 'react'
import { updateSegment as apiUpdateSegment, deleteSegment as apiDeleteSegment, type LocalSegment, type ServerVideo } from '@/features/reference/services/referenceApiService'
import { useEffect, useRef } from 'react'

export interface UseSegmentEditingArgs {
  current: LocalSegment
  film: ServerVideo
  hasSegment: boolean
  segments: LocalSegment[]
  setEndDraft: React.Dispatch<React.SetStateAction<string>>
  setObservationDraft: React.Dispatch<React.SetStateAction<string>>
  setSegmentId: React.Dispatch<React.SetStateAction<string>>
  setSegments: React.Dispatch<React.SetStateAction<LocalSegment[]>>
  setStartDraft: React.Dispatch<React.SetStateAction<string>>
  setSuggestionDraft: React.Dispatch<React.SetStateAction<string>>
  showToast: (msg: string) => void
}

export type SegmentEditField = 'observation' | 'suggestion' | 'startSec' | 'endSec'
export interface SegmentEditPatch {
  observation?: string
  suggestion?: string
  startSec?: number
  endSec?: number
}

/** 一次保存的身份：哪个片段、哪个字段、第几次编辑。三者都相同才算同一次保存。 */
export interface SegmentEditKey {
  segmentId: string
  field: SegmentEditField
  editSeq: number
}

/** 四个输入框的草稿值（字符串形态，与 `<textarea>` / `<input>` 的 value 一致）。 */
export interface DraftState { observation: string; suggestion: string; start: string; end: string }

export const editKeyOf = (key: SegmentEditKey) => `${key.segmentId}\u0000${key.field}\u0000${key.editSeq}`

/** 当前片段对应的服务端值草稿（切换片段时用）。 */
export function draftsOf(segment: LocalSegment): DraftState {
  return { observation: segment.observation, suggestion: segment.suggestion, start: segment.start.toFixed(1), end: segment.end.toFixed(1) }
}

/**
 * 把服务端回写的片段合并进本地列表（纯函数）。
 *
 * <p>只在目标片段仍存在时替换；已被删除（用户在保存期间删掉了它）就不复活。
 * 删除走 {@link removeSegmentFromList}，保存回写走这里，两者互不覆盖。</p>
 */
export function mergeUpdatedSegment(list: LocalSegment[], updated: LocalSegment): LocalSegment[] {
  return list.some((sg) => sg.id === updated.id) ? list.map((sg) => (sg.id === updated.id ? updated : sg)) : list
}

/** 删除片段后的列表（纯函数）：只移除目标，其余（含保存刚回写的）原样保留。 */
export function removeSegmentFromList(list: LocalSegment[], segmentId: string): LocalSegment[] {
  return list.filter((sg) => sg.id !== segmentId)
}

/**
 * 保存成功后的草稿处理（纯函数，#10）：只对完全相同的 `(segmentId, field, editSeq)` 回写并清脏。
 *
 * <p>返回 `null` 表示「不动输入框」—— 用户已切到别的片段，或该字段在请求飞行期间又被改过
 * （editSeq 已变），这时不能拿服务端的旧值覆盖新输入。</p>
 */
export function draftsAfterSavedSegment(args: {
  keys: SegmentEditKey[]
  currentId: string
  drafts: DraftState
  latestSeq: Record<SegmentEditField, number>
  saved: LocalSegment
}): DraftState | null {
  const { keys, currentId, drafts, latestSeq, saved } = args
  if (keys.length === 0 || keys.some((k) => k.segmentId !== currentId)) return null
  // 任何一个字段在飞行期间又被改过：整批都不回写，保留用户最新输入。
  if (keys.some((k) => k.editSeq !== latestSeq[k.field])) return null
  let next = drafts
  for (const k of keys) {
    if (k.field === 'observation') next = { ...next, observation: saved.observation }
    else if (k.field === 'suggestion') next = { ...next, suggestion: saved.suggestion }
    else if (k.field === 'startSec') next = { ...next, start: saved.start.toFixed(1) }
    else next = { ...next, end: saved.end.toFixed(1) }
  }
  return next
}

/** 脏标记集合的纯操作：标记 / 清除（只清完全相同的 key）。 */
export function addDirty(dirty: Set<string>, key: SegmentEditKey): Set<string> {
  const next = new Set(dirty)
  next.add(editKeyOf(key))
  return next
}
export function clearDirty(dirty: Set<string>, keys: SegmentEditKey[]): Set<string> {
  const next = new Set(dirty)
  for (const k of keys) next.delete(editKeyOf(k))
  return next
}

/** 当前片段的某个字段是否仍为脏（用户改过、尚未确认保存）。 */
export function isFieldDirty(dirty: Set<string>, segmentId: string, field: SegmentEditField, seq: number): boolean {
  return dirty.has(editKeyOf({ segmentId, field, editSeq: seq }))
}

/** 参考片段的人工编辑：保存观察、建议与起止时间，删除片段，并让输入草稿跟随当前片段。 */
export function useSegmentEditing({ current, film, hasSegment, segments, setEndDraft, setObservationDraft, setSegmentId, setSegments, setStartDraft, setSuggestionDraft, showToast }: UseSegmentEditingArgs) {
  /**
   * 每个字段一个单调递增的编辑序号：用户每改一次输入（onChange 调 `markDirty`）就自增。
   * 保存请求带着发起时的序号；回来时序号对不上，说明用户在请求期间又改了，不能用旧结果覆盖。
   */
  const editSeq = useRef<Record<SegmentEditField, number>>({ observation: 0, suggestion: 0, startSec: 0, endSec: 0 })
  /** 用户改过、尚未确认保存的 `(segmentId, field, editSeq)`。失败时据此保留草稿。 */
  const dirty = useRef(new Set<string>())
  /** 当前片段 id 的镜像：异步回调里读到的 `current.id` 可能是旧渲染的快照。 */
  const currentIdRef = useRef(current.id)
  currentIdRef.current = current.id

  /** 输入框 onChange 时调用：登记新的编辑序号与脏标记。 */
  const markDirty = (field: SegmentEditField) => {
    editSeq.current[field] += 1
    dirty.current = addDirty(dirty.current, { segmentId: currentIdRef.current, field, editSeq: editSeq.current[field] })
  }

  /**
   * 保存片段的人工改动。
   *
   * <p>只提交变化的那几项；每次保存都带 `(segmentId, field, editSeq)` 身份。
   * 成功：只清除这一条的脏状态，且仅当输入框仍显示这次保存的内容时才回写服务端值。
   * 失败：**保留**用户草稿供重试，绝不回滚别的片段或别的字段的输入（#10）。</p>
   */
  const saveSegmentEdits = async (patch: SegmentEditPatch, options?: { segmentId?: string }) => {
    const segmentId = options?.segmentId ?? currentIdRef.current
    const base = segments.find((sg) => sg.id === segmentId) ?? (hasSegment && current.id === segmentId ? current : undefined)
    if (!base) return
    // 时间没变就别白跑一次请求（blur 会触发，即使没改）。
    const unchanged =
      (patch.observation === undefined || patch.observation === base.observation) &&
      (patch.suggestion === undefined || patch.suggestion === base.suggestion) &&
      (patch.startSec === undefined || Math.abs(patch.startSec - base.start) < 0.05) &&
      (patch.endSec === undefined || Math.abs(patch.endSec - base.end) < 0.05)
    if (unchanged) return
    const keys: SegmentEditKey[] = (Object.keys(patch) as SegmentEditField[])
      .filter((f) => patch[f] !== undefined)
      .map((field) => ({ segmentId, field, editSeq: editSeq.current[field] }))
    try {
      const updated = await apiUpdateSegment(segmentId, patch)
      // 只替换仍然存在的片段；保存期间被删掉的片段不复活。
      setSegments((prev) => mergeUpdatedSegment(prev, updated))
      dirty.current = clearDirty(dirty.current, keys)
      const next = draftsAfterSavedSegment({ keys, currentId: currentIdRef.current, drafts: draftsOf(current), latestSeq: editSeq.current, saved: updated })
      if (next) {
        setObservationDraft(next.observation)
        setSuggestionDraft(next.suggestion)
        setStartDraft(next.start)
        setEndDraft(next.end)
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : '保存失败')
      // 失败不回滚：用户输入留在输入框里供重试；别的片段 / 别的字段更不能动，所以这里什么都不写。
    }
  }

  /** 删除片段（不影响视频与素材）。 */
  const removeSegment = async (segmentIdToRemove: string) => {
    if (!window.confirm('删除这个片段？视频本身不受影响。')) return
    try {
      await apiDeleteSegment(segmentIdToRemove)
      // 在最新列表上移除，不用闭包里可能过期的 `segments`，避免把保存刚回写的其他片段覆盖回去。
      setSegments((prev) => removeSegmentFromList(prev, segmentIdToRemove))
      const next = removeSegmentFromList(segments, segmentIdToRemove).find((sg) => sg.videoId === film?.id)
      setSegmentId(next?.id ?? '')
      showToast('已删除片段')
    } catch (error) {
      showToast(error instanceof Error ? error.message : '删除失败')
    }
  }

  /* 草稿跟着当前片段走：切换片段或服务端回写后输入框要显示最新真实值，
     否则用户会看到上一条片段的内容。
     脏字段（用户改过、尚未保存成功）跳过同步，保住用户输入（#10）。 */
  useEffect(() => {
    const id = current.id
    const base = draftsOf(current)
    if (!isFieldDirty(dirty.current, id, 'observation', editSeq.current.observation)) setObservationDraft(base.observation)
    if (!isFieldDirty(dirty.current, id, 'suggestion', editSeq.current.suggestion)) setSuggestionDraft(base.suggestion)
    if (!isFieldDirty(dirty.current, id, 'startSec', editSeq.current.startSec)) setStartDraft(base.start)
    if (!isFieldDirty(dirty.current, id, 'endSec', editSeq.current.endSec)) setEndDraft(base.end)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current.id, current.observation, current.suggestion, current.start, current.end])

  return { removeSegment, saveSegmentEdits, markDirty }
}
