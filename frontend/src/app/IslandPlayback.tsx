import { usePreviewPlayback } from '@/shared/hooks/usePreviewPlayback'
import { useReducedMotion } from '@/shared/hooks/useReducedMotion'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { formatTenths } from '@/shared/lib/time'
import { Button } from '@/shared/ui/button'
import { HintTooltip } from '@/shared/ui/tooltip'
import './island-playback.css'

export function IslandPlayback({ onReturn, onDetails }: { onReturn: (id: string) => void; onDetails?: () => void }) {
  const session = usePreviewPlayback()
  const reduced = useReducedMotion()
  if (!session) return null
  const { playing, projectName, projectId, seconds, toggle } = session
  const action = playing ? '暂停预览' : '继续预览'
  return (
    <div className="fm-island-playback" role="group" aria-label={projectName + ' · 工作台预览'} data-animated={playing && !reduced}>
      <span className="fm-island-eq" aria-hidden="true"><i /><i /><i /><i /><i /></span>
      <span className="fm-playback-clock" role="timer">{formatTenths(seconds)}</span>
      {onDetails ? <Button className="fm-playback-name" size="xs" variant="ghost" aria-label={'查看实况，' + projectName} onClick={onDetails}>{projectName}</Button>
        : <span className="fm-playback-name">{projectName}</span>}
      <HintTooltip side="bottom" label={action}>
        <Button type="button" variant="ghost" size="icon-xs" aria-label={action} onClick={toggle}>
          <UiIcon icon={playing ? SemIcons.pause : SemIcons.play} size="sm" />
        </Button>
      </HintTooltip>
      <HintTooltip side="bottom" label="回到当前帧" meta={projectName}>
        <Button type="button" variant="ghost" size="icon-xs" aria-label="回到当前帧" onClick={() => onReturn(projectId)}>
          <UiIcon icon={SemIcons.monitor} size="sm" />
        </Button>
      </HintTooltip>
    </div>
  )
}
