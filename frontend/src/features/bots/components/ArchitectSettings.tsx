import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { HintTooltip } from '@/shared/ui/tooltip'
import { useAgents } from '../agents/context'
import { useBotStore } from '../model/botStore'
import { identity } from '../model/team'
import { architectTemplate, primaryProfile } from '../services/memberProfiles'

export function ArchitectSettings({ disabled }: { disabled?: boolean }) {
  const { openBotSettings } = useAgents()
  const { bots } = useBotStore()
  const member = primaryProfile(bots, 'architect')
  const title = member ? identity(member).title : '析木 · ' + architectTemplate.name
  return <div className="gi-review-heading">
    <h4>{title}</h4>
    <HintTooltip label="析木的模型与解读偏好" meta={member?.engine?.model || member?.engine?.harness || '跟随全局'} side="bottom">
      <Button disabled={disabled} size="sm" variant="ghost" aria-label="配置析木的模型与解读偏好"
        onClick={() => openBotSettings({ domain: 'studio', memberId: 'architect' })}>
        <UiIcon icon={SemIcons.settings} size="sm" />模型与偏好
      </Button>
    </HintTooltip>
  </div>
}
