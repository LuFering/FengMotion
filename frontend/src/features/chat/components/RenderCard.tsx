import { useRef } from 'react'
import { studioHttpApi } from '@/api'
import { Button } from '@/shared/ui/button'
import { renderMeta, type RenderOutcome } from '@/features/chat/model/creationTurn'
import '@/features/chat/styles/components/render-card.css'

/**
 * 成片卡：挂在产生出片结论的那一轮回复底部。
 *
 * <p>三种结论各说各的事实：出片 → 能播的视频 + 版本/时长/尺寸 + 去工作台；
 * 只改工作稿 → 明说还没出片；失败 → 明说没出片与原因。不画进度条、不编造版本号。</p>
 *
 * <p>{@code variant="compact"}（工作台左栏）：出片只占一行 —— 小缩略图 +「v3 · 0:05」+「在右侧播放」
 * （+ 有上一版时「对比上一版」），播放交给右侧监视器，不在对话里再放一套播放器。
 * 对话页用默认的 {@code full}。</p>
 */
export function RenderCard({ projectId, outcome, onOpenWorkbench, variant = 'full', onPlay, onCompare }: {
  projectId: string | null | undefined
  outcome: RenderOutcome
  /** 有项目工作台可去时传入 */
  onOpenWorkbench?: () => void
  variant?: 'full' | 'compact'
  /** compact：让右侧监视器播放这一版 */
  onPlay?: () => void
  /** compact：与上一版对比；没有上一版时不传 */
  onCompare?: () => void
}) {
  if (outcome.kind === 'rendered') {
    const src = projectId ? studioHttpApi().artifacts.contentUrl(projectId, outcome.artifactPath) : ''
    if (variant === 'compact') {
      const meta = renderMeta({ version: outcome.version, durationInFrames: outcome.durationInFrames, fps: outcome.fps })
      return (
        <section className="rc rc-compact" data-kind="rendered" aria-label="本轮成片">
          {src ? <PosterVideo src={src} thumb /> : null}
          <span className="rc-meta">{meta || '已出片'}</span>
          <span className="rc-actions">
            {onPlay ? <Button size="xs" variant="ghost" onClick={onPlay}>在右侧播放</Button> : null}
            {onCompare ? <Button size="xs" variant="ghost" onClick={onCompare}>对比上一版</Button> : null}
          </span>
        </section>
      )
    }
    const meta = renderMeta(outcome)
    return (
      <section className="rc" data-kind="rendered" aria-label="本轮成片">
        {src ? <PosterVideo src={src} /> : null}
        <div className="rc-foot">
          <span className="rc-meta">{meta || '已出片'}</span>
          {onOpenWorkbench ? <Button size="xs" variant="ghost" onClick={onOpenWorkbench}>在工作台打开</Button> : null}
        </div>
      </section>
    )
  }
  if (outcome.kind === 'edited') {
    return (
      <section className="rc" data-kind="edited" data-variant={variant} aria-label="本轮结果">
        <div className="rc-foot">
          <span className="rc-meta">已改工作稿，还没出片</span>
          {onOpenWorkbench ? <Button size="xs" variant="ghost" onClick={onOpenWorkbench}>在工作台查看</Button> : null}
        </div>
      </section>
    )
  }
  return (
    <section className="rc" data-kind="failed" data-variant={variant} aria-label="本轮结果" role="status">
      <div className="rc-foot">
        <span className="rc-meta">这一轮没有出片：{outcome.reason}</span>
      </div>
    </section>
  )
}

/** 封面取片中约 40% 处的位置（片头常是淡入的全黑） */
const POSTER_AT = 0.4

/**
 * 成片视频：未播放时停在一帧有代表性的画面上，第一次播放从头开始。
 *
 * <p>仍是原生 video 控件，不另做播放器：加载元数据后跳到 {@link POSTER_AT} 处当封面；
 * 用户第一次点播放（且还停在封面那一帧）时回到 0 再播。之后的拖动、暂停都不再干预。
 * {@code thumb}：紧凑条里的缩略图，只取封面帧，无控件、不可播放。</p>
 */
function PosterVideo({ src, thumb = false }: { src: string; thumb?: boolean }) {
  const posterAt = useRef<number | null>(null)
  const played = useRef(false)
  return (
    <video
      className={thumb ? 'rc-thumb' : 'rc-video'}
      src={src}
      controls={!thumb}
      muted={thumb}
      aria-hidden={thumb || undefined}
      tabIndex={thumb ? -1 : undefined}
      preload={thumb ? 'metadata' : 'auto'}
      playsInline
      onLoadedMetadata={(e) => {
        const v = e.currentTarget
        if (played.current || !Number.isFinite(v.duration) || v.duration <= 0) return
        posterAt.current = v.duration * POSTER_AT
        v.currentTime = posterAt.current
      }}
      onPlay={(e) => {
        const v = e.currentTarget
        if (played.current) return
        played.current = true
        if (posterAt.current !== null && Math.abs(v.currentTime - posterAt.current) < 0.05) v.currentTime = 0
      }}
    />
  )
}
