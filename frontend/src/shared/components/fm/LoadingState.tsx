import { useEffect, useState } from 'react'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'

/** 慢请求只补充等待说明，不估计进度，也不自动重发业务请求。 */
export function LoadingCaption({ label }: { label: string }) {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), 5000)
    return () => window.clearTimeout(timer)
  }, [])
  return (
    <span className="fm-loading-caption">
      <UiIcon icon={SemIcons.loading} size="sm" className="ico-spin" />
      <span>{label}</span>
      {slow && <span className="fm-loading-hint">用时比平常长，仍在等待响应</span>}
    </span>
  )
}

/**
 * 加载状态 —— 三库共用（01 期 Issue ④）。
 *
 * 骨架而不是转圈：让用户先看到页面形状。rows 是骨架块数量；
 * grid 的列数由调用页用 CSS 覆盖 .fm-state-loading 的列模板控制。
 *
 * 变体：
 *   · grid / list —— 卡片（封面 + 两行字），用于片库、项目页
 *   · workspace / preview —— 视频画面、工具区和侧栏，用于工作台与交付页
 *   · list-row —— 32px 行（小图标 + 一行字），用于侧栏会话、历史版本等列表
 *   · inline —— 只有字线、不占块级布局，用于面板标题旁、按钮内等小块占位
 */
export type LoadingStateVariant = 'grid' | 'list' | 'list-row' | 'inline' | 'workspace' | 'preview' | 'settings'

export function LoadingState({
  rows = 3,
  variant = 'grid',
  label = '正在加载',
}: {
  rows?: number
  variant?: LoadingStateVariant
  /** 同一页有多处加载时，写清楚具体区域。 */
  label?: string
}) {
  if (variant === 'settings') {
    return (
      <div className="fm-state-loading fm-state-loading-settings" role="status" aria-label={label}>
        <div className="fm-settings-rail" aria-hidden="true">
          <strong>设置</strong>
          {Array.from({ length: 5 }, (_, i) => <span key={i} className="fm-skeleton-line" />)}
        </div>
        <div className="fm-settings-groups">
          <LoadingCaption label={label} />
          {Array.from({ length: rows }, (_, i) => (
            <div key={i} aria-hidden="true">
              <span className="fm-skeleton-line" />
              <div className="fm-skeleton-card">
                <span className="fm-skeleton-lines">
                  <span className="fm-skeleton-line" />
                  <span className="fm-skeleton-line fm-skeleton-line-wide" />
                </span>
                <span className="fm-skeleton-media" />
              </div>
            </div>
          ))}
        </div>
      </div>
    )
  }
  if (variant === 'inline') {
    return (
      <span className="fm-state-loading-inline" role="status" aria-label={label}>
        {Array.from({ length: rows }, (_, i) => (
          <span key={i} className="fm-skeleton-line" aria-hidden="true" style={{ width: `${Math.max(36, 82 - i * 18)}%` }} />
        ))}
      </span>
    )
  }
  if (variant === 'list-row') {
    return (
      <div className="fm-state-loading-list-row" role="status" aria-label={label}>
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="fm-skeleton-row" aria-hidden="true">
            <span className="fm-skeleton-dot" />
            {/* 宽度错落，看起来像真实标题而不是一排等长色块 */}
            <span className="fm-skeleton-line" style={{ width: `${[78, 56, 68, 44][i % 4]}%` }} />
          </div>
        ))}
      </div>
    )
  }
  if (variant === 'workspace' || variant === 'preview') {
    return (
      <div className={`fm-state-loading fm-state-loading-${variant}`} role="status" aria-label={label}>
        <LoadingCaption label={label} />
        <div className="fm-skeleton-stage" aria-hidden="true">
          <span className="fm-skeleton-media" />
          <span className="fm-skeleton-line fm-skeleton-line-wide" />
          <span className="fm-skeleton-line" />
        </div>
        <div className="fm-skeleton-panel" aria-hidden="true">
          <span className="fm-skeleton-line" />
          <span className="fm-skeleton-line fm-skeleton-line-wide" />
          <span className="fm-skeleton-line" />
          <span className="fm-skeleton-media" />
        </div>
      </div>
    )
  }
  return (
    <div
      className={`fm-state-loading fm-state-loading-${variant}`}
      role="status"
      aria-label={label}
    >
      <LoadingCaption label={label} />
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="fm-skeleton-card" aria-hidden="true">
          <span className="fm-skeleton-media" />
          <span className="fm-skeleton-lines">
            <span className="fm-skeleton-line fm-skeleton-line-wide" />
            <span className="fm-skeleton-line" />
          </span>
        </div>
      ))}
    </div>
  )
}
