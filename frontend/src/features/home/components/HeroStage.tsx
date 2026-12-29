import { useEffect, useLayoutEffect, useRef, useState, type AnimationEvent, type CSSProperties } from 'react'
import { HERO_CYCLES, heroTimeline } from '../model/heroTimeline'

const CYCLES = HERO_CYCLES.map(copy => ({ ...copy, timeline: heroTimeline(copy) }))
type Timeline = ReturnType<typeof heroTimeline>
type Phase = 'text' | 'textOut' | 'video' | 'videoOut'

function timing({ start, duration }: Timeline['curve']): CSSProperties {
  return { animationDelay: `${start}ms`, animationDuration: `${duration}ms` }
}

function Chars({ chars }: { chars: Timeline['first'] }) {
  return chars.map((beat, i) => (
    <span key={i} className="hf-char" style={timing(beat)}>{beat.char === ' ' ? '\u00A0' : beat.char}</span>
  ))
}

function HeroTitle({ timeline }: { timeline: Timeline }) {
  const ink = useRef<SVGSVGElement>(null)
  const first = useRef<HTMLSpanElement>(null)
  const second = useRef<HTMLSpanElement>(null)
  const keyword = useRef<HTMLSpanElement>(null)
  const curve = useRef<SVGPathElement>(null)
  const under = useRef<SVGPathElement>(null)

  useLayoutEffect(() => {
    const svg = ink.current!
    const line1 = first.current!
    const line2 = second.current!
    const word = keyword.current!
    const sweep = curve.current!
    const mark = under.current!
    const measure = () => {
      // 只读取静止的行框。逆变换同时消除退场缩放和祖先位移，SVG 单位等于布局像素。
      const matrix = svg.getScreenCTM()
      if (!matrix?.a || !matrix.d) return
      const inverse = matrix.inverse()
      const box = (el: HTMLElement) => {
        const rect = el.getBoundingClientRect()
        const top = new DOMPoint(rect.left, rect.top).matrixTransform(inverse)
        const bottom = new DOMPoint(rect.right, rect.bottom).matrixTransform(inverse)
        return { left: top.x, right: bottom.x, top: top.y, bottom: bottom.y }
      }
      const a = box(line1)
      const b = box(line2)
      const kw = box(word)
      if (a.bottom <= a.top) return
      // 沿用原稿的两个单段三次贝塞尔，重测只移动锚点，不写入绘制进度。
      const x1 = a.right + 4
      const y1 = a.top + (a.bottom - a.top) * .62
      const x2 = b.left - 8
      const y2 = b.top + (b.bottom - b.top) * .62
      sweep.setAttribute('d', `M ${x1} ${y1} C ${x1 + 78} ${y1 + 30}, ${x2 - 70} ${y2 - 40}, ${x2} ${y2}`)
      const uy = kw.bottom + 6
      mark.setAttribute('d', `M ${kw.left} ${uy} C ${kw.left + 14} ${uy + 7}, ${kw.right - 16} ${uy + 9}, ${kw.right} ${uy + 2}`)
    }
    measure()
    const observer = new ResizeObserver(measure)
    for (const el of [svg, line1, line2, word]) observer.observe(el)
    const theme = new MutationObserver(measure)
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    void document.fonts.ready.then(() => { if (svg.isConnected) measure() })
    return () => { observer.disconnect(); theme.disconnect() }
  }, [])

  return (
    <h1 className="hf-title">
      <span className="hf-l1" ref={first}><Chars chars={timeline.first} /></span>
      <span className="hf-l2">
        <span className="hf-run" ref={second}>
          <Chars chars={timeline.second} />
          <span className="hf-kw" ref={keyword}><Chars chars={timeline.keyword} /></span>
        </span>
      </span>
      <svg className="hf-ink" ref={ink} aria-hidden="true">
        <path ref={curve} className="hf-curve" pathLength="1" style={timing(timeline.curve)} />
        <path ref={under} className="hf-under" pathLength="1" style={timing(timeline.under)} />
      </svg>
      <span className="hf-seal" aria-hidden="true" style={timing(timeline.seal)}>
        <svg viewBox="0 0 54 54">
          <circle cx="27" cy="27" r="25" fill="none" stroke="currentColor" strokeWidth=".8" opacity=".7" />
          <circle cx="27" cy="27" r="21" fill="none" stroke="currentColor" strokeWidth=".4" opacity=".45" />
          <text x="27" y="25" textAnchor="middle">FENG</text>
          <text x="27" y="34" textAnchor="middle">MOTION</text>
        </svg>
      </span>
    </h1>
  )
}

type StageProps = {
  skipEntrance?: boolean
  hidden: boolean
  reduced: boolean
  onReady: () => void
}

export function HeroStage({ skipEntrance, hidden, reduced, onReady }: StageProps) {
  // 片头交接后上层会立即清除标志，首轮仍保留已落定的文案。
  const [arrived, setArrived] = useState(!!skipEntrance)
  const [cycle, setCycle] = useState(0)
  const [phase, setPhase] = useState<Phase>('text')
  const { timeline, accent, reel, durationSec } = CYCLES[cycle]
  const video = useRef<HTMLVideoElement>(null)
  // 停留在首页时持续循环，仅在页面真正不可见或开启减弱动效时暂停。
  const paused = hidden || reduced

  // 立即回到本轮完整文案，关闭减弱动效时不会恢复已取消的退场。
  if (reduced && phase !== 'text') setPhase('text')

  // 展示只计页面可见时间；停留在首页时无论是否操作鼠标都会持续轮播循环。
  const elapsed = useRef(0)
  useEffect(() => {
    elapsed.current = 0
  }, [phase, reduced])
  useEffect(() => {
    if (paused || (phase !== 'text' && phase !== 'video')) return
    const hold = phase === 'video' ? durationSec * 1000 : timeline.textMs
    const start = performance.now()
    const id = window.setTimeout(() => setPhase(phase === 'text' ? 'textOut' : 'videoOut'), hold - elapsed.current)
    return () => {
      elapsed.current += performance.now() - start
      window.clearTimeout(id)
    }
  }, [phase, paused, durationSec, timeline])

  useEffect(() => {
    const el = video.current
    if (!el || phase !== 'video' || paused) return
    void el.play().catch(() => {})
    return () => el.pause()
  }, [phase, paused])

  function finishExit(event: AnimationEvent<HTMLDivElement>) {
    if (event.animationName !== 'hf-stage-out') return
    if (phase === 'textOut') setPhase('video')
    if (phase === 'videoOut') {
      setArrived(false)
      setCycle((c) => (c + 1) % CYCLES.length)
      setPhase('text')
    }
  }

  return (
    <div className="hf-stage" data-phase={phase} data-paused={paused || undefined}
         onAnimationEnd={finishExit} style={{ '--hf-cycle-ink': accent } as CSSProperties}>
      <div key={cycle} data-arrived={arrived || undefined} className="hf-panel hf-panel-text">
        <HeroTitle timeline={timeline} />
        <p className="hf-lead" style={timing(timeline.lead)} onAnimationEnd={onReady}>
          让 AI agent 用一行行代码，重新定义你内心的小巧思。
        </p>
      </div>
      {!reduced && phase !== 'text' && (
        <div aria-hidden="true" className="hf-panel hf-video-panel">
          <div className="hf-reel-frame">
            <video className="hf-reel" src={reel} ref={video} muted playsInline preload="auto"
                   style={{ animationDuration: `${durationSec}s` }} />
          </div>
        </div>
      )}
    </div>
  )
}
