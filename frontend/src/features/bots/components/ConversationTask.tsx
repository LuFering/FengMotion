import { useState } from 'react'
import { studioHttpApi } from '@/api'
import { captionParts } from '@/features/workbench/model/reviewPreview'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { formatDuration, formatMediaTime, formatTenths, formatTenthsRange } from '@/shared/lib/time'
import { Button } from '@/shared/ui/button'
import { HintTooltip } from '@/shared/ui/tooltip'
import { useAgents } from '../agents/context'
import { canApplyTask, canCancelTask, projectTaskSource, projectTaskState, projectTaskTitle, roleFor, type ProjectBotTask } from '../model/projectTasks'
import { subtitleBindings, subtitleFollowup, subtitleOrder } from '../model/reviewHandoff'
import { projectPath } from '../services/projectTasks'
import { CopyOutput } from './CrewCards'
import { CrewDisclosure } from './CrewDisclosure'
import { Activity, LiveText } from './Dialogue'
import { Manuscript } from './Manuscript'
import { EnvironmentDelivery } from './EnvironmentDelivery'
import { TaskReceipt } from './TaskReceipt'
import { fmtTimer } from './botFormat'
import { useNow } from './botHooks'
import { useCrewAction, type Crew } from './crewContext'
import '../styles/conversation-task.css'

type Samples = NonNullable<ProjectBotTask['diff']>

function CaptionPair({ sample, applied }: { sample: Samples[number]; applied: boolean }) {
  const [focus, setFocus] = useState<number>()
  const parts = captionParts(sample.before, sample.after)
  const line = (side: 'before' | 'after') => <div className="bt-compare-line" data-side={side}>
    <small>{side === 'before' ? '原稿' : applied ? '已采用' : '候选'}</small>
    <div>{parts ? parts.map((part, index) =>
      <span key={index} data-linked={index === focus || undefined}
        onPointerEnter={() => setFocus(index)} onPointerLeave={() => setFocus(undefined)}>
        {part.text}{part[side] && <>{part.before !== part.after && <UiIcon icon={SemIcons.returnKey} size="xs" />}<br /></>}
      </span>) : sample[side]}</div>
  </div>
  return <div className="bt-compare-pair" aria-live="polite" aria-atomic="true">
    {line('before')}<UiIcon icon={SemIcons.forward} size="sm" />{line('after')}
  </div>
}

// 每句只有一个起点，能核对样例时间顺序，不能据此断言整轨时间码未变。
function CaptionComparison({ task, samples, seek }: { task: ProjectBotTask; samples: Samples; seek?: Crew['seek'] }) {
  const [page, setPage] = useState(0)
  const index = Math.min(page, samples.length - 1)
  const sample = samples[index]
  const clock = (time: number) => Number.isFinite(time) && time >= 0
  const timing = samples.findIndex(({ time }, i) => !clock(time) || (i > 0 && samples[i - 1].time > time))
  const text = samples.findIndex(({ before, after }) => !before.trim() || before.replaceAll('\n', '') !== after.replaceAll('\n', ''))
  const limit = task.maxChars
  const width = limit ? samples.findIndex(({ after }) => after.split('\n').some(line => !line.trim() || [...line].length > limit)) : -1
  const time = clock(sample.time) && formatMediaTime(sample.time)
  const checks = [
    { issue: text, label: text < 0 ? '正文一致' : '正文有变' },
    { issue: timing, label: timing >= 0 ? '时间异常' : samples.length > 1 ? '时间有序' : '时间有效' },
    ...(limit ? [{ issue: width, label: width < 0 ? '每行 ≤ ' + limit + ' 字' : '请核对行宽' }] : []),
  ]
  return <div className="bt-compare" role="group" aria-label="对照断行">
    <div className="bt-compare-head">
      <UiIcon icon={SemIcons.compare} size="sm" />
      <HintTooltip label={task.track} enabled={!!task.track} side="top">
        <span className="bt-compare-name">{task.track || '字幕断行'}</span>
      </HintTooltip>
      {time && (seek
        ? <HintTooltip label="在工作台定位这句字幕" side="top">
          <Button type="button" variant="ghost" size="xs" onClick={() => seek(sample.time)}>
            <UiIcon icon={SemIcons.target} size="xs" />{time}
          </Button>
        </HintTooltip>
        : <span>{time}</span>)}
      {samples.length > 1 && <div className="bt-compare-nav">
        <HintTooltip label="上一句" side="top">
          <Button size="icon-xs" variant="ghost" aria-label="上一句" disabled={!index} onClick={() => setPage(index - 1)}>
            <UiIcon icon={SemIcons.chevronLeft} size="xs" />
          </Button>
        </HintTooltip>
        <span>{index + 1} / {samples.length}</span>
        <HintTooltip label="下一句" side="top">
          <Button size="icon-xs" variant="ghost" aria-label="下一句" disabled={index === samples.length - 1} onClick={() => setPage(index + 1)}>
            <UiIcon icon={SemIcons.chevronRight} size="xs" />
          </Button>
        </HintTooltip>
      </div>}
    </div>
    <CaptionPair key={index} sample={sample} applied={task.state === 'applied'} />
    <div className="bt-compare-checks">
      <span>{samples.length} 句样例</span>
      {checks.map(({ issue, label }) => issue < 0 || issue === index
        ? <span key={label}>{issue < 0 ? <UiIcon icon={SemIcons.check} size="xs" /> : <i className="fm-dot" data-s="waiting" />}{label}</span>
        : <Button key={label} size="xs" variant="ghost" onClick={() => setPage(issue)}>
          <i className="fm-dot" data-s="waiting" />{label} · 第 {issue + 1} 句<UiIcon icon={SemIcons.chevronRight} size="xs" />
        </Button>)}
    </div>
  </div>
}

export function TaskProcess({ task }: { task: ProjectBotTask }) {
  const [open, toggle] = useState(false)
  const state = projectTaskState(task)
  const running = state.s === 'running'
  const now = useNow(running && !!task.startedAt)
  const elapsed = running && task.startedAt ? fmtTimer(now - task.startedAt)
    : task.elapsedMs != null && formatDuration(task.elapsedMs / 1000)
  const source = task.botId === 'environment' && task.authority === 'fact' ? ['析境', task.displaySource || task.envId]
    : [projectTaskSource(task), task.engine, task.model, task.helper && task.helper.name + ' v' + task.helper.revision]
  return <div className="agent-process bt-dialogue-process">
    <Button variant="ghost" size="xs" aria-expanded={open} onClick={() => toggle(!open)}>
      {running ? <Activity>{task.phase || state.label}</Activity>
        : <span role="status"><i className="fm-dot" data-s={state.s} />{state.label}</span>}
      {elapsed && <span>{elapsed}</span>}
      <UiIcon icon={open ? SemIcons.chevronUp : SemIcons.chevronDown} size="xs" />
    </Button>
    <ol aria-label="执行依据" hidden={!open}>
      <li><UiIcon icon={SemIcons.bot} size="xs" />{source.filter(Boolean).join(' · ')}</li>
      {task.botId === 'environment' && task.downstreamArtifacts?.map(path => <li key={path}><i />{path}</li>)}
      {task.track && <li><i />{task.track}{!!task.maxChars && ' · 每行最多 ' + task.maxChars + ' 字'}</li>}
      {task.summary && (task.summary === task.phase || (task.question && task.question !== task.summary)) && <li><i />{task.summary}</li>}
      {!!task.frames?.length && <li><i />试渲帧 {task.frames.join('、')}</li>}
      {!!task.changedFiles?.length && <li><i />涉及文件 · {task.changedFiles.join('、')}</li>}
      {(!task.upstreamInput || !task.authority) && task.evidence?.map((line, index) => <li key={index}><i />{line}</li>)}
      <li><i className="fm-dot" data-s={state.s} />{state.label}</li>
    </ol>
  </div>
}

function ReviewPins({ task, crew, disabled, run }: {
  task: ProjectBotTask; crew: Crew; disabled: boolean; run: ReturnType<typeof useCrewAction>['run']
}) {
  const name = crew.roster?.members.find(member => member.botId === 'subtitle')?.name ?? '小字'
  return task.pins?.map((pin, index) => {
    const order = subtitleOrder(task, index)
    const linked = order && pin.track && subtitleBindings(crew.roster, pin.track).length
    const next = order && subtitleFollowup(crew.items, task, index)
    const active = next && !['failed', 'cancelled', 'interrupted'].includes(next.state) ? next : undefined
    const range = formatTenthsRange(pin.time, pin.end)
    return <div key={index} className="bt-dialogue-actions bt-dialogue-pin">
      {crew.seek ? <Button size="xs" variant="outline" onClick={() => crew.seek?.(pin.time)}>{range}</Button> : <small>{range}</small>}
      <span>{pin.label}</span>
      {pin.track && <small>{pin.track}</small>}
      {active && (crew.openMember ? <Button size="xs" variant="outline" onClick={() => crew.openMember?.(active.botId, active.taskId)}>
        断行 · {projectTaskState(active).label}</Button> : <small>断行 · {projectTaskState(active).label}</small>)}
      {!!linked && !active && <small>请从已连接的轨道委托</small>}
      {order && !active && !linked && <Button size="xs" variant="outline" disabled={disabled}
        onClick={() => void run(() => crew.dispatch(order, undefined, '审片标记 · ' + formatTenths(pin.time) + ' · 整轨 ' + pin.track))}>
        派{name}精排</Button>}
      {crew.append && <Button size="xs" variant="ghost" onClick={() => crew.append?.('请复核并修复 ' + range + ' 的' + pin.label + '问题，修复后再请白白复验。')}>
        写进导演草稿</Button>}
    </div>
  })
}

export function ConversationTask({ task, crew, locate }: { task: ProjectBotTask; crew: Crew; locate: () => void }) {
  const { pending, run, error } = useCrewAction()
  const { specialists } = useAgents()
  const [images, setImages] = useState<{ frame: number; jpeg: string }[]>([])
  const state = projectTaskState(task)
  const denied = specialists[task.botId === 'environment' ? 'environment' : 'studio'].policy === 'deny'
  const busy = pending || !!crew.error
  const waiting = task.state === 'awaiting_info' && !task.answered
  const answer = waiting && !task.targetFile && !task.targetFiles && !!task.choices?.length
  const running = state.s === 'running'
  const body = (task.state === 'awaiting_info' && task.question) || task.summary
  const preview = async () => {
    const frames = await studioHttpApi().http.get<typeof images>(projectPath(task.projectId) + '/' + encodeURIComponent(task.taskId) + '/previews')
    if (!frames.length) throw new Error('本次试渲没有返回画面。')
    setImages(frames)
  }

  return <section className="bt-crew-card bt-dialogue-task" aria-label={projectTaskTitle(task)}>
    <TaskProcess task={task} />
    {body && !(running && task.phase === body) && <p>{body}</p>}
    {task.refreshDiff && <EnvironmentDelivery task={task} projectId={task.projectId} />}
    {running && task.partial && <LiveText id={task.taskId} text={task.partial} projectId={task.projectId} />}
    {answer && <div className="bt-dialogue-actions">
      {task.choices?.map(choice => <Button key={choice} size="sm" variant="outline" disabled={busy || denied}
        onClick={() => void run(() => crew.dispatch({ botId: task.botId, previousTaskId: task.taskId, answer: choice }))}>
        {task.field === 'maxChars' ? '每行 ' + choice + ' 字' : choice}</Button>)}
    </div>}
    {task.copy && <Manuscript projectId={task.projectId} text={task.copy} script={roleFor(task) === 'script'} />}
    {task.replacement && <p>{task.match === 'expectedSha256' ? '原件' : '替代图片'} · {task.replacement}</p>}
    {!!task.diff?.length && <CaptionComparison samples={task.diff} task={task} seek={crew.seek} />}
    {task.captionWarning && <p role="alert">{task.captionWarning}</p>}
    {images.length > 0 && <div className="bt-crew-images">{images.map(image =>
      <img key={image.frame} src={'data:image/jpeg;base64,' + image.jpeg} alt={'试渲第 ' + image.frame + ' 帧'} />)}</div>}
    {!!task.pins?.length && <ReviewPins task={task} crew={crew} disabled={busy || denied} run={run} />}
    {task.error && task.error !== body && <p role="alert">{task.error}</p>}
    {denied && (answer || canApplyTask(task)) && <small>这位专员已禁用</small>}
    <div className="bt-dialogue-actions">
      {canCancelTask(task) && <Button size="sm" variant="outline" disabled={busy}
        onClick={() => void run(() => crew.change(task, 'cancel'))}><UiIcon icon={SemIcons.stop} size="xs" />停止</Button>}
      {canApplyTask(task) && <Button size="sm" disabled={busy || denied}
        onClick={() => void run(() => crew.change(task, 'apply'))}><UiIcon icon={SemIcons.check} size="xs" />采用到工作稿</Button>}
      {!!task.previewCount && !images.length && <Button size="sm" variant="outline" disabled={pending} onClick={() => void run(preview)}>
        <UiIcon icon={SemIcons.image} size="xs" />查看试渲画面</Button>}
      {task.copy && <CopyOutput text={task.copy} />}
      {task.copy && crew.append && <Button size="sm" variant="outline" onClick={() => crew.append?.(task.copy!)}>放入工作台草稿</Button>}
      {task.botId !== 'environment' && <Button variant="ghost" size="sm" onClick={locate}>{waiting && !answer ? '去工作台回答' : '回到工作台'}<UiIcon icon={SemIcons.external} size="xs" /></Button>}
    </div>
    {error && <p role="alert">{error}</p>}
    {task.helperAdvice && <CrewDisclosure label="技能建议"><p>{task.helperAdvice}</p>
      {crew.append && <Button size="xs" variant="outline" onClick={() => crew.append?.(task.helperAdvice!)}>放入草稿</Button>}
    </CrewDisclosure>}
    <TaskReceipt task={task} />
  </section>
}
