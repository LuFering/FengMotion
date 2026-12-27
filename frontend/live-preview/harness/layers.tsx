/**
 * 元素轨采集：在离屏缩略画面里分两轮采样，记录每个可见元素的近似帧段，
 * 报给工作台排成元素轨（同时出现的元素分到不同的轨上 —— PRODUCT.md：同时出现的内容需要分轨）。
 *
 * 为什么不用 <Sequence> 登记：coffee 这类工程里的标题、标签、图表是靠帧数算透明度和位移做动画的，
 * 根本没有 Sequence，只看登记的话轨道上只剩几个场景。这里看的是渲染出来的真实页面。
 *
 * 用 Remotion 的 <Thumbnail> 单独渲染（使用独立的片段登记表），放在屏幕外，
 * 用户看到的实时画面不受影响。每次源码刷新后重新采集。
 */
import { Internals, useCurrentFrame } from 'remotion'
import { createTrackSampler } from './trackSamples'
import { useEffect, useRef, useState, type ComponentType, type RefObject } from 'react'
import { Thumbnail, type PlayerRef } from '@remotion/player'
import { post, SAMPLE_ATTR } from './bridge'
import { chainOf, fiberOf, hostsOf, type Level } from './probe'

const COARSE_SAMPLES = 24
const MAX_SAMPLES = 120
const MAX_LAYERS = 160
const SLICE_MS = 6
/** 这些组件只是排版或分段用的壳，不当成元素 */
const STRUCTURAL = /^(AbsoluteFill|Sequence|Series|Fragment|Component|Freeze|Loop|Folder)$/
const MEDIA = new Set(['img', 'video', 'canvas', 'svg', 'picture'])

export interface LayerItem {
  key: string
  src: string
  name: string
  kind: 'text' | 'shape' | 'image' | 'video'
  ranges: [number, number][]
  text?: string
  full?: boolean
}

interface Owner { key: string; src: string; name: string; kind: LayerItem['kind']; text?: string; full?: boolean }

const snippet = (t: string) => {
  const s = t.replace(/\s+/g, ' ').trim()
  return s.length > 40 ? `${s.slice(0, 40)}…` : s
}

/** 节点自己画了东西：底色、渐变 / 背景图、边框，或者本身是图片、视频、图形 */
function paints(el: Element): boolean {
  if (MEDIA.has(el.tagName.toLowerCase())) return true
  const cs = getComputedStyle(el)
  return cs.backgroundColor !== 'rgba(0, 0, 0, 0)' || cs.backgroundImage !== 'none' || parseFloat(cs.borderTopWidth) > 0
}

/** 组件收的 children 是元素（不是一段文字）：它是个包内容的壳 */
function isWrapper(props: Record<string, unknown> | null): boolean {
  const children = props?.children
  if (children == null || typeof children === 'string' || typeof children === 'number') return false
  return true
}

function hasOwnText(el: Element) {
  for (const n of el.childNodes) if (n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim()) return true
  return false
}

/**
 * 一个页面节点算哪个元素：组件链上第一个「项目源码里写的、不是排版壳」的组件；
 * 但如果那个组件铺满整个画面（场景、包装层）而这个节点只是其中一小块，就把节点自己当元素 ——
 * 否则一整个场景里直接写的标签、横线都会被并成一个「Scene」。
 */
function ownerOf(el: Element, levels: Level[], root: DOMRect, sceneNames: Set<string>): Owner | null {
  const area = root.width * root.height
  const host = levels[0]
  if (!host?.item.src) return null
  const box = el.getBoundingClientRect()
  const hostFull = box.width * box.height >= area * 0.9
  for (const level of levels) {
    if (level.item.kind !== 'component' || !level.item.src) continue
    if (STRUCTURAL.test(level.item.name)) continue
    if (sceneNames.has(level.item.name) && !hostFull) break
    /* 包内容的壳（<In><div>单份浓缩</div></In>）：内容是在调用处写的，算内容自己，不算壳 */
    if (isWrapper(level.fiber.memoizedProps)) break
    const comp = hostsOf(level.fiber)
    const r = comp[0]?.getBoundingClientRect()
    const compFull = r ? r.width * r.height >= area * 0.9 : false
    if (compFull && !hostFull) break
    /* 铺满画面的组件只有真的画了东西（底色、渐变、图片）才算元素，例如背景；纯排版的场景壳不算 */
    if (compFull && !paints(el) && !hasOwnText(el)) break
    const text = snippet(comp.map((h) => h.textContent ?? '').join(' '))
    return { key: level.item.src, src: level.item.src, name: level.item.name, kind: text ? 'text' : 'shape', ...(text ? { text } : {}), ...(compFull ? { full: true } : {}) }
  }
  /* 没有合适的组件：节点本身是「叶子」（有文字、是媒体、或者画了底色 / 边框）才算元素 */
  const tag = el.tagName.toLowerCase()
  const painted = paints(el)
  if (MEDIA.has(tag)) return { key: host.item.src, src: host.item.src, name: tag === 'img' ? '图片' : tag === 'video' ? '视频' : '图形', kind: tag === 'img' ? 'image' : tag === 'video' ? 'video' : 'shape' }
  if (hasOwnText(el)) {
    const t = (el.textContent ?? '').replace(/\s+/g, ' ').trim()
    return { key: host.item.src, src: host.item.src, name: t.length > 14 ? `${t.slice(0, 14)}…` : t, kind: 'text', text: snippet(t) }
  }
  if (painted) return { key: host.item.src, src: host.item.src, name: hostFull ? '背景' : '形状', kind: 'shape', full: hostFull }
  return null
}

/** 节点在这一帧看不看得见：有大小、在画面里、自身与所有上层的透明度乘积不为 0、没被隐藏 */
function visible(el: Element, root: Element, rootBox: DOMRect, opacity: Map<Element, number>): boolean {
  const box = el.getBoundingClientRect()
  if (box.width < 1 || box.height < 1) return false
  if (box.right <= rootBox.left || box.left >= rootBox.right || box.bottom <= rootBox.top || box.top >= rootBox.bottom) return false
  const effective = (n: Element): number => {
    const cached = opacity.get(n)
    if (cached !== undefined) return cached
    const cs = getComputedStyle(n)
    let v = cs.visibility === 'hidden' || cs.display === 'none' ? 0 : parseFloat(cs.opacity || '1')
    if (n !== root && n.parentElement && v > 0) v *= effective(n.parentElement)
    opacity.set(n, v)
    return v
  }
  return effective(el) > 0.03
}

// 空闲时每片至多 6ms。每处理一个节点后检查预算，暂停时作废尚未运行的任务。
function runWhenIdle(work: Generator<void | 'wait'>, signal: AbortSignal) {
  let id = 0
  const run = (deadline?: IdleDeadline) => {
    const end = performance.now() + SLICE_MS
    do {
      if (signal.aborted) return
      const next = work.next()
      if (next.done) return
      if (next.value === 'wait') break
    } while (performance.now() < end && (!deadline || deadline.timeRemaining() > 1))
    schedule()
  }
  const idle = typeof window.requestIdleCallback === 'function'
  const schedule = () => {
    id = idle ? window.requestIdleCallback(run, { timeout: 100 }) : window.setTimeout(run, 16)
  }
  schedule()
  return () => { if (idle) window.cancelIdleCallback(id); else window.clearTimeout(id) }
}

/** 播放、指针操作与后台标签页都卸载 Thumbnail，保留队列，回到空闲态续采。 */
function useSamplingWindow(playerRef: RefObject<PlayerRef | null>, done: boolean) {
  const [signal, setSignal] = useState<AbortSignal | null>(null)
  useEffect(() => {
    const player = playerRef.current
    if (!player || done) return
    let timer = 0
    let controller: AbortController | undefined
    let pressed = false
    const suspend = () => {
      window.clearTimeout(timer)
      controller?.abort()
      controller = undefined
      setSignal(null)
    }
    const resume = () => {
      suspend()
      timer = window.setTimeout(() => {
        if (document.hidden || pressed || player.isPlaying()) return
        controller = new AbortController()
        setSignal(controller.signal)
      }, 100)
    }
    const down = () => { pressed = true; suspend() }
    const up = () => { pressed = false; resume() }
    const interact = (e: MessageEvent) => {
      if (e.source === window.parent && e.data?.fm === 'live' &&
        ['seek', 'select-src', 'preview-style', 'capture'].includes(e.data.type)) resume()
    }
    player.addEventListener('play', suspend)
    player.addEventListener('pause', resume)
    player.addEventListener('ended', resume)
    document.addEventListener('visibilitychange', resume)
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointercancel', up, true)
    window.addEventListener('wheel', resume, true)
    window.addEventListener('message', interact)
    resume()
    return () => {
      window.clearTimeout(timer)
      controller?.abort()
      player.removeEventListener('play', suspend)
      player.removeEventListener('pause', resume)
      player.removeEventListener('ended', resume)
      document.removeEventListener('visibilitychange', resume)
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('pointerup', up, true)
      window.removeEventListener('pointercancel', up, true)
      window.removeEventListener('wheel', resume, true)
      window.removeEventListener('message', interact)
    }
  }, [playerRef, done])
  return signal
}

type Seen = Map<string, { owner: Owner; frames: Set<number> }>
function layerItems(seen: Seen, step: number, duration: number): LayerItem[] {
  return [...seen.values()].map(({ owner, frames }) => {
    const ranges: [number, number][] = []
    for (const f of [...frames].sort((a, b) => a - b)) {
      const last = ranges[ranges.length - 1]
      const end = Math.min(duration, f + step)
      if (last && f <= last[1]) last[1] = end
      else ranges.push([f, end])
    }
    return { ...owner, ranges }
  })
}

/** 首轮稀疏地走完整片，第二轮只补帧，避免重复渲染采过的位置。 */
function samplingPlan(duration: number) {
  const step = Math.max(1, Math.ceil(duration / MAX_SAMPLES))
  const coarse = step * Math.ceil(duration / step / COARSE_SAMPLES)
  const first: number[] = []
  const rest: number[] = []
  for (let f = 0; f < duration; f += step) {
    if (f % coarse === 0) first.push(f)
    else rest.push(f)
  }
  return { step, coarse, split: first.length, frames: [...first, ...rest] }
}

export function LayerSampler({ playerRef, component, props, width, height, fps, durationInFrames, sceneNames }: {
  playerRef: RefObject<PlayerRef | null>
  component: ComponentType<Record<string, unknown>>
  props: Record<string, unknown>
  width: number
  height: number
  fps: number
  durationInFrames: number
  sceneNames: () => Set<string>
}) {
  const [sampler] = useState(createTrackSampler)
  const [plan] = useState(() => samplingPlan(durationInFrames))
  const [index, setIndex] = useState(0)
  const [done, setDone] = useState(false)
  const frame = plan.frames[index]
  const step = index < plan.split ? plan.coarse : plan.step
  const hostRef = useRef<HTMLDivElement>(null)
  const seen = useRef<Seen>(new Map())
  const signal = useSamplingWindow(playerRef, done)

  useEffect(() => {
    if (!signal || signal.aborted || done) return
    if (index >= plan.frames.length) {
      void sampler.finish(signal).then(samples => {
        if (signal.aborted || !samples) return
        post({ type: 'track-samples', samples })
        setDone(true)
      })
      return
    }
    function* visit(): Generator<void | 'wait'> {
      // Thumbnail 在自己的 effect 中寻帧，核对 useCurrentFrame 后才读布局。
      let root: Element | null = null
      const until = performance.now() + 3000
      while (performance.now() < until) {
        root = hostRef.current?.querySelector(`[${SAMPLE_ATTR}="${frame}"]`) ?? null
        if (root && root.getBoundingClientRect().width > 0) break
        root = null
        yield 'wait'
      }
      if (!root) {
        post({ type: 'layers', items: layerItems(seen.current, step, durationInFrames), step, fps })
        setDone(true)
        return
      }
      yield* sampler.visit(frame, step, root)
      const bounds = root.getBoundingClientRect()
      const opacity = new Map<Element, number>()
      const scenes = sceneNames()
      for (const el of root.querySelectorAll('[data-fm-src]')) {
        yield
        if (el instanceof SVGElement && el.ownerSVGElement && !hasOwnText(el)) continue
        if (sampler.surfaces.has(el) || !visible(el, root, bounds, opacity)) continue
        const owner = fiberOf(el) ? ownerOf(el, chainOf(el), bounds, scenes) : null
        if (!owner) continue
        const prev = seen.current.get(owner.key)
        if (prev) prev.frames.add(frame)
        else if (seen.current.size < MAX_LAYERS) seen.current.set(owner.key, { owner, frames: new Set([frame]) })
      }
      const next = index + 1
      const final = next === plan.frames.length
      if (final || next === plan.split || (next === 4 && seen.current.size)) {
        post({ type: 'layers', items: layerItems(seen.current, step, durationInFrames), step, fps, partial: !final })
      }
      setIndex(next)
    }
    return runWhenIdle(visit(), signal)
  }, [index, frame, plan, step, durationInFrames, fps, sceneNames, sampler, signal, done])

  if (!signal || signal.aborted || done || index >= plan.frames.length) return null
  /* 缩小渲染省工夫：只量相对位置和可见性，尺寸无所谓 */
  const scale = Math.min(1, 480 / width)
  return (
    <div ref={hostRef} aria-hidden="true"
         style={{ position: 'fixed', left: -100000, top: 0, width: width * scale, height: height * scale, opacity: 0, pointerEvents: 'none', overflow: 'hidden' }}>
      <Thumbnail
        component={SampleRoot}
        inputProps={{ __fmInner: component, __fmProps: props, manager: sampler.manager }}
        frameToDisplay={frame}
        durationInFrames={durationInFrames}
        fps={fps}
        compositionWidth={width}
        compositionHeight={height}
        style={{ width: '100%', height: '100%' }}
        /* 工程代码在采样画面里出错时保留已采到的结果，避免工作台一直显示「采集元素…」 */
        errorFallback={() => {
          queueMicrotask(() => {
            if (signal.aborted) return
            post({ type: 'layers', items: layerItems(seen.current, step, durationInFrames), step, fps })
            setDone(true)
          })
          return null
        }}
      />
    </div>
  )
}

/** 采样画面的根：带上 data-fm-sample，探针沿 fiber 往上找组件链时在这里停 */
function SampleRoot({ __fmInner: Inner, __fmProps: props, manager }: { manager: ReturnType<typeof createTrackSampler>['manager']; __fmInner: ComponentType<Record<string, unknown>>; __fmProps: Record<string, unknown> }) {
  return (
    <div {...{ [SAMPLE_ATTR]: useCurrentFrame() }} style={{ position: 'absolute', inset: 0 }}>
      <Internals.SequenceRegistrationContext.Provider value={true}>
        <Internals.SequenceManager.Provider value={manager}>
          <Inner {...props} />
        </Internals.SequenceManager.Provider>
      </Internals.SequenceRegistrationContext.Provider>
    </div>
  )
}
