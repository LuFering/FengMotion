import type { FxPreviewItem } from '@/features/fx/services/fxPreviewService'

/**
 * 预览视频还没生成时的加载信息：排队位置或渲染进度。
 *
 * <p>重场景要渲染 1 分多钟（deck-deal 实测 89 秒），只放转圈会让人以为卡住了，所以写出实际进度。
 * 视频落盘后轮询拿到文件，自动开始播放，这一层随之消失。</p>
 *
 * <p>两种形态：</p>
 * <ul>
 *   <li>{@code compact}（特效墙卡片）：左上角一颗胶囊，环形进度加一句短话。卡片下沿是标题区，
 *       旧的底部横条会和标题叠字（标题区在 .fxc-media 之外，z-index 压不过），所以挪到左上；
 *       同位置的角标 / 三帧条 / A·B 由样式让位。</li>
 *   <li>默认（详情弹窗、对比台）：画面上的说明块加横向进度条，那里没有标题叠层。</li>
 * </ul>
 */
export function FxRenderStatus({ item, compact = false }: { item: FxPreviewItem | null; compact?: boolean }) {
  const state = item?.state ?? 'pending'
  let text = '正在准备预览…'
  let short = '准备中'
  let percent: number | null = null
  if (item?.state === 'rendering') {
    percent = Math.max(0, Math.min(99, item.percent ?? 0))
    text = `正在渲染预览 ${percent}%`
    short = `渲染中 ${percent}%`
  } else if (item?.state === 'queued') {
    const ahead = Math.max(0, (item.position ?? 1) - 1)
    text = ahead > 0 ? `排队中，前面还有 ${ahead} 条` : '即将开始渲染'
    short = ahead > 0 ? `排队中 · 前面 ${ahead} 条` : '即将渲染'
  } else if (item?.state === 'failed') {
    text = '预览生成失败'
    short = '预览失败，打开详情重试'
  }
  const title = item?.state === 'failed' ? item.error ?? undefined : undefined

  if (compact) {
    return (
      <span className="fxc-render-badge" role="status" aria-label={text} data-state={state} title={title ?? text}>
        {state !== 'failed' && (
          <svg className="fxc-render-ring" viewBox="0 0 16 16" aria-hidden="true">
            <circle className="track" cx="8" cy="8" r="6" pathLength={100} />
            <circle className="arc" cx="8" cy="8" r="6" pathLength={100}
                    style={percent == null ? undefined : { strokeDashoffset: 100 - percent }}
                    data-indeterminate={percent == null || undefined} />
          </svg>
        )}
        <span className="fxc-render-badge-text" aria-hidden="true">{short}</span>
      </span>
    )
  }

  return (
    <span className="fxc-render-status" role="status" data-state={state} title={title}>
      <span className="fxc-render-text">{text}</span>
      {item?.state === 'failed'
        ? <span className="fxc-render-hint">打开详情可重试</span>
        : <span className="fxc-render-bar" aria-hidden="true"><i style={percent == null ? undefined : { width: `${percent}%` }} data-indeterminate={percent == null || undefined} /></span>}
    </span>
  )
}
