import { ModelCapsule } from '@/features/harness/components/ModelCapsule'
import { setHarnessSelection } from '@/features/harness/hooks/useHarnessSelection'
import { toast } from '@/shared/lib/toast'
import { useAgents } from '../agents/context'
import { saveMemberPreference } from '../model/memberPreferences'
import type { Bot } from '../model/types'
import { useBotEngine } from './useBotEngine'

/** 对话与设置使用同一个写入入口。只有全局对话更新工作台共用的模型。 */
export function BotModelButton({ member, disabled = false }: { member?: Bot; disabled?: boolean }) {
  const { active, previews } = useAgents()
  const { probe, view } = useBotEngine(member ?? null)
  const save = (engine: Bot['engine']) => {
    if (!member) return
    try { saveMemberPreference(member, previews, { engine }) }
    catch (error) { toast(error instanceof Error ? error.message : '未能更新成员模型。') }
  }
  return <ModelCapsule key={member?.id ?? 'global'} disabled={disabled || !!active} probe={probe} resolved={view.resolved}
    onSelect={member ? save : setHarnessSelection}
    bot={member ? { followsGlobal: view.followsGlobal, onFollowGlobal: () => save(null) } : undefined} />
}
