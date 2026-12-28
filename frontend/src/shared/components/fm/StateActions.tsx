import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'

export interface StateAction {
  label: string
  onClick: () => void
  disabled?: boolean
  icon?: 'refresh' | 'download'
}

interface StateActionsProps {
  action?: StateAction
  secondary?: StateAction
  dismiss?: Pick<StateAction, 'label' | 'onClick'>
  inline?: boolean
}

export function StateActions({ action, secondary, dismiss, inline }: StateActionsProps) {
  if (!action && !secondary && !dismiss) return null
  const control = (item: StateAction, quiet = false) => (
    <Button type="button" variant={quiet ? 'ghost' : 'default'} size="sm"
      className={quiet ? 'fm-state-action is-quiet' : 'fm-state-action'}
      disabled={item.disabled} onClick={item.onClick}>
      {item.icon && <UiIcon icon={SemIcons[item.icon]} size="sm" />}
      {item.label}
    </Button>
  )
  return (
    <div className="fm-state-actions">
      {inline && secondary && control(secondary, true)}
      {action && control(action)}
      {!inline && secondary && control(secondary, true)}
      {dismiss && (
        <Button type="button" variant="ghost" size="icon-sm" className="fm-notice-dismiss"
          aria-label={dismiss.label} onClick={dismiss.onClick}>
          <UiIcon icon={SemIcons.close} size="sm" />
        </Button>
      )}
    </div>
  )
}
