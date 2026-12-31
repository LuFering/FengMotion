import { useRef, useState, type ReactNode } from 'react'
import { useSendShortcut } from '@/features/chat/hooks/composer/useSendShortcut'
import { useCreationTurns } from '@/features/chat/hooks/thread/useCreationTurns'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { toast } from '@/shared/lib/toast'
import { Textarea } from '@/shared/ui/textarea'
import { Button } from '@/shared/ui/button'
import { HintTooltip } from '@/shared/ui/tooltip'
import { BotModelButton } from './BotModelButton'
import { useAgents } from '../agents/context'
import { useBotStore } from '../model/botStore'
import { taskKey, useBotDrafts, setDrafts, beginBotSend } from '../model/botDrafts'
import { canFollowUp, scriptShots } from '../model/botModel'
import { identity } from '../model/team'
import { cancelBotRun, sendToBot, useStoppingRunIds } from '../services/botRunner'
import { registryId } from '../services/memberProfiles'
import { trackRoleOf } from '../model/projectTasks'
import type { Bot, BotLaunch, BotRun, BotsPageProps } from '../model/types'
import { useProjectTasks } from './useProjectTasks'
import { isActiveRun, plainFirstLine, requirementText } from './botFormat'
import { CrewPresets } from './TrackPresets'
import { dialogueEntries, prepareMessage } from '../model/dialogue'
import { EnvironmentDesk } from './EnvironmentDesk'
import { ProjectDialogue } from './ProjectDialogue'
import { useCrewAction } from './crewContext'
import '../styles/scout.css'
import '../styles/crew.css'
import '../styles/project-desk.css'

export function ProjectDesk({ domain, projectId, props, member, members, target, picker, resolveSender, assignment, policy }: {
  domain: string; projectId: string; props: BotsPageProps; member: Bot; members: Bot[]; target?: BotLaunch
  picker: ReactNode; assignment: ReactNode; policy: ReactNode; resolveSender: () => Bot
}) {
  const { active, registry, perform, specialists } = useAgents()
  const { runs, adoptions } = useBotStore()
  const crew = useProjectTasks(projectId)
  const [presets, showPresets] = useState(target?.view === 'presets')
  const { pending, run, error } = useCrewAction()
  const { drafts, sending, sendErrors } = useBotDrafts()
  const { compositionProps, onSendKeyDown, shortcut } = useSendShortcut()
  const field = useRef<HTMLTextAreaElement>(null)
  const key = taskKey(projectId, member.id)
  const draft = drafts[key]
  const text = draft?.text || Object.values(draft?.values ?? {}).filter(Boolean).join('\n')
  const owner = registryId(member, members)
  const entries = dialogueEntries(projectId, member.id, owner, runs, crew.items)
  const { message, quote, error: quoteError } = prepareMessage(text, entries, draft?.quoteId)
  // 输入框只控制当前搭档在本项目发出的对话，工程轨道委托各自独立。
  const running = runs.find(row => row.projectId === projectId && row.botId === member.id && isActiveRun(row))
  const busy = pending || sending[key] || !!running
  const project = props.projects.find(p => p.id === projectId)
  const requested = target?.view === 'crew' && target.registryId === owner && target.projectId === projectId ? target : undefined
  const task = crew.items.find(t => t.projectId === projectId && t.taskId === requested?.taskId && t.botId === requested.registryId)
  const locate = () => props.onLocate({ projectId, sessionId: requested?.sessionId, trackId: requested?.trackId ?? task?.trackId })
  const actions = { ...crew, projectId, seek: (seconds: number) => props.onLocate({ projectId, sessionId: requested?.sessionId, seconds }),
    append: (text: string) => void run(() => registry.shortcut({ kind: 'draft', projectId, text })) }
  if (domain === 'environment') return <div className="agent-project">
    {assignment}
    <EnvironmentDesk member={member} project={projectId} crew={actions}
      target={requested?.taskId} details={item => props.onOpenRun(projectId, item.sessionId)} />
    {error && <p role="alert">{error}</p>}
  </div>
  const targetKey = target && 'runId' in target ? 'run:' + target.runId : requested?.taskId ? 'task:' + requested.taskId : undefined
  const name = identity(member).name
  const denied = specialists.studio.policy === 'deny'
  const followUp = canFollowUp(member, runs, projectId)
  const canSend = !quoteError && !busy && !active && !denied && !!text.trim()
  const edit = (value: string) => setDrafts(old => ({ ...old, [key]: { values: {}, text: value, quoteId: old[key]?.quoteId } }))
  const reference = (quoteId?: string) => {
    setDrafts(old => ({ ...old, [key]: { ...old[key], values: old[key]?.values ?? {}, text, quoteId } }))
    field.current?.focus()
  }
  const suggest = (idea: string) => {
    const next = text.trim() ? text + '\n' + idea : idea
    if (!text.includes(idea)) {
      if (field.current && next.length > field.current.maxLength) toast('草稿太长，无法再放入这条建议。')
      else edit(next)
    }
    field.current?.focus()
  }
  const send = async (answer?: string) => {
    // 提问卡和样帧直接回答当前会话。保留输入框草稿与引用，仍经同一条审批路径。
    if (answer === undefined ? !canSend : !followUp || !answer.trim() || busy || active || denied) return
    const payload = answer ?? message
    const finish = beginBotSend(key, answer === undefined)
    try {
      await perform({ domain: 'studio', actor: 'specialist', projectId, memberId: member.id, delegation: true, title: '委托' + name,
        target: '工作台 · 项目会话', detail: requirementText(payload) }, async () => {
        const bot = resolveSender()
        const instruction = specialists.studio.instruction
        const submission = instruction ? payload + '\n\n补充要求\n' + instruction : payload
        await sendToBot({ bot, projectId, direct: true, text: submission, values: draft?.values,
          mode: followUp ? 'followup' : 'brief', onSessionCreated: props.onSessionCreated })
      })
      finish(null)
    } catch (e) { finish(e instanceof Error ? e.message : '未能发送。') }
  }
  return <div className="agent-project">
    {presets && <CrewPresets project={project?.name} crew={crew} close={() => showPresets(false)}
      members={members.filter(trackRoleOf).map(m => ({ value: registryId(m, members), label: identity(m).name }))} />}
    <ProjectDialogue key={key + (targetKey ?? '')} member={member} registry={owner} projectId={projectId} entries={entries} crew={actions} adoptions={adoptions}
      targetKey={targetKey} send={followUp && !denied ? answer => void send(answer) : undefined}
      disabled={busy || denied || !!active} onOpen={props.onOpenRun} onLocate={props.onLocate}
      quote={denied || sending[key] ? undefined : reference} suggest={denied || sending[key] ? undefined : suggest} />
    {(error || quoteError || sendErrors[key]) && <p role="alert">{error || quoteError || sendErrors[key]}</p>}
    {assignment}
    <div className="agent-composer">
      {draft?.quoteId && !sending[key] && <Quote key={draft.quoteId} text={quote} remove={() => reference()} />}
      <Textarea aria-label="项目任务" ref={field} rows={2} maxLength={16000} value={sending[key] ? '' : text} readOnly={!!sending[key]}
        placeholder={sending[key] ? active?.step ?? '正在发送…' : denied ? '轨道编排已禁用，仍可编辑草稿' : quote ? '想怎样修改这一版？' : followUp ? '继续和' + name + '聊聊…' : '交给' + name + '的要求或原稿…'}
        onChange={e => edit(e.target.value)} {...compositionProps} onKeyDown={event => onSendKeyDown(event, send)} />
      <div className="agent-tools">
        {picker}
        <Button variant="ghost" size="sm" onClick={() => showPresets(true)}>
          <UiIcon icon={SemIcons.layers} size="sm" />轨道方案
        </Button>
        {policy}
        {requested?.trackId && <Button variant="ghost" size="sm" onClick={locate}>回到指定轨道</Button>}
        <span className="agent-spacer" />
        <BotModelButton member={member} disabled={!!busy} />
        {running ? <StopRun key={running.id} row={running} /> : <HintTooltip label="发送委托" kbd={shortcut} side="top">
          <Button className="agent-go" size="icon" aria-label="发送委托" disabled={!canSend} onClick={() => void send()}>
            <UiIcon icon={SemIcons.arrowUp} size="md" />
          </Button>
        </HintTooltip>}
      </div>
    </div>
  </div>
}

function StopRun({ row }: { row: BotRun }) {
  const stopping = useStoppingRunIds().has(row.id)
  const turn = useCreationTurns(row.projectId, row.sessionId).turnOf(row.userMessageId)
  const queued = turn?.requestId === row.id && turn.queued
  const label = stopping ? '正在停止' : queued ? '取消排队' : '停止'
  return <HintTooltip label={label} side="top">
    <Button className="agent-go" size="icon" aria-label={label} disabled={stopping}
      onClick={() => void cancelBotRun(row).catch(error => toast(error instanceof Error ? error.message : '没能停止这次运行'))}>
      <UiIcon icon={stopping ? SemIcons.loading : SemIcons.stop} size="md" />
    </Button>
  </HintTooltip>
}

function Quote({ text, remove }: { text?: string; remove: () => void }) {
  const [open, show] = useState(false)
  const shots = text && scriptShots(text)
  const label = shots ? '分镜脚本 · ' + shots.length + ' 镜' : plainFirstLine(text) || '引用稿件'
  return <div className="agent-quote">
    <Button variant="ghost" size="sm" disabled={!text} aria-expanded={open} onClick={() => show(!open)}>
      <UiIcon icon={SemIcons.fileText} size="sm" />
      <span>{text ? label : '稿件不可用'}</span>
      <UiIcon icon={open ? SemIcons.chevronUp : SemIcons.chevronDown} size="xs" />
    </Button>
    <HintTooltip label="移除引用"><Button size="icon-xs" variant="ghost" aria-label="移除引用" onClick={remove}>
      <UiIcon icon={SemIcons.close} size="xs" />
    </Button></HintTooltip>
    {open && <p>{text}</p>}
  </div>
}
