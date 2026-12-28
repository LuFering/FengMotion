import { Fragment, useRef, useState, type ReactNode } from 'react'
import { SegmentedControl } from '@/shared/ui/segmented-control'
import { Button } from '@/shared/ui/button'
import { HintTooltip } from '@/shared/ui/tooltip'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { identity } from '../model/team'
import type { Bot } from '../model/types'
import { MemberFace } from './BotParts'

export function BotWorkspace({ members, activeId, projectPicker, duration, onActivate, onSwap, onMode, render }: {
  members: Bot[]
  activeId: string
  projectPicker: ReactNode
  duration?: number | null
  onActivate: (id: string) => void
  onSwap: () => void
  onMode: (pair: boolean) => void
  render: (member: Bot, partner?: Bot) => ReactNode
}) {
  const paired = members.length === 2
  const container = useRef<HTMLDivElement>(null)
  const [split, setSplit] = useState(50)
  const resize = (percent: number) => setSplit(Math.max(32, Math.min(68, Math.round(percent))))
  return (
    <>
      <header className="bt-workspace-bar">
        {projectPicker}
        {!!duration && duration > 0 && <span className="bt-length">{duration} 秒</span>}
        <div className="bt-layout-actions">
          {paired && (
            <HintTooltip label="交换左右位置" side="bottom">
              <Button type="button" variant="ghost" size="icon-sm" aria-label="交换左右位置" onClick={onSwap}>
                <UiIcon icon={SemIcons.swap} size="sm" />
              </Button>
            </HintTooltip>
          )}
          <SegmentedControl ariaLabel="协作方式" value={paired ? 'pair' : 'single'}
            options={[{ value: 'single', label: '单人' }, { value: 'pair', label: '并肩', icon: <UiIcon icon={SemIcons.panelRight} size="xs" /> }]}
            onChange={(value) => { if ((value === 'pair') !== paired) onMode(value === 'pair') }} />
        </div>
      </header>
      {paired && <SegmentedControl ariaLabel="当前成员" className="bt-narrow-members" value={activeId}
        options={members.map((b) => ({ value: b.id, label: identity(b).name, icon: <MemberFace bot={b} size={24} /> }))}
        onChange={onActivate} />}
      <div className="bt-workspace" ref={container} data-paired={paired || undefined}>
        {members.map((member, i) => (
          <Fragment key={member.id}>
            {i === 1 && (
              <div className="bt-divider" role="separator" aria-orientation="vertical" aria-label="调整两侧宽度"
                tabIndex={0} aria-valuemin={32} aria-valuemax={68} aria-valuenow={split}
                onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); e.preventDefault() }}
                onPointerMove={(e) => {
                  const bounds = container.current?.getBoundingClientRect()
                  if (bounds && e.currentTarget.hasPointerCapture(e.pointerId)) resize(100 * (e.clientX - bounds.left) / bounds.width)
                }}
                onDoubleClick={() => setSplit(50)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowLeft') resize(split - 2)
                  else if (e.key === 'ArrowRight') resize(split + 2)
                  else if (e.key === 'Home' || e.key === 'Enter') setSplit(50)
                  else return
                  e.preventDefault()
                }} />
            )}
            <div className="bt-pane" data-active={activeId === member.id || undefined}
              style={paired && i === 0 ? { flexBasis: split + '%' } : undefined}
              onFocusCapture={() => onActivate(member.id)} onPointerDownCapture={() => onActivate(member.id)}>
              {render(member, members[1 - i])}
            </div>
          </Fragment>
        ))}
      </div>
    </>
  )
}
