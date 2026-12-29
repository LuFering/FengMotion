import { useRef, useState, type ReactNode } from 'react'
import { useSendShortcut } from '@/features/chat/hooks/composer/useSendShortcut'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { toast } from '@/shared/lib/toast'
import { Textarea } from '@/shared/ui/textarea'
import { Button } from '@/shared/ui/button'
import { HintTooltip } from '@/shared/ui/tooltip'
import { BotModelButton } from './BotModelButton'
import { useAgents } from '../agents/context'
import { useBotStore } from '../model/botStore'
import { scoutDraftKey, taskKey, useBotDrafts, setDrafts, beginBotSend } from '../model/botDrafts'
import { canFollowUp } from '../model/botModel'
import { identity } from '../model/team'
import { sendToBot } from '../services/botRunner'
import { registryId } from '../services/memberProfiles'
import { trackRoleOf } from '../model/projectTasks'
import type { Bot, BotLaunch, BotsPageProps } from '../model/types'
import { useProjectTasks } from './useProjectTasks'
import { isActiveRun } from './botFormat'
import { CrewPresets } from './TrackPresets'
import { CrewCard } from './CrewCards'
import { EnvironmentDesk } from './EnvironmentDesk'
import { ProjectDialogue } from './ProjectDialogue'
import { useCrewAction } from './crewContext'
import '../styles/scout.css'
import '../styles/crew.css'
import '../styles/project-desk.css'

export function ProjectDesk({ domain, projectId, props, member, members, target, picker, resolveSender, assignment }: {
  domain: string; projectId: string; props: BotsPageProps; member: Bot; members: Bot[]; target?: BotLaunch
  picker: ReactNode; assignment: ReactNode; resolveSender: () => Bot
}) {
  const { active, registry, perform, specialists } = useAgents()
  const { runs, adoptions } = useBotStore()
  const crew = useProjectTasks(projectId)
  const [presets, showPresets] = useState(target?.view === 'presets')
  const { pending, run, error } = useCrewAction()
  const { drafts, sending, sendErrors } = useBotDrafts()
  const { compositionProps, onSendKeyDown, shortcut } = useSendShortcut()
  const field = useRef<HTMLTextAreaElement>(null)
  const scoutKey = scoutDraftKey(projectId)
  const key = taskKey(projectId, member.id)
  const draft = drafts[key]
  const text = draft?.text || Object.values(draft?.values ?? {}).filter(Boolean).join('\n')
  const rows = runs.filter(r => r.projectId === projectId && r.botId === member.id).sort((a, b) => a.startedAt.localeCompare(b.startedAt))
  const busy = pending || sending[key] || rows.some(isActiveRun)
  const project = props.projects.find(p => p.id === projectId)
  const requested = target?.view === 'crew' ? target : undefined
  const task = crew.items.find(t => t.projectId === projectId && t.taskId === requested?.taskId && t.botId === requested.registryId)
  const locate = () => props.onLocate({ projectId, sessionId: requested?.sessionId, trackId: requested?.trackId ?? task?.trackId })
  const actions = { ...crew, projectId, seek: (seconds: number) => props.onLocate({ projectId, sessionId: requested?.sessionId, seconds }),
    append: (text: string) => void run(() => registry.dispatch({ kind: 'draft', projectId, text })) }
  if (domain === 'environment') return <div className="agent-project">
    {assignment}
    <EnvironmentDesk member={member} project={projectId} crew={actions} text={drafts[scoutKey]?.text ?? ''}
      change={value => setDrafts(old => ({ ...old, [scoutKey]: { values: {}, text: value } }))}
      target={requested?.taskId} details={item => props.onOpenRun(projectId, item.sessionId)} />
    {error && <p role="alert">{error}</p>}
  </div>
  const name = identity(member).name
  const denied = specialists.studio.policy === 'deny'
  const followUp = canFollowUp(member, runs, projectId)
  const canSend = !busy && !active && !denied && !!text.trim()
  const edit = (value: string) => setDrafts(old => ({ ...old, [key]: { values: {}, text: value } }))
  const suggest = (idea: string) => {
    const next = text.trim() ? text + '\n' + idea : idea
    if (!text.includes(idea)) {
      if (field.current && next.length > field.current.maxLength) toast('草稿太长，无法再放入这条建议。')
      else edit(next)
    }
    field.current?.focus()
  }
  const send = async () => {
    if (!canSend) return
    const finish = beginBotSend(key, true)
    try {
      await perform({ domain: 'studio', actor: 'specialist', projectId, memberId: member.id, delegation: true, title: '委托' + name,
        target: '工作台 · 项目会话', detail: text }, async () => {
        const bot = resolveSender()
        const instruction = specialists.studio.instruction
        const submission = instruction ? text + '\n\n补充要求\n' + instruction : text
        await sendToBot({ bot, projectId, direct: true, text: submission, values: draft?.values,
          mode: followUp ? 'followup' : 'brief', onSessionCreated: props.onSessionCreated })
      })
      finish(null)
    } catch (e) { finish(e instanceof Error ? e.message : '未能发送。') }
  }
  return <div className="agent-project">
    {presets && <CrewPresets project={project?.name} crew={crew} close={() => showPresets(false)}
      members={members.filter(trackRoleOf).map(m => ({ value: registryId(m, members), label: identity(m).name }))} />}
    <ProjectDialogue key={key} member={member} projectId={projectId} rows={rows} adoptions={adoptions}
      targetId={target && 'runId' in target ? target.runId : undefined}
      disabled={busy || denied || !!active} onOpen={props.onOpenRun}
      suggest={denied || sending[key] ? undefined : suggest}>
      {task ? <CrewCard task={task} crew={actions} studio locate={locate} /> : requested?.taskId &&
        <p role="status">{crew.error || (crew.roster ? '未找到这条任务。' : '正在读取任务…')}</p>}
    </ProjectDialogue>
    {(error || sendErrors[key]) && <p role="alert">{error || sendErrors[key]}</p>}
    {assignment}
    <div className="agent-composer">
      <Textarea aria-label="项目任务" ref={field} rows={2} maxLength={16000} value={sending[key] ? '' : text} readOnly={!!sending[key]}
        placeholder={sending[key] ? active?.step ?? '正在发送…' : denied ? '轨道编排已禁用，仍可编辑草稿' : followUp ? '继续和' + name + '聊聊…' : '交给' + name + '的要求或原稿…'}
        onChange={e => edit(e.target.value)} {...compositionProps} onKeyDown={event => onSendKeyDown(event, send)} />
      <div className="agent-tools">
        {picker}
        <Button variant="ghost" size="sm" onClick={() => showPresets(true)}>
          <UiIcon icon={SemIcons.layers} size="sm" />轨道方案
        </Button>
        {requested?.trackId && <Button variant="ghost" size="sm" onClick={locate}>回到指定轨道</Button>}
        <span className="agent-spacer" />
        <BotModelButton member={member} disabled={!!busy} />
        <HintTooltip label="发送委托" kbd={shortcut} side="top">
          <Button className="agent-go" size="icon" aria-label="发送委托" disabled={!canSend} onClick={() => void send()}>
            <UiIcon icon={SemIcons.arrowUp} size="md" />
          </Button>
        </HintTooltip>
      </div>
    </div>
  </div>
}
