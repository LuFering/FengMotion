/**
 * 实时预览壳：在 iframe 里运行项目的 Remotion 源码，用 Player 播放选中的 composition。
 *
 * 1. 先执行项目入口（fm-project-entry）：它调用的 registerRoot 被薄壳截下，Root 交给这里。
 * 2. 把 Root 渲染在不可见的容器里，收集它声明的 <Composition>，挑出 film.config.json 指定的那个。
 * 3. Player 播放该 composition；外面包一层，登记播放时的片段（Sequence），实时报给工作台当轨道。
 * 4. 探针（probe.ts）负责悬停描边、点选、框选，把元素信息报给工作台。
 * 5. preview-events.mjs 收到源码更新后，在刷新前通知播放器保存当前帧。
 *
 * 和工作台之间只走 postMessage，格式见 src/features/workbench/model/livePreviewProtocol.ts。
 */
import './canvasClearGuard'
import 'fm-project-entry'
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentType } from 'react'
import { Player, type PlayerRef } from '@remotion/player'
import { Internals } from 'remotion'
import * as registry from './registry'
import { componentNameInside, installProbe, nameOf, sequenceNamesFromTree } from './probe'
import { trackKeys } from './trackSamples'
import { LayerSampler } from './layers'
import { post, CANVAS_ATTR } from './bridge'
import { captureCanvas } from './capture'
import type { LiveCommand, LiveSequence } from '../../src/features/workbench/model/livePreviewProtocol'

declare const __FM_COMPOSITION__: string

const FRAME_KEY = 'fm-live-frame'

/* ── 片段登记：同 backend/remotion/timeline.mjs 的做法，只是实时报给工作台 ── */
type AnyComponent = ComponentType<Record<string, unknown>>
const wrapped = new WeakMap<AnyComponent, AnyComponent>()

function withCapture(Component: AnyComponent): AnyComponent {
  const cached = wrapped.get(Component)
  if (cached) return cached
  const manager = {
    sequences: [],
    registerSequence: (seq: registry.SequenceEntry) => registry.registerSequence(seq),
    unregisterSequence: (id: string) => registry.unregisterSequence(id),
  }
  function FmCanvas(props: Record<string, unknown>) {
    const ctx = Internals as unknown as {
      SequenceRegistrationContext: React.Context<boolean>
      SequenceManager: React.Context<unknown>
    }
    return (
      <ctx.SequenceRegistrationContext.Provider value={true}>
        <ctx.SequenceManager.Provider value={manager}>
          <div {...{ [CANVAS_ATTR]: '' }} style={{ position: 'absolute', inset: 0 }}>
            <Component {...props} />
          </div>
        </ctx.SequenceManager.Provider>
      </ctx.SequenceRegistrationContext.Provider>
    )
  }
  wrapped.set(Component, FmCanvas)
  return FmCanvas
}

/* 注册变化合并到一轮，播放中只记下待更新状态，暂停后再同步。 */
function connectTracks(player: PlayerRef) {
  let timer = 0
  let dirty = true
  let missingNames = false
  let last: LiveSequence[] = []
  const schedule = () => {
    if (timer || (player.isPlaying() && last.length) || (!dirty && !missingNames)) return
    timer = window.setTimeout(() => {
      timer = 0
      // 首次打开即自动播放时仍给出已登记的轨道，名字等暂停再补。
      const playing = player.isPlaying()
      if (playing && last.length) return
      dirty = false
      const rows = registry.getSequences()
      const keys = trackKeys(rows)
      const visible = [...rows.values()].filter(registry.isTimelineSequence)
      const unnamed = (s: registry.SequenceEntry) => s.type === 'sequence' && !s.displayName && !registry.displayNameOf(s.id)
      for (const s of visible) {
        if (!unnamed(s) || !s.fmChildType || typeof s.fmChildType === 'string') continue
        const name = nameOf(s.fmChildType)
        if (!/^(AbsoluteFill|Sequence|Series|Fragment|Component)$/.test(name)) registry.setDisplayName(s.id, name)
      }
      // 新版登记器能直接读取 children。只有不带该字段的旧运行时需要扫整棵树。
      const byKey = !playing && visible.some(s => unnamed(s) && !('fmChildType' in s)) ? sequenceNamesFromTree() : null
      const used = new Map<string, number>()
      const sequences = visible.flatMap((s): LiveSequence[] => {
        const placement = registry.timelinePlacement(s)
        if (!placement) return []
        if (!playing && s.type === 'sequence' && !s.displayName) {
          const key = `${s.from}:${registry.declaredDuration(s)}`
          const i = used.get(key) ?? 0
          used.set(key, i + 1)
          if (unnamed(s)) {
            const found = byKey?.get(key)?.[i] ?? componentNameInside(s.refForOutline?.current)
            if (found) registry.setDisplayName(s.id, found)
          }
        }
        return [{ id: s.id, src: registry.sequenceSource(s), sampleKey: keys.get(s.id), ...placement,
          name: s.displayName || registry.displayNameOf(s.id) || registry.sequenceName(s), type: s.type,
          ...(s.fmNativeTrack ? {fmNativeTrack: s.fmNativeTrack, fmNativeKind: s.fmNativeKind} : {}) }]
      })
      /* 合并框架无关的声明式镜头/轨道清单（window.__fmFilmManifest），去重避免覆盖真实 <Sequence> */
      const manifest = (window as unknown as {
        __fmFilmManifest?: {
          shots?: Array<{ id: string; label: string; from: number; durationInFrames: number; trackId: string; trackName: string; kind?: LiveSequence['fmNativeKind']; src?: string }>
        }
      }).__fmFilmManifest
      if (manifest && Array.isArray(manifest.shots)) {
        const existingKeys = new Set(sequences.map((s) => `${s.from}:${s.duration}:${s.name}`))
        for (const shot of manifest.shots) {
          if (!shot || typeof shot.id !== 'string' || !Number.isFinite(shot.from) || !Number.isFinite(shot.durationInFrames) || shot.durationInFrames <= 0) continue
          const dedupeKey = `${shot.from}:${shot.durationInFrames}:${shot.label}`
          if (existingKeys.has(dedupeKey)) continue
          existingKeys.add(dedupeKey)
          sequences.push({
            id: `manifest:${shot.id}`,
            src: shot.src,
            parent: null,
            name: shot.label,
            type: 'sequence',
            from: shot.from,
            duration: shot.durationInFrames,
            fmNativeTrack: { id: shot.trackId || 'shots', name: shot.trackName || '镜头' },
            fmNativeKind: shot.kind ?? 'video',
          })
        }
      }
      missingNames = visible.some(unnamed)
      if (last.length === sequences.length && sequences.every((s, i) => {
        const prev = last[i]
        return s.id === prev.id && s.name === prev.name && s.src === prev.src && s.parent === prev.parent &&
          s.type === prev.type && s.from === prev.from && s.duration === prev.duration && s.sampleKey === prev.sampleKey &&
          s.fmNativeTrack?.id === prev.fmNativeTrack?.id && s.fmNativeTrack?.name === prev.fmNativeTrack?.name &&
          s.fmNativeKind === prev.fmNativeKind
      })) return
      last = sequences
      post({ type: 'tracks', sequences })
    }, 40)
  }
  const onManifest = () => { dirty = true; schedule() }
  window.addEventListener('fm-manifest-change', onManifest)
  const unsubscribe = registry.onSequencesChange(() => { dirty = true; schedule() })
  schedule()
  return { schedule, disconnect: () => { window.removeEventListener('fm-manifest-change', onManifest); unsubscribe(); window.clearTimeout(timer) } }
}

function useStore<T>(get: () => T) {
  return useSyncExternalStore(registry.subscribe, get)
}

/** 渲染 Root 只为收集 <Composition>，不显示任何东西。
 *  memo：登记变化会让 App 重渲染，Root 本身没换就不跟着重渲染，免得「登记 → 重渲染 → 再登记」绕成死循环 */
const Collector = React.memo(function Collector({ Root }: { Root: ComponentType }) {
  return <div style={{ display: 'none' }}><Root /></div>
})

/** 工程代码出错只在画面里报错，不拖垮整个预览页（React 根被卸掉会白屏，探针与事件也随之失效） */
class ProjectBoundary extends React.Component<{ title: string; children: React.ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null }
  static getDerivedStateFromError(error: Error) { return { error } }
  componentDidCatch(error: Error) { reportRuntime(error) }
  render() { return this.state.error ? <Problem title={this.props.title} detail={this.state.error.message} /> : this.props.children }
}

interface Resolved { durationInFrames: number; fps: number; width: number; height: number; props: Record<string, unknown> }

function Stage({ entry }: { entry: registry.CompositionEntry }) {
  const base = useMemo(() => ({
    durationInFrames: entry.durationInFrames ?? 1, fps: entry.fps ?? 30,
    width: entry.width ?? 1920, height: entry.height ?? 1080, props: entry.defaultProps ?? {},
  }), [entry])
  const [metadata, setMetadata] = useState<{ entry: registry.CompositionEntry; result: Resolved } | null>(null)
  const resolved = !entry.calculateMetadata ? base : metadata?.entry === entry ? metadata.result : null
  const [failure, setFailure] = useState<{ entry: registry.CompositionEntry; message: string } | null>(null)
  const metaError = failure?.entry === entry ? failure.message : null
  const playerRef = useRef<PlayerRef>(null)
  const [repeat, setRepeat] = useState(true)
  const [loopFrames, setLoopFrames] = useState<{ inFrame: number; outFrame: number } | null>(null)
  const stageHostRef = useRef<HTMLDivElement>(null)
  const [hasNativeFilm, setHasNativeFilm] = useState(false)

  useEffect(() => {
    let alive = true
    const calculate = entry.calculateMetadata
    if (!calculate) return
    const controller = new AbortController()
    Promise.resolve().then(() => calculate({ defaultProps: base.props, props: base.props, abortSignal: controller.signal, compositionId: entry.id }))
      .then((meta) => {
        if (!alive) return
        const m = meta as Partial<Resolved>
        setMetadata({ entry, result: {
          durationInFrames: m.durationInFrames ?? base.durationInFrames, fps: m.fps ?? base.fps,
          width: m.width ?? base.width, height: m.height ?? base.height, props: (m.props as Record<string, unknown>) ?? base.props,
        } })
      })
      .catch((error: unknown) => {
        if (!alive) return
        const message = error instanceof Error && error.message.trim()
          ? error.message : '工程没有返回完整的画面规格，请重新打开预览。'
        setFailure({ entry, message })
        reportRuntime(new Error(message))
      })
    return () => { alive = false; controller.abort() }
  }, [entry, base])

  const component = useMemo(() => (entry.component ? withCapture(entry.component) : undefined), [entry.component])
  const lazyComponent = useMemo(() => (entry.lazyComponent
    ? () => entry.lazyComponent!().then((mod) => ({ default: withCapture(mod.default) }))
    : undefined), [entry])

  /* 播放器事件 → 工作台；工作台命令 → 播放器 */
  useEffect(() => {
    const player = playerRef.current
    if (!player || !resolved) return
    const saveFrame = (event: Event & { snapshot?: Promise<string | undefined> }) => {
      sessionStorage.setItem(FRAME_KEY, String(player.getCurrentFrame()))
      event.snapshot = captureCanvas(resolved.width, resolved.height).then(r => r.ok ? r.image : undefined)
    }
    window.addEventListener('fm-before-reload', saveFrame)
    const saved = Number(sessionStorage.getItem(FRAME_KEY))
    sessionStorage.removeItem(FRAME_KEY)
    if (Number.isFinite(saved) && saved > 0) player.seekTo(Math.min(saved, resolved.durationInFrames - 1))
    const tracks = connectTracks(player)
    const onFrame = (e: { detail: { frame: number } }) => post({ type: 'frame', frame: e.detail.frame })
    const onPlay = () => post({ type: 'playing', playing: true })
    const onPause = () => { post({ type: 'playing', playing: false }); tracks.schedule() }
    const onSeeked = (e: { detail: { frame: number } }) => { onFrame(e); tracks.schedule() }
    player.addEventListener('frameupdate', onFrame)
    player.addEventListener('seeked', onSeeked)
    player.addEventListener('play', onPlay)
    player.addEventListener('pause', onPause)
    player.addEventListener('ended', onPause)
    let muted = false
    let proxy = false
    let paint = 0
    let soloSeqIds: Set<string> | null = null
    const applyTrackSolo = (nextIds?: string[] | null) => {
      if (nextIds !== undefined) {
        soloSeqIds = nextIds && nextIds.length > 0 ? new Set(nextIds) : null
      }
      const rows = registry.getSequences()
      const restore = (el: Element | null | undefined) => {
        if (!(el instanceof HTMLElement)) return
        if (el.dataset.fmSoloHidden) {
          el.style.visibility = ''
          el.style.pointerEvents = ''
          delete el.dataset.fmSoloHidden
        }
      }
      if (!soloSeqIds) {
        for (const seq of rows.values()) restore(seq.refForOutline?.current)
        return
      }
      const keep = new Set<string>()
      const addAncestors = (id: string) => {
        let cur: string | null = id
        let guard = 0
        while (cur && guard++ < 40) {
          keep.add(cur)
          cur = rows.get(cur)?.parent ?? null
        }
      }
      for (const id of soloSeqIds) {
        if (rows.has(id)) addAncestors(id)
      }
      // 保留选中序列的可见后代
      let changed = true
      while (changed) {
        changed = false
        for (const seq of rows.values()) {
          if (seq.parent && soloSeqIds.has(seq.parent) && !keep.has(seq.id)) {
            keep.add(seq.id); changed = true
          } else if (seq.parent && keep.has(seq.parent) && !soloSeqIds.has(seq.parent) && seq.type === 'sequence') {
            // 仅当祖先本身也被显式 solo 时才保留后代；这里不把兄弟全放出来
          }
        }
      }
      // 对明确 solo 的节点，向下递归放行全部后代
      const allowedSubtree = new Set<string>(soloSeqIds)
      let grown = true
      while (grown) {
        grown = false
        for (const seq of rows.values()) {
          if (seq.parent && allowedSubtree.has(seq.parent) && !allowedSubtree.has(seq.id)) {
            allowedSubtree.add(seq.id); keep.add(seq.id); grown = true
          }
        }
      }
      for (const seq of rows.values()) {
        if (!registry.isTimelineSequence(seq) || seq.type !== 'sequence') continue
        const el = seq.refForOutline?.current
        if (!(el instanceof HTMLElement)) continue
        if (keep.size === 0 || keep.has(seq.id)) {
          restore(el)
        } else {
          el.dataset.fmSoloHidden = 'true'
          el.style.visibility = 'hidden'
          el.style.pointerEvents = 'none'
        }
      }
    }
    const unsubSolo = registry.onSequencesChange(() => { if (soloSeqIds) applyTrackSolo() })
    const onMessage = (e: MessageEvent) => {
      if (e.source !== window.parent) return
      const cmd = e.data as LiveCommand
      if (!cmd || cmd.fm !== 'live') return
      if (cmd.type === 'track-solo') {
        applyTrackSolo(cmd.seqIds)
      }
      else if (cmd.type === 'proxy') {
        proxy = cmd.active
        if (proxy) {
          player.pause()
          player.mute()
          post({ type: 'proxy-paused', requestId: cmd.requestId })
        } else if (!muted) player.unmute()
      }
      else if (cmd.type === 'preferences') {
        muted = cmd.muted
        if (muted || proxy) player.mute()
        else player.unmute()
        setRepeat(cmd.repeat)
      }
      else if (cmd.type === 'play' && !proxy) player.play()
      else if (cmd.type === 'pause') player.pause()
      else if (cmd.type === 'toggle') player.toggle()
      else if (cmd.type === 'loop') {
        // 工作台区间为秒数、右端不含。Player 要求闭区间，且 outFrame 严格大于 inFrame。
        const span = cmd.span
        if (!span) { setLoopFrames(null); return }
        const inFrame = Math.max(0, Math.round(span.start * resolved.fps))
        const outFrame = Math.min(resolved.durationInFrames - 1, Math.ceil(span.end * resolved.fps) - 1)
        setLoopFrames(outFrame > inFrame ? { inFrame, outFrame } : null)
      }
      else if (cmd.type === 'seek') {
        const frame = Math.max(0, Math.min(resolved.durationInFrames - 1, Math.round(cmd.frame)))
        const requestId = cmd.requestId
        cancelAnimationFrame(paint)
        player.seekTo(frame)
        // seeked 可能先于 React 提交。让画布完成一次绘制，再确认这一帧可揭开。
        if (requestId !== undefined) {
          let remaining = 6
          const confirm = () => {
            if (player.getCurrentFrame() === frame && !player.isPlaying()) {
              post({ type: 'frame-presented', requestId, frame })
            } else if (--remaining) paint = requestAnimationFrame(confirm)
          }
          paint = requestAnimationFrame(() => { paint = requestAnimationFrame(confirm) })
        }
      }
      else if (cmd.type === 'capture') {
        /* 截帧：先停住（给了帧号就跳过去），等画面画完再截 */
        player.pause()
        if (typeof cmd.frame === 'number') player.seekTo(Math.max(0, Math.min(resolved.durationInFrames - 1, Math.round(cmd.frame))))
        const requestId = cmd.requestId
        const frame = typeof cmd.frame === 'number' ? Math.max(0, Math.min(resolved.durationInFrames - 1, Math.round(cmd.frame))) : player.getCurrentFrame()
        void captureCanvas(resolved.width, resolved.height).then((r) => {
          if (player.getCurrentFrame() !== frame || player.isPlaying()) {
            post({ type: 'capture-result', requestId, ok: false, message: '画面已变化', frame, requiresSourceFrame: true })
            return
          }
          post(r.ok
            ? { type: 'capture-result', requestId, ok: true, image: r.image, width: r.width, height: r.height, frame }
            : { type: 'capture-result', requestId, ok: false, message: r.message, frame, requiresSourceFrame: r.requiresSourceFrame })
        })
      }
    }
    window.addEventListener('message', onMessage)
    const uninstall = installProbe({ player, durationInFrames: resolved.durationInFrames })
    post({ type: 'ready', composition: { id: entry.id, width: resolved.width, height: resolved.height, fps: resolved.fps, durationInFrames: resolved.durationInFrames }, frame: player.getCurrentFrame() })
    return () => {
      window.removeEventListener('fm-before-reload', saveFrame)
      cancelAnimationFrame(paint)
      player.removeEventListener('frameupdate', onFrame)
      player.removeEventListener('seeked', onSeeked)
      player.removeEventListener('play', onPlay)
      player.removeEventListener('pause', onPause)
      player.removeEventListener('ended', onPause)
      window.removeEventListener('message', onMessage)
      unsubSolo()
      applyTrackSolo(null)
      tracks.disconnect()
      uninstall()
    }
  }, [resolved, entry.id])

  /* 场景组件的名字（Hook、BarChart…）：采元素时它们算场景，不算元素 */
  const sceneNames = useCallback(() => new Set([...registry.getSequences().values()]
    .map((seq) => registry.displayNameOf(seq.id)).filter((n): n is string => Boolean(n))), [])
  useEffect(() => {
    if (resolved && !entry.component) post({ type: 'layers', items: [], step: 1, fps: resolved.fps })
  }, [resolved, entry.component])
  useEffect(() => {
    const host = stageHostRef.current
    if (!host) return
    /* opaque原生页不能由宿主读取元素；隐藏Thumbnail会重复运行完整影片并等待不可见iframe绘制。 */
    let nativeSeen = false
    const detect = () => {
      if (nativeSeen || !host.querySelector('iframe[data-fengmotion-native-film="true"]')) return
      nativeSeen = true
      setHasNativeFilm(true)
      post({type: 'layers', items: [], step: 1, fps: resolved!.fps})
    }
    detect()
    const observer = new MutationObserver(detect)
    observer.observe(host, {childList: true, subtree: true})
    return () => observer.disconnect()
  }, [resolved, entry.id])

  if (metaError) return <Problem title="读取画面规格失败" detail={metaError} />
  if (!resolved) return null
  const shared = {
    inputProps: resolved.props,
    durationInFrames: resolved.durationInFrames,
    fps: resolved.fps,
    compositionWidth: resolved.width,
    compositionHeight: resolved.height,
    style: { width: '100%', height: '100%' },
    controls: false,
    loop: repeat || !!loopFrames,
    ...loopFrames,
    clickToPlay: false,
    doubleClickToFullscreen: false,
    spaceKeyToPlayOrPause: false,
    /* 本机自用的预览窗口；与场景编辑器的 Player 一致，免得每次打开都在控制台刷授权提示 */
    acknowledgeRemotionLicense: true,
    errorFallback: ({ error }: { error: Error }) => {
      reportRuntime(error)
      return <Problem title="画面运行出错" detail={error.message} />
    },
  }
  const player = component
    ? <Player ref={playerRef} component={component} {...shared} />
    : <Player ref={playerRef} lazyComponent={lazyComponent!} {...shared} />
  /* 等画面先出来再在后台采元素轨，不和首帧抢渲染 */
  return (
    <>
      <div ref={stageHostRef} style={{position: 'absolute', inset: 0}}>{player}</div>
      {!hasNativeFilm && entry.component && (
        <LayerSampler playerRef={playerRef} component={entry.component} props={resolved.props} width={resolved.width} height={resolved.height}
                      fps={resolved.fps} durationInFrames={resolved.durationInFrames} sceneNames={sceneNames} />
      )}
    </>
  )
}

let lastRuntime = ''
function reportRuntime(error: Error) {
  if (error.message === lastRuntime) return
  lastRuntime = error.message
  queueMicrotask(() => post({ type: 'runtime-error', message: error.message }))
}

function Problem({ title, detail }: { title: string; detail: string }) {
  return (
    <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', color: '#f3f3f3', font: '13px/20px system-ui, sans-serif', background: '#111' }}>
      <div style={{ maxWidth: 520, padding: 24, textAlign: 'center' }}>
        <div style={{ fontWeight: 600, marginBottom: 6 }}>{title}</div>
        <div style={{ opacity: 0.7, whiteSpace: 'pre-wrap' }}>{detail}</div>
      </div>
    </div>
  )
}

export function App() {
  const Root = useStore(registry.getRoot)
  const compositions = useStore(registry.getCompositions)
  const entry = compositions.get(__FM_COMPOSITION__)
    ?? (compositions.size === 1 ? [...compositions.values()][0] : undefined)
  useEffect(() => {
    if (Root && compositions.size > 0 && !entry) post({ type: 'no-composition', available: [...compositions.keys()] })
  }, [Root, compositions, entry])
  return (
    <>
      {Root && <ProjectBoundary title="读取工程入口出错"><Collector Root={Root} /></ProjectBoundary>}
      {entry ? <ProjectBoundary key={entry.id} title="画面运行出错"><Stage entry={entry} /></ProjectBoundary> : Root && compositions.size > 0
        ? <Problem title="找不到要预览的画面" detail={`film.config.json 指定的是「${__FM_COMPOSITION__}」，工程里只有：${[...compositions.keys()].join('、')}`} />
        : null}
    </>
  )
}

window.addEventListener('error', (e) => reportRuntime(e.error instanceof Error ? e.error : new Error(String(e.message))))
window.addEventListener('unhandledrejection', (e) => reportRuntime(e.reason instanceof Error ? e.reason : new Error(String(e.reason))))
