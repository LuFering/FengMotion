import { SemIcons, UiIcon, resolveSpriteIcon } from '@/shared/icons/UiIcon'
import { NOTICE_ICONS } from '@/shared/lib/status'
import { StateActions, type StateAction } from './StateActions'

/** 普通空态沿用页面图标，警告和错误默认使用对应的语义图标。 */
export function EmptyState({ icon, tone = 'neutral', title, body, action, secondary }: {
  icon?: string
  tone?: 'neutral' | 'warn' | 'error'
  title: string
  body?: string
  action?: StateAction
  secondary?: StateAction
}) {
  const resolved = icon ? resolveSpriteIcon(icon) : null
  const glyph = resolved?.icon ?? (tone === 'neutral' ? SemIcons.info : SemIcons[NOTICE_ICONS[tone]])
  return (
    <div className={`fm-state fm-state-${tone === 'neutral' ? 'empty' : tone}`} data-tone={tone}
      role={tone === 'neutral' ? 'status' : 'alert'}>
      <span className="fm-state-icon" aria-hidden="true">
        <UiIcon icon={glyph} size="xl" fill={resolved?.filled ? 'currentColor' : undefined} />
      </span>
      <b className="fm-state-title">{title}</b>
      {body && <p className="fm-state-body">{body}</p>}
      <StateActions action={action} secondary={secondary} />
    </div>
  )
}
