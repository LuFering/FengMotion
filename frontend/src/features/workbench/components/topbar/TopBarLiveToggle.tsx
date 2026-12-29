import { useSlidingIndicator } from '@/shared/hooks/useSlidingIndicator'
import { Button } from '@/shared/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/shared/ui/tooltip'

/**
 * 顶栏「实时 | 成片」画面来源：按可用状态切换。
 * 实时 = 运行工程源码（能点选真实元素、改了立刻看到）；成片 = 播放已渲染的视频。
 *
 * <p>只有在看当前版本时能切到实时：历史版本、对比、导出看的都是登记过的成片。</p>
 */
export function TopBarLiveToggle({ live, available, status, message, onChange, suppressTooltip }: {
  live: boolean
  available: boolean
  status: 'off' | 'starting' | 'ready' | 'unavailable'
  message: string
  onChange: (live: boolean) => void
  suppressTooltip?: boolean
}) {
  const hint = !available
    ? '实时预览只用于当前版本，历史版本播放的是成片'
    : status === 'unavailable'
      ? `实时预览不可用：${message || '启动失败'}`
      : live ? '正在实时运行工程源码' : '切到实时：运行工程源码，可以点选画面元素'
  const liveOn = live && available && status !== 'unavailable'
  const sourceRef = useSlidingIndicator({ activeKey: liveOn })
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div ref={sourceRef} className="wb-topbar-source fm-slide fm-slide-track" role="radiogroup" aria-label="画面来源" data-disabled={!available || undefined}
          onKeyDown={(event) => {
            if (!available || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
            event.preventDefault()
            event.stopPropagation()
            const next = event.key === 'Home' || (event.key !== 'End' && !liveOn)
            event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')[next ? 0 : 1]?.focus()
            onChange(next)
          }}>
          <span className="fm-slide-thumb" aria-hidden="true" />
          <Button variant="ghost" size="sm" type="button" role="radio" tabIndex={liveOn ? 0 : -1} aria-checked={liveOn} disabled={!available}
                  data-state={liveOn ? status : undefined} onClick={() => onChange(true)}>
            <i className="wb-topbar-source-dot" aria-hidden="true" />实时
          </Button>
          <Button variant="ghost" size="sm" type="button" role="radio" tabIndex={liveOn ? -1 : 0} aria-checked={!liveOn} onClick={() => onChange(false)}>成片</Button>
        </div>
      </TooltipTrigger>
      {!suppressTooltip && <TooltipContent side="bottom" sideOffset={6}>{hint}</TooltipContent>}
    </Tooltip>
  )
}
