import { SemIcons, type IconSource } from '@/shared/icons/UiIcon'
import type { SequenceKind, SequenceTrack, TrackCategory } from '@/features/workbench/model/sequenceManifest'
import { formatTimecode } from '@/features/workbench/model/timeRange'
import { toTimecode } from '@/features/workbench/model/liveEdit'

export const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))

// 时间输入和拖动保存到毫秒。还原帧格时忽略半毫秒以内的取整误差。
function framePosition(seconds: number, fps: number) {
  const raw = seconds * fps
  const nearest = Math.round(raw)
  return Math.abs(raw - nearest) <= fps * 0.0005 + 1e-7 ? nearest : raw
}

/** 右开区间取末帧，结束点在两帧之间时也不退到前一帧。 */
export function lastFrameOfRange(start: number, end: number, fps?: number) {
  const at = fps && Number.isFinite(fps) && fps > 0 ? (Math.ceil(framePosition(end, fps)) - 1) / fps : end - 0.001
  return Math.max(start, at)
}

/** 明确点选的时刻优先。跨片段跳转时避开常透明的淡入首帧，单帧片段仍落在本段。 */
export function clipPickTime(clip: { start: number; duration: number }, currentTime: number, fps?: number, at?: number) {
  const end = clip.start + clip.duration
  const last = lastFrameOfRange(clip.start, end, fps)
  if (at !== undefined) return clamp(at, clip.start, last)
  if (currentTime >= clip.start && currentTime < end) return Math.min(currentTime, last)
  const offset = fps ? Math.min(15, Math.max(1, Math.round(clip.duration * fps / 3))) / fps
    : Math.min(0.5, clip.duration / 3)
  return Math.min(clip.start + offset, last)
}

/** 选区右端可以到达片尾，播放头最多停在最后一帧。 */
export function adjacentBoundary(time: number, direction: -1 | 1, fps: number, duration: number) {
  const at = framePosition(time, fps)
  const frame = direction < 0 ? Math.ceil(at) - 1 : Math.floor(at) + 1
  return clamp(frame / fps, 0, duration)
}

export function adjacentFrame(time: number, direction: -1 | 1, fps: number, duration: number) {
  const last = lastFrameOfRange(0, duration, fps)
  if (direction === 1 && time >= last) return Math.min(time, duration)
  return Math.min(adjacentBoundary(time, direction, fps, duration), last)
}

/** 对数缩放滑块换算：低倍率区间（1×–4×）占足手感行程，高倍率也能顺滑拉到单帧精度。 */
export function zoomToSlider(zoom: number, maxZoom: number): number {
  if (!(maxZoom > 1) || !Number.isFinite(maxZoom) || !Number.isFinite(zoom)) return 0
  const safe = clamp(zoom, 1, maxZoom)
  return clamp(Math.log(safe) / Math.log(maxZoom), 0, 1)
}

export function sliderToZoom(value: number, maxZoom: number): number {
  if (!(maxZoom > 1) || !Number.isFinite(maxZoom) || !Number.isFinite(value)) return 1
  const t = clamp(value, 0, 1)
  return clamp(Math.pow(maxZoom, t), 1, maxZoom)
}

/** 保持锚点（光标或可见播放头）在屏幕上的相对位置，避免缩放时画面左右跳动。 */
export function anchoredViewStart(
  nextWidth: number,
  limit: number,
  anchor: { time: number; ratio: number },
): number {
  if (!(limit > 0) || !(nextWidth > 0)) return 0
  const at = clamp(anchor.ratio, 0, 1)
  return clamp(anchor.time - nextWidth * at, 0, Math.max(0, limit - nextWidth))
}

/** 聚焦镜头、片段或选区时，两侧留少量上下文。靠近片头片尾时把余量移到另一侧。 */
export function focusWindow(range: { start: number; duration: number }, limit: number, maxZoom: number, fps?: number) {
  if (!(limit > 0 && range.duration > 0 && maxZoom > 1)) return null
  const pad = Math.max(range.duration * 0.15, fps ? 2 / fps : 0.05)
  const zoom = clamp(limit / (range.duration + 2 * pad), 1, maxZoom)
  if (zoom <= 1.001) return null
  const width = limit / zoom
  return { zoom, start: clamp(range.start + (range.duration - width) / 2, 0, limit - width) }
}

/** 按轨道槽宽度分档决定缩略帧数量，兼顾 16:9 比例观感与避免微小缩放反复重绘。 */
export function filmstripSampleCount(laneWidth: number): number {
  if (!(laneWidth > 0) || !Number.isFinite(laneWidth)) return 10
  const ideal = Math.round(laneWidth / 88)
  const even = Math.round(ideal / 2) * 2
  return clamp(even, 6, 16)
}

/** 视窗两端各预取一格。只取完整格，避免片头、片尾出现半格挤压。 */
export function filmstripWindow(start: number, end: number, duration: number, count: number) {
  const step = (end - start) / count
  const before = start >= step ? 1 : 0
  const after = end + step <= duration ? 1 : 0
  return { start: start - before * step, end: end + after * step, count: count + before + after }
}

/** 每个采样格的图像和占宽来自同一时间区间。切点密集时限制单次解码量。 */
export function filmstripCells(start: number, end: number, count: number, sequence?: SequenceTrack | null) {
  if (!(end > start && Number.isFinite(end - start) && Number.isInteger(count) && count > 0)) return []
  const cuts = sequence?.clips.map(clip => clip.start).filter(at => at > start && at < end) ?? []
  const edges = [start, ...(cuts.length < count * 2 ? cuts : []), end]
  const cells: { at: number; weight: number }[] = []
  for (let i = 1; i < edges.length; i++) {
    const span = edges[i] - edges[i - 1]
    // 每个剩余区间至少保留一格，总数不超过两倍采样预算。
    const remaining = count * 2 - cells.length - (edges.length - i - 1)
    const n = clamp(Math.round(count * span / (end - start)), 1, remaining)
    const weight = span / n
    for (let j = 0; j < n; j++) cells.push({ at: edges[i - 1] + (j + 0.5) * weight, weight })
  }
  return cells
}

export const tickLabel = (seconds: number, step: number) => {
  const digits = step < 0.2 || !Number.isInteger(seconds * 10) ? 2 : step < 1 || !Number.isInteger(seconds) ? 1 : 0
  const value = Number(seconds.toFixed(digits))
  if (value < 60) return `${value}s`
  return `${Math.floor(value / 60)}:${(value % 60).toFixed(digits).padStart(digits ? digits + 3 : 2, '0')}`
}

export function playbackClock(seconds: number) {
  const ticks = Math.round(Math.max(0, seconds) * 100)
  const minutes = String(Math.floor(ticks / 6000)).padStart(2, '0')
  const remainder = String(Math.floor(ticks / 100) % 60).padStart(2, '0')
  return `${minutes}:${remainder}.${String(ticks % 100).padStart(2, '0')}`
}

/** 旗标里的帧号：与 formatFrame「第 81 帧」同一口径（帧号从 0 起），旗标里省掉「第」字 */
export function frameTag(seconds: number, fps: number, limit: number) {
  return `${Math.min(Math.max(0, Math.round(seconds * fps)), Math.max(0, Math.round(limit * fps) - 1))} 帧`
}

/** 播控已给出时码，标尺优先补充帧号。用像素而非固定百分比给两端的标签让位。 */
export function playheadLabel(seconds: number, fps: number | undefined, limit: number, pct: number, laneWidth: number) {
  const label = fps ? frameTag(seconds, fps, limit) : playbackClock(seconds)
  const width = Math.ceil(textWidth(label, 11) + 16)
  const x = pct * laneWidth / 100
  const edge = x < width / 2 ? 'start' : x > laneWidth - width / 2 ? 'end' : 'mid'
  const left = edge === 'start' ? x : edge === 'end' ? x - width : x - width / 2
  return { label, edge, left, right: left + width }
}

/** 估算一行文字的像素宽（不做 DOM 测量）：CJK 按字号、拉丁按常见字宽，用来决定片段里放得下几级元数据 */
export function textWidth(text: string, size = 12, mono = false) {
  let w = 0
  for (const ch of text) {
    if (mono) w += size * 0.6
    else if (/[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/.test(ch)) w += size
    else if (ch === ' ') w += size * 0.28
    else if (/[A-Z0-9]/.test(ch)) w += size * 0.64
    else w += size * 0.54
  }
  return Math.ceil(w)
}

export const KIND_ICON = {
  text: SemIcons.text,
  image: SemIcons.image,
  video: SemIcons.film,
  audio: SemIcons.audio,
  shape: SemIcons.square,
} as const satisfies Record<SequenceKind, IconSource>

export const TRACK_ICON = {
  ...KIND_ICON,
  background: SemIcons.layers,
} as const

export type TrackVisualKind = keyof typeof TRACK_ICON

export const trackVisualKind = (track: SequenceTrack): TrackVisualKind => {
  const label = `${track.name} ${track.clips[0]?.kind ?? ''}`
  if (/字幕|文字|标题|caption|subtitle|text/i.test(label)) return 'text'
  if (/音频|音乐|audio|music|sound/i.test(label)) return 'audio'
  if (/背景|底图|background/i.test(track.name)) return 'background'
  if (/画面|视频|video/i.test(label)) return 'video'
  const kind = track.clips[0]?.kind
  return kind && kind in TRACK_ICON ? kind : 'background'
}

export const CATEGORY_ICON: Record<TrackCategory, IconSource> = {
  scene: SemIcons.creations,
  text: SemIcons.text,
  shape: SemIcons.square,
  background: SemIcons.layers,
  media: SemIcons.image,
  audio: SemIcons.audio,
}

/** 时间线上的时间：知道帧率就按 MM:SS:FF（规范 §6），不知道就退回到毫秒 */
export const clipTime = (seconds: number, fps: number | undefined) =>
  fps ? toTimecode(seconds * fps, fps) : formatTimecode(seconds, true)

/**
 * 成片轨道采集不到组件名时，后端统一填「序列」（backend/remotion/timeline.mjs），
 * 场景轨上就是一排同名的「序列」。场景轨按序号称呼成「场景 N」，只改显示：
 * 元素匹配（WorkbenchTimeline）和交给 AI 的修改说明仍用原名。
 */
const GENERIC_CLIP_NAME = '序列'
export function displayClip<T extends { name: string }>(clip: T, sceneIndex?: number): T {
  if (sceneIndex !== undefined && clip.name === GENERIC_CLIP_NAME) return { ...clip, name: `场景 ${sceneIndex}` }
  const human = humanClipName(clip.name)
  return human ? { ...clip, name: human } : clip
}

/**
 * 工程里的代码名换成给人看的叫法（N-FE-B：轨道上直接写 shot-1 / Backdrop / score.wav，作者看不懂）。
 *
 * <p>只认几种确定的写法，认不出就返回 null 照原名显示 —— 不猜。只改显示：
 * 元素匹配与交给 AI 的修改说明（{@link spanPrompt}）仍用原名，Agent 才找得到源码里的那个组件。</p>
 */
export function humanClipName(name: string): string | null {
  const n = name.trim()
  const numbered = /^(shot|scene|seq|segment|section|part)[-_ ]?(\d+)$/i.exec(n)
  if (numbered) return `${/^shot$/i.test(numbered[1]) ? '镜头' : '场景'} ${Number(numbered[2])}`
  if (/\.(wav|mp3|m4a|aac|ogg|flac)$/i.test(n)) {
    const base = n.replace(/\.[^.]+$/, '')
    if (/score|music|bgm|song|beat|track/i.test(base)) return '配乐'
    if (/voice|vo\b|narr|dub|speech/i.test(base)) return '配音'
    if (/sfx|fx|whoosh|hit|click/i.test(base)) return '音效'
    return null
  }
  if (/^(backdrop|background|bg)$/i.test(n)) return '背景'
  return null
}

/**
 * 片段 / 元素怎么称呼：文字类先写画面上的字（「单份浓缩」比组件名「Chars」好认），组件名退成副标；
 * 名称本来就是文字截出来的（「每杯 95mg…」）就不再重复一遍文字。
 */
export function clipLabel(item: { name: string; text?: string; kind?: string; category?: string }): { lead: string; sub: string } {
  const text = item.text?.trim() ?? ''
  const machine = /^<?(?:Img|img|Image|Video|Audio|Sequence|AbsoluteFill)>?$/.test(item.name)
  const name = machine ? ({ image: '图片', video: '视频', audio: '音频', text: '文字', shape: '图形' }[item.kind ?? ''] ?? (/<(?:Img|img)>/.test(item.name) ? '图片' : '画面元素')) : item.name
  const fromText = !!text && (text === item.name || (item.name.endsWith('…') && text.startsWith(item.name.slice(0, -1))))
  if (!text || fromText) return { lead: fromText ? text : name, sub: '' }
  const textFirst = item.kind === 'text' || item.category === 'text'
  return textFirst ? { lead: text, sub: machine ? '' : name } : { lead: name, sub: text }
}
