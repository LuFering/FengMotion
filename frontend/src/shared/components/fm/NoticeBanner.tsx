import { useId, useState, type ReactNode } from 'react'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { NOTICE_ICONS, type NoticeTone } from '@/shared/lib/status'
import { StateActions, type StateAction } from './StateActions'
import { Button } from '@/shared/ui/button'

interface NoticeProps {
  collapsible?: boolean
  title: string
  tooltip?: string
  body?: ReactNode
  meta?: ReactNode
  tone: NoticeTone
  variant?: 'inline' | 'floating'
  role?: 'alert' | 'status'
  className?: string
  action?: StateAction
  secondary?: StateAction
  dismiss?: Pick<StateAction, 'label' | 'onClick'>
}

/** 保留所在视图及其操作，只有跨页面的保存状态使用悬浮布局。 */
export function NoticeBanner({ collapsible = false, title, tooltip, body, meta, tone, variant = 'inline', role, className = '', action, secondary, dismiss }: NoticeProps) {
  const detailsId = useId()
  const [expanded, setExpanded] = useState(false)
  const compact = collapsible && !expanded
  return (
    <div className={`fm-notice fm-notice-${variant} ${className}`.trim()} data-tone={tone} data-collapsible={collapsible || undefined} data-compact={compact || undefined} title={tooltip}
      role={role ?? (tone === 'info' ? 'status' : 'alert')}>
      <div className="fm-notice-content">
        <span className="fm-notice-icon" aria-hidden="true"><UiIcon icon={SemIcons[NOTICE_ICONS[tone]]} size="lg" /></span>
        <div className="fm-notice-copy">
          <div className="fm-notice-heading">
            {collapsible ? (
              <Button type="button" variant="ghost" size="sm" className="fm-notice-toggle"
                aria-expanded={expanded} aria-controls={detailsId} onClick={() => setExpanded(!expanded)}>
                {title}<UiIcon icon={expanded ? SemIcons.chevronDown : SemIcons.chevronUp} size="sm" />
              </Button>
            ) : <b>{title}</b>}
            {!compact && meta && <span className="fm-notice-meta">{meta}</span>}
          </div>
          {body && <div id={detailsId} hidden={compact} className="fm-notice-body">{body}</div>}
        </div>
      </div>
      <StateActions inline action={action} secondary={compact ? undefined : secondary} dismiss={dismiss} />
    </div>
  )
}
