import { createPlaybackClock } from '../../model/playbackClock'
import { publishSignal } from '@/shared/lib/islandSignals'
import { CLIP_NAME_MAX_LEN, cleanTrackText, qualifiedName } from '../../../../../../backend/remotion/clip-path.mjs'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { HybridPlayback } from '../../model/hybridPlayback'
import { usePlaybackPreference } from '../../model/playbackPreferences'
import { studioHttpApi } from '@/api'
import { projectNotFound } from '@/api/errors'
import { captureWorktreeFrame } from '@/api/sourceRender'
import type { SequenceEntry, SequenceTrack, TrackCategory } from '@/features/workbench/model/sequenceManifest'
import { categoryOf } from '@/features/workbench/model/timelineGroups'
import { diffLayers } from '@/features/workbench/model/layerChanges'
import { useWorktreeState } from './useWorktreeState'
import {
  isLiveEvent, type LiveCommand, type LiveCompositionMeta, type LiveElementInfo, type LiveLayerItem, type LiveRect, type LiveSequence, type TrackSample,
} from '@/features/workbench/model/livePreviewProtocol'

/** 心跳间隔：后端 10 分钟没收到就回收预览进程（契约 live-preview.md） */
const HEARTBEAT_MS = 120_000
/** 已建立实时连接后，连续心跳失败达到此阈值才断开并清空 iframe（单次瞬时抖动保活） */
export const HEARTBEAT_FAILURE_THRESHOLD = 2
/** 实时预览进程的租约：模块级，所有 hook 实例共用 */
const livePreviewLeases = createPreviewLeaseTracker()

export interface LivePreviewConn {
  key: string
  url: string | null
  message: string
}

/**
 * 计算心跳/启动失败后的下一连接状态：
 * - 若当前项目尚未有存活 url（首次启动）→ 立即进入失败态；
 * - 若已有存活 url，且非 `not_found`，且连续失败次数未达阈值 → 保留当前 url，不撕毁正在运行的 iframe。
 */
export function nextConnAfterHeartbeatFailure(args: {
  prev: LivePreviewConn | null
  connKey: string
  consecutiveFailures: number
  isNotFound: boolean
  message: string
  devUrl?: string | null
}): LivePreviewConn {
  const { prev, connKey, consecutiveFailures, isNotFound, message, devUrl } = args
  if (devUrl) {
    return prev?.key === connKey && prev.url === devUrl ? prev : { key: connKey, url: devUrl, message: '' }
  }
  const alreadyLive = Boolean(prev && prev.key === connKey && prev.url)
  if (alreadyLive && !isNotFound && consecutiveFailures < HEARTBEAT_FAILURE_THRESHOLD) {
    return prev!
  }
  return { key: connKey, url: null, message }
}

/**
 * 卸载或切换实时预览连接时，结算并清空所有挂起的截帧 Promise，避免调用方永远挂死。
 */
export function settlePendingCaptures(
  pending: Map<string, (r: LiveCaptureResult) => void>,
  frame = 0,
  message = '实时预览已关闭',
): number {
  if (pending.size === 0) return 0
  const callbacks = [...pending.values()]
  pending.clear()
  for (const done of callbacks) {
    done({ ok: false, message, frame })
  }
  return callbacks.length
}

export interface InFlightCaptureAbort {
  controller: AbortController
  settle: (message?: string) => void
}

/** 断开、重连或卸载时中断所有在途后台取帧请求，并立即结算挂起 Promise。 */
export function abortInFlightCaptures(
  inFlight: Set<InFlightCaptureAbort>,
  message = '实时预览已关闭',
): number {
  if (inFlight.size === 0) return 0
  const entries = [...inFlight]
  inFlight.clear()
  for (const entry of entries) {
    try {
      entry.controller.abort()
    } catch {
      // ignore abort error
    }
    entry.settle(message)
  }
  return entries.length
}

/** box：选中框在工作台页面里的位置（像素），工具条贴着它摆 */
export type LiveSelection =
  | { kind: 'element'; fromTimeline?: boolean; element: LiveElementInfo; anchor: { x: number; y: number }; box: PageBox; stale?: boolean }
  | { kind: 'region'; rect: LiveRect; frame: number; anchor: { x: number; y: number }; box: PageBox; stale?: boolean }

export interface PageBox { left: number; top: number; width: number; height: number }

/** 预览窗口「源码已更新」遮罩与元素轨采集的时间线状态：reloading = 遮罩显示中；layersPending = 采集未回，时间线锁定 */
export interface LiveRefreshState { reloading: boolean; layersPending: boolean }

/**
 * `reloading` 之后预览窗口可能不再发 `ready`（编译失败、没有合成、运行时抛错都在刷新后直接报错）。
 * 这几类事件必须同时结束遮罩与采集，否则「源码已更新」遮罩卡死、时间线一直锁着。
 */
export function clearRefreshOnTerminalError(state: LiveRefreshState): LiveRefreshState {
  return state.reloading || state.layersPending ? { reloading: false, layersPending: false } : state
}

/**
 * 预览进程的租约计数（模块级）：同一 `connKey` 被多个 hook 实例（React StrictMode 瞬时卸载重挂载、
 * Suspense 隐藏后重新挂载）共用时，只有最后一个持有者释放后才真正通知后端停掉进程。
 * `markStarted` 由真正向后端发起启动的那一处调用；没启动过的 key 释放时不停任何进程。
 */
export function createPreviewLeaseTracker() {
  const holders = new Map<string, number>()
  const started = new Set<string>()
  const inFlight = new Map<string, Set<Promise<unknown>>>()
  const stopping = new Map<string, Promise<void>>()
  const awaitInFlight = async (key: string) => {
    for (;;) {
      const pending = inFlight.get(key)
      if (!pending || pending.size === 0) return
      await Promise.allSettled([...pending])
    }
  }
  return {
    markStarted(key: string) { started.add(key) },
    acquire(key: string) { holders.set(key, (holders.get(key) ?? 0) + 1) },
    holdersOf(key: string) { return holders.get(key) ?? 0 },
    trackRequest(key: string, req: Promise<unknown>) {
      let set = inFlight.get(key)
      if (!set) { set = new Set(); inFlight.set(key, set) }
      const settled = req.then(() => undefined, () => undefined)
      set.add(settled)
      void settled.then(() => {
        set.delete(settled)
        if (set.size === 0 && inFlight.get(key) === set) inFlight.delete(key)
      })
    },
    awaitStop(key: string): Promise<void> { return stopping.get(key) ?? Promise.resolve() },
    /** 释放一次；返回 true 表示这是最后一个持有者且确实启动过 —— 调用方应停掉后端进程。 */
    release(key: string) {
      const left = (holders.get(key) ?? 1) - 1
      if (left > 0) { holders.set(key, left); return false }
      holders.delete(key)
      return started.delete(key)
    },
    /** 等在途启动/保活请求完成后再真正发 DELETE，防止晚到的 POST 反向拉起进程。 */
    runStop(key: string, stop: (key: string) => void | Promise<unknown>): Promise<void> {
      const prev = stopping.get(key) ?? Promise.resolve()
      const task = prev.then(async () => {
        await awaitInFlight(key)
        if ((holders.get(key) ?? 0) > 0) { started.add(key); return }
        await Promise.resolve(stop(key)).catch(() => undefined)
      })
      stopping.set(key, task)
      const clearStopping = () => { if (stopping.get(key) === task) stopping.delete(key) }
      void task.then(clearStopping, clearStopping)
      return task
    },
    /** 直接丢弃（开发环境直连地址没有后端进程，不释放） */
    forget(key: string) { holders.delete(key); started.delete(key) },
  }
}

/**
 * 释放延迟的决策：StrictMode 的「卸载 → 立刻重挂载」发生在同一个同步提交里，
 * 卸载时不能马上停掉进程。等微任务排空后再看：仍有持有者就只是计数减一，否则真正释放。
 */
export function schedulePreviewRelease(args: {
  key: string
  tracker: ReturnType<typeof createPreviewLeaseTracker>
  stop: (key: string) => void | Promise<unknown>
  /** 测试可注入；默认 queueMicrotask */
  defer?: (fn: () => void) => void
}): void {
  const { key, tracker, stop, defer = (fn) => queueMicrotask(fn) } = args
  defer(() => { if (tracker.release(key)) void tracker.runStop(key, stop) })
}

/* ── 历史源码快照预览：进程租约与可见态保活（与实时预览同一套规则） ── */

/** 历史快照预览的保活间隔：与实时预览一致（后端 10 分钟没收到就回收预览进程） */
export const HISTORICAL_PREVIEW_HEARTBEAT_MS = 120_000

type HistoricalPreviewTask = Pick<ReturnType<typeof studioHttpApi>['task'], 'startHistoricalLivePreview' | 'stopHistoricalLivePreview'>

interface HistoricalPreviewLease {
  users: number
  failed: boolean
  start: Promise<string | null>
  inFlight: Set<Promise<unknown>>
}

/**
 * 历史快照预览进程的租约表：同一 (项目, 版本) 被多处同时打开时共用一次启动，
 * 最后一个使用者释放时通知后端停掉进程。
 *
 * - 启动失败（reject 或返回空 url）后再次 acquire 会摘除失败租约并重新发起启动，避免重试失效；
 * - 保活 renew 挂入同一租约，释放时先等在途 start/renew 落定再发 DELETE，同时新启动等待上一轮 DELETE 结束，
 *   防止关闭后晚到的 POST 重新拉起后端进程。
 */
export function createHistoricalPreviewLeases(task: HistoricalPreviewTask) {
  const leases = new Map<string, HistoricalPreviewLease>()
  const stopping = new Map<string, Promise<void>>()
  const trackStop = (leaseKey: string, run: () => Promise<void>) => {
    const prev = stopping.get(leaseKey) ?? Promise.resolve()
    const next = prev.then(run, run)
    stopping.set(leaseKey, next)
    const clearStopping = () => { if (stopping.get(leaseKey) === next) stopping.delete(leaseKey) }
    void next.then(clearStopping, clearStopping)
    return next
  }
  const awaitInFlight = async (lease: HistoricalPreviewLease) => {
    for (;;) {
      if (lease.inFlight.size === 0) return
      await Promise.allSettled([...lease.inFlight])
    }
  }
  const acquire = (projectId: string, version: number) => {
    const leaseKey = `${projectId}:${version}`
    let lease = leases.get(leaseKey)
    /* 失败租约不复用（重试必须发起新请求）；先排入旧进程清理，再在其后启动新请求 */
    if (lease && lease.failed) {
      const stale = lease
      leases.delete(leaseKey)
      if (stale.users === 0) {
        void trackStop(leaseKey, async () => {
          await stale.start.then(() => undefined, () => undefined)
          await awaitInFlight(stale)
          await task.stopHistoricalLivePreview(projectId, version).catch(() => undefined)
        })
      }
      lease = undefined
    }
    if (!lease) {
      const prevStop = stopping.get(leaseKey)
      const created: HistoricalPreviewLease = {
        users: 0,
        failed: false,
        inFlight: new Set(),
        start: Promise.resolve(null),
      }
      const launch = prevStop
        ? prevStop.then(() => task.startHistoricalLivePreview(projectId, version))
        : task.startHistoricalLivePreview(projectId, version)
      created.start = launch.then(
        (status) => {
          if (!status.url) created.failed = true
          return status.url
        },
        (error) => {
          created.failed = true
          throw error
        },
      )
      lease = created
      leases.set(leaseKey, lease)
    }
    const owned = lease
    owned.users += 1
    let released = false
    return {
      start: owned.start,
      renew: (): Promise<string | null> => {
        if (released || leases.get(leaseKey) !== owned || owned.users <= 0) return Promise.resolve(null)
        const req = task.startHistoricalLivePreview(projectId, version).then(
          (status) => status.url ?? null,
          () => null,
        )
        owned.inFlight.add(req)
        void req.then(() => { owned.inFlight.delete(req) })
        return req
      },
      release: () => {
        if (released) return
        released = true
        owned.users -= 1
        if (owned.users !== 0) return
        /* 启动成功与失败走同一条结算：等在途 start/renew 全部落定后再摘表并停掉后端进程 */
        const settle = async () => {
          await awaitInFlight(owned)
          if (leases.get(leaseKey) !== owned || owned.users !== 0) return
          leases.delete(leaseKey)
          await trackStop(leaseKey, () => task.stopHistoricalLivePreview(projectId, version).catch(() => undefined))
        }
        void owned.start.then(settle, settle)
      },
    }
  }
  return { acquire, leases }
}

export interface KeepAliveEnv {
  intervalMs?: number
  hidden: () => boolean
  watch: (onVisible: () => void) => () => void
  setInterval: (fn: () => void, ms: number) => unknown
  clearInterval: (timer: unknown) => void
}

const browserKeepAliveEnv = (): KeepAliveEnv => ({
  hidden: () => typeof document !== 'undefined' && document.hidden,
  watch: (onVisible) => {
    if (typeof document === 'undefined') return () => {}
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  },
  setInterval: (fn, ms) => window.setInterval(fn, ms),
  clearInterval: (timer) => window.clearInterval(timer as number),
})

/**
 * 可见态保活：页面可见时每 `intervalMs` 续期一次，切回前台时立刻续期一次；
 * 页面隐藏时不续期，让后端空闲回收照常生效。返回停止函数。
 */
export function startKeepAlive(renew: () => unknown, env: Partial<KeepAliveEnv> = {}): () => void {
  const e: KeepAliveEnv = { ...browserKeepAliveEnv(), ...env }
  const tick = () => { if (!e.hidden()) renew() }
  const timer = e.setInterval(tick, e.intervalMs ?? HISTORICAL_PREVIEW_HEARTBEAT_MS)
  const unwatch = e.watch(tick)
  return () => { e.clearInterval(timer); unwatch() }
}

/** 写回源码的状态：pending = 等预览服务回话；error = 上一次没写成 */
export interface CommitState { pending: boolean; error: { code?: string; message: string } | null }

/** 元素轨上的片段 id 前缀：轨道点选时据此认出「这是一个画面元素」，要去画面里选中它 */
export const LAYER_CLIP_PREFIX = 'el:'

/** 纯 JS 确定性 128-bit 哈希：深层嵌套路径过长时压缩片段 ID，满足 CreationScope 长度上限。 */
function hashClipIdentity(input: string): string {
  let h1 = 0x811c9dc5
  let h2 = 0x9e3779b9
  let h3 = 0x85ebca6b
  let h4 = 0xc2b2ae35
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 0x01000193)
    h2 = Math.imul(h2 ^ (c + i), 0x01000193)
    h3 = Math.imul(h3 ^ (c ^ (i * 31)), 0x27d4eb2d)
    h4 = Math.imul(h4 ^ ((c << 1) ^ i), 0x165667b1)
  }
  return [h1, h2, h3, h4].map((v) => (v >>> 0).toString(16).padStart(8, '0')).join('')
}

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/** 只有离屏采样已确认纯媒体、且子项与容器时间完全一致时才合并。 */
export function mergeMediaWrappers(sequences: LiveSequence[]) {
  const merged = new Map<string, LiveSequence>()
  const removed = new Set<string>()
  for (const parent of sequences) {
    if (!parent.sample?.singleMedia || parent.fmNativeTrack) continue
    const children = sequences.filter(s => s.parent === parent.id)
    const child = children[0]
    if (children.length !== 1 || child.fmNativeTrack || child.type !== parent.sample.singleMedia ||
      child.from !== parent.from || child.duration !== parent.duration) continue
    merged.set(parent.id, { ...parent, type: child.type, mediaName: child.name, sample: { ...parent.sample, audio: child.sample?.audio } })
    removed.add(child.id)
  }
  return sequences.filter(s => !removed.has(s.id)).map(s => merged.get(s.id) ?? s)
}

/**
 * 实时数据 → 时间线轨道，规则与出片时的轨道采集一致（backend/remotion/timeline.mjs）：
 * - 片段（Sequence）按嵌套深度分「场景层 1 / 场景层 2 …」，媒体按类型分「视频 / 图片 / 音频」；
 * - 画面元素按真正出现的帧段、按类别（文字 / 图形 / 背景 / 图片与视频）排轨，同时出现的分到同类的不同轨；
 * - 片段引用身份沿可见祖先链分层生成，父子同名、不同父级下同名或挂载顺序变化均保持稳定且不冲突；
 * - 同组同名重叠场景子片段按最短足以区分所有重叠兄弟的可见祖先路径命名（如「父名 · 片段名」或「左区 · 卡片 · 标签」），保留原始 ID。
 * 同一组内按起点排，放进第一条放得下的轨（同一轨内不重叠）。
 */
function buildLiveTracks(sequences: LiveSequence[], fps: number, layers: LiveLayerItem[] = [], durationInFrames?: number): { tracks: SequenceTrack[]; clipSeqIds: Map<string, string> } {
  sequences = mergeMediaWrappers(sequences)
  const clipSeqIds = new Map<string, string>()
  const byId = new Map(sequences.map((s) => [s.id, s]))
  const limit = typeof durationInFrames === 'number' && Number.isFinite(durationInFrames) && durationInFrames > 0
    ? durationInFrames : null
  const clipFrames = (s: LiveSequence) => {
    if (!Number.isFinite(s.from) || !Number.isFinite(s.duration)) return null
    const start = Math.max(0, s.from)
    const rawEnd = s.from + s.duration
    const end = limit !== null ? Math.min(limit, rawEnd) : rawEnd
    const duration = end - start
    return duration > 0 ? { start, duration } : null
  }
  const ancestorsOf = (s: LiveSequence): LiveSequence[] => {
    const chain: LiveSequence[] = [s]
    const seen = new Set<string>([s.id])
    for (let p = s.parent ? byId.get(s.parent) : undefined; p && !seen.has(p.id); p = p.parent ? byId.get(p.parent) : undefined) {
      seen.add(p.id)
      chain.push(p)
    }
    chain.reverse()
    return chain
  }
  const nodeSignature = (s: LiveSequence, startFrame: number, durationFrames: number, rawName: string) =>
    JSON.stringify([s.type, rawName, startFrame, durationFrames, s.fmNativeTrack?.id ?? null, s.fmNativeKind ?? null])

  /* group：同组的片段排进同一套轨；label：轨名（同组多条时加序号） */
  type Pending = {
    group: string
    label: string
    category: TrackCategory
    order: number
    stackOrder?: number
    sortKey: string
    ancestorNames: string[]
    clip: SequenceEntry
  }
  const pending: Pending[] = []
  const MEDIA = { video: ['视频', 'media', 900], image: ['图片', 'media', 901], audio: ['音频', 'audio', 950] } as const

  // 先整理有效序列，按嵌套深度从浅到深分配祖先链身份，避免子级先挂载时扰乱父级同名序号。
  const prepared = sequences.flatMap((seq, index) => {
    const frames = clipFrames(seq)
    if (!frames) return []
    const chain = ancestorsOf(seq)
    const parentSeq = chain.length > 1 ? chain[chain.length - 2] : null
    const rawName = cleanTrackText(seq.name, CLIP_NAME_MAX_LEN, '序列')
    const ancestorNames = chain
      .slice(0, -1)
      .filter((node) => clipFrames(node) !== null)
      .map((node) => cleanTrackText(node.name, CLIP_NAME_MAX_LEN, ''))
      .filter(Boolean)
    return [{ seq, index, frames, chain, depth: chain.length, parentSeq, rawName, ancestorNames, sig: nodeSignature(seq, frames.start, frames.duration, rawName) }]
  })
  const byDepth = [...prepared].sort((a, b) => a.depth - b.depth || a.index - b.index)
  // Remotion 的注册 id 在每次挂载时重建。用同一源码内的祖先路径、名称、时段与同路径序号恢复引用。
  const identities = new Map<string, string>()
  const occurrences = new Map<string, number>()
  const fallbackParentIdentity = (chain: LiveSequence[]) =>
    chain.slice(0, -1).map((node) => {
      const f = clipFrames(node)
      return nodeSignature(node, f?.start ?? Math.max(0, node.from), f?.duration ?? Math.max(0, node.duration), cleanTrackText(node.name, CLIP_NAME_MAX_LEN, '序列'))
    }).join('>')
  for (const item of byDepth) {
    const parentIdentity = item.parentSeq
      ? (identities.get(item.parentSeq.id) ?? fallbackParentIdentity(item.chain))
      : ''
    const baseKey = parentIdentity ? `${parentIdentity}>${item.sig}` : item.sig
    const ordinal = occurrences.get(baseKey) ?? 0
    occurrences.set(baseKey, ordinal + 1)
    identities.set(item.seq.id, `${baseKey}:${ordinal}`)
  }

  for (const item of prepared) {
    const { seq, frames, depth, rawName, ancestorNames } = item
    const media = seq.type === 'audio' || seq.type === 'video' || seq.type === 'image' ? MEDIA[seq.type] : null
    const native = seq.fmNativeTrack
    const kind = seq.fmNativeKind ?? (media ? seq.type as SequenceEntry['kind'] : 'shape')
    // 只有图片或视频的具名场景仍属于原来的画面层，保留它与其它图层的叠放关系。
    const namedVisual = seq.mediaName && (kind === 'image' || kind === 'video')
    const kindMedia = !namedVisual && (kind === 'audio' || kind === 'video' || kind === 'image') ? MEDIA[kind] : null
    const identity = identities.get(seq.id)!
    const rawClipId = `seq:${identity}`
    const clipId = native ? seq.id : rawClipId.length <= 240 ? rawClipId : `seq:h:${hashClipIdentity(identity)}`
    clipSeqIds.set(clipId, seq.id)
    const label = native?.name ? cleanTrackText(native.name, 60, `场景层 ${depth}`) : (kindMedia ? kindMedia[0] : `场景层 ${depth}`)
    pending.push({
      group: native ? `native:${native.id}` : kindMedia ? kindMedia[0] : `场景层 ${depth}`,
      label,
      category: kind === 'text' ? 'text' : kindMedia ? kindMedia[1] : 'scene',
      order: kind === 'text' ? 500 : kindMedia ? kindMedia[2] : depth,
      stackOrder: seq.sample?.order,
      sortKey: native ? `native:${native.id}:${seq.id}` : identity,
      ancestorNames,
      clip: { id: clipId, name: rawName, kind, start: frames.start / fps, duration: frames.duration / fps,
        ...(seq.mediaName ? { mediaName: seq.mediaName } : {}),
        ...(seq.sample?.image ? { thumbnail: seq.sample.image } : {}),
        ...(seq.sample?.audio ? { audio: seq.sample.audio } : {}) },
    })
  }
  // 先保留所有原名，避免前一条路径的格式化结果干扰后一条的重名判断。
  const paths = pending.map(({ group, ancestorNames, clip }) => ({
    group, ancestors: ancestorNames, name: clip.name, start: clip.start, duration: clip.duration,
  }))
  paths.forEach((path, i) => { pending[i].clip.name = qualifiedName(path, paths) })
  for (const item of layers) {
    const [label, category, order]: [string, TrackCategory, number] = item.kind === 'text' ? ['文字', 'text', 500]
      : item.kind === 'image' || item.kind === 'video' ? ['画面素材', 'media', 800]
      : item.full ? ['背景', 'background', 700] : ['图形', 'shape', 600]
    for (const [from, to] of item.ranges) {
      if (to <= from) continue
      const clipId = `${LAYER_CLIP_PREFIX}${item.key}@${from}`
      pending.push({
        group: label, label, category, order, sortKey: clipId, ancestorNames: [],
        clip: {
          id: clipId, name: item.name, kind: item.kind, start: from / fps, duration: (to - from) / fps,
          src: item.src, ...(item.text ? { text: item.text } : {}),
        },
      })
    }
  }
  pending.sort((a, b) =>
    a.order - b.order
    || a.clip.start - b.clip.start
    || b.clip.duration - a.clip.duration
    || compareText(a.sortKey, b.sortKey),
  )
  const lanes: { p: Pending; clips: SequenceEntry[] }[] = []
  for (const p of pending) {
    const lane = lanes.find((l) => l.p.group === p.group && l.clips[l.clips.length - 1].start + l.clips[l.clips.length - 1].duration <= p.clip.start + 1e-6)
    if (lane) lane.clips.push(p.clip)
    else lanes.push({ p, clips: [p.clip] })
  }
  lanes.sort((a, b) => a.p.order - b.p.order)
  /* 先数一遍每组有几条轨（O(n)），下面直接查表；原先每条轨都 filter 一遍是 O(n²) */
  const groupSizes = new Map<string, number>()
  for (const lane of lanes) groupSizes.set(lane.p.group, (groupSizes.get(lane.p.group) ?? 0) + 1)
  const counts = new Map<string, number>()
  const tracks = lanes.map((lane) => {
    const n = (counts.get(lane.p.group) ?? 0) + 1
    counts.set(lane.p.group, n)
    const many = groupSizes.get(lane.p.group)! > 1
    const namedLayer = many && lane.p.group.startsWith('场景层 ') && lane.clips.length === 1 && cleanTrackText(lane.clips[0].name, 60, '')
    const name = namedLayer || (many ? `${lane.p.label} ${n}` : lane.p.label)
    const id = `live:${lane.p.group}:${n}`
    const category = namedLayer && !lane.clips[0].mediaName ? categoryOf({ id, name: namedLayer, clips: lane.clips }) : lane.p.category
    return { id, name, category, clips: lane.clips }
  })
  // 先分配稳定 ID 再按画面顺序展示，样本到达时不能把选区换到另一条轨。
  const drawingOrder = new Map(tracks.map((track, i) => [track, lanes[i].p]))
  tracks.sort((a, b) => {
    const left = drawingOrder.get(a)!, right = drawingOrder.get(b)!
    return left.order - right.order || (right.stackOrder ?? 0) - (left.stackOrder ?? 0)
  })
  return { tracks, clipSeqIds }
}

export function liveTracks(sequences: LiveSequence[], fps: number, layers: LiveLayerItem[] = [], durationInFrames?: number): SequenceTrack[] {
  return buildLiveTracks(sequences, fps, layers, durationInFrames).tracks
}

/** 选中的元素对应轨道上的哪个片段：优先匹配元素轨，其次按所属 Sequence 的 id / src / name 匹配 */
export function layerClipFor(
  tracks: SequenceTrack[],
  chainSrcs: (string | null)[],
  seconds: number,
  sequence?: { id?: string; name?: string; src?: string } | null,
  clipSeqIds?: ReadonlyMap<string, string>,
): { trackId: string; clipId: string } | null {
  for (const src of chainSrcs) {
    if (!src) continue
    for (const t of tracks) for (const c of t.clips) {
      if (!c.id.startsWith(`${LAYER_CLIP_PREFIX}${src}@`)) continue
      if (seconds >= c.start - 1e-6 && seconds < c.start + c.duration + 1e-6) return { trackId: t.id, clipId: c.id }
    }
  }
  if (sequence) {
    const inRange = (c: SequenceTrack['clips'][number]) => seconds >= c.start - 1e-6 && seconds < c.start + c.duration + 1e-6
    if (sequence.id) {
      let fallback: { trackId: string; clipId: string } | null = null
      for (const t of tracks) for (const c of t.clips) {
        if ((clipSeqIds?.get(c.id) ?? c.id) === sequence.id) {
          if (inRange(c)) return { trackId: t.id, clipId: c.id }
          fallback ??= { trackId: t.id, clipId: c.id }
        }
      }
      if (fallback) return fallback
    }
    if (sequence.src) {
      for (const t of tracks) for (const c of t.clips) {
        if (c.id.startsWith(LAYER_CLIP_PREFIX)) continue
        if (c.src === sequence.src && inRange(c)) return { trackId: t.id, clipId: c.id }
      }
    }
    if (sequence.name) {
      for (const t of tracks) for (const c of t.clips) {
        if (c.id.startsWith(LAYER_CLIP_PREFIX)) continue
        if ((c.name === sequence.name || c.displayName === sequence.name) && inRange(c)) return { trackId: t.id, clipId: c.id }
      }
    }
  }
  return null
}

/**
 * 工作台的源码实时预览：向后端要预览进程（没有接口的开发环境用 VITE_FENGMOTION_LIVE_PREVIEW_URL），
 * 用 iframe 加载，经 postMessage 控制播放、接收帧号 / 轨道 / 点选结果 / 编译错误。
 *
 * <p>只负责连接与状态；画面、小窗怎么画在组件里。</p>
 */
export function useLivePreview({ projectId, enabled, trackWorktree = enabled }: { projectId: string; enabled: boolean; trackWorktree?: boolean }) {
  const { state: worktree, failed: worktreeFailed, verified: worktreeVerified, refresh: refreshWorktree } = useWorktreeState(projectId, trackWorktree)
  const devUrl = (import.meta.env.VITE_FENGMOTION_LIVE_PREVIEW_URL as string | undefined)?.trim() || null

  /* ── 连接：按项目记账，换项目时旧结果自然作废 ── */
  const connKey = enabled && projectId ? projectId : null
  const [attempt, setAttempt] = useState(0)
  const [conn, setConn] = useState<LivePreviewConn | null>(null)
  // 离开实时模式会释放进程。即使下次还是同一项目，旧端口也不能充当新连接的首次心跳。
  if (conn && conn.key !== connKey) setConn(null)
  /** 截帧请求：requestId → 回话（预览窗口回 capture-result；旧外壳不认识这条命令，等到超时） */
  const captures = useRef(new Map<string, (r: LiveCaptureResult) => void>())
  /** 后台工作稿取帧的在途 AbortController 集合：断开/重连/卸载时统一取消并结算 */
  const inFlightCaptures = useRef(new Set<InFlightCaptureAbort>())
  useEffect(() => {
    if (!connKey) return
    let alive = true
    let consecutiveFailures = 0
    let starting = false
    // 只标记首次真实启动。保活心跳、开发态直连均不产生任务。
    const task = { id: 'live-preview:' + connKey, projectId: connKey, source: 'proxy', startedAt: Date.now() } as const
    let initial: 'idle' | 'running' | 'settled' = 'idle'
    const settle = (status: 'done' | 'failed' | 'cancelled') => {
      if (initial !== 'running') return
      initial = 'settled'
      const stage = status === 'done' ? '实时预览服务已连接' : status === 'failed' ? '实时预览服务未连接' : '已离开实时预览'
      publishSignal({ ...task, status, stage })
    }
    const pendingCaptures = captures.current
    const activeAborts = inFlightCaptures.current
    let missing = false
    const start = () => {
      if (starting || missing) return
      starting = true
      if (!devUrl) livePreviewLeases.markStarted(connKey)
      const waitStop = devUrl ? Promise.resolve() : livePreviewLeases.awaitStop(connKey)
      return waitStop.then(() => {
        if (!alive) return null
        /* 等既有停止请求彻底结束后再发起新 POST 并登记 inFlight，避免 stop 等 start、start 又等 stop 的循环死锁 */
        if (!devUrl && initial === 'idle') {
          initial = 'running'
          publishSignal({ ...task, status: 'running', stage: '正在连接实时预览服务' })
        }
        const actual = studioHttpApi().task.startLivePreview(connKey)
        if (!devUrl) livePreviewLeases.trackRequest(connKey, actual)
        return actual
      }).then((result) => {
        if (!alive) return
        settle(result?.url ? 'done' : 'failed')
        if (!result) return
        if (result.url) {
          consecutiveFailures = 0
          setConn((prev) => (prev?.key === connKey && prev.url === result.url ? prev : { key: connKey, url: result.url, message: '' }))
        } else {
          consecutiveFailures += 1
          setConn((prev) => nextConnAfterHeartbeatFailure({
            prev, connKey, consecutiveFailures, isNotFound: false, message: '实时预览没有启动', devUrl,
          }))
        }
      }).catch((error: unknown) => {
        if (!alive) return
        settle('failed')
        consecutiveFailures += 1
        const isNotFound = projectNotFound(error)
        missing = isNotFound
        const message = isNotFound
          ? '项目不存在或实时预览不可用'
          : error instanceof Error && error.message ? error.message : '实时预览启动失败'
        setConn((prev) => nextConnAfterHeartbeatFailure({
          prev, connKey, consecutiveFailures, isNotFound, message, devUrl,
        }))
      }).finally(() => { starting = false })
    }
    void start()
    // 窗口隐藏/最小化时停止 2 分钟保活心跳，让后端 10 分钟空闲回收生效；切回前台立即恢复连接
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return
      void start()
    }, HEARTBEAT_MS)
    const onVisible = () => {
      if (typeof document !== 'undefined' && !document.hidden) void start()
    }
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible)
    return () => {
      alive = false
      settle('cancelled')
      window.clearInterval(timer)
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible)
      settlePendingCaptures(pendingCaptures)
      abortInFlightCaptures(activeAborts)
    }
  }, [connKey, devUrl, attempt])

  /* ── 主动释放后端预览进程 ──
     关掉实时预览、切到别的项目或真正卸载时通知后端停掉进程，而不是等它 10 分钟空闲回收。
     延迟到微任务：React StrictMode 与 Suspense 会「卸载 → 立刻重挂载」同一个 key，
     瞬时卸载不能误杀；重挂载会重新 acquire，微任务排空时还有持有者就不停。
     用了开发环境直连地址（devUrl）的连接没有后端进程，不释放。重连（attempt 变化）不释放。 */
  useEffect(() => {
    if (!connKey) return
    livePreviewLeases.acquire(connKey)
    return () => {
      if (devUrl) { livePreviewLeases.forget(connKey); return }
      schedulePreviewRelease({
        key: connKey,
        tracker: livePreviewLeases,
        stop: (key) => studioHttpApi().task.stopLivePreview(key).catch(() => {}),
      })
    }
  }, [connKey, devUrl])

  const current = conn && conn.key === connKey ? conn : null
  const status: 'off' | 'starting' | 'ready' | 'unavailable' = !connKey ? 'off' : !current ? 'starting' : current.url ? 'ready' : 'unavailable'
  const url = current?.url ?? null
  const disconnect = useCallback((message: string) => {
    setConn(prev => prev?.key === connKey && prev.url === url && url ? { ...prev, url: null, message } : prev)
  }, [connKey, url])

  /* ── 预览窗口里的状态：换了地址就从头来 ── */
  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  const [meta, setMeta] = useState<LiveCompositionMeta | null>(null)
  const [frame, setFrame] = useState(0)
  const [clock] = useState(createPlaybackClock)
  const [hybrid] = useState(() => new HybridPlayback())
  const proxy = useSyncExternalStore(hybrid.subscribe, hybrid.snapshot, hybrid.snapshot)
  const [muted, setMuted] = usePlaybackPreference('mute')
  const [repeat, setRepeat] = usePlaybackPreference('repeat')
  const [adjusting, setAdjusting] = useState(false)
  const [loop, setLoopSpan] = useState<{ start: number; end: number } | null>(null)
  const [playing, setPlaying] = useState(false)
  const [samples, setSamples] = useState<Record<string, TrackSample>>({})
  const [sequences, setSequences] = useState<LiveSequence[]>([])
  /* 元素采集结果和「改过的元素」放一起：改动要拿新旧两次采集比，必须在同一次更新里算 */
  const [layerState, setLayerState] = useState<{ items: LiveLayerItem[]; changed: Set<string>; seeded: boolean }>(() => ({ items: [], changed: new Set(), seeded: false }))
  const [partialLayers, setPartialLayers] = useState<LiveLayerItem[] | null>(null)
  const layers = partialLayers ?? layerState.items
  /* 刚写回源码的元素：写成了就标出来（等不到下一次采集） */
  const committing = useRef<string | null>(null)
  /** 同步防重入锁：commitEdit / undo 发出后在回话前阻断并发连点，不依赖 React 异步 state 刷新 */
  const commitInFlight = useRef(false)
  const commitGen = useRef(0)
  const commitTimer = useRef<number | null>(null)
  /* 元素轨采集中（layersPending）：源码刷新后重新采，期间沿用上一次的结果；reloading：「源码已更新」遮罩 */
  const [refresh, setRefresh] = useState<LiveRefreshState>({ reloading: false, layersPending: true })
  const [previousImage, setPreviousImage] = useState<string>()
  const [buildError, setBuildError] = useState<string | null>(null)
  const [runtimeError, setRuntimeError] = useState<string | null>(null)
  const [selection, setSelection] = useState<LiveSelection | null>(null)
  const [soloTrackId, setSoloTrackId] = useState<string | null>(null)
  const lastSoloKeyRef = useRef<string>('')
  const [edits, setEdits] = useState(0)
  const [commit, setCommit] = useState<CommitState>({ pending: false, error: null })
  const settleCommit = useCallback((opts?: { error?: { code?: string; message: string } | null }) => {
    if (commitTimer.current !== null) {
      window.clearTimeout(commitTimer.current)
      commitTimer.current = null
    }
    commitInFlight.current = false
    committing.current = null
    setCommit((c) => {
      if (opts && 'error' in opts) return { pending: false, error: opts.error ?? null }
      return c.pending ? { ...c, pending: false } : c
    })
  }, [])
  const [stateFor, setStateFor] = useState(url)
  if (stateFor !== url) {
    setStateFor(url)
    setAdjusting(false)
    setPreviousImage(undefined); setMeta(null); setFrame(0); setPlaying(false); setSequences([]); setSamples({}); setPartialLayers(null); setLayerState({ items: [], changed: new Set(), seeded: false }); setRefresh({ reloading: false, layersPending: true }); setBuildError(null)
    setRuntimeError(null); setSelection(null); setSoloTrackId(null); setEdits(0); setCommit({ pending: false, error: null })
  }
  /* 地址换了（换项目 / 重连后端口变了）：上一条连接里等回话的写回与截帧全部作废。
     ref 只在 effect 里写，不在渲染期碰它。 */
  useEffect(() => {
    committing.current = null
    settlePendingCaptures(captures.current, 0, '实时预览已重新连接')
    commitInFlight.current = false
    abortInFlightCaptures(inFlightCaptures.current, '实时预览已重新连接')
  }, [url])

  const origin = useMemo(() => { try { return url ? new URL(url).origin : null } catch { return null } }, [url])

  /** iframe 视口坐标 → 工作台页面坐标 */
  const toPage = useCallback((client: { x: number; y: number }) => {
    const box = iframeRef.current?.getBoundingClientRect()
    return box ? { x: box.left + client.x, y: box.top + client.y } : client
  }, [])
  const boxToPage = useCallback((b: { x: number; y: number; w: number; h: number }): PageBox => {
    const p = toPage({ x: b.x, y: b.y })
    return { left: p.x, top: p.y, width: b.w, height: b.h }
  }, [toPage])

  useEffect(() => {
    if (!url) return
    let staleTimer: number | null = null
    const onMessage = (e: MessageEvent) => {
      const frame = iframeRef.current
      if (!frame?.isConnected || e.source !== frame.contentWindow || e.origin !== origin || !isLiveEvent(e.data)) return
      const ev = e.data
      if (hybrid.receive(ev) && (ev.type === 'frame' || ev.type === 'playing')) {
        if (ev.type === 'playing') setPlaying(false)
        return
      }
      switch (ev.type) {
        case 'ready':
          setAdjusting(false)
          setPlaying(false)
          /* 原址刷新重连后旧页面不会再发 commit-result：收口挂起的写入锁，避免后续编辑/撤销永久卡死 */
          if (commitInFlight.current) settleCommit()
          setPreviousImage(undefined); setMeta(ev.composition); setFrame(ev.frame); setRefresh((s) => ({ ...s, reloading: false })); setRuntimeError(null)
          /* 刷新后预览窗口会自己选回原元素；选不回来（元素不在这一帧了）就收起工具条 */
          if (staleTimer !== null) window.clearTimeout(staleTimer)
          staleTimer = window.setTimeout(() => { staleTimer = null; setSelection((prev) => (prev?.stale ? null : prev)) }, 1500)
          break
        case 'frame': setFrame(ev.frame); break
        case 'playing': setPlaying(ev.playing); if (ev.playing) setSelection(null); break
        case 'track-samples': setSamples(ev.samples); break
        case 'tracks': setSequences(ev.sequences); break
        case 'layers':
          if (ev.partial) {
            setPartialLayers(ev.items)
            break
          }
          setPartialLayers(null)
          /* 第一次采集是基线；之后每次刷新都和上一次比，改过的元素记下来 */
          setLayerState((prev) => prev.seeded
            ? { items: ev.items, changed: diffLayers(prev.items, ev.items, prev.changed), seeded: true }
            : { items: ev.items, changed: new Set(), seeded: true })
          setRefresh((s) => ({ ...s, layersPending: false }))
          break
        case 'select': setSelection({ kind: 'element', fromTimeline: ev.fromTimeline, element: ev.element, anchor: toPage(ev.client), box: boxToPage(ev.element.box) }); break
        case 'region': {
          /* 框选区域：工具条按区域本身摆（归一化矩形换回 iframe 里画布的像素位置） */
          const a = toPage(ev.client)
          setSelection({ kind: 'region', rect: ev.rect, frame: ev.frame, anchor: a, box: ev.box ? boxToPage(ev.box) : { left: a.x, top: a.y, width: 0, height: 0 } })
          break
        }
        case 'selection-box': setSelection((prev) => (prev ? { ...prev, box: boxToPage(ev.box) } : prev)); break
        case 'commit-result': {
          if (commitTimer.current !== null) {
            window.clearTimeout(commitTimer.current)
            commitTimer.current = null
          }
          commitInFlight.current = false
          const src = committing.current
          committing.current = null
          if (ev.ok) void refreshWorktree().catch(() => undefined)
          setCommit({ pending: false, error: ev.ok ? null : { code: ev.code, message: ev.message || '没有写成' } })
          if (ev.ok && src) {
            setLayerState((prev) => ({ ...prev, changed: new Set([...prev.changed, src]) }))
          }
          if (ev.edits >= 0) setEdits(ev.edits)
          break
        }
        case 'edits': setEdits(ev.edits); break
        case 'deselect': case 'escape': setSelection(null); break
        /* 刷新期间工具条留着（置灰），等选回来；改一下字号不该让工具条闪没再出现 */
        case 'disconnected': disconnect('与实时预览的连接已断开，请重启预览。'); break
        case 'reloading':
          setPreviousImage(typeof ev.message === 'string' && ev.message.startsWith('data:image/jpeg;base64,') ? ev.message : undefined)
          setSamples({})
          setPartialLayers(null)
          void refreshWorktree().catch(() => undefined)
          setPlaying(false); setBuildError(null); setRuntimeError(null)
          setRefresh({ reloading: true, layersPending: true })
          setSelection((prev) => (prev ? { ...prev, stale: true } : prev))
          break
        /* 编译失败 / 没有合成 / 运行时抛错后预览窗口不会再发 ready：这里必须一并收起「源码已更新」遮罩、
           解锁时间线，否则遮罩一直卡着。hello 正常握手会发 { type: 'build-error', message: null }，不得误清。 */
        case 'build-error': setBuildError(ev.message); if (ev.message) setRefresh(clearRefreshOnTerminalError); if (ev.message) settleCommit(); break
        case 'runtime-error':
        case 'no-composition': {
          // 热更新后旧播放器已失效。错误放在工作台外层，回看成片时也能看到修复入口。
          settleCommit()
          setRefresh(clearRefreshOnTerminalError)
          setPlaying(false); setMeta(null); setFrame(0); setSelection(null); setSequences([]); setSamples({})
          setPartialLayers(null)
          setLayerState({ items: [], changed: new Set(), seeded: false })
          const available = ev.type === 'no-composition' && Array.isArray(ev.available) ? ev.available.join('、') : ''
          setRuntimeError(ev.type === 'runtime-error'
            ? ev.message || '实时画面运行失败，请检查工作稿。'
            : '找不到要预览的画面。' + (available ? '工程中可用的画面有' + available + '。' : '请检查工程的画面设置。'))
          break
        }
        case 'capture-result': {
          const done = captures.current.get(ev.requestId)
          if (!done) break
          captures.current.delete(ev.requestId)
          done(ev.ok
            ? { ok: true, image: ev.image, width: ev.width, height: ev.height, frame: ev.frame }
            : { ok: false, message: ev.message || '截帧失败', frame: ev.frame, requiresSourceFrame: ev.requiresSourceFrame })
          break
        }
      }
    }
    window.addEventListener('message', onMessage)
    const pendingCaptures = captures.current
    const activeAborts = inFlightCaptures.current
    return () => {
      window.removeEventListener('message', onMessage)
      if (staleTimer !== null) window.clearTimeout(staleTimer)
      commitGen.current += 1
      settleCommit()
      settlePendingCaptures(pendingCaptures)
      abortInFlightCaptures(activeAborts)
    }
  }, [url, origin, hybrid, toPage, boxToPage, refreshWorktree, settleCommit, disconnect])

  const send = useCallback((cmd: LiveCommand extends infer C ? (C extends { fm: 'live' } ? Omit<C, 'fm'> : never) : never) => {
    if (!origin) return
    iframeRef.current?.contentWindow?.postMessage({ fm: 'live', ...cmd }, origin)
  }, [origin])

  /* 返回回调而不是 ref 本身：调用方渲染时读的是普通值，不会在渲染里碰 ref */
  const bindFrame = useCallback((el: HTMLIFrameElement | null) => {
    // Suspense 暂时隐藏已挂载的画布时会卸下 ref，iframe 仍在文档中，首批 tracks 只发一次。
    if (el) iframeRef.current = el
    else queueMicrotask(() => {
      if (!iframeRef.current?.isConnected) iframeRef.current = null
    })
  }, [])

  const fps = meta?.fps ?? 30
  useLayoutEffect(() => {
    if (proxy.phase === 'live') clock.setTime(frame / fps)
  }, [clock, frame, fps, proxy.phase])
  useEffect(() => clock.subscribe(() => {
    if (hybrid.snapshot().phase !== 'live') setFrame(Math.round(clock.getTime() * fps))
  }), [clock, hybrid, fps])
  const setLoop = useCallback((span: { start: number; end: number } | null) => {
    setLoopSpan(span)
    send({ type: 'loop', span })
  }, [send])
  useLayoutEffect(() => {
    hybrid.update({ send, clock, fps, frames: meta?.durationInFrames ?? 1, setFrame, muted, repeat, loop })
  }, [hybrid, send, clock, fps, meta, muted, repeat, loop])
  useEffect(() => {
    if (meta) send({ type: 'preferences', muted, repeat })
  }, [send, meta, muted, repeat])
  useEffect(() => {
    const suspend = () => {
      if (document.documentElement.dataset.windowInactive) hybrid.pause()
    }
    window.addEventListener('fm-window-activity', suspend)
    return () => window.removeEventListener('fm-window-activity', suspend)
  }, [hybrid])
  const isPlaying = proxy.phase === 'playing' || (proxy.phase === 'live' && playing)
  const { tracks, clipSeqIds } = useMemo(() => buildLiveTracks(sequences.map(s => s.sampleKey && samples[s.sampleKey]
    ? { ...s, sample: samples[s.sampleKey] } : s), fps, layers, meta?.durationInFrames),
  [sequences, samples, fps, layers, meta?.durationInFrames])
  const toggleSoloTrack = useCallback((track: SequenceTrack | null) => {
    if (!track || track.id === soloTrackId) {
      setSoloTrackId(null)
      lastSoloKeyRef.current = ''
      send({ type: 'track-solo', seqIds: null })
      return
    }
    const seqIds = track.clips
      .filter((c) => !c.id.startsWith(LAYER_CLIP_PREFIX) && c.kind !== 'audio')
      .map((c) => clipSeqIds.get(c.id) ?? c.id)
    if (!seqIds.length) return
    setSoloTrackId(track.id)
    lastSoloKeyRef.current = seqIds.join('\n')
    send({ type: 'track-solo', seqIds })
  }, [soloTrackId, clipSeqIds, send])
  useEffect(() => {
    if (!soloTrackId) return
    const target = tracks.find((t) => t.id === soloTrackId)
    if (!target) {
      lastSoloKeyRef.current = ''
      send({ type: 'track-solo', seqIds: null })
      return
    }
    const seqIds = target.clips
      .filter((c) => !c.id.startsWith(LAYER_CLIP_PREFIX) && c.kind !== 'audio')
      .map((c) => clipSeqIds.get(c.id) ?? c.id)
    const key = seqIds.join('\n')
    if (key && key !== lastSoloKeyRef.current) {
      lastSoloKeyRef.current = key
      send({ type: 'track-solo', seqIds })
    }
  }, [soloTrackId, tracks, clipSeqIds, send])

  return {
    reconnect: () => {
      commitGen.current += 1
      settleCommit()
      settlePendingCaptures(captures.current, 0, '实时预览已重新连接')
      abortInFlightCaptures(inFlightCaptures.current, '实时预览已重新连接')
      setConn(null)
      setAttempt((value) => value + 1)
    },
    projectId, status, url, message: current?.message ?? '', active: status === 'ready',
    bindFrame, meta, frame, disconnect, setLoop,
    /** 实时画面（iframe）在页面上的位置：工具条不出这个框 */
    frameRect: () => iframeRef.current?.getBoundingClientRect() ?? null, playing: isPlaying, tracks, clipSeqIds, sequences, layers, layersPending: refresh.layersPending, buildError, runtimeError, reloading: refresh.reloading, previousImage, selection,
    fps, time: frame / fps, duration: meta ? meta.durationInFrames / fps : 0,
    hybrid, proxy, adjusting, setAdjusting, muted, setMuted, repeat, setRepeat,
    play: hybrid.play,
    pause: hybrid.pause,
    toggle: () => isPlaying ? hybrid.pause() : hybrid.play(),
    seekFrame: (f: number) => hybrid.seek(f / fps),
    seekSeconds: hybrid.seek,
    selectLevel: (level: number) => send({ type: 'select-level', level }),
    selectOverlap: (token: number, index: number) => send({ type: 'select-overlap', token, index }),
    /** 从元素轨选元素：跳到这一帧并在画面里选中它 */
    selectSource: (src: string, atFrame: number) => send({ type: 'select-src', src, frame: atFrame }),
    /** 从轨道选 Sequence 片段：跳到这一帧并高亮对应画面容器/物体 */
    selectSequence: (clipOrSeqId: string, atFrame: number) => send({ type: 'select-seq', seqId: clipSeqIds.get(clipOrSeqId) ?? clipOrSeqId, frame: atFrame }),
    soloTrackId,
    toggleSoloTrack,
    clearSelection: () => { setSelection(null); send({ type: 'clear-selection' }) },
    edits, commit, worktree, worktreeFailed, worktreeVerified, refreshWorktree,
    /** 这次打开以来改过的元素（源码位置）：我手改的和 AI 改的都算，清掉之前一直标着 */
    changed: layerState.changed,
    clearChanges: () => setLayerState((prev) => ({ ...prev, changed: new Set() })),
    /** 拖动中：只改画面，不写源码 */
    previewStyle: (level: number, key: string, value: string | number) => { setAdjusting(true); send({ type: 'preview-style', level, key, value }) },
    previewReset: () => { setAdjusting(false); send({ type: 'preview-reset' }) },
    /** 写回源码一个值；成功后预览服务重建、预览窗口刷新并选回原元素 */
    commitEdit: (edit: { src: string; path: string[]; value: string | number | boolean; expect: string | number | boolean | null; expectCode?: string | null; fileHash?: string }) => {
      if (commitInFlight.current || !origin || !iframeRef.current?.contentWindow) return false
      const gen = ++commitGen.current
      commitInFlight.current = true
      setCommit({ pending: true, error: null })
      committing.current = edit.src
      if (commitTimer.current !== null) window.clearTimeout(commitTimer.current)
      commitTimer.current = window.setTimeout(() => {
        if (commitGen.current === gen && commitInFlight.current) {
          settleCommit({ error: { code: 'timeout', message: '写入超时，请刷新预览确认是否已生效' } })
        }
      }, 15_000)
      try {
        send({ type: 'commit', ...edit })
      } catch {
        settleCommit({ error: { code: 'send_failed', message: '无法发送修改到预览窗口' } })
        return false
      }
      return true
    },
    undo: () => {
      if (commitInFlight.current || !origin || !iframeRef.current?.contentWindow) return false
      const gen = ++commitGen.current
      commitInFlight.current = true
      setCommit({ pending: true, error: null })
      committing.current = null
      if (commitTimer.current !== null) window.clearTimeout(commitTimer.current)
      commitTimer.current = window.setTimeout(() => {
        if (commitGen.current === gen && commitInFlight.current) {
          settleCommit({ error: { code: 'timeout', message: '撤销超时，请刷新预览确认状态' } })
        }
      }, 15_000)
      try {
        send({ type: 'undo' })
      } catch {
        settleCommit({ error: { code: 'send_failed', message: '无法发送撤销命令到预览窗口' } })
        return false
      }
      return true
    },
    dismissCommitError: () => setCommit((c) => ({ ...c, error: null })),
    /**
     * 截取一帧真实画面：给了帧号先停住并跳到那一帧。width / height 是画面原尺寸（视频像素）。
     * 预览窗口是旧外壳（不认识 capture）时 4 秒后返回失败，调用方如实提示，不发无图的目标。
     */
    capture: (atFrame?: number) => new Promise<LiveCaptureResult>((resolve) => {
      if (!origin || !iframeRef.current?.contentWindow) { resolve({ ok: false, message: '实时画面还没就绪', frame }); return }
      let settled = false
      const finish = (result: LiveCaptureResult) => {
        if (settled) return
        settled = true
        resolve(result)
      }
      const requestId = `cap-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
      const timer = window.setTimeout(() => {
        if (!captures.current.delete(requestId)) return
        finish({ ok: false, message: '实时画面没有回应截帧（预览外壳可能是旧版本，重新打开实时预览后再试）', frame })
      }, 4000)
      captures.current.set(requestId, (r) => {
        window.clearTimeout(timer)
        if (r.ok || !r.requiresSourceFrame) { finish(r); return }
        // iframe 的像素无法通过父页面 SVG 克隆取得；用版本和源码指纹锁定后台取帧，并跟踪 AbortController。
        const controller = new AbortController()
        const inFlightEntry: InFlightCaptureAbort = {
          controller,
          settle: (msg = '实时预览已关闭') => finish({ ok: false, message: msg, frame: r.frame }),
        }
        inFlightCaptures.current.add(inFlightEntry)
        void captureWorktreeFrame(studioHttpApi().http, projectId, r.frame, { signal: controller.signal })
          .then((shot) => {
            inFlightCaptures.current.delete(inFlightEntry)
            if (controller.signal.aborted) {
              finish({ ok: false, message: '实时预览已关闭', frame: r.frame })
              return
            }
            finish({ ok: true, image: shot.dataUrl, width: shot.width, height: shot.height, frame: shot.frame })
          })
          .catch((error: unknown) => {
            inFlightCaptures.current.delete(inFlightEntry)
            finish({ ok: false, message: error instanceof Error ? error.message : '工作稿取帧失败，请重试', frame: r.frame })
          })
      })
      send({ type: 'capture', requestId, ...(typeof atFrame === 'number' ? { frame: atFrame } : {}) })
    }),
  }
}

/** 实时画面截帧结果：frame 是实际截到的帧 */
export type LiveCaptureResult =
  | { ok: true; image: string; width: number; height: number; frame: number }
  | { ok: false; message: string; frame: number; requiresSourceFrame?: boolean }

export type LivePreview = ReturnType<typeof useLivePreview>
