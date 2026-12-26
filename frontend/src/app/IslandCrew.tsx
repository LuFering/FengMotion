import { useLayoutEffect, useRef, useState } from 'react'
import { Button } from '@/shared/ui/button'
import { HintTooltip } from '@/shared/ui/tooltip'
import { MemberFace } from '@/features/bots/components/BotParts'
import { useBotStore } from '@/features/bots/model/botStore'
import { taskKey, useBotDrafts } from '@/features/bots/model/botDrafts'
import { availableMembers, type MemberTarget, newPreviews } from '@/features/bots/model/members'
import { identity } from '@/features/bots/model/team'
import { taskStateOf } from '@/features/bots/model/botModel'
import { projectBotTasks } from '@/features/bots/model/workbench'
import type { ProjectSummary } from '@/features/project/model/projects'

export function CrewButton({ project, onOpen }: { project: ProjectSummary; onOpen: () => void }) {
  const [previews] = useState(newPreviews)
  const { bots } = useBotStore()
  return <HintTooltip label={'找成员 · ' + project.name} meta="长按机器人横滑点名，也能拖入文稿" side="bottom">
    <Button variant="ghost" className="fm-island-team" aria-label={'选择项目成员 ' + project.name} onClick={onOpen}>
      {availableMembers(bots, previews).slice(0, 2).map(bot => <MemberFace key={bot.id} bot={bot} size={24} />)}
    </Button>
  </HintTooltip>
}

const labels = {
  pending: '待确认', submitting: '发送中', running: '处理中', completed: '已答复', adopted: '已采用',
  failed: '需处理', awaiting_info: '等你补充', unknown: '待核实', cancelled: '已停止',
}

/** 成员只在主动点名时显示本项目的状态。历史任务不变成新的顶栏提醒。 */
export function IslandCrew({ project, excerpt, onSelect }: {
  project: ProjectSummary; excerpt?: string; onSelect: (member: MemberTarget) => void
}) {
  const [previews] = useState(newPreviews)
  const { bots, runs, adoptions } = useBotStore()
  const { drafts, sending, sendErrors } = useBotDrafts()
  const members = availableMembers(bots, previews)
  const { id: projectId } = project
  const tasks = projectBotTasks(projectId, bots, runs, adoptions, id => {
    const key = taskKey(projectId, id)
    return { assigning: drafts[key]?.assigning, sending: sending[key], error: sendErrors[key] }
  })
  const [hovered, setHovered] = useState<string>()
  const signature = members.map(bot => bot.id + ':' + (sending[taskKey(projectId, bot.id)] ? 'running' : taskStateOf(bot, projectId, runs, adoptions)) + ':' + (drafts[taskKey(projectId, bot.id)]?.assigning ? 'pending' : '')).join('|')
  const selectedId = members.some(bot => bot.id === hovered) ? hovered : members[0].id
  const selected = members.find(b => b.id === selectedId)!
  const rail = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const row = rail.current!
    const face = row.querySelector<HTMLButtonElement>('[aria-pressed=true]')
    if (!face) return
    const x = face.offsetLeft - row.scrollLeft
    if (x < 0) row.scrollLeft += x
    else if (x + face.offsetWidth > row.clientWidth) row.scrollLeft += x + face.offsetWidth - row.clientWidth
  }, [selected.id, signature])
  const status = (id: string) => {
    const task = tasks.find(t => t.bot.id === id && !t.history)
    return task ? labels[task.state] : undefined
  }
  const detail = identity(selected)
  const hint = excerpt ? '预填草稿' : status(selected.id)
  return <div className="fm-island-crew" data-delivery={!!excerpt} role="group" aria-label={'项目成员 ' + project.name}>
    <span className="fm-crew-project">{project.name}</span>
    {excerpt && <span className="fm-crew-count">{excerpt}</span>}
    <div className="fm-crew-rail" ref={rail}>
      {members.map(bot => {
        const saved = bots.includes(bot)
        const info = identity(bot)
        const task = status(bot.id)
        return <Button key={bot.id} variant="ghost" data-member={bot.id} aria-pressed={selected.id === bot.id}
          aria-label={[excerpt ? '预填草稿' : '打开', info.title, task, project.name].filter(Boolean).join('，')}
          onPointerMove={e => { if (e.pointerType === 'mouse') setHovered(bot.id) }} onFocus={() => setHovered(bot.id)}
          onClick={() => onSelect(saved ? { view: 'chat', projectId, botId: bot.id } : { view: 'template', projectId, templateId: bot.templateId! })}>
          <MemberFace bot={bot} size={24} />
        </Button>
      })}
    </div>
    <span className="fm-crew-caption" aria-live="polite" aria-atomic="true" key={selected.id}>
      <strong>{detail.name}</strong><span>{hint || detail.title.slice(detail.name.length + 3) || selected.deliverable}</span>
    </span>
  </div>
}
