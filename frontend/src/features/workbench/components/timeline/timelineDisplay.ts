import { SemIcons, type IconSource } from '@/shared/icons/UiIcon'
import type { SequenceKind, SequenceTrack, TrackCategory } from '@/features/workbench/model/sequenceManifest'
import { formatTimecode } from '@/features/workbench/model/timeRange'
import { toTimecode } from '@/features/workbench/model/liveEdit'
import { CATEGORY_LABEL, type SpanElement } from '@/features/workbench/model/timelineGroups'

export const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))

/** 右开区间取末帧，结束点在两帧之间时也不退到前一帧。 */
export function lastFrameOfRange(start: number, end: number, fps?: number) {
  const at = fps && Number.isFinite(fps) && fps > 0 ? (Math.ceil(end * fps - 1e-7) - 1) / fps : end - 0.001
  return Math.max(start, at)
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

/** 按轨道槽宽度分档决定缩略帧数量，兼顾 16:9 比例观感与避免微小缩放反复重绘。 */
export function filmstripSampleCount(laneWidth: number): number {
  if (!(laneWidth > 0) || !Number.isFinite(laneWidth)) return 10
  const ideal = Math.round(laneWidth / 88)
  const even = Math.round(ideal / 2) * 2
  return clamp(even, 6, 16)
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

/** 交给 AI 的那句话：时间范围、帧号、范围里每个元素的名称 / 文字 / 源码位置一起带上 */
export function spanPrompt(span: { start: number; end: number }, elements: SpanElement[], _fps: number | undefined, ask: string) {
  const range = `第 ${span.start.toFixed(2)} 秒到第 ${span.end.toFixed(2)} 秒`
  const list = elements.map((e) => {
    const { lead, sub } = clipLabel(e)
    return `${CATEGORY_LABEL[e.category]}「${lead}」${sub ? `（${sub}）` : ''}${e.src ? `，源码 ${e.src}` : ''}`
  })
  return `修改 ${range} 之间的画面（这是改动范围，不是目标片长）。${list.length ? `这段里出现的元素：${list.join('、')}。` : ''}只改这段时间里的内容，其余时间保持不变。要求：${ask}`
}
