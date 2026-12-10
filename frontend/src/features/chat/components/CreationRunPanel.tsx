import { useEffect, useState } from 'react'
import { studioHttpApi } from '@/api'
import { creationRunHint, progressFrameCaption, type CreationTurn, type ProgressFrameMeta } from '@/features/chat/model/creationTurn'
import '@/features/chat/styles/components/render-card.css'

/**
 * 运行中创作回合的过程区：Agent 最近一次截帧自检的画面 +「第 N 轮检查 · 刚刚」，
 * 以及排队 / 长时间制作时的一句说明。
 *
 * <p>画面来自 {@code GET /projects/{pid}/creation-jobs/{rid}/progress-frame}（契约 §13）。
 * 不另起轮询：任务视图里的 {@code progressFrame.etag} 随共享轮询（2 秒）更新，
 * 图片地址带 etag，etag 不变就不重下。新帧加载完成后淡入盖住旧帧，加载失败保留旧帧。
 * 没有帧时什么都不画（保持原来的一行状态）。</p>
 *
 * <p>{@code variant="compact"}（工作台左栏）：小缩略图与说明同一行。</p>
 */
export function CreationRunPanel({ projectId, turn, variant = 'full', showFrame = true }: {
  projectId: string | null | undefined
  turn: CreationTurn
  variant?: 'full' | 'compact'
  showFrame?: boolean
}) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15000)
    return () => window.clearInterval(timer)
  }, [])
  /* 长时间制作的那句提示只在排队和渲染阶段说：其余时候底部状态行已有计时，再写一句「做得比较久」是重复 */
  const hint = turn.queued || turn.phase === 'rendering' ? creationRunHint(turn, now) : null
  const frame = showFrame ? turn.frame : null
  if (!frame && !hint) return null
  return (
    <div className="rc-run" data-variant={variant}>
      {frame && projectId ? (
        <div className="rc-run-frame">
          <FrameImage src={frameUrl(projectId, turn.requestId, frame)} compact={variant === 'compact'} />
          <span className="rc-run-caption">{progressFrameCaption(frame, now)}</span>
        </div>
      ) : null}
      {hint ? <p className="rc-run-hint">{hint}</p> : null}
    </div>
  )
}

function frameUrl(projectId: string, requestId: string, frame: ProgressFrameMeta): string {
  return `${studioHttpApi().config.baseUrl}/projects/${encodeURIComponent(projectId)}/creation-jobs/${encodeURIComponent(requestId)}/progress-frame?v=${encodeURIComponent(frame.etag)}`
}

/**
 * 两层叠放：底层是已显示的帧，新帧（当前 src 与已显示的不同）在上层加载完再淡入，避免切换时闪白。
 * 「正在加载的帧」由 src 直接推导，不在 effect 里同步状态；加载失败的地址记下来不再重试，底层旧帧保留。
 */
function FrameImage({ src, compact }: { src: string; compact: boolean }) {
  const [shown, setShown] = useState<string | null>(null)
  const [loaded, setLoaded] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const incoming = src !== shown && src !== failed ? src : null
  return (
    <span className="rc-run-image" data-compact={compact || undefined} aria-hidden="true">
      {shown ? <img src={shown} alt="" draggable={false} /> : null}
      {incoming ? (
        <img key={incoming} src={incoming} alt="" draggable={false} data-incoming data-visible={loaded === incoming || undefined}
          onLoad={() => setLoaded(incoming)}
          onTransitionEnd={() => { setShown(incoming); setLoaded(null) }}
          onError={() => setFailed(incoming)} />
      ) : null}
    </span>
  )
}
