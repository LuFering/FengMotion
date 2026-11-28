import type { ProjectTrack, ProjectTrackClip } from '@/api/types/project'
import type { SequenceTrack, SequenceEntry } from '@/features/workbench/model/sequenceManifest'

/**
 * 项目当前轨道 → 时间线条目。
 *
 * <p>只做原样转换，不推断结构：轨和片段是什么样，时间线就显示什么样。
 * 空轨如实显示为空轨——空是事实，缺才是 bug，两者不能混为一谈。</p>
 *
 * <p>放在独立模块而不是 hook 里，是为了能在 Node 测试环境里直接验证换算与分类，
 * 不必为了一段纯逻辑拉起 React 渲染。</p>
 */
export function toSequenceTrack(track: ProjectTrack): SequenceTrack {
  return {
    id: track.id,
    name: track.name,
    clips: track.clips.map(toSequenceEntry).sort((a, b) => a.start - b.start),
    category: categoryOf(track.kind),
  }
}

export function toSequenceEntry(clip: ProjectTrackClip): SequenceEntry {
  return {
    id: clip.id,
    name: clip.name,
    kind: clip.kind,
    start: clip.startMs / 1000,
    duration: clip.durationMs / 1000,
  }
}

/** 分类沿用时间线既有的分档，不新造一套。 */
export function categoryOf(kind: ProjectTrackClip['kind']): SequenceTrack['category'] {
  if (kind === 'text') return 'text'
  if (kind === 'audio') return 'audio'
  if (kind === 'image' || kind === 'video') return 'media'
  return 'scene'
}
