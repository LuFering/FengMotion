import { useHarnessSelection } from '@/features/harness/hooks/useHarnessSelection'
import { HarnessModelPicker } from '@/features/harness/components/HarnessModelPicker'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/popover'
import { Button } from '@/shared/ui/button'
import { Textarea } from '@/shared/ui/textarea'
import { createBot, getBotStoreSnapshot, updateBot, useBotStore } from '../model/botStore'
import { identity } from '../model/team'
import { BOT_TEMPLATES } from '../model/templates'
import { primaryProfile } from '../services/memberProfiles'
import type { Bot } from '../model/types'
import '../styles/crew.css'

export function ArchitectSettings({ disabled, role = 'architect' }: { disabled?: boolean; role?: 'architect' | 'environment' }) {
  const architectTemplate = BOT_TEMPLATES.find(t => t.id === role)!
  const scout = role === 'environment'
  const { bots } = useBotStore()
  const global = useHarnessSelection()
  const member = primaryProfile(bots, role)
  const title = member ? identity(member).title : (scout ? '析境 · ' : '析木 · ') + architectTemplate.name
  const patch = (changes: Partial<Bot>) => {
    const current = primaryProfile(getBotStoreSnapshot().bots, role) ?? createBot(architectTemplate)
    updateBot(current.id, changes)
  }
  return <div className="gi-review-heading">
    <h4>{title}</h4>
    <Popover>
      <PopoverTrigger asChild><Button disabled={disabled} size="sm" variant="outline" aria-label={'配置' + title}>
        {member?.engine ? member.engine.model || member.engine.harness : '跟随全局'} · 配置
      </Button></PopoverTrigger>
      <PopoverContent className="bt-crew-panel" align="end">
        <strong>{title}</strong>
        <small>{member?.description || architectTemplate.description}</small>
        <div className="bt-crew-actions">
          <HarnessModelPicker variant="compact" selection={member?.engine ?? global} onSelect={engine => patch({ engine })} />
          <Button size="xs" variant="ghost" disabled={!member?.engine} onClick={() => patch({ engine: null })}>跟随全局</Button>
        </div>
        <label>{scout ? '勘景偏好' : '解读偏好'}
          <Textarea rows={4} value={member?.instruction ?? architectTemplate.instruction} maxLength={2000}
            onChange={e => patch({ instruction: e.target.value })} />
        </label>
        <small>{scout ? '工作台和 Bot 页共用，建议只在明确询问时返回。' : '与 Bot 工作室共用配置，解读时自动带入技能说明。'}</small>
      </PopoverContent>
    </Popover>
  </div>
}
