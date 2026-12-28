/**
 * 预览壳的登记处：项目入口调用的 registerRoot、Root 里渲染的 <Composition>、
 * 播放时登记的片段（Sequence），都记在这里，供预览壳与探针读取。
 *
 * 由 remotion 薄壳（server.mjs 里的 fm:remotion-shim）与预览壳共用；只有这一个实例。
 */
import type { ComponentType } from 'react'

type Listener = () => void
const listeners = new Set<Listener>()
const notify = () => { for (const fn of listeners) fn() }
export function subscribe(fn: Listener) { listeners.add(fn); return () => { listeners.delete(fn) } }

/* ── 根组件 ── */
let root: ComponentType | null = null
export function setRoot(component: ComponentType) { root = component; notify() }
export function getRoot() { return root }

/* ── Composition ── */
export interface CompositionEntry {
  id: string
  component?: ComponentType<Record<string, unknown>>
  lazyComponent?: () => Promise<{ default: ComponentType<Record<string, unknown>> }>
  durationInFrames?: number
  fps?: number
  width?: number
  height?: number
  defaultProps?: Record<string, unknown>
  calculateMetadata?: (args: { defaultProps: Record<string, unknown>; props: Record<string, unknown>; abortSignal: AbortSignal; compositionId: string }) => Promise<Record<string, unknown>> | Record<string, unknown>
}
/**
 * 两份 props 内容是否相同：普通对象 / 数组逐项比，函数、组件等按引用比。
 * 工程里常写 `defaultProps={{}}`，Root 每渲染一次就是新对象；只按引用比会判成「变了」，
 * 登记 → 通知 → 重渲染 → 再登记，最后 React 报 Maximum update depth exceeded（2026-11-26 实测）。
 */
export function samePropsValue(a: unknown, b: unknown, depth = 0): boolean {
  if (Object.is(a, b)) return true
  if (depth > 8 || typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const plain = (v: object) => { const p = Object.getPrototypeOf(v); return p === Object.prototype || p === Array.prototype || p === null }
  if (!plain(a) || !plain(b)) return false
  const ka = Object.keys(a)
  const kb = Object.keys(b)
  if (ka.length !== kb.length) return false
  for (const k of ka) {
    if (!Object.prototype.hasOwnProperty.call(b, k)) return false
    if (!samePropsValue((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], depth + 1)) return false
  }
  return true
}

let compositions = new Map<string, CompositionEntry>()
export function registerComposition(props: CompositionEntry) {
  const prev = compositions.get(props.id)
  /* 按内容去重：Root 每次重渲染都会再登记一遍，内容没变就不通知，免得来回刷新 */
  if (prev && prev.component === props.component && prev.lazyComponent === props.lazyComponent
    && prev.durationInFrames === props.durationInFrames && prev.fps === props.fps
    && prev.width === props.width && prev.height === props.height
    && samePropsValue(prev.defaultProps, props.defaultProps) && prev.calculateMetadata === props.calculateMetadata) return
  compositions = new Map(compositions).set(props.id, { ...props })
  notify()
}
export function unregisterComposition(id: string) {
  if (!compositions.has(id)) return
  compositions = new Map(compositions)
  compositions.delete(id)
  notify()
}
export function getCompositions() { return compositions }

/* ── 片段（播放时由 Sequence 登记，探针用它找「这个元素属于哪一段」） ── */
export interface SequenceEntry {
  id: string
  parent: string | null
  displayName?: string
  type: string
  from: number
  trimBefore?: number | null
  fmDeclaredDuration?: number | null
  duration: number
  src?: string
  /** JSX 源码位置。src 是媒体 URL，不能传给选中命令。 */
  fmSource?: string
  fmChildType?: unknown
  playbackRate?: number
  startMediaFrom?: number
  refForOutline?: { current: Element | null } | null
  showInTimeline?: boolean
  singleChildComponent?: unknown
  fmNativeTrack?: {id: string; name: string}
  fmNativeKind?: 'shape' | 'text' | 'audio' | 'image' | 'video'
}
const sequences = new Map<string, SequenceEntry>()
const sequenceListeners = new Set<Listener>()
export function onSequencesChange(fn: Listener) { sequenceListeners.add(fn); return () => { sequenceListeners.delete(fn) } }
export function registerSequence(seq: SequenceEntry) { sequences.set(seq.id, seq); for (const fn of sequenceListeners) fn() }
export function unregisterSequence(id: string) {
  if (!sequences.delete(id)) return
  names.delete(id)
  for (const fn of sequenceListeners) fn()
}
export function getSequences() { return sequences }

/** 优先取登记时的源码位置，老版本的登记器也可从当前帧补到。 */
export function sequenceSource(seq: SequenceEntry) {
  if (seq.type === 'audio' || seq.fmNativeKind === 'audio') return undefined
  if (typeof seq.fmSource === 'string' && seq.fmSource) return seq.fmSource
  const host = seq.refForOutline?.current
  return host?.getAttribute('data-fm-src') ?? host?.querySelector('[data-fm-src]')?.getAttribute('data-fm-src') ?? undefined
}

/**
 * 是不是用户意义上的「片段」：Remotion 4.0.519 的可交互组件（<AbsoluteFill>、<Interactive.Div>…）
 * 也会登记成 sequence，供 Studio 选中描边用；它们不是时间上的分段，不进轨道。媒体（视频、音频、图片）保留。
 */
export function isTimelineSequence(seq: SequenceEntry): boolean {
  if (seq.showInTimeline === false) return false
  if (seq.type !== 'sequence') return true
  return !(seq.displayName ?? '').startsWith('<')
}

/** 片段名：没起名字的用它唯一的子组件名（<Sequence><Hook/></Sequence> → Hook），同出片时的轨道采集 */
export function sequenceName(seq: SequenceEntry): string {
  const child = seq.singleChildComponent as { displayName?: unknown; name?: unknown } | null
  const name = child?.displayName || child?.name
  return seq.displayName || (typeof name === 'string' && name) || '片段'
}

/* 补到的片段名（来自组件树，见 probe.sequenceNamesFromTree）：轨道与属性小窗共用 */
const names = new Map<string, string>()
export function setDisplayName(id: string, name: string) { names.set(id, name) }
export function displayNameOf(id: string) { return names.get(id) }

export function declaredDuration(row: SequenceEntry) {
  return row.fmDeclaredDuration === null ? Infinity : row.fmDeclaredDuration ?? row.duration
}

/** 先按父级时钟定位，再与所有祖先的显示窗口求交。布局容器只参与计时。 */
export function timelinePlacement(seq: SequenceEntry, rows = sequences) {
  const chain: SequenceEntry[] = []
  const seen = new Set<string>()
  let current: SequenceEntry | undefined = seq
  while (current) {
    if (seen.has(current.id)) return null
    seen.add(current.id)
    chain.push(current)
    if (!current.parent) break
    current = rows.get(current.parent)
    // 挂载期间父级可能还未登记，下一轮再发送，避免先把相对时间当成绝对时间。
    if (!current) return null
  }
  let offset = 0
  let start = 0
  let end = Infinity
  let parent: string | null = null
  for (const row of chain.reverse()) {
    const from = offset + row.from
    start = Math.max(start, from)
    end = Math.min(end, from + declaredDuration(row))
    offset = from - (row.trimBefore ?? 0)
    if (row !== seq && isTimelineSequence(row)) parent = row.id
  }
  if (!Number.isFinite(end) || !(end > start)) return null
  return {parent, from: start, duration: end - start}
}
