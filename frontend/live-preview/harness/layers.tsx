/**
 * 离屏缩略画面分两轮采样，按创作对象记录可见帧段。命中与源码选择仍使用原始组件链。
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
import { chainOf, hostsOf, type Fiber } from './probe'
import type { LiveLayerItem } from '../../src/features/workbench/model/livePreviewProtocol'

const COARSE_SAMPLES = 24
const MAX_SAMPLES = 120
const MAX_LAYERS = 160
const SLICE_MS = 6
/** 这些组件只是排版或分段用的壳，不当成元素 */
const STRUCTURAL = /^(AbsoluteFill|Sequence|Series|Fragment|Component|Freeze|Loop|Folder)$/
type Owner = Omit<LiveLayerItem, 'ranges'>
const TITLE = /title|caption|heading|headline|标题|字幕/i
const MODULE = /^(section|figure|article|aside|nav|table|ul|ol|fieldset)$/i

const snippet = (t: string) => {
  const s = t.replace(/\s+/g, ' ').trim()
  return s.length > 40 ? `${s.slice(0, 40)}…` : s
}

function paints(el: Element) {
  if (el instanceof SVGSVGElement) return true
  const cs = getComputedStyle(el)
  return cs.backgroundColor !== 'rgba(0, 0, 0, 0)' || cs.backgroundImage !== 'none' ||
    [cs.borderTopWidth, cs.borderLeftWidth, cs.borderBottomWidth, cs.borderRightWidth].some(w => parseFloat(w) > 0)
}

function ownText(el: Element) {
  for (const n of el.childNodes) if (n.nodeType === Node.TEXT_NODE && n.textContent?.trim()) return true
  return false
}

/** 每个采样帧独立记住模块边界，后续刻度、图标与小字直接复用。只保留源码坐标，不跨帧持有 DOM。 */
function frameOwners(root: Element, bounds: DOMRect, scenes: Set<string>) {
  const modules = new WeakMap<Element, Owner>()
  const components = new WeakMap<Fiber, { owner: Owner; host: Element } | null>()
  const area = bounds.width * bounds.height
  const full = (box: DOMRect) => box.width * box.height >= area * .9
  const component = (el: Element) => {
    for (const { item, fiber } of chainOf(el)) {
      if (item.kind !== 'component' || !item.src || STRUCTURAL.test(item.name)) continue
      if (components.has(fiber)) return components.get(fiber)
      const children = fiber.memoizedProps?.children
      const host = hostsOf(fiber)[0]
      const shell = !host || scenes.has(item.name) || full(host.getBoundingClientRect()) ||
        (children != null && typeof children === 'object')
      const owner: Owner = { key: item.src, src: item.src, name: item.name, kind: 'shape', prominence: 2 }
      const result = shell ? null : { owner, host }
      components.set(fiber, result)
      return result
    }
  }
  return (el: Element): Owner | null => {
    const src = el.getAttribute('data-fm-src')
    if (!src) return null
    const tag = el.tagName.toLowerCase()
    const label = el.getAttribute('aria-label')?.trim() || el.getAttribute('title')?.trim()
    const box = el.getBoundingClientRect()
    const fraction = box.width * box.height / area
    const key = src
    // 真实媒体不跟随外层图表或卡片合并。picture 的实际图像由内部 img 代表。
    if (tag === 'img' || tag === 'video' || tag === 'canvas') {
      const name = label || el.getAttribute('alt') || (tag === 'canvas' ? '画布' : tag === 'video' ? '视频' : '图片')
      return { key, src, name: snippet(name), kind: tag === 'video' ? 'video' : 'image', prominence: 3 }
    }
    const text = ownText(el) ? snippet(el.textContent ?? '') : ''
    const painted = paints(el)
    if (full(box) && painted && !text) return { key, src, name: label || '背景', kind: 'shape', full: true, prominence: 3 }

    let parent: Owner | undefined
    for (let p = el.parentElement; p && p !== root; p = p.parentElement) {
      parent = modules.get(p)
      if (parent) break
    }
    const interactive = el.matches('button,a[href],input,[role="button"],[tabindex]')
    const tiny = fraction < .00045 || box.width / bounds.width < .003 || box.height / bounds.height < .004
    if (!text && tiny && !label && !interactive) return painted ? parent ?? null : null

    // 逐字动画的 span 共享整行标题，画布探针仍然能选到每个字。
    if (parent?.kind === 'text' && !interactive && !label) return parent
    const named = component(el)
    const module = named && named.owner.src !== parent?.src ? named.owner : null
    const atCall = named?.host === el ? module : null
    const heading = el.matches('h1,h2,h3,h4,h5,h6,[role="heading"]')
    const title = heading || TITLE.test([el.id, el.getAttribute('class'), label, atCall?.name].join(' '))
    const value = text || (title ? snippet(el.textContent ?? '') : '')
    // 全幅布局里没有模块边界的密集小刻度也不单独铺轨。
    const tick = !parent && !module && !title && !label && !interactive && value.length <= 4 &&
      box.height < bounds.height * .03 && (el.parentElement?.childElementCount ?? 0) >= 10
    if (tick && value) return null
    if (value && (title || interactive || label || (!parent && (!module || atCall)) || box.height >= bounds.height * .055)) {
      const target = atCall ? atCall.src : src
      const name = value.length > 14 ? value.slice(0, 14) + '…' : value
      const owner: Owner = { key: target, src: target, name, kind: 'text', text: value, prominence: heading ? 5 : title ? 4 : 1 }
      modules.set(el, owner)
      return owner
    }
    if (parent && !label && !interactive && fraction < .005) return painted || text ? parent : null
    const block = !full(box) && (MODULE.test(tag) || label || interactive ||
      !parent && el.childElementCount >= 3 && fraction >= .005)
    if (module || block) {
      const owner: Owner = module ?? { key, src, name: snippet(label || '图形组'), kind: 'shape', prominence: 2 }
      modules.set(el, owner)
      return painted || text ? owner : null
    }
    if (!painted && !text) return null
    if (parent) return parent
    if (fraction < .002 && !interactive) return null
    return { key, src, name: '图形', kind: 'shape', prominence: fraction >= .04 ? 1 : 0 }
  }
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
    let proxy = false
    const suspend = () => {
      window.clearTimeout(timer)
      controller?.abort()
      controller = undefined
      setSignal(null)
    }
    const resume = () => {
      suspend()
      timer = window.setTimeout(() => {
        if (document.hidden || pressed || proxy || player.isPlaying()) return
        controller = new AbortController()
        setSignal(controller.signal)
      }, 100)
    }
    const down = () => { pressed = true; suspend() }
    const up = () => { pressed = false; resume() }
    const interact = (e: MessageEvent) => {
      if (e.source === window.parent && e.data?.fm === 'live' && e.data.type === 'proxy') {
        proxy = e.data.active
        if (proxy) suspend()
        else resume()
      }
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
function layerItems(seen: Seen, step: number, duration: number): LiveLayerItem[] {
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
      const ownerOf = frameOwners(root, bounds, sceneNames())
      for (const el of root.querySelectorAll('[data-fm-src]')) {
        yield
        if (el instanceof SVGElement && el.ownerSVGElement) continue
        if (sampler.surfaces.has(el) || !visible(el, root, bounds, opacity)) continue
        const owner = ownerOf(el)
        if (!owner) continue
        const prev = seen.current.get(owner.key)
        if (prev) prev.frames.add(frame)
        else {
          // 采样上限保护内存，后半段出现的字幕、媒体等不能被先出现的普通图形挤掉。
          if (seen.current.size >= MAX_LAYERS) {
            let lowest = owner
            for (const entry of seen.current.values()) {
              if ((entry.owner.prominence ?? 0) < (lowest.prominence ?? 0)) lowest = entry.owner
            }
            if (lowest === owner) continue
            seen.current.delete(lowest.key)
          }
          seen.current.set(owner.key, { owner, frames: new Set([frame]) })
        }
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
