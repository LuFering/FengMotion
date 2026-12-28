import { availableMembers, type MemberTarget } from '@/features/bots/model/members'
import { identity } from '@/features/bots/model/team'
import type { Bot } from '@/features/bots/model/types'
import type { ProjectSummary } from '@/features/project/model/projects'
import { toast } from '@/shared/lib/toast'
import type { IslandTarget } from './islandActivity'
import { openIslandRepository } from './islandDelivery'
import type { QuickPage } from './quickSearchModel'

export interface CommandContext {
  project?: ProjectSummary
  onOpenMember?: (target: MemberTarget, excerpt?: string) => void
  onOpenActivity?: (target: IslandTarget) => void
}

export function memberCommands(query: string, bots: Bot[], previews: Bot[], context: CommandContext): QuickPage[] {
  const { project, onOpenActivity, onOpenMember } = context
  const input = query.trimStart().slice(1).trim()
  const lower = input.toLowerCase()
  return availableMembers(bots, previews).flatMap(bot => {
    const { name, title } = identity(bot)
    const key = name.toLowerCase()
    const exact = lower === key || (lower.startsWith(key) && /\s/.test(input[key.length]))
    if (!exact && !key.startsWith(lower)) return []
    const excerpt = exact ? input.slice(name.length).trim() : ''
    const repository = bot.templateId === 'architect' && excerpt.replace(/^导入\s*/, '')
    const importing = repository && /^https?:\/\//.test(repository)
    if (!importing && (!project || !onOpenMember)) return []
    return [{
      id: 'member:' + bot.id, icon: 'bot', label: '@' + title,
      hint: importing ? '预填 GitHub 技能导入地址' : project!.name + (excerpt ? ' · 预填草稿，确认后发送' : ' · 打开成员'),
      run() {
        if (importing && repository) {
          if (!openIslandRepository(repository, onOpenActivity)) toast('请输入完整的 GitHub 仓库地址')
          return
        }
        if (!project) return
        onOpenMember?.(bots.includes(bot) ? { view: 'chat', projectId: project.id, botId: bot.id }
          : { view: 'template', projectId: project.id, templateId: bot.templateId! }, excerpt || undefined)
      },
    }]
  })
}
