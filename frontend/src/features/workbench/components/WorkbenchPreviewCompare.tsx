import { Button } from '@/shared/ui/button'
import { useEffect, useRef, useState } from 'react'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import type { StageVisual } from '@/features/workbench/model/stageVisual'
import { containedMediaRect, formatMediaTime } from '@/features/workbench/model/previewGeometry'
import { formatTenths } from '@/shared/lib/time'
import { versionItemLabel } from '@/features/workbench/model/versionIdentity'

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
  onDiscuss: (visual: StageVisual, seconds: number | undefined, image: string, bbox?: { x: number; y: number; w: number; h: number } | null) => void
}) {
  const videos = useRef<(HTMLVideoElement | null)[]>([null, null])
  const stills = useRef<(HTMLImageElement | null)[]>([null, null])

  const startAt = left.media === 'video' && typeof initialTime === 'number' && Number.isFinite(initialTime) ? Math.max(0, initialTime) : 0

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
  const [time, setTime] = useState(startAt)
  const [mode, setMode] = useState<'linked' | 'independent'>('linked')
  const [playing, setPlaying] = useState(false)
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
  const [stacked, setStacked] = useState(false)
  useEffect(() => {
    const el = pairRef.current
    if (!el) return
    const ratio = leftRatio ?? rightRatio ?? 16 / 9
    const CHROME = 72, GAP = 12
    const measure = () => {
      const w = el.clientWidth, h = el.clientHeight
      const rowWidth = Math.min((w - GAP) / 2, Math.max(0, h - CHROME) * ratio)
      const stackWidth = Math.min(w, Math.max(0, (h - GAP) / 2 - CHROME) * ratio)
      setStacked(stackWidth > rowWidth * 1.08)
    }
    /* ResizeObserver 在开始观察时会先回调一次，不必在 effect 里同步测量。 */
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [leftRatio, rightRatio])

  useEffect(() => {
    if (duration > 0 && mode === 'linked') {
      setTime((current) => Math.min(current, duration))
    }
  }, [duration, mode])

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

  const playLinked = async () => {
    if (playing) {
      pauseAll()
      return
    }
    if (time >= duration) seekLinked(0)
    try {
      await Promise.all(videos.current.map((v) => v?.play()))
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
    if (v.currentTime >= ownDuration) {
      v.currentTime = 0
    }
    try {
      await v.play()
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
      if (own >= duration) {
        pauseAll()
        setTime(duration)
        return
      }
      setTime(own)
      const otherIdx = index === 0 ? 1 : 0
      const other = videos.current[otherIdx]
      if (other && Math.abs(other.currentTime - own) > 0.12) {
        other.currentTime = own
      }
    }
  }

  const discuss = (index: number) => {
    pauseAll()
    const visual = sides[index]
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
      const seconds = visual.media === 'video' ? (media as HTMLVideoElement).currentTime : undefined

      // 关键防错：基准画面可带上原框；新版本画面绝不自动套用旧框（传 null，由用户重新框定新目标）
      const regionToAttach = isBaseline ? bbox : null
      onDiscuss(visual, seconds, canvas.toDataURL('image/jpeg', 0.85), regionToAttach)
    } catch {
      setCaptureError('无法提取当前画面，请返回预览后重试。')
    }
  }

  const alignLabel = startAt > 0 ? `对齐到 ${formatTenths(startAt)}` : ''

  return (
    <section className="wb-preview-compare" aria-label="真实预览对比">
      <header>
        {/* 标题写版本号（v2 ↔ v3），不写原始文件名（R5-F2） */}
        <h2 className="wb-compare-title">{versionItemLabel(sides[0])} ↔ {versionItemLabel(sides[1])}</h2>
        {/* 模式切换：联动同步 vs 分别定位 */}
        <div className="flex items-center gap-1 bg-[var(--hole)] p-0.5 rounded-md border border-[var(--line)] text-xs">
          <button
            type="button"
            className={`px-2 py-0.5 rounded transition-colors ${mode === 'linked' ? 'bg-[var(--surf)] font-medium text-[var(--tx)]' : 'text-[var(--tx3)] hover:text-[var(--tx)]'}`}
            onClick={switchToLinked}
            title="以当前画面时间为基准，对齐两侧并恢复联动同步"
          >
            联动同步
          </button>
          <button
            type="button"
            className={`px-2 py-0.5 rounded transition-colors flex items-center gap-1 ${mode === 'independent' ? 'bg-[var(--surf)] font-medium text-[var(--tx)]' : 'text-[var(--tx3)] hover:text-[var(--tx)]'}`}
            onClick={() => {
              pauseAll()
              setMode('independent')
            }}
            title="当两版时长或剪辑变动导致时间偏移时，允许分别定位左右两侧画面"
          >
            <UiIcon icon={SemIcons.sliders} size="xs" />
            分别定位
          </button>
        </div>
        {alignLabel && <small className="wb-compare-align">{alignLabel}</small>}

        <button type="button" className="wb-compare-swap" onClick={swap} title="交换两侧位置">
          <UiIcon icon={SemIcons.compare} size="sm" />交换
        </button>
        <button type="button" className="wb-compare-focus" onClick={onFocus}>
          <UiIcon icon={SemIcons.maximize} size="sm" />{focused ? '展开审阅' : '专注画面'}
        </button>
        {/* 退出只留一个入口：顶栏「退出对比」（或 Esc），这里不再另放关闭钮 */}
      </header>

      <div className="wb-compare-pair" ref={pairRef} data-layout={stacked ? 'stacked' : 'row'}>
        {[0, 1].map((index) => {
          const visual = sides[index]
          const isBaseline = visual.id === left.id
          const ownDuration = durations[visual.id] ?? 0
          const currentVisualTime = displayTimes[visual.id] ?? startAt
          const isSidePlaying = sidePlaying[index]

          return (
            <figure key={`${index}:${visual.id}:${reloadAttempt}`} className="flex flex-col">
              <figcaption title={versionItemLabel(visual)}>
                <span>{isBaseline ? '基准' : '对比'}</span>
                <b>{versionItemLabel(visual)}</b>
                <small>{sizes[visual.id] ? `${sizes[visual.id].w}×${sizes[visual.id].h}` : ''}</small>
              </figcaption>

              <div className="wb-compare-media">
                {visual.media === 'video' ? (
                  <video
                    muted
                    playsInline
                    crossOrigin="anonymous"
                    preload="metadata"
                    src={visual.file}
                    ref={(v) => { videos.current[index] = v }}
                    onLoadedMetadata={(e) => {
                      const media = e.currentTarget
                      noteSize(visual.id, media.videoWidth, media.videoHeight)
                      const own = media.duration
                      if (Number.isFinite(own)) {
                        visualDurations.current[visual.id] = own
                        setDurations((old) => ({ ...old, [visual.id]: own }))
                      }
                      // 关键修复：从 visualTimes 中读取该版本自己之前停留的时间，绝不重置回 startAt
                      const savedTime = visualTimes.current[visual.id] ?? startAt
                      if (media.readyState >= 1 && Number.isFinite(own)) {
                        media.currentTime = Math.min(savedTime, own)
                      }
                    }}
                    onTimeUpdate={(e) => tick(index, visual.id, e.currentTarget)}
                    onEnded={pauseAll}
                    onError={() => { pauseAll(); setFailed(visual.id) }}
                  />
                ) : (
                  <img
                    crossOrigin="anonymous"
                    src={visual.file}
                    alt={`${isBaseline ? '基准' : '对比'}：${versionItemLabel(visual)}`}
                    ref={(el) => { stills.current[index] = el }}
                    onLoad={(e) => noteSize(visual.id, e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)}
                    onError={() => setFailed(visual.id)}
                  />
                )}

                {/* 框选区域：基准画面绘制原目标区域；新版本画面若展示则明确标为原位置参考虚线 */}
                {bbox && (isBaseline || !aspectDiffers) && (
                  <CompareRegionBox
                    media={visual.media === 'video' ? videos : stills}
                    index={index}
                    bbox={bbox}
                    isBaseline={isBaseline}
                  />
                )}
              </div>

              {/* 分别定位模式下的独立时间轴调节器 */}
              {mode === 'independent' && visual.media === 'video' && (
                <div className="flex items-center gap-1.5 px-2 py-1.5 bg-[var(--hole)] border-t border-[var(--line)] text-xs">
                  <button
                    type="button"
                    className="p-1 text-[var(--tx)] hover:text-[var(--acc-tx)]"
                    onClick={() => void playSide(index, visual.id)}
                    aria-label={isSidePlaying ? '暂停' : '播放'}
                  >
                    {isSidePlaying ? <UiIcon icon={SemIcons.pause} size="xs" /> : <UiIcon icon={SemIcons.play} size="xs" />}
                  </button>
                  <time className="tabular-nums text-[11px] shrink-0 text-[var(--tx2)]" title={formatMediaTime(currentVisualTime)}>{formatTenths(currentVisualTime)}</time>
                  <input
                    type="range"
                    aria-label={`单独调整${isBaseline ? '基准' : '本轮'}画面时间`}
                    className="flex-1 accent-[var(--acc)] h-1"
                    min={0}
                    max={ownDuration || 0}
                    step={0.001}
                    value={Math.min(currentVisualTime, ownDuration || 0)}
                    disabled={!ownDuration}
                    onChange={(e) => seekSide(index, visual.id, Number(e.target.value))}
                  />
                  <time className="tabular-nums text-[11px] shrink-0 text-[var(--tx3)]" title={formatMediaTime(ownDuration)}>{formatTenths(ownDuration)}</time>
                </div>
              )}

              <button type="button" onClick={() => discuss(index)}>
                针对{isBaseline ? '基准对照' : '本轮生成'}画面继续提意见
              </button>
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
      {captureError && <div className="wb-compare-error" role="alert">{captureError}</div>}
      {playError && !failed && <div className="wb-compare-error" role="alert">{playError}</div>}

      {failed ? (
        <div className="wb-compare-error" role="alert">
          {failedSides.map((v) => `${versionItemLabel(v)} 的文件无法读取，可能已被清理或移动。`).join(' ')}
          这一组无法并列对比，用顶栏「退出对比」返回。
          <Button variant="outline" size="sm" onClick={() => { setFailedIds({}); setReloadAttempt(n => n + 1) }}>重新加载画面</Button>
        </div>
      ) : mode === 'linked' && left.media === 'video' && (
        <div className="wb-compare-transport">
          <button type="button" onClick={() => void playLinked()} disabled={!duration} aria-label={playing ? '暂停同步对比' : '播放同步对比'}>
            {playing ? <UiIcon icon={SemIcons.pause} size="md" /> : <UiIcon icon={SemIcons.play} size="md" />}
          </button>
          <time title={formatMediaTime(time)}>{formatTenths(time)}</time>
          <input
            type="range"
            aria-label="同步对比时间"
            min={0}
            max={duration || 0}
            step={0.001}
            value={Math.min(time, duration)}
            disabled={!duration}
            onChange={(e) => seekLinked(Number(e.target.value))}
          />
          <time title={formatMediaTime(duration)}>{formatTenths(duration)}</time>
        </div>
      )}
    </section>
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
