/**
 * 时间线的轨道分组：同一类别的轨道收进一个抽屉，避免元素一多轨道铺满整屏。
 *
 * <p>类别优先用轨道自带的 category（实时模式按元素采集结果给出），
 * 成片清单没有就按轨道名和片段类型推断；推断不出的归「图形」。</p>
 *
 * <p>这里全是纯函数：分组、疏密条、切点、搜索、选区里的元素，都能单独测。</p>
 */
import { sequenceClipKey, type SequenceEntry, type SequenceTrack, type TrackCategory } from './sequenceManifest.ts'

export const CATEGORY_ORDER: TrackCategory[] = ['scene', 'text', 'media', 'shape', 'background', 'audio']

/** 缺省时间线帧率：项目 / 清单没有声明 fps 时使用，不再读取演示数据。 */
export const DEFAULT_TIMELINE_FPS = 30

export const CATEGORY_LABEL: Record<TrackCategory, string> = {
  scene: '场景',
  text: '文字',
  media: '图片与视频',
  shape: '图形',
  background: '背景',
  audio: '音频',
}

export function categoryOf(track: SequenceTrack): TrackCategory {
  if (track.category) return track.category
  const name = track.name
  if (/场景|scene|成片|composition/i.test(name)) return 'scene'
  if (/音频|音乐|配音|audio|music|sound|voice/i.test(name)) return 'audio'
  if (/背景|底图|底板|天空|天际|薄雾|深海|夜空|星空|background|backdrop|sky/i.test(name)) return 'background'
  if (/字幕|文字|标题|caption|subtitle|text/i.test(name)) return 'text'
  if (/视频|图片|画面|素材|video|image/i.test(name)) return 'media'
  const kind = track.clips[0]?.kind
  if (kind === 'text') return 'text'
  if (kind === 'audio') return 'audio'
  if (kind === 'image' || kind === 'video') return 'media'
  return 'shape'
}

export interface TrackGroup {
  category: TrackCategory
  label: string
  tracks: SequenceTrack[]
  /** 不同元素的个数（同一元素出现多段只算一个）；没有元素信息时按片段数 */
  count: number
}

/** 片段对应的「元素」：同一元素的多段共用源码位置 */
export const elementOf = (track: SequenceTrack, clip: SequenceEntry) =>
  clip.src?.trim() ? `src:${clip.src}` : `clip:${sequenceClipKey(track.id, clip.id)}`

export function groupTracks(tracks: SequenceTrack[]): TrackGroup[] {
  const by = new Map<TrackCategory, SequenceTrack[]>()
  for (const t of tracks) {
    const c = categoryOf(t)
    const group = by.get(c)
    if (group) group.push(t)
    else by.set(c, [t])
  }
  return CATEGORY_ORDER.filter((c) => by.has(c)).map((category) => {
    const list = by.get(category)!
    const elements = new Set<string>()
    for (const track of list) for (const clip of track.clips) {
      if (visibleClip(track, clip)) elements.add(elementOf(track, clip))
    }
    return { category, label: CATEGORY_LABEL[category], tracks: list, count: elements.size }
  })
}

/** 主序列单独展示，其余类别超过两轨才收起。 */
export const defaultCollapsed = (group: TrackGroup) => group.tracks.length > 2

export function primarySequence(tracks: SequenceTrack[], duration: number): SequenceTrack | null {
  if (!Number.isFinite(duration) || duration <= 0) return null
  const candidates = tracks.filter((track) => {
    if (categoryOf(track) !== 'scene' || !track.clips.length) return false
    let end = 0
    for (const clip of track.clips) {
      if (!(clip.duration > 0) || Math.abs(clip.start - end) > 0.001) return false
      end = clip.start + clip.duration
    }
    return Math.abs(end - duration) <= 0.001
  })
  if (candidates.length === 1) return candidates[0]
  const explicit = candidates.filter((track) => /主序列|main[ _-]?sequence/i.test(track.name))
  return explicit.length === 1 ? explicit[0] : null
}

export function sceneIndexAt(sequence: SequenceTrack | null, seconds: number) {
  if (!sequence) return -1
  return sequence.clips.findIndex((clip, index) => seconds >= clip.start &&
    (seconds < clip.start + clip.duration || (index === sequence.clips.length - 1 && seconds <= clip.start + clip.duration + 0.001)))
}

function visibleClip(track: SequenceTrack, clip: SequenceEntry) {
  return !track.hidden && !clip.hidden && Number.isFinite(clip.start) && Number.isFinite(clip.duration) && clip.duration > 0
}

/** 一个元素即使跨轨或同一格内有多段也只计一次。 */
export function densityBins(group: TrackGroup, viewStart: number, viewEnd: number, bins: number): number[] {
  if (!Number.isSafeInteger(bins) || bins <= 0) return []
  const out = new Array<number>(bins).fill(0)
  const width = viewEnd - viewStart
  if (!(width > 0)) return out
  const seen = new Map<string, Set<number>>()
  for (const track of group.tracks) for (const clip of track.clips) {
    if (!visibleClip(track, clip)) continue
    const start = Math.max(viewStart, clip.start)
    const end = Math.min(viewEnd, clip.start + clip.duration)
    if (end <= start) continue
    const first = Math.floor((start - viewStart) * bins / width)
    const last = Math.min(bins, Math.ceil((end - viewStart) * bins / width))
    const id = elementOf(track, clip)
    const used = seen.get(id) ?? new Set<number>()
    seen.set(id, used)
    for (let i = first; i < last; i++) {
      if (!used.has(i)) { used.add(i); out[i]++ }
    }
  }
  return out
}

/** 优先选择当前可见的主标题、字幕和主体模块。同等显著时取最近进场、持续更久的，空白处找最近片段。 */
export function prominentClipAt(group: TrackGroup, t: number): { track: SequenceTrack; clip: SequenceEntry } | null {
  let best: { track: SequenceTrack; clip: SequenceEntry } | null = null
  let nearest: { track: SequenceTrack; clip: SequenceEntry; d: number } | null = null
  for (const track of group.tracks) for (const clip of track.clips) {
    if (!visibleClip(track, clip)) continue
    const end = clip.start + clip.duration
    if (t >= clip.start && t < end) {
      const priority = (clip.prominence ?? 0) - (best?.clip.prominence ?? 0)
      if (!best || priority > 0 || (priority === 0 && (clip.start > best.clip.start + 1e-6 ||
          (Math.abs(clip.start - best.clip.start) <= 1e-6 && clip.duration > best.clip.duration)))) best = { track, clip }
      continue
    }
    const d = t < clip.start ? clip.start - t : t - end
    if (!nearest || d < nearest.d) nearest = { track, clip, d }
  }
  return best ?? (nearest ? { track: nearest.track, clip: nearest.clip } : null)
}

/** 所有片段的起止点（切点），排好序、去重 */
export function cutPoints(tracks: SequenceTrack[], limit: number): number[] {
  const set = new Set<number>()
  for (const t of tracks) for (const clip of t.clips) {
    for (const v of [clip.start, clip.start + clip.duration]) if (v >= 0 && v <= limit) set.add(Math.round(v * 1000) / 1000)
  }
  return [...set].sort((a, b) => a - b)
}

/** 前一个 / 后一个切点；没有就返回 null */
export function adjacentCut(points: number[], t: number, direction: -1 | 1): number | null {
  const eps = 1e-3
  if (direction > 0) return points.find((p) => p > t + eps) ?? null
  for (let i = points.length - 1; i >= 0; i--) if (points[i] < t - eps) return points[i]
  return null
}

/** 吸附：落在某个切点的容差内就贴到切点上 */
export function snapTo(points: number[], t: number, tolerance: number): number {
  let best = t
  let d = tolerance
  for (const p of points) {
    const dd = Math.abs(p - t)
    if (dd <= d) { d = dd; best = p }
  }
  return best
}

/** 搜索：名称、文字、源码位置里有这几个字（不分大小写，空格分开的词都要命中） */
export function clipMatches(clip: SequenceEntry, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return false
  const hay = `${clip.name} ${clip.text ?? ''} ${clip.src ?? ''}`.toLowerCase()
  return words.every((w) => hay.includes(w))
}

export interface ClipRef { track: SequenceTrack; clip: SequenceEntry }

/** 播放头下的片段逐轨列出。不同轨道即使共用源码位置也各自保留。 */
export function clipsAtPlayhead(tracks: SequenceTrack[], time: number, duration: number): ClipRef[] {
  if (!Number.isFinite(time) || !Number.isFinite(duration) || duration <= 0 || time < 0 || time > duration) return []
  const out: ClipRef[] = []
  for (const track of tracks) {
    if (track.hidden) continue
    for (const clip of track.clips) {
      const end = clip.start + clip.duration
      // 普通切点属于下一段。播放结束时播放器仍显示末帧。
      const contains = time === duration
        ? clip.start < duration && end >= duration - 1e-6
        : clip.start <= time + 1e-7 && time < end - 1e-7
      if (!clip.hidden && contains) {
        out.push({ track, clip })
      }
    }
  }
  return out
}

/** 命中的片段，按时间先后排 */
export function searchClips(tracks: SequenceTrack[], query: string): ClipRef[] {
  const out: ClipRef[] = []
  for (const track of tracks) for (const clip of track.clips) if (clipMatches(clip, query)) out.push({ track, clip })
  return out.sort((a, b) => a.clip.start - b.clip.start || a.clip.duration - b.clip.duration)
}

export interface SpanElement extends ClipRef {
  key: string
  name: string
  category: TrackCategory
  src?: string
  text?: string
  start: number
  end: number
}

/** 时间选区里出现过的元素（场景、媒体也算），同一元素只列一次，按出现先后排 */
export function elementsInSpan(tracks: SequenceTrack[], span: { start: number; end: number }): SpanElement[] {
  const by = new Map<string, SpanElement>()
  for (const track of tracks) {
    const category = categoryOf(track)
    for (const clip of track.clips) {
      const end = clip.start + clip.duration
      if (end <= span.start + 1e-6 || clip.start >= span.end - 1e-6) continue
      const key = `${category}:${elementOf(track, clip)}`
      const prev = by.get(key)
      const mergedEnd = prev ? Math.max(prev.end, end) : end
      if (prev && prev.start <= clip.start) {
        prev.end = mergedEnd
        continue
      }
      by.set(key, { key, track, clip, name: clip.name, category, src: clip.src, text: clip.text, start: clip.start, end: mergedEnd })
    }
  }
  return [...by.values()].sort((a, b) => CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category) || a.start - b.start)
}
