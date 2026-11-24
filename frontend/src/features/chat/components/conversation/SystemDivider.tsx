import type { ReactNode } from 'react'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'

/**
 * 时间线里的系统事件：两侧细线、中间一枚小字胶囊（参考 T3 Code 的 TimelineSystemDivider，自行实现）。
 *
 * <p>只用于「知道一下就行」的中性事件：本轮未改动工程、已停止生成、上下文压缩 / 重试 / token 上限。
 * 需要用户处理的（历史没读全、没保存、回复未完成、演示回复）仍用 Notice 提示条 ——
 * 去冗余不等于把错误和演示状态藏起来。</p>
 *
 * <p>tone=warn 只换文字色，不加底色：分隔线的分量要比提示条轻。</p>
 */
export function SystemDivider({ children, tone = 'neutral', detail, action, onDismiss }: {
  children: ReactNode
  tone?: 'neutral' | 'warn'
  /** 悬停时给的原始信息 */
  detail?: string
  action?: { label: string; onClick: () => void }
  onDismiss?: () => void
}) {
  return (
    <div className="cv3-divider" data-row-kind="system" data-tone={tone} role="status" title={detail}>
      <span aria-hidden="true" className="cv3-divider-line" />
      <span className="cv3-divider-pill">
        <span className="cv3-divider-text">{children}</span>
        {action ? (
          <Button type="button" variant="ghost" size="xs" className="cv3-divider-btn" onClick={action.onClick}>
            {action.label}
          </Button>
        ) : null}
        {onDismiss ? (
          <Button type="button" variant="ghost" size="icon-xs" className="cv3-divider-x" aria-label="关闭" title="关闭" onClick={onDismiss}>
            <UiIcon icon={SemIcons.close} size="xs" />
          </Button>
        ) : null}
      </span>
      <span aria-hidden="true" className="cv3-divider-line" />
    </div>
  )
}
