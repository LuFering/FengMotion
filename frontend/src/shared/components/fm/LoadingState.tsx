/**
 * 加载状态 —— 三库共用（01 期 Issue ④）。
 *
 * 骨架而不是转圈：让用户先看到页面形状。rows 是骨架块数量；
 * grid 的列数由调用页用 CSS 覆盖 .fm-state-loading 的列模板控制。
 *
 * 变体：
 *   · grid / list —— 卡片（封面 + 两行字），用于片库、项目页
 *   · list-row —— 32px 行（小图标 + 一行字），用于侧栏会话、历史版本等列表
 *   · inline —— 只有字线、不占块级布局，用于面板标题旁、按钮内等小块占位
 */
export type LoadingStateVariant = 'grid' | 'list' | 'list-row' | 'inline'

export function LoadingState({
  rows = 3,
  variant = 'grid',
  label = '正在加载',
}: {
  rows?: number
  variant?: LoadingStateVariant
  /** 读屏文案；同一页有多处加载时写清楚是哪一块 */
  label?: string
}) {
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
  return (
    <div
      className={`fm-state-loading fm-state-loading-${variant}`}
      role="status"
      aria-label={label}
    >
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
