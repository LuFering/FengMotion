import { useState } from 'react'
import { Button } from '@/shared/ui/button'
import { HintTooltip } from '@/shared/ui/tooltip'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/popover'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { SCENES, type SceneChoice, type WindowScene } from '../model/windowScene'

interface Props {
  choice: SceneChoice
  scene: WindowScene
  onChange: (choice: SceneChoice) => void
}

export function WindowScenePicker({ choice, scene, onChange }: Props) {
  const [open, setOpen] = useState(false)
  const select = (next: SceneChoice) => {
    onChange(next)
    setOpen(false)
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <HintTooltip label="切换背景" meta={choice === 'auto' ? '跟随本地时间' : SCENES[scene]} side="top">
        <PopoverTrigger asChild>
          <Button variant="ghost" size="sm" className="pj-scenery-trigger"
            onFocus={event => { if (!event.currentTarget.matches(':focus-visible')) event.preventDefault() }}
            aria-label={`切换背景：${SCENES[scene]}`}>
            <UiIcon icon={scene === 'moon' ? SemIcons.moon : SemIcons.image} size="xs" />
            <span>{SCENES[scene]}</span>
            <UiIcon icon={SemIcons.collapse} size="xs" />
          </Button>
        </PopoverTrigger>
      </HintTooltip>
      <PopoverContent className="pj-scenery-menu" align="start" sideOffset={8} aria-label="窗外景色">
        <strong>窗外景色</strong>
        <div role="group" aria-label="选择背景">
          <Button variant="ghost" size="sm" aria-pressed={choice === 'auto'} onClick={() => select('auto')}>
            跟随本地
          </Button>
          {(Object.keys(SCENES) as WindowScene[]).map(id => (
            <Button key={id} variant="ghost" size="sm" aria-pressed={choice === id} onClick={() => select(id)}>
              {SCENES[id]}
            </Button>
          ))}
        </div>
        <p>固定景色后，光影仍随本地时间变化。</p>
      </PopoverContent>
    </Popover>
  )
}
