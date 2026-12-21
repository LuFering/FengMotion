import { Button } from '@/shared/ui/button'
import { UiIcon, resolveSpriteIcon } from '@/shared/icons/UiIcon'

/**
 * 空状态 —— 三库共用（01 期 Issue ④）。
 *
 * 只负责「没有内容时怎么说」：图标、标题、说明和恢复动作（一个主动作，可再加一个去别处看的次动作）。
 * icon 是历史 paba 雪碧图名（如 film / image / search），经 resolveSpriteIcon 映射到统一 SemIcons。
 */
export function EmptyState({
  icon,
  title,
  body,
  action,
  secondary,
}: {
  icon: string
  title: string
  body?: string
  action?: { label: string; onClick: () => void }
  /** 次动作，例如项目为空时「查看全部素材」 */
  secondary?: { label: string; onClick: () => void }
}) {
  const resolved = resolveSpriteIcon(icon)
  return (
    <div className="fm-state fm-state-empty" role="status">
      <UiIcon icon={resolved.icon} size="xl" fill={resolved.filled ? 'currentColor' : undefined} className="ui-icon fm-state-icon" />
      <b className="fm-state-title">{title}</b>
      {body ? <p className="fm-state-body">{body}</p> : null}
      {action || secondary ? (
        <div className="fm-state-actions">
          {action ? (
            <Button type="button" className="fm-state-action" onClick={action.onClick}>
              {action.label}
            </Button>
          ) : null}
          {secondary ? (
            <Button variant="ghost" type="button" className="fm-state-action is-quiet" onClick={secondary.onClick}>
              {secondary.label}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
