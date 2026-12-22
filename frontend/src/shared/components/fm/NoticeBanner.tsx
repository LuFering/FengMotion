import type { ReactNode } from 'react'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { NOTICE_ICONS, type NoticeTone } from '@/shared/lib/status'
import { StateActions, type StateAction } from './StateActions'

interface NoticeProps {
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
export function NoticeBanner({ title, tooltip, body, meta, tone, variant = 'inline', role, className = '', action, secondary, dismiss }: NoticeProps) {
  return (
    <div className={`fm-notice fm-notice-${variant} ${className}`.trim()} data-tone={tone} title={tooltip}
      role={role ?? (tone === 'info' ? 'status' : 'alert')}>
      <div className="fm-notice-content">
        <span className="fm-notice-icon" aria-hidden="true"><UiIcon icon={SemIcons[NOTICE_ICONS[tone]]} size="lg" /></span>
        <div className="fm-notice-copy">
          <div className="fm-notice-heading">
            <b>{title}</b>
            {meta && <span className="fm-notice-meta">{meta}</span>}
          </div>
          {body && <div className="fm-notice-body">{body}</div>}
        </div>
      </div>
      <StateActions inline action={action} secondary={secondary} dismiss={dismiss} />
    </div>
  )
}
