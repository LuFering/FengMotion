import { useCallback, useEffect, useRef, useState } from 'react'
import { DialogContent, DialogTitle } from '@/shared/ui/dialog'
import { Button } from '@/shared/ui/button'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { originalSceneLoader } from '@/features/fx/components/fxOriginalRegistry'
import { FxRenderStatus } from '@/features/fx/components/FxRenderStatus'
import { previewFileUrl } from '@/features/fx/services/fxPreviewService'
import type { FxPreviews } from '@/features/fx/hooks/useFxPreviews'
import { resolvePoster } from '@/features/fx/components/fxPoster'
import { cardTitle, compareCycleMs, COMPARE_MIN } from '@/features/fx/model/fxDisplay'
import { categoryLabel } from '@/features/fx/model/fxFilters'
import type { FxTechnique } from '@/features/fx/model/fxTechniques'

type Posters = Record<string, { file: string; frame: number; frameSource: string; checksum: string }>

/**
 * 对比台（第四轮 §4）：多选里挑 2~4 个特效，并排同步循环播放，解决「拿不准用哪个」。
 *
 * 同步方式：以最长的一条为一轮，每轮所有路一起回到第 0 帧；短的在一轮内自己循环。
 * 原片场景播后台渲染好的预览视频（不再在主界面实时跑 Remotion，几路重场景并排会拖垮窗口），
 * 和动态预览视频一样走 currentTime；还没生成的进对比台时插到队首，显示进度，好了自动接上。
 * 只有封面的条目照样摆上来，但写明「只有封面」，不假装在播。
 */
export function FxCompareDialog({ items, originalPosters, previews, onRemove }: {
  items: FxTechnique[]
  originalPosters: Posters
  previews: FxPreviews
  /** 从对比里移出一条（不影响多选里的选中态以外的东西） */
  onRemove: (id: string) => void
}) {
  const [playing, setPlaying] = useState(true)
  const [visible, setVisible] = useState(() => !document.hidden)
  useEffect(() => {
    const onVisibility = () => setVisible(!document.hidden)
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])
  const [tick, setTick] = useState(0)
  const [frames, setFrames] = useState<Record<string, number>>({})
  const report = useCallback((id: string, f: number) => {
    setFrames((prev) => (prev[id] === f ? prev : { ...prev, [id]: f }))
  }, [])
  const durations = items.map((t) => frames[t.id]).filter((value) => value > 0)
  const cycle = compareCycleMs(durations)
  const canPlay = durations.length > 0
  const [restart, setRestart] = useState(0)
  const running = playing && visible && canPlay

  useEffect(() => {
    if (!running) return
    const h = window.setInterval(() => setTick((n) => n + 1), cycle)
    return () => window.clearInterval(h)
  }, [running, cycle, restart])

  return (
    <DialogContent className="fx-cmp" showCloseButton aria-describedby={undefined}
      onCloseAutoFocus={(e) => {
        e.preventDefault()
        window.requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('.fx-cmp-open')?.focus())
      }}>
      <header className="fx-cmp-head">
        <div className="fx-cmp-summary">
          <DialogTitle className="fx-cmp-title">特效对比 <span className="num">{items.length}</span></DialogTitle>
          <p className="fx-cmp-sub" role="status">{canPlay
            ? <>{durations.length} 个动态预览 · 每 <span className="num">{(cycle / 1000).toFixed(1)}</span> 秒同步</>
            : '对照画面、用途与实现复杂度'}</p>
        </div>
        {canPlay && <div className="fx-cmp-actions">
          <Button type="button" variant="outline" size="sm" onClick={() => setPlaying((p) => !p)}>
            <UiIcon icon={playing ? SemIcons.pause : SemIcons.play} size="sm" />{playing ? '暂停' : '播放'}
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => { setTick((n) => n + 1); setRestart((n) => n + 1) }}>
            <UiIcon icon={SemIcons.refresh} size="sm" />从头同步
          </Button>
        </div>}
      </header>
      <div className="fx-cmp-grid" data-n={items.length}>
        {items.map((t) => (
          <CompareCell key={t.id} t={t} poster={resolvePoster(t, originalPosters)} previews={previews}
                       syncKey={tick} playing={running} onFrames={report}
                       removable={items.length > COMPARE_MIN} onRemove={onRemove} />
        ))}
      </div>
    </DialogContent>
  )
}

function CompareCell({ t, poster, previews, syncKey, playing, onFrames, removable, onRemove }: {
  t: FxTechnique
  poster: string | null | undefined
  previews: FxPreviews
  syncKey: number
  playing: boolean
  onFrames: (id: string, frames: number) => void
  removable: boolean
  onRemove: (id: string) => void
}) {
  const project = t.sourceProject
  const path = t.sourcePath
  const hasOriginal = Boolean(project && path && originalSceneLoader(project, path))
  const heading = cardTitle(t, false)
  const onDuration = useCallback((f: number) => onFrames(t.id, f), [onFrames, t.id])
  const previewItem = hasOriginal ? previews.itemFor(project, path) : null
  const src = t.previewVideo ?? previewFileUrl(previewItem?.file)
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const [failedPoster, setFailedPoster] = useState<string | null>(null)
  const failed = Boolean(src && failedSrc === src)
  const image = poster && poster !== failedPoster ? poster : null
  const posterOnly = !hasOriginal && !src
  const onPlaybackError = useCallback(() => {
    if (src) setFailedSrc(src)
    onFrames(t.id, 0)
  }, [src, t.id, onFrames])
  /* 原片还没有视频：进对比台就插到队首，每条只请求一次 */
  const requested = useRef(false)
  const { request } = previews
  useEffect(() => {
    if (src || requested.current || !hasOriginal || !project || !path) return
    requested.current = true
    void request({ project, path })
  }, [src, hasOriginal, project, path, request])
  return (
    <figure className="fx-cmp-cell" data-poster-only={posterOnly || undefined}>
      <div className="fx-cmp-media">
        {src && !failed ? (
          <CompareVideo key={src} src={src} poster={image ?? undefined} syncKey={syncKey} playing={playing}
                        onDuration={onDuration} onFailure={onPlaybackError} />
        ) : (
          <>
            {image ? <img src={image} alt="" draggable={false} onError={() => setFailedPoster(image)} />
              : <span className="fxc-media-empty"><span>{failed ? '预览加载失败' : '暂无预览'}</span></span>}
            {failed ? (
              <Button type="button" size="sm" variant="secondary" className="fx-cmp-retry"
                aria-label={'重试播放 ' + heading.title} onClick={() => setFailedSrc(null)}>
                <UiIcon icon={SemIcons.refresh} size="sm" />重试播放
              </Button>
            ) : hasOriginal ? <FxRenderStatus item={previewItem} /> : image && <span className="fx-cmp-flag">仅封面</span>}
          </>
        )}
      </div>
      <figcaption className="fx-cmp-cap">
        <div className="fx-cmp-row">
          <span className="fx-cmp-name" title={heading.title}>{heading.title}</span>
          {removable && (
            <Button type="button" variant="ghost" size="xs" className="fx-cmp-rm" onClick={() => onRemove(t.id)} aria-label={'从对比中移出 ' + heading.title}>移出</Button>
          )}
        </div>
        {heading.original && <span className="fx-cmp-orig">{heading.original}</span>}
        {t.intent && <p className="fx-cmp-intent">{t.intent}</p>}
        <div className="fx-cmp-meta">
          <span>{t.categoryLabel || categoryLabel(t.category)}</span>
          {t.complexity >= 1 && t.complexity <= 5 && <span>复杂度 <b className="num">{t.complexity}/5</b></span>}
          {t.inputLabels.length > 0 && <span>输入 {t.inputLabels.join(' / ')}</span>}
          {t.implLabel && <span>{t.implLabel}</span>}
        </div>
      </figcaption>
    </figure>
  )
}

function CompareVideo({ src, poster, syncKey, playing, onDuration, onFailure }: {
  src: string
  poster?: string
  syncKey: number
  playing: boolean
  onDuration: (frames: number) => void
  onFailure: () => void
}) {
  const ref = useRef<HTMLVideoElement>(null)
  /* 同步节拍：回到起点；播放态下接着播 */
  useEffect(() => {
    const v = ref.current
    if (!v) return
    if (v.readyState > 0) v.currentTime = 0
  }, [syncKey])
  useEffect(() => {
    const v = ref.current
    if (!v) return
    let live = true
    if (playing) void v.play().catch((error) => {
      if (live && error?.name !== 'AbortError') onFailure()
    })
    else v.pause()
    return () => { live = false }
  }, [playing, onFailure])
  return (
    <video ref={ref} src={src} poster={poster} muted loop playsInline preload="auto" onError={onFailure}
           onLoadedMetadata={(e) => {
             const d = e.currentTarget.duration
             if (Number.isFinite(d) && d > 0) onDuration(Math.round(d * 30))
           }} />
  )
}
