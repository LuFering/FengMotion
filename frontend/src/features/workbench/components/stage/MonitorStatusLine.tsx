import { useState } from 'react'
import { UiIcon, SemIcons, STATUS_ICONS } from '@/shared/icons/UiIcon'
import type { StatusIconKey } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { formatClock } from '@/shared/lib/time'
import { useEffect } from 'react'

/** 画面外顶边一行的状态：运行中 / 失败 / 等待补充（R5-F2，取代压在画面上的浮条与「本轮说明」） */
export type MonitorStatus =
  | { kind: 'running'; label: string; startedAt?: number | null; onStop?: (() => void) | null; steps?: number | null }
  | { kind: 'failed'; label: string; detail?: string; onDismiss?: () => void }
  | { kind: 'awaiting'; label: string; onAnswer?: () => void }

/** 状态行三种情形对应的状态微标（与 status.ts 五态键同一套：running / failed / waiting） */
export const MONITOR_STATUS_ICON: Record<MonitorStatus['kind'], StatusIconKey> = {
  running: 'running',
  failed: 'failed',
  awaiting: 'waiting',
}

/**
 * 画面上方一行：说清楚现在在做什么、能不能停；可收起成一个小圆点，不挤画面。
 * 内容只是状态，本轮 AI 说了什么在左栏对话里，这里不复述。
 */
export function MonitorStatusLine({ status }: { status: MonitorStatus | null }) {
  const [collapsed, setCollapsed] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const running = status?.kind === 'running'
  useEffect(() => {
    if (!running) return
    const t = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(t)
  }, [running])
  if (!status) return null
  const elapsed = status.kind === 'running' && status.startedAt ? Math.max(0, (now - status.startedAt) / 1000) : null
  const tone = status.kind === 'failed' ? 'error' : status.kind === 'awaiting' ? 'warn' : 'running'
  const kindText = status.kind === 'running' ? '运行中' : status.kind === 'failed' ? '失败' : '等待补充'
  return (
    /* 读屏只在状态变化时播报一次：live region 放在「状态文字」这一小块上，
       1 Hz 跳动的计时器放在 live region 之外并 aria-hidden，否则读屏每秒把整行重念一遍 */
    <div className="fw-mon-status" data-tone={tone} data-collapsed={collapsed || undefined} title={status.kind === 'failed' ? status.detail : undefined}>
      <button type="button" className="fw-mon-status-fold" aria-expanded={!collapsed}
              aria-label={collapsed ? `展开状态：${kindText}` : '收起状态行'} onClick={() => setCollapsed((v) => !v)}>
        {/* 统一状态微标：running 图标自带 ico-spin 内环旋转，不额外叠加外层旋转 */}
        <UiIcon icon={STATUS_ICONS[MONITOR_STATUS_ICON[status.kind]]} size="xs" />
        {collapsed && <span className="fw-mon-status-kind">{kindText}</span>}
      </button>
      {!collapsed && (
        <>
          {/* live region 只包「状态文字」（不包 1 Hz 计时器）：读屏在状态变化时播报一次，不会每秒重念整行。
              这一层自己是一个 flex 行，等价于原先几个 span 直接排在外层；不写进 CSS 文件，避免与其他人的样式改动冲突 */}
          <span className="fw-mon-status-live" role={status.kind === 'failed' ? 'alert' : 'status'} aria-live={status.kind === 'failed' ? 'assertive' : 'polite'}
                style={{ display: 'flex', alignItems: 'center', gap: 10, flex: '1 1 auto', minWidth: 0 }}>
            <span className="fw-mon-status-kind">{kindText}</span>
            <span className="fw-mon-status-text">{status.label}</span>
            {status.kind === 'failed' && status.detail && <span className="fw-mon-status-detail">{status.detail}</span>}
          </span>
          {status.kind === 'running' && status.steps ? <span className="fw-mon-status-meta num">{status.steps} 个动作</span> : null}
          {/* 计时器每秒变一次，但不是一条新消息：对读屏隐藏，想听时长时读 title */}
          {elapsed !== null && (
            <span className="fw-mon-status-meta fw-mon-status-time num" aria-hidden="true" data-testid="monitor-status-elapsed">
              {formatClock(Math.floor(elapsed))}
            </span>
          )}
          <span className="fw-mon-status-actions">
            {status.kind === 'running' && status.onStop && (
              <Button type="button" size="xs" variant="secondary" onClick={status.onStop}>停止</Button>
            )}
            {status.kind === 'awaiting' && status.onAnswer && (
              <Button type="button" size="xs" variant="secondary" onClick={status.onAnswer}>去补充</Button>
            )}
            {status.kind === 'failed' && status.onDismiss && (
              <button type="button" className="fw-mon-status-x" aria-label="关闭" onClick={status.onDismiss}>
                <UiIcon icon={SemIcons.close} size="xs" />
              </button>
            )}
          </span>
        </>
      )}
    </div>
  )
}
