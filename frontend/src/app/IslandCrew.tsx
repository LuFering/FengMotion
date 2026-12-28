import type { Activity } from './islandActivity'
import { watchProjectTasks, type TaskSnapshot } from '@/features/bots/services/projectTaskStream'
import { registryId } from '@/features/bots/services/memberProfiles'
import { featuredTask, projectTaskActive, projectTaskState } from '@/features/bots/model/projectTasks'
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { Button } from '@/shared/ui/button'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { HintTooltip } from '@/shared/ui/tooltip'
import { MemberFace, MemberPortrait } from '@/features/bots/components/BotParts'
import { useBotStore } from '@/features/bots/model/botStore'
import { taskKey, useBotDrafts } from '@/features/bots/model/botDrafts'
import { availableMembers, memberBusy, type MemberTarget, newPreviews } from '@/features/bots/model/members'
import { identity } from '@/features/bots/model/team'
import { projectBotTasks } from '@/features/bots/model/workbench'
import type { ProjectSummary } from '@/features/project/model/projects'
import { toast } from '@/shared/lib/toast'

export function CrewButton({ project, onOpen, activities = [] }: { project: ProjectSummary; onOpen: () => void; activities?: Activity[] }) {
  const [previews] = useState(newPreviews)
  const { bots } = useBotStore()
  const active = activities.filter(a => a.projectId === project.id && a.registryId && a.face
    && (a.status === 'running' || a.status === 'waiting'))
  const people = active.filter((a, i) => active.findIndex(b => b.registryId === a.registryId) === i).slice(0, 2)
  return <HintTooltip label={'找成员 · ' + project.name} meta="长按横滑点名，或拖住文稿移到头像" side="bottom">
    <Button variant="ghost" className="fm-island-team" aria-label={'选择项目成员 ' + project.name} onClick={onOpen}>
      {people.length ? people.map(item => <MemberPortrait key={item.id} {...item.face!} size={24} />)
        : availableMembers(bots, previews).slice(0, 2).map(bot => <MemberFace key={bot.id} bot={bot} size={24} />)}
    </Button>
  </HintTooltip>
}

const labels = {
  pending: '待确认', submitting: '发送中', running: '处理中', completed: '已答复', adopted: '已采用',
  failed: '需处理', awaiting_info: '等你补充', unknown: '待核实', cancelled: '已停止',
}

/** 成员只在主动点名时显示本项目的状态。历史任务不变成新的顶栏提醒。 */
export function IslandCrew({ project, excerpt, dragging, dragMember, onOverflow, onSelect }: {
  project: ProjectSummary
  excerpt?: string
  dragging: boolean
  dragMember?: string
  onOverflow: (overflow: boolean) => void
  onSelect: (member: MemberTarget) => void
}) {
  const [previews] = useState(newPreviews)
  const { bots, runs, adoptions } = useBotStore()
  const { drafts, sending, sendErrors } = useBotDrafts()
  const members = availableMembers(bots, previews)
  const { id: projectId } = project
  const [snapshot, setSnapshot] = useState<TaskSnapshot>()
  useEffect(() => watchProjectTasks(projectId, setSnapshot), [projectId])
  const serverTask = (id: string) => {
    const bot = members.find(m => m.id === id)
    if (!bot || snapshot?.projectId !== projectId) return
    const key = registryId(bot, bots)
    return featuredTask(snapshot.items.filter(t => t.botId === key && !snapshot.roster?.detached?.includes(t.taskId)))
  }
  const tasks = projectBotTasks(projectId, bots, runs, adoptions, id => {
    const key = taskKey(projectId, id)
    return { assigning: drafts[key]?.assigning, sending: sending[key], error: sendErrors[key] }
  })
  const [hovered, setHovered] = useState<string>()
  const index = Math.max(0, members.findIndex(bot => bot.id === (dragMember ?? hovered)))
  const selected = members[index]
  const rail = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const row = rail.current!
    const measure = () => {
      const face = row.querySelector<HTMLButtonElement>('[aria-pressed=true]')
      if (!face || !row.clientWidth) return
      // offsetLeft 以轨道自身为准。按完整头像对齐，鼠标移过已显示的成员时保持原位。
      const x = face.offsetLeft
      if (x < row.scrollLeft) row.scrollLeft = x
      else if (x + face.offsetWidth > row.scrollLeft + row.clientWidth) row.scrollLeft = x + face.offsetWidth - row.clientWidth
      onOverflow(row.scrollWidth > row.clientWidth)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(row)
    return () => observer.disconnect()
  }, [index, members.length, onOverflow])
  const status = (id: string) => {
    const remote = serverTask(id)
    if (remote) return projectTaskState(remote).label
    const task = tasks.find(t => t.bot.id === id && !t.history)
    return task ? labels[task.state] : undefined
  }
  const delivery = !!excerpt || dragging
  const busy = (id: string) => {
    const remote = serverTask(id)
    return delivery && (!!remote && projectTaskActive(remote) || memberBusy(projectId, id, runs, sending))
  }
  const detail = identity(selected)
  const hint = busy(selected.id) ? '忙碌中' : dragging ? dragMember ? '松手预填' : '移到头像'
    : excerpt ? '预填草稿' : status(selected.id)
  return <div className="fm-island-crew" data-delivery={delivery} role="group" aria-label={'项目成员 ' + project.name}>
    <span className="fm-crew-project">{project.name}</span>
    {delivery && <span className="fm-crew-count">{dragging ? '拖入' : excerpt}</span>}
    <div className="fm-crew-rail" ref={rail} data-aiming={dragging && !dragMember} style={{ '--crew-index': index } as CSSProperties}>
      {members.map(bot => {
        const saved = bots.includes(bot)
        const info = identity(bot)
        const unavailable = busy(bot.id)
        const task = unavailable ? '忙碌中，请换一位' : status(bot.id)
        return <Button key={bot.id} variant="ghost" data-member={bot.id} aria-pressed={selected.id === bot.id}
          aria-disabled={unavailable} data-recipient={bot.id === dragMember}
          aria-label={[delivery ? '预填草稿' : '打开', info.title, task, project.name].filter(Boolean).join('，')}
          onPointerMove={e => { if (e.pointerType === 'mouse') setHovered(bot.id) }} onFocus={() => setHovered(bot.id)}
          onClick={() => {
            if (unavailable) { toast('成员正在处理上一条消息，请换一位'); return }
            onSelect(saved ? { view: 'chat', projectId, botId: bot.id } : { view: 'template', projectId, templateId: bot.templateId! })
          }}>
          <MemberFace bot={bot} size={24} />
          {unavailable && <UiIcon icon={SemIcons.clock} size="xs" className="fm-crew-busy" />}
        </Button>
      })}
    </div>
    <span className="fm-crew-caption" aria-live="polite" aria-atomic="true">
      <strong>{detail.name}</strong><span>{hint || detail.title.slice(detail.name.length + 3) || selected.deliverable}</span>
    </span>
  </div>
}
