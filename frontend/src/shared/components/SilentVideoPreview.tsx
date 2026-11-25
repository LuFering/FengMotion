import { useEffect, useRef, useState } from 'react'

/** 静音预览只在可见且启用时解码；离开页面或关闭预览立即暂停。 */
export function SilentVideoPreview({ src, poster, active = true, label, mountOnlyWhenActive = false, showFailure = false, scrub = false }: {
  src: string | null
  poster?: string
  active?: boolean
  label: string
  mountOnlyWhenActive?: boolean
  showFailure?: boolean
  /** 横划拖进度（转场卡片）：鼠标在所在卡片（.fxc）上的横向位置决定播放位置；开始拖后不再自动播放 */
  scrub?: boolean
}) {
  const host = useRef<HTMLDivElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const [visible, setVisible] = useState(false)
  const [pageVisible, setPageVisible] = useState(!document.hidden)
  const [failed, setFailed] = useState(false)
  const [posterFailed, setPosterFailed] = useState(false)
  const [ready, setReady] = useState(false)
  useEffect(() => { setFailed(false); setReady(false) }, [src])
  useEffect(() => { setPosterFailed(false) }, [poster])
  useEffect(() => { if (!active) setReady(false) }, [active])
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { threshold: 0.08 })
    if (host.current) observer.observe(host.current)
    const onVisibility = () => setPageVisible(!document.hidden)
    document.addEventListener('visibilitychange', onVisibility)
    return () => { observer.disconnect(); document.removeEventListener('visibilitychange', onVisibility) }
  }, [])
  /* 拖进度位置（0～1）；null 表示没在拖 */
  const [scrubP, setScrubP] = useState<number | null>(null)
  const scrubbing = scrubP !== null
  /* 离开卡片或关闭拖进度时在清理函数里复位，下次悬停照常自动播放 */
  useEffect(() => {
    if (!scrub || !active) return
    const card = host.current?.closest('.fxc') as HTMLElement | null
    if (!card) return
    const onMove = (e: PointerEvent) => {
      const el = video.current
      if (e.pointerType !== 'mouse' || !el || !Number.isFinite(el.duration) || el.duration <= 0) return
      const r = card.getBoundingClientRect()
      const p = Math.min(1, Math.max(0, (e.clientX - r.left) / Math.max(1, r.width)))
      setScrubP(p)
      el.pause()
      el.currentTime = p * Math.max(0, el.duration - 0.04)
    }
    card.addEventListener('pointermove', onMove)
    return () => { card.removeEventListener('pointermove', onMove); setScrubP(null) }
  }, [scrub, active])
  const shouldPlay = active && visible && pageVisible && !failed && !scrubbing
  useEffect(() => {
    const el = video.current
    if (!el) return
    if (shouldPlay) void el.play().catch(() => { /* 保留海报，浏览器允许播放后可再次尝试。 */ })
    else { el.pause(); if (!active && el.readyState > 0) el.currentTime = 0 }
  }, [shouldPlay, active, src, ready])
  return <div ref={host} className="silent-media-preview">
    {poster && !posterFailed && <img src={poster} alt="" loading="lazy" draggable={false} onError={() => setPosterFailed(true)} />}
    {showFailure && ((posterFailed && (!src || failed)) || (failed && !poster)) && <span className="silent-media-error" role="status">预览加载失败</span>}
    {src && visible && pageVisible && !failed && (!mountOnlyWhenActive || active) && <video ref={video} src={src} muted loop playsInline preload="metadata"
      aria-label={label} data-ready={ready && active || undefined}
      onPlaying={() => setReady(true)} onError={() => setFailed(true)} />}
    {/* 拖进度指示：底部细轨 + 当前位置竖线（样式见特效库 polish.css 的 .fx-scrub），只在拖动时出现 */}
    {scrubP !== null && <span className="fx-scrub" aria-hidden="true"><i style={{ left: `${(scrubP * 100).toFixed(2)}%` }} /></span>}
  </div>
}
