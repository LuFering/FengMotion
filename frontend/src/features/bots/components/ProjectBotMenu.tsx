import { useAgents } from '../agents/context'
import { CrewPolicy } from './CrewPolicy'
import { harnessBlocked } from '../model/crewDelegation'
import { statusOf } from '@/shared/lib/status'
import { Switch } from '@/shared/ui/switch'
import { useCrewAction, useCrew, type Crew } from './crewContext'
import { CrewCard, CrewFace } from './CrewCards'
import { TrackCrew } from './TrackCrew'
import { useTaskPreview } from './taskPreviewContext'
import { canApplyTask, projectTaskActive, projectTaskState, projectTaskTitle, roleFor, type ProjectBotTask } from '../model/projectTasks'
import { useEffect, useRef, useState } from 'react'
import { EmptyState } from '@/shared/components/fm/EmptyState'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '@/shared/ui/popover'
import { SegmentedControl } from '@/shared/ui/segmented-control'
import { HintTooltip } from '@/shared/ui/tooltip'
import { taskStatus, useProjectBots } from './useProjectBots'
import { identity } from '../model/team'
import type { BotAdoption, BotLaunch } from '../model/types'
import { adoptedReference, projectBotTasks } from '../model/workbench'
import { rereadBotRun, resumeBotRuns, useStoppingRunIds } from '../services/botRunner'
import { fmtStamp, plainFirstLine } from './botFormat'
import { MemberFace } from './BotParts'
import '../styles/project-bot-menu.css'

type Task = ReturnType<typeof projectBotTasks>[number]
type Reference = NonNullable<ReturnType<typeof adoptedReference>>

/** 收起时只留下一行对象、一行进展。展开仍走原任务卡的追问、审批和回执。 */
function DeliveryRow({ task, crew, single }: { task: ProjectBotTask; crew: Crew; single: boolean }) {
  const preview = useTaskPreview(task.projectId, task.taskId)
  const status = projectTaskState(task)
  const [expanded, expand] = useState(single && status.s === 'waiting')
  const title = task.botName || projectTaskTitle(task)
  const label = task.state === 'delivered' ? canApplyTask(task) ? '待采用' : '已交付' : status.label
  const detail = task.question && !task.answered && task.state === 'awaiting_info' ? task.question
    : status.s === 'running' && task.phase ? task.phase : task.summary
  const subject = task.mode === 'auto' ? '自动合入' : task.track
  return <div className="bt-delivery-row" {...preview}>
    <Button type="button" variant="ghost" className="bt-project-row bt-crew-card" aria-expanded={expanded}
      onClick={() => expand(!expanded)}>
      <CrewFace role={roleFor(task)} botId={task.botId} />
      <span className="bt-project-copy"><span><b>{title}</b>{subject && <span>{subject}</span>}</span>
        <small>{detail}</small>
      </span>
      <span className="bt-project-status"><i className="fm-dot" data-s={status.s} />{label}</span>
      <UiIcon icon={expanded ? SemIcons.chevronUp : SemIcons.chevronDown} size="xs" />
    </Button>
    {expanded && <CrewCard task={task} crew={crew} inline />}
  </div>
}

function TaskRow({ task, stopping, open, projectId }: {
  task: Task; stopping: boolean; projectId: string; open: (target: BotLaunch) => void
}) {
  const { bot, run, history } = task
  const name = identity(bot).name
  const status = taskStatus(task, stopping)
  const detail = run?.shot ? '镜头 ' + run.shot.number + ' · ' + run.shot.scene
    : plainFirstLine(run?.userText) || plainFirstLine(task.draft?.text) || run?.error || identity(bot).specialty
  const target: BotLaunch = run ? { projectId, botId: bot.id, view: 'history', runId: run.id }
    : { projectId, botId: bot.id, view: 'chat' }
  return (
    <div className="bt-project-task">
      <Button type="button" variant="ghost" className="bt-project-row" onClick={() => open(target)}
        aria-label={name + ' · ' + status.label + (run ? '，查看任务记录' : '，打开 Bot 空间')}>
        <MemberFace bot={bot} size={40} />
        <span className="bt-project-copy">
          <span><b>{name}</b>{bot.deliverable && <span>{bot.deliverable}</span>}</span>
          <small>{history ? '历史任务 · ' : ''}{detail}</small>
        </span>
        <span className="bt-project-status"><i className="fm-dot" data-s={status.s} aria-hidden="true" />{status.label}</span>
        <UiIcon icon={SemIcons.chevronRight} size="xs" />
      </Button>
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

export function ParallelCrewCheck() {
  const crew = useCrew()
  const { run, pending, error } = useCrewAction()
  const { specialists } = useAgents()
  if (!crew?.roster || !['review', 'subtitle', 'visual'].every(id => crew.roster?.members.some(m => m.botId === id))) return null
  return <>
    <HintTooltip label="同时检查试渲、字幕和素材缺件" side="bottom">
      <Button type="button" variant="outline" size="xs"
        disabled={specialists.studio.policy === 'deny' || pending || !!crew.error || crew.items.some(projectTaskActive)}
        onClick={() => void run(crew.checkProject)}>并行检查</Button>
    </HintTooltip>
    {error && <p role="alert">{error}</p>}
  </>
}

export function CrewPreflight() {
  const crew = useCrew()
  const { specialists } = useAgents()
  if (!crew?.roster?.members.some(m => m.botId === 'review') || !crew.setPreflight) return null
  return <label className="bt-crew-preflight">
    本次工作台出片前审片
    <Switch disabled={!crew.preflight && specialists.studio.policy === 'deny'} checked={crew.preflight} onCheckedChange={crew.setPreflight} />
  </label>
}

/** 服务端活跃任务优先，保留本项目的本机记录。跳回 Bot 或引用到草稿均不触发创作作业。 */
export function ProjectBotMenu({ projectId, projectName, onOpen, onReference, onSheet }: {
  projectId: string
  projectName: string
  onOpen: (target: BotLaunch) => void
  onSheet?: () => void
  onReference: (text: string, recordId?: string, mode?: 'full' | 'voice') => void
}) {
  const { bots, runs, adoptions, saveError, tasks, adopted } = useProjectBots(projectId)
  const { specialists, focusDomain, consumeDomain, scope, openBotSettings } = useAgents()
  const blocked = harnessBlocked(specialists.studio, projectId)
  const stopping = useStoppingRunIds()
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<'tasks' | 'adopted'>('tasks')
  const [preview, setPreview] = useState<string>()
  const [options, showOptions] = useState(false)
  const [voice, setVoice] = useState(false)
  const skipRestore = useRef(false)
  const trigger = useRef<HTMLButtonElement>(null)
  // 总览靠编辑区的外沿展开，给中央画面、播放键和右侧导演留出空间。
  const anchor = useRef({
    getBoundingClientRect: () => (trigger.current?.closest('.wb-topbar') ?? trigger.current)?.getBoundingClientRect() ?? new DOMRect(),
  })
  useEffect(() => {
    if (focusDomain !== 'studio' || scope.view !== 'production' || scope.projectId !== projectId) return
    const frame = requestAnimationFrame(() => {
      setTab('tasks')
      setPreview(undefined)
      setOpen(true)
      consumeDomain()
    })
    return () => cancelAnimationFrame(frame)
  }, [consumeDomain, focusDomain, projectId, scope.view, scope.projectId])
  useEffect(() => { resumeBotRuns(runs.filter((r) => r.projectId === projectId)) }, [runs, projectId])
  const chosen = adopted.find((a) => a.id === preview)
  const source = chosen && adoptedReference(projectId, chosen, bots, runs, adoptions)
  const crew = useCrew()
  const server = crew?.items ?? []
  const running = server.filter(projectTaskActive).length + tasks.filter((task) => task.state === 'running' || task.state === 'submitting').length
  const pending = server.filter(task => projectTaskState(task).s === 'waiting').length + tasks.filter((task) => ['pending', 'failed', 'unknown', 'awaiting_info', 'completed'].includes(task.state)).length
  const summary = running ? running + ' 项进行中' : pending ? pending + ' 项待看' : '轨道编排'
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
      if (!next) showOptions(false)
    }}>
      <PopoverAnchor virtualRef={anchor} />
      <HintTooltip label="轨道编排" meta={running || pending ? summary : '项目委托与已采用稿件'} side="bottom">
        <PopoverTrigger asChild>
          <Button ref={trigger} type="button" size="sm" variant="ghost" className="bt-project-trigger" data-specialist="studio"
            aria-label={'本项目的 Bot 任务' + (running || pending ? '，' + summary : '')}>
            <UiIcon icon={SemIcons.scissors} size="md" />
            {!!(running || pending) && <i className="fm-dot" data-s={statusOf(running ? 'running' : 'waiting').s} />}
            <span>{summary}</span>
          </Button>
        </PopoverTrigger>
      </HintTooltip>
      <PopoverContent align="end" alignOffset={8} sideOffset={4} collisionPadding={12} className="bt-project-menu" aria-label="本项目的 Bot 任务"
        onCloseAutoFocus={(event) => { if (skipRestore.current) event.preventDefault() }}>
        <header>
          {source && <HintTooltip label="返回已采用" side="bottom">
            <Button type="button" variant="ghost" size="icon-sm" aria-label="返回已采用" onClick={() => setPreview(undefined)}>
              <UiIcon icon={SemIcons.back} size="sm" />
            </Button>
          </HintTooltip>}
          {source ? <strong>引用采用稿</strong> : <CrewPolicy domain="studio" projectId={projectId} />}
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
              {crew.roster && <div className="bt-project-actions">
                <div className="bt-crew-actions">
                  <TrackCrew role="review" name="当前工作稿" label="审片与委托" />
                  <ParallelCrewCheck />
                  <HintTooltip label="出片、工作流与 Harness" side="bottom">
                    <Button size="icon-xs" variant="ghost" className="bt-project-options" aria-label="编排选项"
                      aria-expanded={options} onClick={() => showOptions(!options)}><UiIcon icon={SemIcons.sliders} size="sm" /></Button>
                  </HintTooltip>
                </div>
                {(options || crew.preflight) && <CrewPreflight />}
                {options && <small>Harness · {blocked || '可在当前会话输入 @ 委托专员'}</small>}
              </div>}
              {crew.workflowActions && (options || !crew.roster) && <div className="bt-crew-actions">{crew.workflowActions}</div>}
              {server.map(task => <DeliveryRow key={task.taskId} task={task} crew={crew} single={server.length === 1} />)}
            </>}
            {tab === 'tasks' ? tasks.length ? tasks.map((task) => (
              <TaskRow key={task.bot.id} task={task} projectId={projectId} open={launch} stopping={!!task.run && stopping.has(task.run.id)} />
            )) : !server.length && !saveError && !crew?.error && <p className="bt-project-empty">{crew?.roster
              ? '还没有任务。悬停时间线的轨道图标，即可就地委托。' : '正在读取项目名册…'}</p>
              : adopted.length ? adopted.map((item) => (
                <AdoptedRow key={item.id} item={item} source={adoptedReference(projectId, item, bots, runs, adoptions)}
                  onPreview={() => { setVoice(false); setPreview(item.id) }} />
              )) : !saveError && <EmptyState icon="file-text" title="还没有采用稿" body="已采用的项目稿件可在这里预览和引用。" />}
          </div>
          <footer>
            {onSheet && <Button type="button" variant="ghost" size="xs" aria-label="在右侧编排中查看全部" onClick={() => {
              skipRestore.current = true
              setOpen(false)
              onSheet()
            }}>查看全部<UiIcon icon={SemIcons.forward} size="xs" /></Button>}
            <Button type="button" variant="ghost" size="sm" aria-label="管理专员权限" onClick={() => {
              skipRestore.current = true
              setOpen(false)
              openBotSettings({ domain: 'studio' })
            }}>
              <UiIcon icon={SemIcons.shield} size="xs" />专员权限
            </Button>
          </footer>
        </>}
      </PopoverContent>
    </Popover>
  )
}
