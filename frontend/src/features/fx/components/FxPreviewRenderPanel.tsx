import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import { Button } from '@/shared/ui/button'
import { useState } from 'react'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/popover'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import type { FxPreviews } from '@/features/fx/hooks/useFxPreviews'
import type { FxPreviewRef } from '@/features/fx/services/fxPreviewService'

const formatBytes = (bytes: number) => bytes >= 1 << 20 ? `${(bytes / (1 << 20)).toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`

/**
 * 页头「后台渲染预览」：批量把原始场景渲染成预览视频，可暂停 / 继续 / 取消。
 *
 * <p>默认不主动渲染：只有点了「开始」才跑批量；悬停插队不经过这里。
 * 已渲染的视频长期保存在数据目录，只有点「清除全部缓存」并确认后才删。</p>
 */
export function FxPreviewRenderPanel({ previews, scopeRefs, scopeLabel }: {
  previews: FxPreviews
  /** 当前筛选结果里有原始源码的条目 */
  scopeRefs: FxPreviewRef[]
  scopeLabel: string
}) {
  const [open, setOpen] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
  const s = previews.snapshot
  const batch = s?.batch
  const running = Boolean(batch?.active)
  const failed = (s?.items ?? []).filter((item) => item.state === 'failed')
  const missing = s ? Math.max(0, s.total - (s.items.filter((i) => i.state === 'ready').length)) : null
  const progress = batch && batch.total > 0 ? Math.round(((batch.done + batch.failed) / batch.total) * 100) : 0

  /* 后台渲染未接入时不摆一颗点了没用的按钮（原型工具行没有它，只有「未接入执行适配器」说明） */
  if (!s || !s.available) return null

  return (
    <Popover open={open} onOpenChange={(next) => { setOpen(next); if (!next) setConfirmClear(false) }}>
      <PopoverTrigger asChild>
        {/* 页头文字按钮「生成预览」：单独一颗下载箭头看不出是「后台渲染预览视频」（2026-11-25 界面打磨）。
            批量进行中直接写进度，暂停时写「已暂停」，不用悬停或点开才知道 */}
        <Button type="button" size="sm" variant="ghost" className="fx-toolbtn fx-render-trigger"
                data-on={running ? '' : undefined} data-paused={batch?.paused || undefined}
                aria-label={running ? `后台渲染预览，${batch?.paused ? '已暂停，' : ''}进度 ${progress}%` : '后台渲染预览'}
                title="把有源码的特效渲染成预览视频，悬停即可播放">
          <UiIcon icon={SemIcons.film} size="sm" aria-hidden="true" />
          {running ? <span className="num">{batch?.paused ? '已暂停' : '生成中'} {progress}%</span> : '生成预览'}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="fx-render-panel" align="end" sideOffset={6}>
        <h3>后台渲染预览</h3>
        {!s ? <p className="fx-render-muted">正在读取状态…</p> : !s.available ? (
          <NoticeBanner tone="warn" title="预览渲染未接入" body={s.unavailableReason} />
        ) : (
          <>
            <p className="fx-render-muted">
              已生成 {s.cachedCount} / {s.total} 条，占用 {formatBytes(s.cachedBytes)}。
              {missing ? `还有 ${missing} 条未生成或待更新。` : '全部已生成。'}
            </p>
            {s.current && (
              <p className="fx-render-current">正在渲染：{s.current.path.split('/').pop()} · {s.current.percent ?? 0}%</p>
            )}
            {running && batch ? (
              <>
                <div className="fx-render-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
                  <i style={{ width: `${progress}%` }} />
                </div>
                <p className="fx-render-muted">
                  批量 {batch.done + batch.failed} / {batch.total}{batch.failed ? `（失败 ${batch.failed}）` : ''}
                  {batch.paused ? ' · 已暂停，悬停的卡片仍会渲染' : ''}
                </p>
                <div className="fx-render-actions">
                  {batch.paused
                    ? <button type="button" className="fx-toolbtn" onClick={() => void previews.resume()}>继续</button>
                    : <button type="button" className="fx-toolbtn" onClick={() => void previews.pause()}>暂停</button>}
                  <button type="button" className="fx-toolbtn" onClick={() => void previews.cancel()}>取消</button>
                </div>
              </>
            ) : (
              <div className="fx-render-actions">
                <button type="button" className="fx-toolbtn" disabled={!missing} onClick={() => void previews.startBatch()}>
                  渲染全部未生成
                </button>
                <button type="button" className="fx-toolbtn" disabled={scopeRefs.length === 0}
                        title={`${scopeLabel}里有源码的 ${scopeRefs.length} 条`} onClick={() => void previews.startBatch(scopeRefs)}>
                  只渲染{scopeLabel}（{scopeRefs.length}）
                </button>
              </div>
            )}
            <p className="fx-render-muted">单线程低优先级运行，重场景一条约 1 分钟；不影响界面操作。</p>
            {failed.length > 0 && (
              <details className="fx-render-failed">
                <summary>失败 {failed.length} 条</summary>
                <ul>{failed.slice(0, 20).map((item) => (
                  <li key={`${item.project}|${item.path}`} title={item.error ?? undefined}>{item.path.split('/').pop()}：{item.error}</li>
                ))}</ul>
              </details>
            )}
            <div className="fx-render-actions" data-danger="">
              {confirmClear ? (
                <>
                  <span>删除全部 {s.cachedCount} 条预览视频？</span>
                  <button type="button" className="fx-toolbtn" onClick={() => { setConfirmClear(false); void previews.clearCache() }}>确认清除</button>
                  <button type="button" className="fx-toolbtn" onClick={() => setConfirmClear(false)}>不清除</button>
                </>
              ) : (
                <button type="button" className="fx-toolbtn" disabled={!s.cachedCount} onClick={() => setConfirmClear(true)}>清除全部缓存</button>
              )}
            </div>
          </>
        )}
        {previews.error && s?.available && <NoticeBanner tone="error" title={previews.error} />}
      </PopoverContent>
    </Popover>
  )
}
