import { Switch } from '@/shared/ui/switch'
import { useCrewAction, useCrew } from './crewContext'
import { CrewCard, CrewFace } from './CrewCards'
import { TrackCrew } from './TrackCrew'
import { projectTaskActive, projectTaskState, roleFor } from '../model/projectTasks'
import { useEffect, useMemo, useRef, useState } from 'react'
import { EmptyState } from '@/shared/components/fm/EmptyState'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/popover'
import { SegmentedControl } from '@/shared/ui/segmented-control'
import { HintTooltip, Tooltip, TooltipContent, TooltipTrigger } from '@/shared/ui/tooltip'
import { taskKey, useBotDrafts } from '../model/botDrafts'
import { useBotStore } from '../model/botStore'
import { identity } from '../model/team'
import type { BotAdoption, BotLaunch } from '../model/types'
import { adoptedReference, projectBotTasks } from '../model/workbench'
import { rereadBotRun, resumeBotRuns, useStoppingRunIds } from '../services/botRunner'
import { fmtStamp, isActiveRun, plainFirstLine, runStateView, TASK_STATE_VIEW } from './botFormat'
import { MemberFace } from './BotParts'
import '../styles/project-bot-menu.css'

type Task = ReturnType<typeof projectBotTasks>[number]
type Reference = NonNullable<ReturnType<typeof adoptedReference>>

function taskStatus(task: Task, stopping: boolean) {
  if (stopping) return { s: 'running', label: '正在停止' }
  if (task.state === 'adopted') return TASK_STATE_VIEW.adopted
  if (task.state === 'pending') return { s: 'waiting', label: '待确认' }
  if (task.state === 'completed' && task.run?.reply?.trim()) return TASK_STATE_VIEW.review
  if (task.state === 'awaiting_info') return { s: 'waiting', label: '待补充' }
  return runStateView(task.state)
}

function TaskRow({ task, stopping, open, projectId }: {
  task: Task; stopping: boolean; projectId: string; open: (target: BotLaunch) => void
}) {
  const { bot, run, history, source } = task
  const name = identity(bot).name
  const status = taskStatus(task, stopping)
  const detail = run?.shot ? '镜头 ' + run.shot.number + ' · ' + run.shot.scene
    : plainFirstLine(run?.userText) || plainFirstLine(task.draft?.text) || run?.error || identity(bot).specialty
  const target: BotLaunch = history && run ? { projectId, botId: bot.id, view: 'history', runId: run.id }
    : { projectId, botId: bot.id, view: 'chat' }
  return (
    <div className="bt-project-task">
      <Button type="button" variant="ghost" className="bt-project-row" onClick={() => open(target)}
        aria-label={name + ' · ' + status.label + (history ? '，查看任务记录' : '，打开 Bot 对话')}>
        <MemberFace bot={bot} size={40} />
        <span className="bt-project-copy">
          <span><b>{name}</b>{bot.deliverable && <span>{bot.deliverable}</span>}</span>
          <small>{history ? '历史任务 · ' : ''}{detail}</small>
        </span>
        <span className="bt-project-status"><i className="fm-dot" data-s={status.s} aria-hidden="true" />{status.label}</span>
        <UiIcon icon={SemIcons.chevronRight} size="xs" />
      </Button>
      {run && !history && (source || isActiveRun(run)) && (
        <div className="bt-project-links">
          {source && <Button type="button" variant="ghost" size="xs" onClick={() => open({ projectId, botId: bot.id, view: 'pair', runId: run.id })}>
            <UiIcon icon={SemIcons.panelRight} size="xs" /><span>与{source.name}并肩查看</span>
          </Button>}
          {isActiveRun(run) && <Button type="button" variant="ghost" size="xs" onClick={() => open({ projectId, botId: bot.id, view: 'flow', runId: run.id })}>
            <UiIcon icon={SemIcons.listView} size="xs" />查看执行流
          </Button>}
        </div>
      )}
      {run?.state === 'unknown' && (
        <div className="bt-project-links">
          <Button type="button" variant="ghost" size="xs" onClick={() => rereadBotRun(run)}>
            <UiIcon icon={SemIcons.refresh} size="xs" />重新读取状态
          </Button>
        </div>
      )}
    </div>
  )
}

function AdoptedRow({ item, source, onPreview }: { item: BotAdoption; source?: Reference; onPreview: () => void }) {
  const title = plainFirstLine(item.heading) || '已采用稿件'
  const body = <>
    {source ? <MemberFace bot={source.bot} size={40} /> : <UiIcon icon={SemIcons.fileText} size="md" />}
    <span className="bt-project-copy">
      <b>{title}</b>
      <small>{fmtStamp(item.adoptedAt)}{!source && ' · 本机原文已不可用'}</small>
    </span>
    {source && <UiIcon icon={SemIcons.chevronRight} size="xs" />}
  </>
  return source ? <Button variant="ghost" type="button" className="bt-project-row" onClick={onPreview}>{body}</Button>
    : <div className="bt-project-row" aria-disabled="true">{body}</div>
}

/** 服务端活跃任务优先，保留本项目的本机记录。跳回 Bot 或引用到草稿均不触发创作作业。 */
export function ProjectBotMenu({ projectId, projectName, onOpen, onReference }: {
  projectId: string
  projectName: string
  onOpen: (target: BotLaunch) => void
  onReference: (text: string, recordId?: string, mode?: 'full' | 'voice') => void
}) {
  const { bots, runs, adoptions, saveError } = useBotStore()
  const { drafts, sending, sendErrors } = useBotDrafts()
  const stopping = useStoppingRunIds()
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<'tasks' | 'adopted'>('tasks')
  const [preview, setPreview] = useState<string>()
  const [voice, setVoice] = useState(false)
  const skipRestore = useRef(false)
  useEffect(() => { resumeBotRuns(runs.filter((r) => r.projectId === projectId)) }, [runs, projectId])
  const tasks = useMemo(() => projectBotTasks(projectId, bots, runs, adoptions, (id) => {
    const key = taskKey(projectId, id)
    return { assigning: drafts[key]?.assigning, sending: sending[key], error: sendErrors[key], text: drafts[key]?.text }
  }), [projectId, bots, runs, adoptions, drafts, sending, sendErrors])
  const adopted = useMemo(() => adoptions.filter((a) => a.projectId === projectId)
    .sort((a, b) => Date.parse(b.adoptedAt) - Date.parse(a.adoptedAt)), [projectId, adoptions])
  const chosen = adopted.find((a) => a.id === preview)
  const source = chosen && adoptedReference(projectId, chosen, bots, runs, adoptions)
  const crew = useCrew()
  const { run, pending: dispatching, error: dispatchError } = useCrewAction()
  const server = crew?.items ?? []
  const faces = [...new Map([...server.filter(projectTaskActive), ...server.filter(t => projectTaskState(t).s === 'waiting')]
    .map(task => [task.botId, task])).values()]
  const running = server.filter(projectTaskActive).length + tasks.filter((task) => task.state === 'running' || task.state === 'submitting').length
  const pending = server.filter(task => projectTaskState(task).s === 'waiting').length + tasks.filter((task) => ['pending', 'failed', 'unknown', 'awaiting_info', 'completed'].includes(task.state)).length
  const summary = running ? running + ' 项进行中' : pending ? pending + ' 项待看' : 'Bot 任务'
  const launch = (target: BotLaunch) => {
    setOpen(false)
    onOpen(target)
  }
  const reference = (item: Reference) => {
    const excerpt = voice && item.voice
    skipRestore.current = true
    setOpen(false)
    onReference(
      '【已采用 · ' + item.title + (excerpt ? ' · 仅口播' : '') + '】\n' + (excerpt || item.text),
      chosen?.id,
      excerpt ? 'voice' : 'full',
    )
  }
  return (
    <Popover open={open} onOpenChange={(next) => {
      if (next) { setTab('tasks'); setPreview(undefined); skipRestore.current = false }
      setOpen(next)
    }}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button type="button" size="sm" variant="ghost" className="bt-project-trigger"
              aria-label={'本项目的 Bot 任务' + (running || pending ? '，' + summary : '')}>
              {faces.length ? <span className="bt-project-faces">{faces.slice(0, 3).map(task =>
                <CrewFace key={task.botId} role={roleFor(task)} botId={task.botId} />)}</span>
                : tasks.length ? <span className="bt-project-faces">{tasks.slice(0, 3).map((t) => <MemberFace key={t.bot.id} bot={t.bot} size={24} />)}</span>
                : <UiIcon icon={SemIcons.bot} size="md" />}
              <span>{summary}</span>
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        {!open && <TooltipContent side="bottom" sideOffset={6}>查看本项目的 Bot 任务与已采用稿件</TooltipContent>}
      </Tooltip>
      <PopoverContent align="end" sideOffset={10} collisionPadding={12} className="bt-project-menu" aria-label="本项目的 Bot 任务"
        onCloseAutoFocus={(event) => { if (skipRestore.current) event.preventDefault() }}>
        <header>
          {source && <HintTooltip label="返回已采用" side="bottom">
            <Button type="button" variant="ghost" size="icon-sm" aria-label="返回已采用" onClick={() => setPreview(undefined)}>
              <UiIcon icon={SemIcons.back} size="sm" />
            </Button>
          </HintTooltip>}
          <strong>{source ? '引用采用稿' : '项目委托'}</strong>
          <span>{projectName}</span>
        </header>
        {saveError && <p role="alert">{saveError}</p>}
        {source ? <>
          <div className="bt-project-preview">
            <b>{source.title}</b>
            {source.voice && <SegmentedControl ariaLabel="引用内容" value={voice ? 'voice' : 'text'}
              options={[{ value: 'text', label: '全文' }, { value: 'voice', label: '仅口播' }]} onChange={(v) => setVoice(v === 'voice')} />}
            <pre tabIndex={0}>{voice && source.voice ? source.voice : source.text}</pre>
          </div>
          <footer>
            <small>追加到当前对话，确认后发送</small>
            <Button type="button" size="sm" onClick={() => reference(source)}><UiIcon icon={SemIcons.plus} size="xs" />放入草稿</Button>
          </footer>
        </> : <>
          <SegmentedControl ariaLabel="Bot 记录" options={[{ value: 'tasks', label: '任务' }, { value: 'adopted', label: '已采用' }]}
            value={tab} onChange={setTab} />
          <div className="bt-project-scroll" key={tab}>
            {tab === 'tasks' && crew && <>
              {crew.error && <p role="alert">连接中断，正在重试 <Button size="xs" variant="ghost" onClick={crew.reload}>重新连接</Button></p>}
              {crew.roster && <div className="bt-crew-actions">
                {crew.roster.environment && <Button variant="outline" size="xs" onClick={() => {
                  const taskId = server.find(t => t.botId === 'environment')?.taskId
                  if (!crew.openMember) return launch({ view: 'crew', projectId, registryId: 'environment', taskId })
                  setOpen(false)
                  crew.openMember('environment', taskId)
                }}>析境 · 环境勘景</Button>}
                <TrackCrew role="review" name="出片前检查" label="审片与委托" />
                <Button type="button" variant="outline" size="xs" disabled={dispatching || !!crew.error || !!server.filter(projectTaskActive).length}
                  onClick={() => void run(async () => {
                    const results = await Promise.allSettled(['review', 'subtitle', 'visual'].map(botId => crew.dispatch({ botId })))
                    const failed = results.filter(r => r.status === 'rejected')
                    if (failed.length) throw new Error(failed.length + ' 项未派出，请核对任务记录')
                  })}>三人并行检查</Button>
              </div>}
              {dispatchError && <p role="alert">{dispatchError}</p>}
              {crew.roster && crew.setPreflight && <label className="bt-crew-preflight">
                本次工作台出片前请白白审片
                <Switch checked={crew.preflight} onCheckedChange={crew.setPreflight} />
              </label>}
              {crew.workflowActions && <div className="bt-crew-actions">{crew.workflowActions}</div>}
              {server.map(task => <CrewCard key={task.taskId} task={task} crew={crew} />)}
              <Button size="xs" variant="ghost" onClick={() => launch({ projectId, view: 'members' })}>管理 Bot 成员</Button>
            </>}
            {tab === 'tasks' ? tasks.length ? tasks.map((task) => (
              <TaskRow key={task.bot.id} task={task} projectId={projectId} open={launch} stopping={!!task.run && stopping.has(task.run.id)} />
            )) : !server.length && !saveError && <EmptyState icon="bot" title="还没有手动分配的任务" body="选一位项目成员，写分镜、润色口播或讨论画面。" />
              : adopted.length ? adopted.map((item) => (
                <AdoptedRow key={item.id} item={item} source={adoptedReference(projectId, item, bots, runs, adoptions)}
                  onPreview={() => { setVoice(false); setPreview(item.id) }} />
              )) : !saveError && <EmptyState icon="file-text" title="还没有采用稿" body="在 Bot 对话中采用稿件后，可以在这里预览和引用。" />}
          </div>
          <footer>
            <small>{tab === 'tasks' ? '工程委托与本机稿件' : '本机记录 · 采用时的原文'}</small>
            <Button type="button" variant="ghost" size="sm" onClick={() => launch({ projectId, view: 'members', assign: true })}>
              <UiIcon icon={SemIcons.plus} size="xs" />分配任务
            </Button>
          </footer>
        </>}
      </PopoverContent>
    </Popover>
  )
}
