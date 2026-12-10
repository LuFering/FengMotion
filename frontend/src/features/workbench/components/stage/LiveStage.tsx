import { formatTenths } from '@/shared/lib/time'
import { useRef, useState } from 'react'
import type * as React from 'react'
import type { LiveAiSubmit } from '@/api/sourceRender'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { MediaIcon } from '@/shared/icons/MediaIcon'
import { Button } from '@/shared/ui/button'
import { FlipBackward } from '@untitledui/icons'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/shared/ui/tooltip'
import type { LivePreview } from '@/features/workbench/hooks/stage/useLivePreview'
import { LiveEditBar, type DrawerId } from '@/features/workbench/components/stage/live-edit/LiveEditBar'
import '@/features/workbench/styles/workbench/live-stage.css'

/**
 * 实时画面：iframe 里运行项目源码（见 frontend/live-preview），外层放播放条、工作稿改动胶囊、状态与报错，
 * 选中元素后弹出微型工具条（LiveEditBar）。
 *
 * <p>播放条的形态与成片播放器一致（悬浮胶囊、36px 圆钮、18px 白色图标、等宽时间码）；
 * 源码改了预览窗口会自己刷新并停回原来那一帧、选回原来的元素。</p>
 */
export function LiveStage({ live, onAskAi, busy, renderBusy, fallbackRatio }: {
  live: LivePreview
  /** 工程 meta 到达前的画幅（宽 / 高，取当前这一版成片；N-FE-B）：没有才按 16:9 */
  fallbackRatio?: number | null
  /** 交给 AI：工作台的提交入口；返回是否已提交 */
  onAskAi: LiveAiSubmit
  busy: boolean
  /** 出片：渲染当前工作稿，生成新版本 */
  /** 出片入口已移到顶栏交付组；保留参数以免改调用方（不再在画面里使用） */
  onRender?: () => void
  renderBusy: boolean
}) {
  const ratio = live.meta ? live.meta.width / live.meta.height : fallbackRatio || 16 / 9
  /* 抽屉跟着「点中的那个元素」：写回源码后画面刷新、元素被选回来，抽屉还开着 */
  const [drawerState, setDrawerState] = useState<{ key: string; id: DrawerId | null } | null>(null)
  const selKey = live.selection?.kind === 'element' ? live.selection.element.chain[0]?.src ?? 'el' : live.selection ? 'region' : null
  const drawer = drawerState && drawerState.key === selKey ? drawerState.id : null
  const setDrawer = (id: DrawerId | null) => setDrawerState(selKey ? { key: selKey, id } : null)

  /* 编译失败 / 运行出错不在画面上盖卡片：统一由画面下方的提示条报（MonitorVisual · model/liveFallback.ts） */
  const total = live.meta ? live.meta.durationInFrames : 0
  const progress = total > 1 ? Math.max(0, Math.min(1, live.frame / (total - 1))) : 0
  const barRef = useRef<HTMLDivElement | null>(null)
  const scrubbingRef = useRef(false)
  const seekAtClientX = (clientX: number) => {
    const el = barRef.current
    if (!el || total <= 1) return
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0) return
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
    live.seekFrame(Math.round(ratio * (total - 1)))
  }

  return (
    <div className="fw-live-shell" style={{ '--live-ratio': ratio } as React.CSSProperties}>
      <div className="fw-live">
        {live.url && (
          <iframe ref={live.bindFrame} src={live.url} className="fw-live-frame" title="工程实时预览"
                  /* 不同来源 + sandbox：工程代码拿不到应用页面和桌面接口 */
                  sandbox="allow-scripts allow-same-origin" allow="autoplay; fullscreen" />
        )}

        {(!live.meta || live.reloading) && !live.missing && (
          <div className="fw-live-veil" data-soft={live.reloading || undefined} role="status">
            <UiIcon icon={SemIcons.loading} size="sm" className="fw-live-spin" />
            {live.reloading ? '源码已更新' : '正在运行工程源码…'}
          </div>
        )}
        {live.missing && <div className="fw-live-veil" role="alert">找不到要预览的画面；工程里只有 {live.missing.join('、') || '（无）'}</div>}

        {/* 撤销上一处手改：仅在本次预览写回过、可撤销时出现 */}
        {live.edits > 0 && (
          <Tooltip delayDuration={350}>
            <TooltipTrigger asChild>
              <button type="button" className="fw-live-undo" aria-label="撤销上一处修改" disabled={live.commit.pending || renderBusy} onClick={live.undo}>
                <UiIcon icon={FlipBackward} size="xs" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={6}>撤销上一处修改（⌘Z）</TooltipContent>
          </Tooltip>
        )}

        <LiveEditBar live={live} drawer={drawer} setDrawer={setDrawer} onAskAi={onAskAi} busy={busy} />
      </div>

      {/* 极细底边播放控制条放在画面正下方：支持播放/暂停与拖拽进度，绝不压盖画面像素 */}
      {live.meta && (
        <div className="fw-live-footer" role="group" aria-label="实时预览播放控制">
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            className="fw-live-play"
            aria-label={live.playing ? '暂停' : '播放'}
            title={live.playing ? '暂停（空格）' : '播放（空格）'}
            onClick={live.toggle}
          >
            <MediaIcon name={live.playing ? 'pause' : 'play'} size={13} />
          </Button>
          <div
            ref={barRef}
            className="fw-live-scrub"
            role="slider"
            tabIndex={0}
            aria-label="播放进度"
            aria-valuemin={0}
            aria-valuemax={Math.max(0, total - 1)}
            aria-valuenow={live.frame}
            aria-valuetext={`${formatTenths(live.frame / (live.fps || 30))} / ${formatTenths(total / (live.fps || 30))}`}
            onPointerDown={(e) => {
              if (e.button !== 0) return
              e.currentTarget.setPointerCapture(e.pointerId)
              scrubbingRef.current = true
              if (live.playing) live.pause()
              seekAtClientX(e.clientX)
            }}
            onPointerMove={(e) => {
              if (!scrubbingRef.current) return
              seekAtClientX(e.clientX)
            }}
            onPointerUp={(e) => {
              if (!scrubbingRef.current) return
              scrubbingRef.current = false
              if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
            }}
            onPointerCancel={() => { scrubbingRef.current = false }}
            onKeyDown={(e) => {
              if (total <= 1) return
              const step = e.shiftKey ? Math.max(1, Math.round(live.fps || 30)) : 1
              if (e.key === 'ArrowLeft') { e.preventDefault(); live.pause(); live.seekFrame(Math.max(0, live.frame - step)) }
              else if (e.key === 'ArrowRight') { e.preventDefault(); live.pause(); live.seekFrame(Math.min(total - 1, live.frame + step)) }
              else if (e.key === 'Home') { e.preventDefault(); live.pause(); live.seekFrame(0) }
              else if (e.key === 'End') { e.preventDefault(); live.pause(); live.seekFrame(total - 1) }
              else if (e.code === 'Space') { e.preventDefault(); live.toggle() }
            }}
          >
            <span className="fw-live-line"><i style={{ width: `${progress * 100}%` }} /></span>
          </div>
          <span className="fw-live-time num">{formatTenths(live.frame / (live.fps || 30))}<em> / {formatTenths(total / (live.fps || 30))}</em></span>
        </div>
      )}
    </div>
  )
}
