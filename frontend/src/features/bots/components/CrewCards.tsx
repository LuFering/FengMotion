import { useAgents } from '../agents/context'
import { DOMAINS } from '../agents/catalog'
import { harnessBlocked } from '../model/crewDelegation'
import { subtitleBindings, subtitleFollowup, subtitleOrder } from '../model/reviewHandoff'
import { CrewDisclosure } from './CrewDisclosure'
import { TaskReceipt } from './TaskReceipt'
import { useEffect, useState } from 'react'
import { MarkdownText } from '@/features/chat/components/MarkdownText'
import { toast } from '@/shared/lib/toast'
import { studioHttpApi } from '@/api'
import { projectPath } from '../services/projectTasks'
import { Button } from '@/shared/ui/button'
import { formatTenths } from '@/shared/lib/time'
import { canApplyTask, canCancelTask, projectTaskSource, projectTaskState, projectTaskTitle, roleFor, type CrewRole, type ProjectBotTask } from '../model/projectTasks'
import { useBotStore } from '../model/botStore'
import { primaryProfile } from '../services/memberProfiles'
import { MemberFace, MemberPortrait } from './BotParts'
import { useCrew, useCrewAction, type Crew } from './crewContext'
import '../styles/crew.css'

export function CrewFace({ role, botId }: { role: CrewRole | 'architect' | 'environment'; botId?: string }) {
  const { bots } = useBotStore()
  const bot = botId?.startsWith('member-') ? bots.find(b => 'member-' + b.id === botId) : primaryProfile(bots, role)
  if (bot) return <MemberFace bot={bot} size={24} />
  return <MemberPortrait portrait={role === 'environment' || role === 'architect' ? null : role} icon={role === 'environment' ? 'scan' : 'bot'} tone={0} size={24} />
}

function ExecutionMeta({ task }: { task: ProjectBotTask }) {
  const active = task.state === 'running' || task.state === 'queued' || task.state === 'cancelling'
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active || !task.startedAt) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [active, task.startedAt])
  const ms = active && task.startedAt ? Math.max(0, now - task.startedAt) : task.elapsedMs
  const info = [task.engine, task.model, ms != null && (active ? '已用 ' : '') + (ms / 1000).toFixed(1) + ' 秒',
    projectTaskSource(task)].filter(Boolean)
  return <small className="bt-exec-meta">{info.join(' · ')}</small>
}

export function CopyOutput({ text }: { text: string }) {
  return <Button type="button" variant="ghost" size="xs" onClick={() => void navigator.clipboard.writeText(text)
    .then(() => toast('已复制全文'), () => toast('复制失败，请选择文字复制'))}>复制全文</Button>
}

export function CrewCard({ task, crew, inline, studio, handoff, locate, details, locked }: {
  task: ProjectBotTask; crew: Crew; inline?: boolean; studio?: boolean; locked?: boolean; handoff?: (text: string) => void; locate?: () => void; details?: () => void
}) {
  const [images, setImages] = useState<{ frame: number; jpeg: string }[]>([])
  const status = projectTaskState(task)
  const { pending, run, error } = useCrewAction()
  const { specialists } = useAgents()
  const denied = specialists[task.botId === 'environment' ? 'environment' : 'studio'].policy === 'deny'
  const waiting = task.state === 'awaiting_info' && !task.answered && !task.targetFile && !task.targetFiles
  const disabled = pending || !!crew.error || denied || locked
  return <section className="bt-crew-card" aria-label={projectTaskTitle(task)}>
    {!inline && <div className="bt-crew-line">
      <CrewFace role={roleFor(task)} botId={task.botId} />
      {details ? <Button className="bt-delivery-info" variant="ghost" size="xs" onClick={details}>
        {task.botName || projectTaskTitle(task)} · {projectTaskSource(task)}
        <span>任务详情</span>
      </Button> : <strong>{task.botName ?? projectTaskTitle(task)}</strong>}
      <span className="bt-crew-state" role="status"><i className="fm-dot" data-s={status.s} />{status.label}</span>
    </div>}
    <p>{task.phase && status.s === 'running' ? task.phase : task.summary}</p>
    {task.partial && status.s === 'running' && <div className="bt-preview-text">{task.partial}</div>}
    {task.helper && <small>辅助技能 · {task.helper.name} · v{task.helper.revision}</small>}
    {task.helperAdvice && <CrewDisclosure label="查看技能建议"><p>{task.helperAdvice}</p>
      {crew.append && <Button size="xs" variant="outline" onClick={() => crew.append?.(task.helperAdvice!)}>放入草稿</Button>}
    </CrewDisclosure>}
    {task.track && <small>{task.track} {task.maxChars && ' · 每行 ' + task.maxChars + ' 字'}</small>}
    {task.copy && <Manuscript task={task} text={task.copy} studio={studio} />}
    {!!task.diff?.length && <CrewDisclosure initial={studio} label="对照断行">{task.diff.map((d, i) =>
      <div key={i} className="bt-crew-diff">
        <Button size="xs" variant="ghost" disabled={!crew.seek} onClick={() => crew.seek?.(d.time)}>{formatTenths(d.time)}</Button>
        <span>{d.before}</span><strong>{d.after}</strong>
      </div>)}</CrewDisclosure>}
    {!!task.changedFiles?.length && <CrewDisclosure label={task.changedFiles.length + ' 个文件'}>{task.changedFiles.map(f => <p key={f}>{f}</p>)}</CrewDisclosure>}
    {task.captionWarning && <small>{task.captionWarning}</small>}
    {images.length > 0 && <div className="bt-crew-images">{images.map(image =>
      <img key={image.frame} src={'data:image/jpeg;base64,' + image.jpeg} alt={'试渲第 ' + image.frame + ' 帧'} />)}</div>}
    {!!task.previewCount && !images.length && <Button size="xs" variant="outline" disabled={pending}
      onClick={() => void run(async () => setImages(await studioHttpApi().http.get(projectPath(task.projectId) + '/' + encodeURIComponent(task.taskId) + '/previews')))}>查看试渲画面</Button>}
    {!!task.frames?.length && <small>试渲帧 {task.frames.join('、')}</small>}
    <div className="bt-crew-actions">
      {task.pins?.map((pin, pinIndex) => {
        const order = subtitleOrder(task, pinIndex)
        const linked = order && pin.track && subtitleBindings(crew.roster, pin.track).length
        const next = order && subtitleFollowup(crew.items, task, pinIndex)
        const active = next && !['failed', 'cancelled', 'interrupted'].includes(next.state) ? next : undefined
        return <div key={pinIndex} className="bt-crew-actions">
        {crew.seek && <Button size="xs" variant="outline" onClick={() => crew.seek?.(pin.time)}>{formatTenths(pin.time)} · {pin.label}</Button>}
        {pin.track && <small>{pin.track}</small>}
        {active && (crew.openMember ? <Button size="xs" variant="outline" onClick={() => crew.openMember?.(active.botId, active.taskId)}>
          断行 · {projectTaskState(active).label}</Button> : <small>断行 · {projectTaskState(active).label}</small>)}
        {!!linked && !active && <small>请从已连接的轨道委托</small>}
        {order && !active && !linked && <Button size="xs" variant="outline" disabled={disabled}
          onClick={() => void run(() => crew.dispatch(order,
            undefined, '审片标记 · ' + formatTenths(pin.time) + ' · 整轨 ' + pin.track))}>派小字精排</Button>}
        {crew.append && <Button size="xs" variant="ghost" onClick={() => crew.append?.('请复核并修复 ' + formatTenths(pin.time) + ' 至 ' + formatTenths(pin.end) + ' 的' + pin.label + '问题，修复后再请白白复验。')}>写进导演草稿</Button>}
        </div>
      })}
      {waiting && task.choices?.map(choice => <Button key={choice} type="button" size="xs" variant="outline" disabled={disabled}
        onClick={() => void run(() => crew.dispatch({ botId: task.botId, previousTaskId: task.taskId, answer: choice }))}>
        {task.field === 'maxChars' ? '每行 ' + choice + ' 字' : choice}</Button>)}
      {canCancelTask(task) && <Button type="button" size="xs" variant="outline" disabled={pending || !!crew.error} onClick={() => void run(() => crew.change(task, 'cancel'))}>停止</Button>}
      {canApplyTask(task) && <Button type="button" size="xs" disabled={disabled} onClick={() => void run(() => crew.change(task, 'apply'))}>采用到工作稿</Button>}
      {denied && (waiting || canApplyTask(task)) && <small>已禁用专员，保留任务记录。</small>}
      {task.copy && <CopyOutput text={task.copy} />}
      {task.copy && crew.append && <Button size="xs" variant="outline" onClick={() => crew.append?.(task.copy!)}>{studio ? '放入工作台草稿' : '放入草稿'}</Button>}
      {handoff && status.s !== 'running' && status.s !== 'failed' && task.state !== 'cancelled' &&
        <Button variant="ghost" size="xs" onClick={() => handoff(task.copy || [task.summary, ...(task.diff ?? []).map(d => d.after)].join('\n'))}>交给下一位成员</Button>}
      {locate && <Button variant="ghost" size="xs" onClick={locate}>回到工作台</Button>}
      {crew.openMember && <Button variant="ghost" size="xs" onClick={() => crew.openMember?.(task.botId, task.taskId, false, task.trackId)}>在 Bot 页查看</Button>}
    </div>
    <TaskReceipt task={task} />
    <ExecutionMeta task={task} />
    {error && <p role="alert">{error}</p>}
  </section>
}

export function Manuscript({ text, task, studio }: { text: string; task: Pick<ProjectBotTask, 'projectId'>; studio?: boolean }) {
  const [open, setOpen] = useState(false)
  return <div className="bt-delivery-copy">
    {(open || studio) && <div className="bt-copy-body" data-folded={!open || undefined}>
      <MarkdownText projectId={task.projectId} text={open ? text : text.slice(0, 650)} />
    </div>}
    <Button size="xs" variant="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>
      {open ? '收起稿件' : '阅读全文'} · {text.length.toLocaleString()} 字
    </Button>
  </div>
}

export function RoundCrew({ messageId, sessionId }: { messageId: string; sessionId?: string }) {
  const crew = useCrew()
  return crew?.items.filter(t => t.sessionId === sessionId && t.userMessageId === messageId)
    .map(task => <CrewCard key={task.taskId} task={task} crew={crew} />) ?? null
}

export function CrewMention({ draft, change, mentionedBotId, onChoose, target }: {
  draft: string; change: (text: string) => void
  mentionedBotId?: string; onChoose: (id?: string) => void; target?: string
}) {
  const crew = useCrew()
  const { specialists, openBotSettings } = useAgents()
  const match = draft.match(/@([^@\s]{0,40})$/u)
  const members = [...crew?.roster?.members ?? [], ...crew?.roster?.environment ? [crew.roster.environment] : []]
  const selected = members.find(m => m.botId === mentionedBotId)
  const domain = (id: string) => id === 'environment' ? 'environment' : 'studio'
  const blocked = (id: string) => harnessBlocked(specialists[domain(id)], crew?.projectId)
  const choices = match && members.filter(m => m.name.startsWith(match[1]))
  if (!mentionedBotId && !choices?.length) return null
  return <div className="bt-crew-actions bt-mention" aria-label="选择委托成员">
    {mentionedBotId && <Button size="xs" type="button" variant="outline" aria-label="取消指定成员" onClick={() => onChoose()}>
      {selected && <CrewFace role={selected.role} botId={selected.botId} />}
      <span>@{selected?.name || '成员不可用'} · {selected?.role === 'environment' ? '授权环境' : target || '当前工作稿'}</span> ×
    </Button>}
    {mentionedBotId && <small>{blocked(mentionedBotId) || '通过 Harness 委托 · 仅当前项目'}</small>}
    {match && choices?.filter(m => !blocked(m.botId)).map(m => <Button size="xs" type="button" variant="ghost" key={m.botId} onClick={() => {
      onChoose(m.botId)
      change(draft.slice(0, match.index))
    }}><CrewFace role={m.role} botId={m.botId} />{m.name}</Button>)}
    {match && choices?.filter((m, i) => blocked(m.botId) && choices.findIndex(c => domain(c.botId) === domain(m.botId)) === i)
      .map(m => <div key={m.botId} className="bt-crew-actions">
        <small>{DOMAINS[domain(m.botId)].name} · {blocked(m.botId)}</small>
        {specialists[domain(m.botId)].policy !== 'deny' && !specialists[domain(m.botId)].projects.includes(crew?.projectId ?? '') && crew?.openMember
          ? <Button size="xs" type="button" variant="ghost" onClick={() => crew.openMember?.(m.botId)}>前往指派</Button>
          : <Button size="xs" type="button" variant="ghost"
              onClick={() => openBotSettings({ domain: domain(m.botId), memberId: m.botId })}>管理权限</Button>}
      </div>)}
  </div>
}
