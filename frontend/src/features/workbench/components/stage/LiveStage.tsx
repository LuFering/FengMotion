import type { PreviewRenderControl } from '../../hooks/stage/usePreviewRender'
import { useCallback, useEffect, useState } from 'react'
import type * as React from 'react'
import type { AnnotationActions } from '../../model/annotation'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import type { LivePreview } from '@/features/workbench/hooks/stage/useLivePreview'
import { LiveEditBar, type DrawerId } from '@/features/workbench/components/stage/live-edit/LiveEditBar'
import '@/features/workbench/styles/workbench/live-stage.css'

/**
 * 实时画面：iframe 里运行项目源码（见 frontend/live-preview），外层只放加载状态与元素微型工具条（LiveEditBar）。
 *
 * <p>播放控制由时间线上的播放条统一负责，不再在画面里重复一套播放条与撤销键；
 * 源码改了预览窗口会自己刷新并停回原来那一帧、选回原来的元素。</p>
 */
export function LiveStage({ live, previewRender, annotation, busy, fallbackRatio, loopSpan }: {
  live: LivePreview
  previewRender?: PreviewRenderControl
  loopSpan: { start: number; end: number } | null
  /** 工程 meta 到达前的画幅（宽 / 高，取当前这一版成片；N-FE-B）：没有才按 16:9 */
  fallbackRatio?: number | null
  annotation: AnnotationActions | null
  busy: boolean
}) {
  const { bindFrame, disconnect, setLoop, meta, hybrid, proxy } = live
  const proxyVideo = previewRender?.video
  const bindVideo = useCallback((node: HTMLVideoElement | null) => hybrid.attach(node), [hybrid])
  const from = loopSpan?.start
  const to = loopSpan?.end
  useEffect(() => {
    if (!meta) return
    setLoop(from !== undefined && to !== undefined ? { start: from, end: to } : null)
  }, [from, to, setLoop, meta])
  const waiting = (!live.meta || live.reloading) && !live.buildError && !live.runtimeError
  // URL 就绪只代表进程可访问。仅在实际挂载画面时等待首帧，超时后提供重试和成片回看。
  useEffect(() => {
    if (!live.url || !waiting) return
    const timer = window.setTimeout(() => disconnect('等待实时画面超时，请重启预览。'), 30_000)
    return () => window.clearTimeout(timer)
  }, [live.url, waiting, live.reloading, disconnect])
  const ratio = live.meta ? live.meta.width / live.meta.height : fallbackRatio || 16 / 9
  /* 抽屉跟着「点中的那个元素」：写回源码后画面刷新、元素被选回来，抽屉还开着 */
  const [drawerState, setDrawerState] = useState<{ key: string; id: DrawerId | null } | null>(null)
  const selKey = live.selection?.kind === 'element' ? live.selection.element.chain[0]?.src ?? 'el' : live.selection ? 'region' : null
  const drawer = drawerState && drawerState.key === selKey ? drawerState.id : null
  const setDrawer = (id: DrawerId | null) => setDrawerState(selKey ? { key: selKey, id } : null)

  /* 编译失败 / 运行出错不在画面上盖卡片：统一由画面下方的提示条报（MonitorVisual · model/liveFallback.ts） */

  return (
    <div className="fw-live-shell" style={{ '--live-ratio': ratio } as React.CSSProperties}>
      <div className="fw-live">
        {live.url && (
          <iframe ref={bindFrame} src={live.url} className="fw-live-frame" title="工程实时预览"
                  /* 不同来源 + sandbox：工程代码拿不到应用页面和桌面接口 */
                  sandbox="allow-scripts allow-same-origin" allow="autoplay; fullscreen" />
        )}

        {proxyVideo && (
          <video className="fw-live-proxy" key={proxyVideo.url} src={proxyVideo.url} ref={bindVideo}
                 preload="auto" playsInline aria-hidden="true" tabIndex={-1}
                 data-phase={proxy.phase} data-visible={proxy.visible || undefined}
                 onPlaying={hybrid.running} onSeeked={hybrid.present}
                 onTimeUpdate={hybrid.tick} onEnded={hybrid.ended}
                 onError={() => { hybrid.mediaError(); previewRender?.mediaError() }} />
        )}
        {waiting && live.reloading && live.previousImage && <img className="fw-live-previous" src={live.previousImage} alt="上一次可用画面" />}
        {waiting && (
          <div className="fw-live-veil" data-soft={live.reloading || undefined} role="status">
            <UiIcon icon={SemIcons.loading} size="sm" className="fw-live-spin" />
            {live.reloading ? live.previousImage ? '正在更新 · 上一次可用画面' : '正在更新画面' : '正在运行工程源码…'}
          </div>
        )}

        {annotation && !(live.selection?.kind === 'element' && live.selection.fromTimeline) && <LiveEditBar live={live} drawer={drawer} setDrawer={setDrawer} annotation={annotation} busy={busy} />}
      </div>
    </div>
  )
}
