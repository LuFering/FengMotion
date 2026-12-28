import { cachedPublicPeaks } from './audioPeaks'
import { isTimelineSequence, timelinePlacement, sequenceName, type SequenceEntry } from './registry'
import type { TrackSample } from '../../src/features/workbench/model/livePreviewProtocol'

/** Player 与离屏 Thumbnail 分别分配随机 ID，按可见祖先、声明和同名序号对齐。 */
export function trackKeys(rows: Map<string, SequenceEntry>) {
  const keys = new Map<string, string>()
  const counts = new Map<string, number>()
  const keyOf = (row: SequenceEntry): string => {
    const known = keys.get(row.id)
    if (known) return known
    const at = timelinePlacement(row, rows)
    if (!at) return ''
    const parent = at.parent && rows.get(at.parent)
    const base = (parent ? keyOf(parent) : '') + ['', row.type, encodeURIComponent(sequenceName(row)), at.from, at.duration].join(':')
    const index = counts.get(base) ?? 0
    counts.set(base, index + 1)
    const key = base + ':' + index
    keys.set(row.id, key)
    return key
  }
  for (const row of rows.values()) if (isTimelineSequence(row)) keyOf(row)
  return keys
}

// 纯色片段可直接取色。图文、视频等复杂片段由工作台画类型图标，不克隆 DOM。
function solidSwatch(node: Element): string | undefined {
  if (node.childElementCount || node.textContent?.trim()) return
  const style = getComputedStyle(node)
  if (style.backgroundImage !== 'none' || style.backgroundColor === 'rgba(0, 0, 0, 0)') return
  const canvas = document.createElement('canvas')
  canvas.width = 4
  canvas.height = 4
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.fillStyle = style.backgroundColor
  ctx.fillRect(0, 0, 4, 4)
  return canvas.toDataURL()
}

/** 独立登记离屏画面。只采每个片段的元数据，不移动实际播放头。 */
export function createTrackSampler() {
  const rows = new Map<string, SequenceEntry>()
  const samples = new Map<string, TrackSample>()
  const audioSources = new Map<string, TrackSample[]>()
  const surfaces = new WeakSet<Element>()
  let keys = new Map<string, string>()
  let dirty = true
  const manager = {
    sequences: [],
    registerSequence: (row: SequenceEntry) => { rows.set(row.id, row); dirty = true },
    unregisterSequence: (id: string) => { rows.delete(id); dirty = true },
  }
  function* visit(frame: number, step: number, root: Element) {
    if (dirty) { keys = trackKeys(rows); dirty = false }
    // AbsoluteFill 等布局组件也会登记，必须和 Player 一样跳过这些中间层。
    const placements = new Map([...keys.keys()].map(id => [id, timelinePlacement(rows.get(id)!, rows)!]))
    for (const [id, key] of keys) {
      yield
      const row = rows.get(id)
      const at = placements.get(id)
      if (!row || !at) continue
      const wrapper = row.refForOutline?.current
      // 单一图片、视频或纯色背景由具名序列代表，画布和矢量图仍独立采集。
      let leaf = wrapper
      if (row.type === 'sequence' && row.displayName && wrapper) {
        while (leaf?.childElementCount === 1 && !leaf.firstElementChild?.matches('audio')) {
          leaf = leaf.firstElementChild
          if (!leaf || leaf.matches('svg, img, video, canvas')) break
        }
        if (leaf && leaf !== wrapper && !leaf.matches('canvas, svg') && (leaf.matches('img, video') ||
          (!leaf.childElementCount && !leaf.textContent?.trim()))) surfaces.add(leaf)
      }
      if (samples.has(key) || samples.size >= 160) continue
      if (frame < at.from || frame >= at.from + at.duration || frame + step <= at.from + at.duration / 2) continue
      if (row.type === 'audio' && row.src && !row.startMediaFrom && (row.playbackRate ?? 1) === 1) {
        const src = URL.parse(row.src, location.href)
        if (src?.origin === location.origin && src.pathname.startsWith('/public/')) {
          const sample: TrackSample = { order: 0 }
          samples.set(key, sample)
          if (audioSources.has(src.href) || audioSources.size < 8) {
            audioSources.set(src.href, [...(audioSources.get(src.href) ?? []), sample])
          }
        }
        continue
      }
      const node = wrapper
      if (!(node instanceof HTMLElement) || !root.contains(node) || row.fmNativeTrack) continue
      // 同层序列可能隔着不同布局容器，按实际 DOM 先后比较，不能只取各自父节点内的下标。
      let order = 0
      for (const peer of rows.values()) {
        const other = peer.refForOutline?.current
        if (other && peer.type === row.type && placements.get(peer.id)?.parent === at.parent &&
          (node.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_PRECEDING)) order++
      }
      const sample: TrackSample = { order }
      samples.set(key, sample)
      // 同时段且只有单个媒体子项的透明壳只保留一行。混合图文或带背景时仍独立显示。
      const children = [...rows.values()].filter(child => placements.get(child.id)?.parent === id)
      const child = children[0]
      const style = getComputedStyle(node)
      if (children.length === 1 && !node.textContent?.trim() && style.backgroundImage === 'none' && style.backgroundColor === 'rgba(0, 0, 0, 0)') {
        const media = child.refForOutline?.current
        if (child.type === 'audio' && [...node.children].every(el => el.tagName === 'AUDIO')) sample.singleMedia = 'audio'
        if (media && (child.type === 'image' || child.type === 'video') && leaf === media) {
          sample.singleMedia = child.type
        }
      }
      if (leaf && !sample.singleMedia) sample.image = solidSwatch(leaf)
    }
  }
  async function finish(signal: AbortSignal) {
    for (const [src, targets] of audioSources) {
      if (signal.aborted) return
      if (targets[0].audio) continue
      const result = await cachedPublicPeaks(src, signal)
      if (signal.aborted) return
      if (result.peaks) for (const target of targets) target.audio = result
    }
    return Object.fromEntries(samples)
  }
  return { manager, visit, surfaces, finish }
}
