import type { FxPreviewItem } from '@/features/fx/services/fxPreviewService'

/**
 * 卡片悬停时、预览视频还没生成的加载信息：叠在封面上，显示排队位置或渲染进度。
 *
 * <p>重场景要渲染 1 分多钟（deck-deal 实测 89 秒），只放转圈会让人以为卡住了，所以写出实际进度。
 * 视频落盘后轮询拿到文件，卡片自动开始播放，这一层随之消失。</p>
 */
export function FxRenderStatus({ item }: { item: FxPreviewItem | null }) {
  let text = '正在准备预览…'
  let percent: number | null = null
  if (item?.state === 'rendering') {
    percent = Math.max(0, Math.min(99, item.percent ?? 0))
    text = `正在渲染预览 ${percent}%`
  } else if (item?.state === 'queued') {
    const ahead = Math.max(0, (item.position ?? 1) - 1)
    text = ahead > 0 ? `排队中，前面还有 ${ahead} 条` : '即将开始渲染'
  } else if (item?.state === 'failed') {
    text = '预览生成失败'
  }
  return (
    <span className="fxc-render-status" role="status" data-state={item?.state ?? 'pending'}
          title={item?.state === 'failed' ? item.error ?? undefined : undefined}>
      <span className="fxc-render-text">{text}</span>
      {item?.state === 'failed'
        ? <span className="fxc-render-hint">打开详情可重试</span>
        : <span className="fxc-render-bar" aria-hidden="true"><i style={percent == null ? undefined : { width: `${percent}%` }} data-indeterminate={percent == null || undefined} /></span>}
    </span>
  )
}
