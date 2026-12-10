import { useState } from 'react'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { formatClock } from '@/shared/lib/time'
import { useEffect } from 'react'

/** 画面外顶边一行的状态：运行中 / 失败 / 等待补充（R5-F2，取代压在画面上的浮条与「本轮说明」） */
export type MonitorStatus =
  | { kind: 'running'; label: string; startedAt?: number | null; onStop?: (() => void) | null; steps?: number | null }
  | { kind: 'failed'; label: string; detail?: string; onDismiss?: () => void }
  | { kind: 'awaiting'; label: string; onAnswer?: () => void }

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
    <div className="fw-mon-status" data-tone={tone} data-collapsed={collapsed || undefined}
         role={status.kind === 'failed' ? 'alert' : 'status'} title={status.kind === 'failed' ? status.detail : undefined}>
      <button type="button" className="fw-mon-status-fold" aria-expanded={!collapsed}
              aria-label={collapsed ? `展开状态：${kindText}` : '收起状态行'} onClick={() => setCollapsed((v) => !v)}>
        {status.kind === 'running'
          ? <UiIcon icon={SemIcons.loading} size="xs" className="fw-mon-status-spin" />
          : <UiIcon icon={status.kind === 'failed' ? SemIcons.error : SemIcons.warning} size="xs" />}
        {collapsed && <span className="fw-mon-status-kind">{kindText}</span>}
      </button>
      {!collapsed && (
        <>
          <span className="fw-mon-status-kind">{kindText}</span>
          <span className="fw-mon-status-text">{status.label}</span>
          {status.kind === 'running' && status.steps ? <span className="fw-mon-status-meta num">{status.steps} 个动作</span> : null}
          {elapsed !== null && <span className="fw-mon-status-meta fw-mon-status-time num">{formatClock(Math.floor(elapsed))}</span>}
          {status.kind === 'failed' && status.detail && <span className="fw-mon-status-detail">{status.detail}</span>}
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
