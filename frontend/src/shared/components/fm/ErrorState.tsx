import { EmptyState } from './EmptyState'
import type { StateAction } from './StateActions'

/** 仅在有实际恢复逻辑时显示重试。 */
export function ErrorState({ title = '加载失败', body, onRetry, retryLabel = '重试', secondary }: {
  title?: string
  body?: string
  onRetry?: () => void
  retryLabel?: string
  secondary?: StateAction
}) {
  return (
    <EmptyState tone="error" title={title} body={body} secondary={secondary}
      action={onRetry && { label: retryLabel, onClick: onRetry, icon: 'refresh' }} />
  )
}
