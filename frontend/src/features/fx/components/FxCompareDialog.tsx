import { useCallback, useEffect, useRef, useState } from 'react'
import { DialogContent, DialogTitle } from '@/shared/ui/dialog'
import { Button } from '@/shared/ui/button'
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
  const [tick, setTick] = useState(0)
  const [frames, setFrames] = useState<Record<string, number>>({})
  const report = useCallback((id: string, f: number) => {
    setFrames((prev) => (prev[id] === f ? prev : { ...prev, [id]: f }))
  }, [])
  const cycle = compareCycleMs(items.map((t) => frames[t.id]))

  useEffect(() => {
    if (!playing) return
    const h = window.setInterval(() => setTick((n) => n + 1), cycle)
    return () => window.clearInterval(h)
  }, [playing, cycle])

  return (
    <DialogContent className="fx-cmp" showCloseButton aria-describedby={undefined}>
      <header className="fx-cmp-head">
        <DialogTitle className="fx-cmp-title">对比 {items.length} 个特效</DialogTitle>
        <p className="fx-cmp-sub">同时从头播放，以最长的一条为一轮（约 <span className="num">{(cycle / 1000).toFixed(1)}</span> 秒），短的在一轮内自己循环。</p>
        <div className="fx-cmp-actions">
          <Button type="button" variant="outline" size="xs" onClick={() => setPlaying((p) => !p)}>{playing ? '暂停' : '播放'}</Button>
          <Button type="button" variant="ghost" size="xs" onClick={() => setTick((n) => n + 1)}>从头同步</Button>
        </div>
      </header>
      <div className="fx-cmp-grid" data-n={items.length}>
        {items.map((t) => (
          <CompareCell key={t.id} t={t} poster={resolvePoster(t, originalPosters)} previews={previews}
                       syncKey={tick} playing={playing} onFrames={report}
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
  const posterOnly = !hasOriginal && !t.previewVideo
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
        {src ? (
          <CompareVideo src={src} poster={poster ?? undefined} syncKey={syncKey} playing={playing} onDuration={onDuration} />
        ) : hasOriginal ? (
          <>
            {poster ? <img src={poster} alt="" draggable={false} /> : <span className="fxc-media-empty"><span>暂无封面</span></span>}
            <FxRenderStatus item={previewItem} />
          </>
        ) : poster ? (
          <img src={poster} alt="" draggable={false} />
        ) : (
          <span className="fxc-media-empty"><span>暂无预览</span></span>
        )}
        {posterOnly && poster && <span className="fx-cmp-flag">只有封面，不能播放</span>}
      </div>
      <figcaption className="fx-cmp-cap">
        <span className="fx-cmp-name">{heading.title}</span>
        {heading.original && <span className="fx-cmp-orig">{heading.original}</span>}
        <span className="fx-cmp-cat">{categoryLabel(t.category)}</span>
        {removable && (
          <Button type="button" variant="ghost" size="xs" className="fx-cmp-rm" onClick={() => onRemove(t.id)} aria-label={`从对比中移出 ${heading.title}`}>移出</Button>
        )}
      </figcaption>
    </figure>
  )
}

function CompareVideo({ src, poster, syncKey, playing, onDuration }: {
  src: string
  poster?: string
  syncKey: number
  playing: boolean
  onDuration: (frames: number) => void
}) {
  const ref = useRef<HTMLVideoElement>(null)
  /* 同步节拍：回到起点；播放态下接着播 */
  useEffect(() => {
    const v = ref.current
    if (!v) return
    if (v.readyState > 0) v.currentTime = 0
    if (playing) void v.play().catch(() => {})
  }, [syncKey]) // eslint-disable-line react-hooks/exhaustive-deps -- 只在同步节拍时触发
  useEffect(() => {
    const v = ref.current
    if (!v) return
    if (playing) void v.play().catch(() => {})
    else v.pause()
  }, [playing])
  return (
    <video ref={ref} src={src} poster={poster} muted loop playsInline preload="auto"
           onLoadedMetadata={(e) => {
             const d = e.currentTarget.duration
             if (Number.isFinite(d) && d > 0) onDuration(Math.round(d * 30))
           }} />
  )
}
