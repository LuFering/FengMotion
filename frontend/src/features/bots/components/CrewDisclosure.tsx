import { useId, useState, type ReactNode } from 'react'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'

export function CrewDisclosure({ label, children, initial = false, className }: {
  label: ReactNode; children: ReactNode; initial?: boolean; className?: string
}) {
  const [open, setOpen] = useState(initial)
  const id = useId()
  return <div className={'bt-disclosure ' + (className ?? '')}>
    <Button type="button" variant="ghost" size="xs" className="bt-disclosure-trigger" aria-controls={id}
      aria-expanded={open} onClick={() => setOpen(!open)}>
      <UiIcon icon={SemIcons.chevronRight} size="xs" />{label}
    </Button>
    <div id={id} hidden={!open}>{children}</div>
  </div>
}
