import { compareSamples } from '../model/visualSamples'
import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import type * as React from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { SegmentedControl } from '@/shared/ui/segmented-control'
import { HintTooltip } from '@/shared/ui/tooltip'
import type { StageVisual } from '@/features/workbench/model/stageVisual'
import { containedMediaRect, formatMediaTime } from '@/features/workbench/model/previewGeometry'
import { buildFrameCapture, type FrameCapture } from '@/features/workbench/model/frameCapture'
import { formatTenths } from '@/shared/lib/time'
import { versionItemLabel } from '@/features/workbench/model/versionIdentity'

export interface CompareDiscussMeta {
  width: number
  height: number
  capture?: FrameCapture | null
}

/** 对比视图中仅在接近目标时刻时叠加原框选区域，避免播放到无关画面时旧框仍悬在画面上。 */
function isCompareRegionNearTime(
  currentTime: number,
  initialTime?: number,
  toleranceSeconds = 0.35,
): boolean {
  if (typeof initialTime !== 'number' || !Number.isFinite(initialTime)) return true
  if (!Number.isFinite(currentTime)) return false
  return Math.abs(currentTime - initialTime) <= toleranceSeconds + 1e-6
}

/**
 * 真实预览对比组件：
 * 严格使用双侧真实视频/图片文件；
 * 支持联动同步（默认定位到修改目标时间）与分别定位（应对两版时长或剪辑变动导致时间偏移的场景）；
 * 左右交换时保留各自独立播放时间；切回联动时先统一对齐两侧时间再恢复同步；
 * 旧框选区域默认标为基准目标，新版本仅作为原位置参考且提意见时绝不自动绑定旧框。
 */
export function WorkbenchPreviewCompare({ left, right, initialTime, bbox, onDiscuss, onFocus, focused }: {
  left: StageVisual
  right: StageVisual
  /** 打开时对齐到的秒数：从「用户指的那一帧」打开，而不是从 0 开始 */
  initialTime?: number
  /** 用户框选的区域（归一化 0–1，相对媒体画面） */
  bbox?: { x: number; y: number; w: number; h: number } | null
  /** 退出对比：入口只在顶栏（与 Esc）；保留字段以免改调用方 */
  onClose: () => void
  onFocus: () => void
  focused: boolean
  onDiscuss: (
    visual: StageVisual,
    seconds: number | undefined,
    image: string,
    bbox?: { x: number; y: number; w: number; h: number } | null,
    meta?: CompareDiscussMeta,
  ) => void
}) {
  const videos = useRef<(HTMLVideoElement | null)[]>([null, null])
  const trackedVideos = useRef(new Set<HTMLVideoElement>())
  const stills = useRef<(HTMLImageElement | null)[]>([null, null])

  const hasVideo = left.media === 'video' || right.media === 'video'
  const startAt = hasVideo && typeof initialTime === 'number' && Number.isFinite(initialTime) ? Math.max(0, initialTime) : 0

  const bindVideo = useCallback((index: number) => (video: HTMLVideoElement | null) => {
    const prev = videos.current[index]
    videos.current[index] = video
    if (video) trackedVideos.current.add(video)
    if (prev && prev !== video) {
      trackedVideos.current.delete(prev)
      queueMicrotask(() => {
        if (prev.isConnected) return
        try {
          prev.pause()
          prev.removeAttribute('src')
          prev.load()
        } catch {
          // ignore cleanup failures in non-browser environments
        }
      })
    }
  }, [])
  const bindVideo0 = useMemo(() => bindVideo(0), [bindVideo])
  const bindVideo1 = useMemo(() => bindVideo(1), [bindVideo])
  const videoRefs = [bindVideo0, bindVideo1]

  /* 卸载时显式释放真正离开 DOM 的媒体解码器，避免解码器句柄泄漏；
     延后到微任务并校验 isConnected，防止 React StrictMode 首次挂载重放清理误清空 src。 */
  useEffect(() => {
    const currentVideos = videos.current
    const tracked = trackedVideos.current
    return () => {
      const candidates = new Set<HTMLVideoElement>()
      for (const v of currentVideos) if (v) candidates.add(v)
      for (const v of tracked) if (v) candidates.add(v)
      queueMicrotask(() => {
        for (const v of candidates) {
          if (v.isConnected) continue
          tracked.delete(v)
          try {
            v.pause()
            v.removeAttribute('src')
            v.load()
          } catch {
            // ignore cleanup failures in non-browser environments
          }
        }
      })
    }
  }, [])

  // 严格按版本 ID 维护每个视频自身的播放进度与时长，不受左右交换重挂载影响
  const visualTimes = useRef<Record<string, number>>({
    [left.id]: startAt,
    [right.id]: startAt,
  })
  const visualDurations = useRef<Record<string, number>>({})

  const [durations, setDurations] = useState<Record<string, number>>({})
  const [displayTimes, setDisplayTimes] = useState<Record<string, number>>({
    [left.id]: startAt,
    [right.id]: startAt,
  })
  const [sidePlaying, setSidePlaying] = useState<[boolean, boolean]>([false, false])
  const [requestedTime, setTime] = useState(startAt)
  const [mode, setMode] = useState<Mode>('linked')
  const [playing, setPlaying] = useState(false)
  const [audible, setAudible] = useState<string | null>(null)
  const [scan, setScan] = useState<'idle' | 'reading' | 'failed' | 'done'>('idle')
  const [samples, setSamples] = useState<Awaited<ReturnType<typeof compareSamples>>>([])
  const scanController = useRef<AbortController | null>(null)
  useEffect(() => () => scanController.current?.abort(), [])
  /* 失败按版本 id 记：只说「有画面失败」用户不知道是哪一侧、哪个文件。 */
  const [failedIds, setFailedIds] = useState<Record<string, true>>({})
  const [reloadAttempt, setReloadAttempt] = useState(0)
  const failed = Object.keys(failedIds).length > 0
  const setFailed = (visualId: string) => setFailedIds((old) => ({ ...old, [visualId]: true }))
  /* 两侧原始尺寸：宽高比不同则各自留黑边，旧框选位置不能套到另一侧。 */
  const [sizes, setSizes] = useState<Record<string, { w: number; h: number }>>({})
  const noteSize = (visualId: string, w: number, h: number) => {
    if (w > 0 && h > 0) setSizes((old) => (old[visualId]?.w === w && old[visualId]?.h === h ? old : { ...old, [visualId]: { w, h } }))
  }
  const [captureError, setCaptureError] = useState('')
  const [playError, setPlayError] = useState('')

  // 左右交换功能：只改显示槽位，各版本自身保留独立进度
  const [swapped, setSwapped] = useState(false)
  const swap = () => {
    pauseAll()
    setSwapped((value) => !value)
  }
  const sides: [StageVisual, StageVisual] = swapped ? [right, left] : [left, right]

  const leftDuration = durations[left.id] ?? 0
  const rightDuration = durations[right.id] ?? 0
  const duration = (leftDuration > 0 && rightDuration > 0)
    ? Math.min(leftDuration, rightDuration)
    : Math.max(leftDuration, rightDuration)

  /* 宽高比 / 时长不一致：如实提示。比例不同时两侧各自留黑边，框选位置不能互相套用；
     时长不同时联动只到较短一侧结束。 */
  const ratioOf = (id: string) => (sizes[id] ? sizes[id].w / sizes[id].h : null)
  const leftRatio = ratioOf(left.id), rightRatio = ratioOf(right.id)
  const aspectDiffers = leftRatio !== null && rightRatio !== null && Math.abs(leftRatio - rightRatio) / Math.max(leftRatio, rightRatio) > 0.02
  const durationDiffers = leftDuration > 0 && rightDuration > 0 && Math.abs(leftDuration - rightDuration) > 0.05
  const failedSides = [left, right].filter((v) => failedIds[v.id])

  /* 两路画面按可用空间排：并排与上下堆叠里取画面更大的一种。
      半栏宽时并排只剩两条小画面，下面大片空着（审计 wb-compare）。 */
  const pairRef = useRef<HTMLDivElement>(null)
  const [pairBox, setPairBox] = useState({ w: 0, h: 0 })
  useEffect(() => {
    const el = pairRef.current
    if (!el) return
    /* ResizeObserver 在开始观察时会先回调一次，不必在 effect 里同步测量。 */
    const measure = () => {
      const next = { w: el.clientWidth, h: el.clientHeight }
      setPairBox((old) => (old.w === next.w && old.h === next.h ? old : next))
    }
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  /* 卡片按画面的真实宽高比装框：媒体区在「可用宽」与「可用高」里取放得下的最大尺寸，
     卡片跟着画面收口，不再为了填满高度在画面上下留出大片底色。
     cardChrome 是媒体区之外的卡片高度（底部引用条；分别定位时再加一条单侧进度条）。 */
  const GAP = 12
  const FALLBACK_RATIO = 16 / 9
  const layoutRatio = ratioOf(left.id) ?? ratioOf(right.id) ?? FALLBACK_RATIO
  const cardChrome = 44 + (mode === 'independent' ? 36 : 0)
  const mediaBox = compareLayout(pairBox, layoutRatio, GAP, cardChrome)
  const stacked = mediaBox.stacked
  const mediaStyle = (visual: StageVisual): React.CSSProperties | undefined => {
    if (!pairBox.w || !pairBox.h) return undefined
    const ratio = ratioOf(visual.id) ?? layoutRatio
    const width = Math.max(96, Math.min(mediaBox.width, mediaBox.height * ratio))
    const size = sizes[visual.id]
    return { width: `${Math.round(width)}px`, aspectRatio: size ? `${size.w} / ${size.h}` : `${FALLBACK_RATIO}` }
  }

  const time = duration > 0 && mode === 'linked' ? Math.min(requestedTime, duration) : requestedTime

  const pauseAll = () => {
    videos.current.forEach((v) => v?.pause())
    setPlaying(false)
    setSidePlaying([false, false])
  }

  // 联动 Seek：同时更新两侧与共享时间
  const seekLinked = (seconds: number) => {
    pauseAll()
    videos.current.forEach((v) => {
      if (v && v.readyState >= 1) v.currentTime = seconds
    })
    visualTimes.current[left.id] = seconds
    visualTimes.current[right.id] = seconds
    setTime(seconds)
    setDisplayTimes({ [left.id]: seconds, [right.id]: seconds })
  }

  // 独立 Seek：只更新该槽位对应版本的进度
  const seekSide = (index: number, visualId: string, seconds: number) => {
    const v = videos.current[index]
    if (v && v.readyState >= 1) {
      v.pause()
      v.currentTime = seconds
    }
    visualTimes.current[visualId] = seconds
    setSidePlaying((old) => [index === 0 ? false : old[0], index === 1 ? false : old[1]])
    setDisplayTimes((old) => ({ ...old, [visualId]: seconds }))
  }

  // 分别定位切回联动：明确以基准画面（或当前左侧画面）为时间基准，先对齐两侧时间再同步
  const switchToLinked = () => {
    pauseAll()
    const anchorId = sides[0].id
    const anchorTime = visualTimes.current[anchorId] ?? time
    const clamped = duration > 0 ? Math.min(anchorTime, duration) : anchorTime

    videos.current.forEach((v) => {
      if (v && v.readyState >= 1) {
        v.currentTime = clamped
      }
    })
    visualTimes.current[left.id] = clamped
    visualTimes.current[right.id] = clamped
    setDisplayTimes({ [left.id]: clamped, [right.id]: clamped })
    setTime(clamped)
    setMode('linked')
  }

  const scanChanges = async () => {
    scanController.current?.abort()
    if (scan === 'done' || scan === 'reading') { setSamples([]); setScan('idle'); return }
    const controller = new AbortController()
    scanController.current = controller
    setScan('reading')
    try {
      const points = await compareSamples([left.file, right.file], duration, controller.signal)
      if (controller.signal.aborted) return
      setSamples(points)
      setScan('done')
    } catch {
      if (!controller.signal.aborted) setScan('failed')
    }
  }

  const playLinked = async () => {
    if (playing) {
      pauseAll()
      return
    }
    if (duration > 0 && time >= duration) seekLinked(0)
    try {
      await Promise.all(videos.current.map((v) => v?.play()))
      setPlayError('')
      setPlaying(true)
      setSidePlaying([true, true])
    } catch {
      pauseAll()
      setPlayError('同步播放没有开始，请再点一次播放。')
    }
  }

  const playSide = async (index: number, visualId: string) => {
    const isThisPlaying = sidePlaying[index]
    const v = videos.current[index]
    if (!v) return
    if (isThisPlaying) {
      v.pause()
      setSidePlaying((old) => [index === 0 ? false : old[0], index === 1 ? false : old[1]])
      return
    }
    const ownDuration = durations[visualId] ?? 0
    if (ownDuration > 0 && v.currentTime >= ownDuration) {
      v.currentTime = 0
    }
    try {
      await v.play()
      setPlayError('')
      setSidePlaying((old) => [index === 0 ? true : old[0], index === 1 ? true : old[1]])
    } catch {
      setPlayError(`${sides[index].id === left.id ? '基准' : '本轮'}画面播放没有开始，请再试一次。`)
    }
  }

  const tick = (index: number, visualId: string, media: HTMLVideoElement) => {
    const own = media.currentTime
    visualTimes.current[visualId] = own
    setDisplayTimes((old) => ({ ...old, [visualId]: own }))

    if (mode === 'linked') {
      /* 仅以 index === 0 为主时钟驱动同步（若左侧非视频则退回右侧），消除双主抢写抖动 */
      const masterIndex = sides[0].media === 'video' ? 0 : 1
      if (index !== masterIndex) return
      if (duration > 0 && own >= duration) {
        pauseAll()
        videos.current.forEach((v) => {
          if (v && v.readyState >= 1 && v.currentTime > duration) v.currentTime = duration
        })
        visualTimes.current[left.id] = Math.min(visualTimes.current[left.id] ?? duration, duration)
        visualTimes.current[right.id] = Math.min(visualTimes.current[right.id] ?? duration, duration)
        setDisplayTimes({ [left.id]: duration, [right.id]: duration })
        setTime(duration)
        return
      }
      setTime(own)
      if (index === 0 && duration > 0) {
        const other = videos.current[1]
        if (other && !other.seeking && other.readyState >= 1 && Math.abs(other.currentTime - own) > 0.12) {
          other.currentTime = Math.min(own, duration)
        }
      }
    }
  }

  const handleEnded = (index: number) => {
    if (mode === 'independent') {
      setSidePlaying((old) => [index === 0 ? false : old[0], index === 1 ? false : old[1]])
      return
    }
    pauseAll()
  }

  const discuss = (index: number) => {
    pauseAll()
    const visual = sides[index]
    if (failedIds[visual.id]) return
    const isBaseline = visual.id === left.id
    const media = visual.media === 'video' ? videos.current[index] : stills.current[index]
    try {
      if (!media) throw new Error('画面未加载')
      const width = media instanceof HTMLVideoElement ? media.videoWidth : media.naturalWidth
      const height = media instanceof HTMLVideoElement ? media.videoHeight : media.naturalHeight
      if (!width || !height) throw new Error('画面未加载')
      const scale = Math.min(1, 1600 / Math.max(width, height))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(width * scale))
      canvas.height = Math.max(1, Math.round(height * scale))
      const context = canvas.getContext('2d')
      if (!context) throw new Error('无法创建画布')
      context.drawImage(media, 0, 0, canvas.width, canvas.height)
      const dataUrl = canvas.toDataURL('image/jpeg', 0.85)
      const seconds = visual.media === 'video' ? (media as HTMLVideoElement).currentTime : undefined
      const nearRegionTime = visual.media !== 'video' || isCompareRegionNearTime(seconds ?? 0, initialTime)

      // 关键防错：基准画面仅在原框当前仍可见（接近目标时刻）时才带上原框；新版本画面绝不自动套用旧框
      const regionToAttach = isBaseline && nearRegionTime ? bbox : null
      const capture = buildFrameCapture({
        source: 'film',
        seconds: seconds ?? 0,
        frameWidth: width,
        frameHeight: height,
        image: dataUrl,
        rect: regionToAttach,
      })
      setCaptureError('')
      onDiscuss(visual, seconds, dataUrl, regionToAttach, { width, height, capture })
    } catch {
      setCaptureError('无法提取当前画面，请返回预览后重试。')
    }
  }

  const alignLabel = startAt > 0 ? `对齐到 ${formatTenths(startAt)}` : ''

  return (
    <section className="wb-preview-compare" aria-label="真实预览对比">
      <header className="wb-compare-head">
        {/* 一行页头：左「v1 ↔ v2」与联动方式，右交换与专注；版本号只在标题写一次（R5-F2） */}
        <div className="wb-compare-head-main">
          <h2 className="wb-compare-title">{versionItemLabel(sides[0])} ↔ {versionItemLabel(sides[1])}</h2>
          {alignLabel && <small className="wb-compare-align">{alignLabel}</small>}
          <HintTooltip side="bottom" label={mode === 'linked' ? '以当前画面时间为基准，对齐两侧并同步播放' : '两版时长或剪辑不同时，左右两侧各自定位画面时间'}>
            <SegmentedControl<Mode>
              className="wb-compare-mode"
              ariaLabel="对比同步方式"
              value={mode}
              onChange={(next) => {
                if (next === 'independent') {
                  pauseAll()
                  setAudible(null)
                  setMode('independent')
                } else {
                  switchToLinked()
                }
              }}
              options={[
                { value: 'linked', label: '联动同步' },
                { value: 'independent', label: '分别定位', icon: <UiIcon icon={SemIcons.sliders} size="xs" /> },
              ]}
            />
          </HintTooltip>
        </div>
        <div className="wb-compare-head-actions">
          <Button type="button" variant="outline" size="sm" className="wb-compare-swap" onClick={swap}>
            <UiIcon icon={SemIcons.compare} size="sm" />交换
          </Button>
          <Button type="button" variant="outline" size="sm" className="wb-compare-focus" onClick={onFocus}>
            <UiIcon icon={SemIcons.maximize} size="sm" />{focused ? '展开审阅' : '专注画面'}
          </Button>
        </div>
        {/* 退出只留一个入口：顶栏「退出对比」（或 Esc），这里不再另放关闭钮 */}
      </header>

      <div className="wb-compare-pair" ref={pairRef} data-layout={stacked ? 'stacked' : 'row'}>
        {[0, 1].map((index) => {
          const visual = sides[index]
          const isBaseline = visual.id === left.id
          const ownDuration = durations[visual.id] ?? 0
          const currentVisualTime = displayTimes[visual.id] ?? startAt
          const isSidePlaying = sidePlaying[index]
          const sideFailed = Boolean(failedIds[visual.id])
          const nearRegionTime = visual.media !== 'video' || isCompareRegionNearTime(currentVisualTime, initialTime)

          return (
            <figure key={`${index}:${visual.id}:${reloadAttempt}`} className="wb-compare-card">
              {/* 「基准 / 对比」与分辨率画在画面角上，版本号只在页头标题写一次 */}
              <div className="wb-compare-media" style={mediaStyle(visual)}>
                {visual.media === 'video' ? (
                  <video
                    muted={audible !== visual.id}
                    playsInline
                    crossOrigin="anonymous"
                    preload="metadata"
                    src={visual.file}
                    {...(visual.posterUrl ? { poster: visual.posterUrl } : {})}
                    ref={videoRefs[index]}
                    onLoadedMetadata={(e) => {
                      const media = e.currentTarget
                      noteSize(visual.id, media.videoWidth, media.videoHeight)
                      setPlayError('')
                      setCaptureError('')
                      const own = media.duration
                      if (Number.isFinite(own)) {
                        visualDurations.current[visual.id] = own
                        setDurations((old) => ({ ...old, [visual.id]: own }))
                      }
                      // 关键修复：从 visualTimes 读取该版本进度；联动模式下若两侧时长都已就绪，按较短一侧统一夹紧对齐
                      const savedTime = visualTimes.current[visual.id] ?? startAt
                      const otherId = visual.id === left.id ? right.id : left.id
                      const otherOwn = visualDurations.current[otherId]
                      const effectiveCap = mode === 'linked' && Number.isFinite(otherOwn) && otherOwn > 0
                        ? Math.min(own, otherOwn)
                        : own
                      if (media.readyState >= 1 && Number.isFinite(effectiveCap) && effectiveCap >= 0) {
                        const clamped = Math.min(savedTime, effectiveCap)
                        media.currentTime = clamped
                        visualTimes.current[visual.id] = clamped
                        setDisplayTimes((old) => ({ ...old, [visual.id]: clamped }))
                        if (mode === 'linked' && Number.isFinite(otherOwn) && otherOwn > 0) {
                          const otherEl = videos.current[index === 0 ? 1 : 0]
                          if (otherEl && otherEl.readyState >= 1 && otherEl.currentTime > effectiveCap) {
                            otherEl.currentTime = effectiveCap
                            visualTimes.current[otherId] = effectiveCap
                            setDisplayTimes((old) => ({ ...old, [otherId]: effectiveCap }))
                          }
                          setTime((prev) => Math.min(prev, effectiveCap))
                        }
                      }
                    }}
                    onTimeUpdate={(e) => tick(index, visual.id, e.currentTarget)}
                    onEnded={() => handleEnded(index)}
                    onError={() => { pauseAll(); setFailed(visual.id) }}
                  />
                ) : (
                  <img
                    crossOrigin="anonymous"
                    src={visual.file}
                    alt={`${isBaseline ? '基准' : '对比'}：${versionItemLabel(visual)}`}
                    ref={(el) => { stills.current[index] = el }}
                    onLoad={(e) => {
                      noteSize(visual.id, e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)
                      setCaptureError('')
                    }}
                    onError={() => setFailed(visual.id)}
                  />
                )}
                <span className="wb-compare-badge">{isBaseline ? '基准' : '对比'}</span>
                {sizes[visual.id] && <span className="wb-compare-res">{sizes[visual.id].w}×{sizes[visual.id].h}</span>}

                {/* 框选区域：基准画面绘制原目标区域；新版本画面若展示则明确标为原位置参考虚线，且仅在接近 initialTime 时叠加 */}
                {bbox && (isBaseline || !aspectDiffers) && nearRegionTime && (
                  <CompareRegionBox
                    key={`${visual.id}:${bbox.x}:${bbox.y}:${bbox.w}:${bbox.h}`}
                    media={visual.media === 'video' ? videos : stills}
                    index={index}
                    bbox={bbox}
                    isBaseline={isBaseline}
                  />
                )}
              </div>

              {/* 分别定位模式下的独立时间轴调节器 */}
              {mode === 'independent' && visual.media === 'video' && (
                <div className="wb-compare-side-transport">
                  <Button
                    type="button"
                    variant="ghost"
                    className="wb-compare-play is-compact"
                    data-playing={isSidePlaying || undefined}
                    disabled={!ownDuration}
                    onClick={() => void playSide(index, visual.id)}
                    aria-label={isSidePlaying ? '暂停' : '播放'}
                  >
                    {isSidePlaying ? <UiIcon icon={SemIcons.pause} size="xs" /> : <UiIcon icon={SemIcons.play} size="xs" />}
                  </Button>
                  <time className="wb-compare-time is-current" title={formatMediaTime(currentVisualTime)}>{formatTenths(currentVisualTime)}</time>
                  <CompareScrubber
                    ariaLabel={`单独调整${isBaseline ? '基准' : '本轮'}画面时间`}
                    value={Math.min(currentVisualTime, ownDuration || 0)}
                    duration={ownDuration}
                    disabled={!ownDuration}
                    compact
                    onSeek={(seconds) => seekSide(index, visual.id, seconds)}
                  />
                  <time className="wb-compare-time" title={formatMediaTime(ownDuration)}>{formatTenths(ownDuration)}</time>
                </div>
              )}

              <div className="wb-compare-card-foot">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="wb-compare-discuss-btn"
                  disabled={sideFailed}
                  aria-label={`引用${isBaseline ? '基准' : '对比'}画面 ${versionItemLabel(visual)} 与当前时刻继续提意见`}
                  onClick={() => discuss(index)}
                >
                  <UiIcon icon={SemIcons.chat} size="xs" />
                  <span>引用 {versionItemLabel(visual)} 提意见</span>
                </Button>
              </div>
            </figure>
          )
        })}
      </div>

      {(aspectDiffers || durationDiffers) && (
        <p className="wb-compare-note" role="note">
          {aspectDiffers && `两版画面比例不同（${sizes[left.id].w}×${sizes[left.id].h} 与 ${sizes[right.id].w}×${sizes[right.id].h}），各自按原比例显示，原目标区域只标在基准画面上。`}
          {durationDiffers && `两版时长不同（${formatTenths(leftDuration)} 与 ${formatTenths(rightDuration)}），联动播放到较短一版结束；需要分别查看请用「分别定位」。`}
        </p>
      )}
      {captureError && <NoticeBanner tone="error" title={captureError} />}
      {playError && !failed && <NoticeBanner tone="error" title={playError} />}

      {failed ? (
        <NoticeBanner tone="error" title="这一组无法并列对比"
          body={failedSides.map((v) => `${versionItemLabel(v)} 的文件无法读取，可能已被清理或移动。`).join(' ') + '用顶栏「退出对比」返回。'}
          action={{ label: '重新加载画面', onClick: () => { setFailedIds({}); setPlayError(''); setCaptureError(''); setReloadAttempt(n => n + 1) } }} />
      ) : mode === 'linked' && (left.media === 'video' || right.media === 'video') && (
        <div className="wb-compare-transport" data-disabled={!duration || undefined}>
          <Button
            type="button"
            variant="ghost"
            className="wb-compare-play"
            data-playing={playing || undefined}
            onClick={() => void playLinked()}
            disabled={!duration}
            aria-label={playing ? '暂停同步对比' : '播放同步对比'}
          >
            {playing ? <UiIcon icon={SemIcons.pause} size="sm" /> : <UiIcon icon={SemIcons.play} size="sm" />}
          </Button>
          <time className="wb-compare-time is-current" title={formatMediaTime(time)}>{formatTenths(time)}</time>
          <CompareScrubber
            samples={samples}
            ariaLabel="同步对比时间"
            value={Math.min(time, duration)}
            duration={duration}
            disabled={!duration}
            onSeek={seekLinked}
          />
          <time className="wb-compare-time" title={formatMediaTime(duration)}>{formatTenths(duration)}</time>
          {left.media === 'video' && right.media === 'video' && <>
            <HintTooltip label="按时间采样两版画面，柱越高表示该时刻像素差异越大。短暂变化可能漏过。">
              <Button size="xs" variant="ghost" disabled={!leftDuration || !rightDuration} onClick={() => void scanChanges()}>
                {scan === 'reading' ? '取消采样' : scan === 'failed' ? '采样失败，重试' : scan === 'done' ? '隐藏差异' : '查看差异'}
              </Button>
            </HintTooltip>
            {samples.length > 0 && <Button size="xs" variant="ghost" disabled={!samples.some(p => p.difference)}
              onClick={() => seekLinked(samples.reduce((a, b) => b.difference > a.difference ? b : a).at)}>
              {samples.some(p => p.difference) ? '最大变化' : '采样相同'}
            </Button>}
            <Button size="xs" variant="outline" onClick={() => setAudible(a => a === left.id ? right.id : a === right.id ? null : left.id)}
              aria-label="切换对比试听">{audible === left.id ? '听基准' : audible === right.id ? '听对比' : '静音'}</Button>
          </>}
        </div>
      )}
    </section>
  )
}

type Mode = 'linked' | 'independent'

function CompareScrubber({ ariaLabel, value, duration, disabled, compact = false, onSeek, samples }: {
  samples?: { at: number; difference: number }[]
  ariaLabel: string
  value: number
  duration: number
  disabled: boolean
  compact?: boolean
  onSeek: (seconds: number) => void
}) {
  const [hoverTime, setHoverTime] = useState<number | null>(null)
  const [dragging, setDragging] = useState(false)
  const off = disabled || !Number.isFinite(duration) || duration <= 0
  const ratio = !off ? Math.min(1, Math.max(0, value / duration)) : 0
  const clamp = (seconds: number) => Math.min(duration, Math.max(0, seconds))
  const seekAt = (event: React.PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    if (off || rect.width <= 0) return
    onSeek(clamp(((event.clientX - rect.left) / rect.width) * duration))
  }
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (off) return
    const step = event.shiftKey ? 1 : 0.1
    if (event.key === 'ArrowLeft') onSeek(clamp(value - step))
    else if (event.key === 'ArrowRight') onSeek(clamp(value + step))
    else if (event.key === 'Home') onSeek(0)
    else if (event.key === 'End') onSeek(duration)
    else return
    event.preventDefault()
  }
  return (
    <div
      className={compact ? 'wb-compare-scrub is-compact' : 'wb-compare-scrub'}
      role="slider"
      tabIndex={off ? -1 : 0}
      aria-label={ariaLabel}
      aria-valuemin={0}
      aria-valuemax={Math.round((duration || 0) * 10) / 10}
      aria-valuenow={Math.round(value * 10) / 10}
      aria-disabled={off || undefined}
      data-dragging={dragging || undefined}
      onPointerDown={(event) => {
        if (off || event.button !== 0) return
        event.currentTarget.setPointerCapture(event.pointerId)
        setDragging(true)
        seekAt(event)
      }}
      onPointerMove={(event) => {
        if (off) return
        const rect = event.currentTarget.getBoundingClientRect()
        if (rect.width > 0) setHoverTime(clamp(((event.clientX - rect.left) / rect.width) * duration))
        if (event.currentTarget.hasPointerCapture(event.pointerId)) seekAt(event)
      }}
      onPointerUp={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId)
        }
        setDragging(false)
      }}
      onPointerLeave={() => { setHoverTime(null); setDragging(false) }}
      onPointerCancel={() => { setHoverTime(null); setDragging(false) }}
      onKeyDown={onKeyDown}
    >
      {!!samples?.length && <span className="wb-compare-samples" aria-hidden="true">
        {samples.map(point => <i key={point.at} style={{ height: point.difference * 100 + '%' }} />)}
      </span>}
      <span className="wb-compare-scrub-track" aria-hidden="true">
        <span className="wb-compare-scrub-fill" style={{ width: `${ratio * 100}%` }} />
        <span className="wb-compare-scrub-thumb" style={{ left: `${ratio * 100}%` }} />
      </span>
      {!off && hoverTime !== null && (
        <span
          className="wb-compare-scrub-tip"
          aria-hidden="true"
          style={{ left: `clamp(28px, ${(hoverTime / duration) * 100}%, calc(100% - 28px))` }}
        >
          {formatTenths(hoverTime)}
        </span>
      )}
    </div>
  )
}

function CompareRegionBox({ media, index, bbox: { x, y, w, h }, isBaseline }: {
  media: React.RefObject<(HTMLVideoElement | HTMLImageElement | null)[]>
  index: number
  bbox: { x: number; y: number; w: number; h: number }
  isBaseline: boolean
}) {
  const [rect, setRect] = useState<{ left: number; top: number; width: number; height: number } | null>(null)
  useEffect(() => {
    const element = media.current[index]
    const host = element?.parentElement
    if (!element || !host) return
    const measure = () => {
      const naturalWidth = element instanceof HTMLVideoElement ? element.videoWidth : element.naturalWidth
      const naturalHeight = element instanceof HTMLVideoElement ? element.videoHeight : element.naturalHeight
      const visible = containedMediaRect(element.getBoundingClientRect(), naturalWidth, naturalHeight)
      if (!visible) return
      const box = host.getBoundingClientRect()
      const next = {
        left: visible.left - box.left + visible.width * x,
        top: visible.top - box.top + visible.height * y,
        width: visible.width * w,
        height: visible.height * h,
      }
      setRect((prev) =>
        prev &&
        prev.left === next.left &&
        prev.top === next.top &&
        prev.width === next.width &&
        prev.height === next.height
          ? prev
          : next,
      )
    }
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null
    observer?.observe(element)
    observer?.observe(host)
    element.addEventListener('loadedmetadata', measure)
    element.addEventListener('loadeddata', measure)
    element.addEventListener('resize', measure)
    element.addEventListener('load', measure)
    window.addEventListener('resize', measure)
    measure()
    return () => {
      observer?.disconnect()
      element.removeEventListener('loadedmetadata', measure)
      element.removeEventListener('loadeddata', measure)
      element.removeEventListener('resize', measure)
      element.removeEventListener('load', measure)
      window.removeEventListener('resize', measure)
    }
  }, [media, index, x, y, w, h])

  if (!rect) return null

  return (
    <div
      className={isBaseline ? 'wb-compare-region' : 'wb-compare-region border-dashed opacity-60'}
      aria-label={isBaseline ? '原目标区域' : '原位置参考（新画面可能已变动）'}
      style={rect}
    >
      <span className="text-[10px] absolute -top-5 left-0 px-1 py-0.5 rounded bg-black/75 text-white whitespace-nowrap pointer-events-none">
        {isBaseline ? '原目标区域' : '原位置参考'}
      </span>
    </div>
  )
}

/** 并排 / 堆叠两种排法下，单张画面能拿到的宽高；哪种排法画面更大就用哪种。 */
function compareLayout(box: { w: number; h: number }, ratio: number, gap: number, chrome: number) {
  const row = { width: (box.w - gap) / 2, height: Math.max(120, box.h - chrome) }
  const stack = { width: box.w, height: Math.max(120, (box.h - gap) / 2 - chrome) }
  const stacked = Math.min(stack.width, stack.height * ratio) > Math.min(row.width, row.height * ratio) * 1.08
  return { stacked, ...(stacked ? stack : row) }
}
