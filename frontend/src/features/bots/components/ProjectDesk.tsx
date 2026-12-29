import { useState, type ReactNode } from 'react'
import { Textarea } from '@/shared/ui/textarea'
import { Button } from '@/shared/ui/button'
import { toast } from '@/shared/lib/toast'
import { useAgents } from '../agents/context'
import { useBotStore } from '../model/botStore'
import { taskKey, useBotDrafts, setDrafts, beginBotSend } from '../model/botDrafts'
import { canFollowUp } from '../model/botModel'
import { identity } from '../model/team'
import { adoptRun, cancelBotRun, sendToBot } from '../services/botRunner'
import { useCrewTracks } from '../services/crewTracks'
import { registryId } from '../services/memberProfiles'
import { trackRoleOf } from '../model/projectTasks'
import type { Bot, BotLaunch, BotsPageProps } from '../model/types'
import { useProjectTasks } from './useProjectTasks'
import { fmtStamp, isActiveRun, runStateView } from './botFormat'
import { CrewPresets } from './StudioTools'
import { CrewCard } from './CrewCards'
import { EnvironmentDesk } from './EnvironmentDesk'
import { useCrewAction } from './crewContext'
import '../styles/scout.css'
import '../styles/crew.css'

export function ProjectDesk({ domain, projectId, props, member, members, target, picker, engine, save }: {
  domain: string; projectId: string; props: BotsPageProps; member: Bot; members: Bot[]; target?: BotLaunch
  picker: ReactNode; engine: ReactNode; save: () => void
}) {
  const { registry, perform, specialists } = useAgents()
  const { runs, adoptions } = useBotStore()
  const crew = useProjectTasks(projectId)
  const tracks = useCrewTracks(projectId)
  const [presets, showPresets] = useState(target?.view === 'presets')
  const [question, change] = useState('')
  const [past, setPast] = useState<string>()
  const { pending, run, error } = useCrewAction()
  const { drafts, sending, sendErrors } = useBotDrafts()
  const key = taskKey(projectId, member.id)
  const draft = drafts[key]
  const text = draft?.text || Object.values(draft?.values ?? {}).filter(Boolean).join('\n')
  const rows = runs.filter(r => r.projectId === projectId && r.botId === member.id).sort((a, b) => b.startedAt.localeCompare(a.startedAt))
  const row = rows.find(r => r.id === (past ?? (target && 'runId' in target ? target.runId : undefined))) ?? rows[0]
  const busy = pending || sending[key] || rows.some(isActiveRun)
  const project = props.projects.find(p => p.id === projectId)
  const requested = target?.view === 'crew' ? target : undefined
  const task = crew.items.find(t => t.projectId === projectId && t.taskId === requested?.taskId && t.botId === requested.registryId)
  const locate = () => props.onLocate({ projectId, sessionId: requested?.sessionId, trackId: requested?.trackId ?? task?.trackId })
  const actions = { ...crew, projectId, seek: (seconds: number) => props.onLocate({ projectId, sessionId: requested?.sessionId, seconds }),
    append: (text: string) => void run(() => registry.dispatch({ kind: 'draft', projectId, text })) }
  if (domain === 'environment') return <EnvironmentDesk project={projectId} crew={actions} text={question} change={change}
    target={requested?.taskId} details={item => props.onOpenRun(projectId, item.sessionId)} />
  const send = async () => {
    const finish = beginBotSend(key, true)
    try {
      await perform({ domain: 'studio', actor: 'specialist', projectId, title: '委托' + identity(member).name,
        target: '工作台 · 项目会话', detail: text }, async () => {
        save()
        const instruction = specialists.studio.instruction
        const submission = instruction ? text + '\n\n补充要求\n' + instruction : text
        await sendToBot({ bot: member, projectId, direct: true, text: submission, values: draft?.values,
          mode: canFollowUp(member, runs, projectId) ? 'followup' : 'brief', onSessionCreated: props.onSessionCreated })
      })
      finish(null)
      setPast(undefined)
    } catch (e) { finish(e instanceof Error ? e.message : '未能发送。') }
  }
  return <div className="agent-project">
    {presets && <CrewPresets project={project?.name} crew={crew} tracks={tracks} close={() => showPresets(false)}
      members={members.filter(trackRoleOf).map(m => ({ value: registryId(m, members), label: identity(m).name }))} />}
    {task ? <CrewCard task={task} crew={actions} studio locate={locate} /> : requested?.taskId &&
      <p>{crew.error || (crew.roster ? '未找到这条任务。' : '正在读取任务…')}</p>}
    <div>{picker}{engine}
      {requested?.trackId && <Button variant="outline" size="sm" onClick={locate}>回到指定轨道</Button>}
      <Button variant="ghost" size="sm" onClick={() => showPresets(true)}>轨道方案</Button>
    </div>
    <div className="agent-request-box">
      <Textarea aria-label="项目任务" rows={2} maxLength={16000} placeholder={'交给' + identity(member).name + '的要求或原稿…'}
        value={text} onChange={e => setDrafts(old => ({ ...old, [key]: { values: {}, text: e.target.value } }))} />
      <Button disabled={busy || !text.trim() || specialists.studio.policy === 'deny'} size="sm" onClick={() => void send()}>发送委托</Button>
    </div>
    {(error || sendErrors[key]) && <p role="alert">{error || sendErrors[key]}</p>}
    {row && <section className="agent-manuscript">
      <div><strong>{runStateView(row.state).label}</strong><small>{fmtStamp(row.startedAt)}</small>
        {rows.length > 1 && <>
          <Button size="xs" variant="ghost" disabled={row === rows.at(-1)} onClick={() => setPast(rows[rows.indexOf(row) + 1]?.id)}>上一条</Button>
          <Button size="xs" variant="ghost" disabled={row === rows[0]} onClick={() => setPast(rows[rows.indexOf(row) - 1]?.id)}>下一条</Button>
        </>}
        <Button size="xs" variant="outline" onClick={() => props.onOpenRun(projectId, row.sessionId)}>打开会话</Button>
        {isActiveRun(row) && <Button size="xs" variant="outline" onClick={() => void run(() => cancelBotRun(row))}>停止</Button>}
        {row.reply && row.state === 'completed' && !adoptions.some(a => a.runId === row.id) &&
          <Button size="xs" variant="outline" disabled={busy} onClick={() => void run(async () => {
            await perform({ domain: 'studio', actor: 'specialist', projectId, title: '采用稿件', target: '项目方案', ceiling: 'ask',
              detail: '把这一版追加到项目方案。' }, () => adoptRun({ bot: member, run: row }))
            toast('已追加到项目方案')
          })}>采用到项目</Button>}
      </div>
      <p>{row.userText}</p><p>{row.reply || row.error || row.phase}</p>
    </section>}
  </div>
}
