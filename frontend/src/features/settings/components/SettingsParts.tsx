import { Button } from '@/shared/ui/button'
import { useSlidingIndicator } from '@/shared/hooks/useSlidingIndicator'
import { UiIcon, resolveSpriteIcon } from '@/shared/icons/UiIcon'

/** 历史雪碧图名 → 统一 UiIcon（SettingsAi / SettingsAppearance 共用） */
export function Icon({ name, className = 'ui-icon' }: { name: string; className?: string }) {
  const resolved = resolveSpriteIcon(name)
  return (
    <UiIcon
      icon={resolved.icon}
      size="sm"
      fill={resolved.filled ? 'currentColor' : undefined}
      className={className}
    />
  )
}

/** 单选组沿用原来的焦点顺序和方向键交互。 */
export function Seg({ value, options, onChange, ariaLabel }: {
  value: string
  options: Array<{ value: string; label: string }>
  onChange: (v: string) => void
  ariaLabel: string
}) {
  const ref = useSlidingIndicator({ activeKey: value, deps: [options] })
  return (
    <div ref={ref} className="ch-tabs fm-slide fm-slide-track" role="radiogroup" aria-label={ariaLabel}>
      <span className="fm-slide-thumb" aria-hidden="true" />
      {options.map((o) => (
        <Button variant="ghost" key={o.value} type="button" role="radio"
                aria-checked={value === o.value}
                tabIndex={value === o.value ? 0 : -1}
                onKeyDown={(event) => {
                  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return
                  event.preventDefault()
                  const step = ['ArrowRight', 'ArrowDown'].includes(event.key) ? 1 : -1
                  const next = (options.findIndex((option) => option.value === o.value) + step + options.length) % options.length
                  onChange(options[next].value)
                  const buttons = event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="radio"]')
                  buttons?.[next]?.focus()
                }}
                onClick={() => onChange(o.value)}>
          {o.label}
        </Button>
      ))}
    </div>
  )
}

export function SettingsGroup({
  title,
  badge,
  description,
  children,
  className,
}: {
  title?: React.ReactNode
  badge?: React.ReactNode
  description?: React.ReactNode
  children: React.ReactNode
  className?: string
}) {
  return (
    <section className={`set-group-wrap${className ? ` ${className}` : ''}`}>
      {title && (
        <header className="set-group-legend">
          <span>{title}</span>
          {badge && <small className="set-group-legend-badge">{badge}</small>}
        </header>
      )}
      {description && <p className="set-group-desc">{description}</p>}
      <div className="set-group">{children}</div>
    </section>
  )
}

export function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="set-row" data-settings-row="">
      <div className="set-row-label">
        <b>{label}</b>
        {hint && <em>{hint}</em>}
      </div>
      <div className="set-row-control">{children}</div>
    </div>
  )
}
