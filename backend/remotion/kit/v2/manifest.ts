/**
 * 框架无关的声明式镜头/轨道清单（Film Manifest）。
 *
 * 将「镜头起止帧、轨道归属、内容哈希与常用设计变量」从任意渲染实现（DOM / SVG / Canvas2D / WebGL / Pixi / p5 / GSAP 等）中抽离出来：
 * 1) 实时预览可直接消费清单秒出多轨分段，不必完全依赖后台逐帧猜测；
 * 2) 按镜头增量代理缓存可直接读取切片与 contentKey，做到单镜改动只重渲该镜头；
 * 3) 与现有 NativeTimeline schemaVersion=1 契约完全互通。
 */
import type { NativeTimeline, NativeTimelineClip } from './native-timeline'

export type FilmShotKind = 'shape' | 'text' | 'audio' | 'image' | 'video'

export interface FilmShotSpec {
  /** 全局唯一的稳定镜头/片段标识（仅建议用字母、数字、下划线、连字符） */
  id: string
  /** 面向创作者的镜头或片段名 */
  label: string
  /** 起始帧（整数，含）；省略时紧接上一个镜头结束帧自动排帧 */
  from?: number
  /** 持续帧数（正整数） */
  durationInFrames: number
  /** 所属轨道名/ID，未填时默认归入 'shots' / '镜头' */
  track?: string | { id: string; name: string }
  /** 片段语义类型，默认 'video' */
  kind?: FilmShotKind
  /** 可选源码定位（形如 `src/shots/Intro.tsx:1:1`） */
  src?: string
  /** 可选内容缓存键（变动后触发该镜头增量代理重渲） */
  contentKey?: string
  /** 可选关联文件列表（相对于项目根，供外部工具计算 contentKey） */
  files?: string[]
}

export interface FilmManifestInput {
  fps: number
  width: number
  height: number
  durationInFrames?: number
  shots: readonly FilmShotSpec[]
  /** 可选全局主题/文案变量（供 UI 面板或脚本读取） */
  tokens?: Record<string, string | number | boolean>
}

export interface NormalizedFilmShot {
  id: string
  label: string
  from: number
  to: number
  durationInFrames: number
  trackId: string
  trackName: string
  kind: FilmShotKind
  src?: string
  contentKey?: string
  files?: string[]
}

export interface FilmManifest {
  schemaVersion: 1
  fps: number
  width: number
  height: number
  durationInFrames: number
  shots: NormalizedFilmShot[]
  tokens?: Record<string, string | number | boolean>
}

export interface ShotSlice {
  id: string
  label: string
  from: number
  to: number
  durationInFrames: number
  contentKey?: string
  files?: string[]
}

export const FILM_MANIFEST_PROP = '__fmFilmManifest' as const
export const FILM_MANIFEST_EVENT = 'fm-manifest-change' as const

const SHOT_KINDS = new Set<FilmShotKind>(['shape', 'text', 'audio', 'image', 'video'])

function normalizeTrack(track: FilmShotSpec['track']): { id: string; name: string } {
  if (!track) return { id: 'shots', name: '镜头' }
  if (typeof track === 'string') {
    const clean = track.trim()
    if (!clean) return { id: 'shots', name: '镜头' }
    return { id: clean.slice(0, 100), name: clean.slice(0, 60) }
  }
  const id = typeof track.id === 'string' && track.id.trim() ? track.id.trim().slice(0, 100) : 'shots'
  const name = typeof track.name === 'string' && track.name.trim() ? track.name.trim().slice(0, 60) : id.slice(0, 60)
  return { id, name }
}

/** 校验并生成规范化 FilmManifest；若省略 from 则按顺序首尾相接自动排帧。 */
export function defineFilmManifest(input: FilmManifestInput): FilmManifest {
  if (!input || typeof input !== 'object') {
    throw new Error('FilmManifest 无效：必须传入对象配置')
  }
  const { fps, width, height } = input
  if (!Number.isFinite(fps) || fps <= 0 || fps > 240) {
    throw new Error(`FilmManifest 无效：fps 必须在 (0, 240] 范围内（收到 ${fps}）`)
  }
  if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) {
    throw new Error(`FilmManifest 无效：width/height 必须是正整数（收到 ${width}×${height}）`)
  }
  if (!Array.isArray(input.shots) || input.shots.length === 0) {
    throw new Error('FilmManifest 无效：shots 必须是非空数组')
  }

  const seenIds = new Set<string>()
  let cursor = 0
  let maxEnd = 0
  const shots: NormalizedFilmShot[] = input.shots.map((raw, idx) => {
    if (!raw || typeof raw.id !== 'string' || !raw.id.trim()) {
      throw new Error(`FilmManifest 第 ${idx + 1} 个镜头缺少有效 id`)
    }
    const id = raw.id.trim()
    if (seenIds.has(id)) {
      throw new Error(`FilmManifest 存在重复镜头 id：「${id}」`)
    }
    seenIds.add(id)
    if (typeof raw.label !== 'string' || !raw.label.trim()) {
      throw new Error(`FilmManifest 镜头「${id}」缺少有效 label`)
    }
    if (!Number.isInteger(raw.durationInFrames) || raw.durationInFrames <= 0) {
      throw new Error(`FilmManifest 镜头「${id}」的 durationInFrames 必须是正整数（收到 ${raw.durationInFrames}）`)
    }
    const from = raw.from === undefined ? cursor : raw.from
    if (!Number.isInteger(from) || from < 0) {
      throw new Error(`FilmManifest 镜头「${id}」的 from 必须是非负整数（收到 ${raw.from}）`)
    }
    const to = from + raw.durationInFrames
    cursor = to
    if (to > maxEnd) maxEnd = to

    const kind: FilmShotKind = raw.kind && SHOT_KINDS.has(raw.kind) ? raw.kind : 'video'
    const track = normalizeTrack(raw.track)
    if (typeof input.durationInFrames === 'number' && Number.isInteger(input.durationInFrames) && to > input.durationInFrames) {
      throw new Error(`FilmManifest 镜头「${id}」越界：结束帧 ${to} 超过总时长 ${input.durationInFrames} 帧`)
    }

    return {
      id,
      label: raw.label.trim().slice(0, 80),
      from,
      to,
      durationInFrames: raw.durationInFrames,
      trackId: track.id,
      trackName: track.name,
      kind,
      ...(raw.src ? { src: raw.src } : {}),
      ...(raw.contentKey ? { contentKey: raw.contentKey } : {}),
      ...(Array.isArray(raw.files) && raw.files.length > 0 ? { files: [...raw.files] } : {}),
    }
  })

  const durationInFrames = input.durationInFrames ?? maxEnd
  if (!Number.isInteger(durationInFrames) || durationInFrames <= 0) {
    throw new Error(`FilmManifest 无效：durationInFrames 必须是正整数（收到 ${durationInFrames}）`)
  }

  return {
    schemaVersion: 1,
    fps,
    width,
    height,
    durationInFrames,
    shots,
    ...(input.tokens ? { tokens: { ...input.tokens } } : {}),
  }
}

/** 转换为现有 NativeTimeline 契约（按轨分组，同轨自动按时间排序且跳过重叠项）。 */
export function manifestToNativeTimeline(manifest: FilmManifest): NativeTimeline {
  const byTrack = new Map<string, { id: string; name: string; shots: NormalizedFilmShot[] }>()
  for (const shot of manifest.shots) {
    let group = byTrack.get(shot.trackId)
    if (!group) {
      group = { id: shot.trackId, name: shot.trackName, shots: [] }
      byTrack.set(shot.trackId, group)
    }
    group.shots.push(shot)
  }

  const tracks: NativeTimeline['tracks'] = []
  for (const group of byTrack.values()) {
    const sorted = [...group.shots].sort((a, b) => a.from - b.from || a.to - b.to)
    const clips: NativeTimelineClip[] = []
    let prevEnd = 0
    for (const s of sorted) {
      if (s.from < prevEnd) continue
      clips.push({
        id: s.id,
        name: s.label,
        kind: s.kind,
        start: s.from / manifest.fps,
        duration: s.durationInFrames / manifest.fps,
      })
      prevEnd = s.to
    }
    if (clips.length > 0) {
      tracks.push({ id: group.id, name: group.name, clips })
    }
  }

  return {
    schemaVersion: 1,
    timeUnit: 'seconds',
    durationSeconds: manifest.durationInFrames / manifest.fps,
    tracks,
  }
}

/** 提取主镜头轨道的无重叠有序切片（用于按镜头增量代理渲染缓存）。 */
export function manifestShotSlices(manifest: FilmManifest, trackId?: string): ShotSlice[] {
  const target = trackId
    ? manifest.shots.filter((s) => s.trackId === trackId)
    : manifest.shots.filter((s) => s.kind !== 'audio')
  const sorted = [...target].sort((a, b) => a.from - b.from || a.to - b.to)
  const slices: ShotSlice[] = []
  let prevEnd = 0
  for (const s of sorted) {
    if (s.from < prevEnd) {
      throw new Error(`FilmManifest 镜头切片存在重叠：「${s.id}」起始帧 ${s.from} 早于上一镜结束帧 ${prevEnd}`)
    }
    slices.push({
      id: s.id,
      label: s.label,
      from: s.from,
      to: s.to,
      durationInFrames: s.durationInFrames,
      ...(s.contentKey ? { contentKey: s.contentKey } : {}),
      ...(s.files ? { files: [...s.files] } : {}),
    })
    prevEnd = s.to
  }
  return slices
}

const manifestOwners = new WeakMap<FilmManifest, number>()

/** 注册声明式清单到当前预览窗口并通知工作台时间线即时刷新。 */
export function registerFilmManifest(manifest: FilmManifest): void {
  if (typeof window === 'undefined') return
  const count = manifestOwners.get(manifest) ?? 0
  manifestOwners.set(manifest, count + 1)
  const store = window as unknown as Record<string, unknown>
  if (store[FILM_MANIFEST_PROP] !== manifest) {
    store[FILM_MANIFEST_PROP] = manifest
    window.dispatchEvent(new CustomEvent(FILM_MANIFEST_EVENT, { detail: manifest }))
  }
}

/** 清理已注册的清单；若传 expected 则仅在该实例引用归零且仍是当前清单时才移除。 */
export function clearFilmManifest(expected?: FilmManifest): void {
  if (typeof window === 'undefined') return
  const store = window as unknown as Record<string, unknown>
  if (expected) {
    const next = (manifestOwners.get(expected) ?? 1) - 1
    if (next > 0) {
      manifestOwners.set(expected, next)
      return
    }
    manifestOwners.delete(expected)
    if (store[FILM_MANIFEST_PROP] !== expected) return
  }
  delete store[FILM_MANIFEST_PROP]
  window.dispatchEvent(new CustomEvent(FILM_MANIFEST_EVENT, { detail: null }))
}
