import { UiIcon, resolveSpriteIcon } from '@/shared/icons/UiIcon'

export function Icon({ name, className = 'ui-icon' }: { name: string; className?: string }) {
  const { icon, filled } = resolveSpriteIcon(name)
  return <UiIcon icon={icon} size="md" fill={filled ? 'currentColor' : undefined} className={className} />
}
