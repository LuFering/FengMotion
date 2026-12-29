import { useState } from 'react'
import { useAgents } from '@/features/bots/agents/context'
import { useBotEngine } from '@/features/bots/components/useBotEngine'
import { useBotStore } from '@/features/bots/model/botStore'
import { availableMembers } from '@/features/bots/model/members'
import { architectPreference, saveMemberPreference } from '@/features/bots/model/memberPreferences'
import { identity } from '@/features/bots/model/team'
import { registryId } from '@/features/bots/services/memberProfiles'
import { ModelCapsule } from '@/features/harness/components/ModelCapsule'
import { MenuSelect } from '@/shared/components/MenuSelect'
import { toast } from '@/shared/lib/toast'
import { Textarea } from '@/shared/ui/textarea'
import { Row, SettingsGroup } from './SettingsParts'
import '../styles/bot-model-settings.css'

interface Props {
  domain: 'studio' | 'environment'
  memberId?: string
}

export function BotModelSettings(props: Props) {
  return <MemberModel key={props.domain + '/' + (props.memberId ?? '')} {...props} />
}

function MemberModel({ domain, memberId }: Props) {
  const { previews } = useAgents()
  const { bots, saveError } = useBotStore()
  const [selected, select] = useState(memberId)
  const studio = domain === 'studio'
  const members = availableMembers(bots, previews)
    .map(bot => ({ value: registryId(bot, bots), label: identity(bot).title, bot }))
    .filter(({ value, bot }) => studio ? bot.templateId !== 'environment' : value === 'environment')
  const id = studio ? selected ?? members[0]?.value : 'environment'
  const member = members.find(item => item.value === id)?.bot
  const { probe, view } = useBotEngine(member ?? null)
  const save = (change: Parameters<typeof saveMemberPreference>[2]) => {
    if (!member) return
    try { saveMemberPreference(member, previews, change) }
    catch (error) { toast(error instanceof Error ? error.message : '未能更新成员设置。') }
  }
  return <>
    <SettingsGroup title={studio ? '成员模型' : '析境的模型'} className="set-bot-model">
      {studio && <Row label="任务成员" hint="每位成员的选择在所有项目中生效。">
        <MenuSelect label="" ariaLabel="任务成员" align="end" options={members} value={id ?? ''}
          placeholder="请选择成员" onChange={select} />
      </Row>}
      {member && <Row label="执行引擎与模型" hint={view.followsGlobal ? '跟随全局模型与思考强度' : '仅此成员，跨项目生效'}>
        <ModelCapsule key={member.id} disabled={false} probe={probe} resolved={view.resolved} onSelect={engine => save({ engine })}
          bot={{ followsGlobal: view.followsGlobal, onFollowGlobal: () => save({ engine: null }) }} />
      </Row>}
      {saveError && <p role="alert">{saveError}</p>}
    </SettingsGroup>
    {member && id === 'architect' && <SettingsGroup title="解读偏好" badge="析木解读 GitHub 技能时会自动带入说明原文。">
      <div className="set-bot-note">
        <Textarea aria-label="析木解读偏好" rows={3} maxLength={2000} value={architectPreference(member.instruction)}
          placeholder="例如，先列出需要我确认的依赖。" onChange={event => save({ preference: event.target.value })} />
      </div>
    </SettingsGroup>}
  </>
}
