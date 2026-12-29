import { useState } from 'react'
import { useAgents } from '@/features/bots/agents/context'
import { CrewFace } from '@/features/bots/components/CrewCards'
import { useCrewAction, type Crew } from '@/features/bots/components/crewContext'
import { canApplyTask, canCancelTask, projectTaskState, type ProjectBotTask } from '@/features/bots/model/projectTasks'
import { reviewSource, subtitleBindings, subtitleFollowup, subtitleOrder, subtitleRestriction } from '@/features/bots/model/reviewHandoff'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { formatTenths, formatTenthsRange } from '@/shared/lib/time'
import { toast } from '@/shared/lib/toast'
import { Button } from '@/shared/ui/button'
import { SegmentedControl } from '@/shared/ui/segmented-control'
import { HintTooltip } from '@/shared/ui/tooltip'
import { useLockedTracks } from '../../model/lockedTracks'

type Props = {
  crew: Crew
  report: ProjectBotTask
  index: number
  disabled: boolean
  seek: (time: number) => void
  close: () => void
  selectPin: (index: number) => void
  trackName: (id: string) => string | undefined
  openTrack: (id: string) => void
}

/** 只对照回执中的文本样例，定位仍看原画面，不能用文字叠层冒充试渲。 */
function CaptionSamples({ task, time, seek }: Pick<Props, 'seek'> & { task: ProjectBotTask; time: number }) {
  const samples = task.diff ?? []
  const [picked, select] = useState<{ from: number; index: number }>()
  const index = picked?.from === time && samples[picked.index] ? picked.index : Math.max(0, samples.findIndex(d => d.time === time))
  const current = samples[index]
  if (!current) return null
  return <div className="wb-review-samples">
    <div className="wb-review-times">
      <small>断行样例{task.reflowed && task.reflowed > samples.length ? ' · 前 ' + samples.length + ' 条' : ''}</small>
      <SegmentedControl ariaLabel="断行样例" fit="content" value={String(index)}
        options={samples.map((d, i) => ({ value: String(i), label: formatTenths(d.time) }))}
        onChange={value => {
          select({ from: time, index: Number(value) })
          seek(samples[Number(value)].time)
        }} />
    </div>
    <div className="wb-review-lines">
      <span><small>原稿</small>{current.before}</span>
      <span><small>{task.state === 'applied' ? '已采用' : '候选'}</small>{current.after}</span>
    </div>
  </div>
}

export function ReviewHandoff({ crew, report, index, disabled, seek, close, selectPin, trackName, openTrack }: Props) {
  const { specialists } = useAgents()
  const locks = useLockedTracks(report.projectId)
  const { pending, run, error } = useCrewAction()
  const pin = report.pins?.[index]
  if (!pin) return null
  const order = subtitleOrder(report, index)
  const followup = subtitleFollowup(crew.items, report, index)
  const task = followup ?? report
  const state = projectTaskState(task)
  const range = formatTenthsRange(pin.time, pin.end)
  const stale = !crew.timeline || crew.timeline.sourceHash !== reviewSource(report) || crew.timeline.version !== report.baseVersion
  const blocked = specialists.studio.policy === 'deny' ? '轨道编排已禁用'
    : stale ? '请在对应的当前工作稿中处理'
    : pin.track && order ? subtitleRestriction(crew.roster, pin.track, id => locks.has(id)) : undefined
  const bindings = order && pin.track && !stale ? subtitleBindings(crew.roster, pin.track) : []
  const split = followup?.state === 'awaiting_info' && followup.field === 'maxChars' && !followup.choices?.length
  const busy = pending || disabled || !!crew.error
  const retry = !followup || ['cancelled', 'failed', 'interrupted'].includes(followup.state)
  const name = crew.roster?.members.find(member => member.botId === 'subtitle')?.name ?? '小字'
  const action = followup?.state === 'awaiting_info' ? followup.question : followup?.phase && state.s === 'running' ? followup.phase : followup?.summary
  const draft = () => {
    crew.append?.('请复核 ' + range + ' 的审片标记「' + pin.label + '」' + (pin.track ? '（' + pin.track + '）' : '') + (split ? '。请先把超长字幕拆成多句' : '') + '，修复后请 @白白 复验。')
    toast('已放入导演草稿，确认后发送')
    close()
  }
  return <section className="wb-review-handoff" aria-label="审片协作">
    <div className="wb-review-main">
      <div className="wb-review-people">
        <CrewFace role="review" botId={report.botId} />
        {followup && <><UiIcon icon={SemIcons.forward} size="xs" /><CrewFace role="subtitle" botId={followup.botId} /></>}
      </div>
      <div className="wb-review-copy">
        <div className="wb-review-meta">
          <strong>{task.botName || (followup ? name : '白白')}</strong>
          <Button type="button" size="xs" variant="ghost" onClick={() => seek(pin.time)}>{range}</Button>
          {followup && <span role="status"><i className="fm-dot" data-s={state.s} />{state.label}</span>}
          {pin.track && <HintTooltip label={pin.track}><span>整轨 · {pin.track.split('/').at(-1)}</span></HintTooltip>}
        </div>
        <p>{split ? '单条字幕超过两行上限，请拆句后再审片。' : action || pin.label}</p>
      </div>
      <div className="wb-review-controls">
        {crew.append && !stale && (retry || split) && <Button type="button" variant="ghost" size="xs" disabled={pending} onClick={draft}>写进导演草稿</Button>}
        {retry && bindings.map(binding => {
          const label = trackName(binding.trackId)
          return label && <Button key={binding.trackId} variant="outline" size="sm" disabled={busy}
            onClick={() => openTrack(binding.trackId)}>查看轨道 · {label}<UiIcon icon={SemIcons.forward} size="xs" /></Button>
        })}
        {order && retry && !blocked && <Button type="button" size="sm" disabled={busy}
          onClick={() => void run(() => crew.dispatch(order, undefined, range + ' · 整轨 ' + pin.track))}>交给{name}断行</Button>}
        {followup && canCancelTask(followup) && <Button type="button" size="xs" variant="outline" disabled={pending}
          onClick={() => void run(() => crew.change(followup, 'cancel'))}>停止</Button>}
        {followup?.state === 'awaiting_info' && !followup.answered && !blocked && followup.choices?.map(choice =>
          <Button type="button" variant="outline" size="xs" key={choice} disabled={busy}
            onClick={() => void run(() => crew.dispatch({ botId: followup.botId, previousTaskId: followup.taskId, answer: choice }))}>
            {followup.field === 'maxChars' ? '每行 ' + choice + ' 字' : choice}
          </Button>)}
        {followup && canApplyTask(followup) && !followup.advisory && !blocked && <Button type="button" size="sm" disabled={busy}
          onClick={() => void run(() => crew.change(followup, 'apply'))}>采用整轨候选</Button>}
        {crew.openMember && <HintTooltip label="查看任务与依据"><Button type="button" aria-label="查看任务与依据" variant="ghost" size="icon-xs"
          onClick={() => crew.openMember?.(task.botId, task.taskId, false, task.trackId)}><UiIcon icon={SemIcons.external} size="sm" /></Button></HintTooltip>}
      </div>
      <HintTooltip label="收起审片标记" meta="Esc"><Button type="button" variant="ghost" size="icon-xs" aria-label="收起审片标记"
        onClick={close}><UiIcon icon={SemIcons.close} size="sm" /></Button></HintTooltip>
    </div>
    {followup && <CaptionSamples key={task.taskId} task={task} time={pin.time} seek={time => {
      const match = report.pins?.findIndex(item => item.kind === 'subtitle' && item.track === pin.track && item.time === time)
      if (match != null && match >= 0) selectPin(match)
      seek(time)
    }} />}
    {(error || crew.error || blocked || task.captionWarning) && <p role="alert">{error || crew.error || blocked || task.captionWarning}</p>}
  </section>
}
