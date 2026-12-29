import { useState } from 'react'
import { useAgents } from '@/features/bots/agents/context'
import { CrewFace } from '@/features/bots/components/CrewCards'
import { useCrewAction, type Crew } from '@/features/bots/components/crewContext'
import { canApplyTask, canCancelTask, projectTaskState, type ProjectBotTask } from '@/features/bots/model/projectTasks'
import { linkedSubtitleHint, reviewSource, subtitleBindings, subtitleFollowup, subtitleOrder, subtitleRestriction } from '@/features/bots/model/reviewHandoff'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { formatTenths, formatTenthsRange } from '@/shared/lib/time'
import { toast } from '@/shared/lib/toast'
import { Button } from '@/shared/ui/button'
import { SegmentedControl } from '@/shared/ui/segmented-control'
import { HintTooltip } from '@/shared/ui/tooltip'
import { useLockedTracks } from '../../model/lockedTracks'
import { captionParts, matchingSample } from '../../model/reviewPreview'

type Props = {
  crew: Crew
  report: ProjectBotTask
  index: number
  currentTime: number
  disabled: boolean
  seek: (time: number) => void
  close: () => void
  selectPin: (index: number) => void
  previewIndex?: number
  preview: (index?: number) => void
  trackName: (id: string) => string | undefined
  openTrack: (id: string) => void
}

/** 文字来自断行回执，只给发生变化的换行加符号。 */
function CaptionPair({ sample, applied }: { sample: NonNullable<ProjectBotTask['diff']>[number]; applied: boolean }) {
  const [phrase, highlight] = useState<number>()
  const parts = captionParts(sample.before, sample.after)
  const line = (side: 'before' | 'after') => <div className="wb-review-line" data-side={side}>
    <small>{side === 'before' ? '原稿' : applied ? '已采用' : '候选'}</small>
    <div>{parts ? parts.map((part, i) => <span key={i} data-linked={phrase === i || undefined}
      onPointerEnter={() => highlight(i)} onPointerLeave={() => highlight(undefined)}>
      {part.text}{part[side] && <>{part.before !== part.after && <UiIcon icon={SemIcons.returnKey} size="xs" />}<br /></>}
    </span>) : sample[side]}</div>
  </div>
  return <div className="wb-review-lines">
    {line('before')}<UiIcon icon={SemIcons.forward} size="sm" />{line('after')}
  </div>
}

export function ReviewHandoff(props: Props) {
  const { crew, report, index, disabled, seek, close, selectPin, trackName, openTrack, preview, previewIndex, currentTime } = props
  const { specialists } = useAgents()
  const locks = useLockedTracks(report.projectId)
  const { pending, run, error } = useCrewAction()
  const [picked, pick] = useState<{ taskId: string; pin: number; sample: number }>()
  const pins = report.pins ?? []
  const pin = pins[index]
  if (!pin) return null
  const order = subtitleOrder(report, index)
  const followup = subtitleFollowup(crew.items, report, index)
  const task = followup ?? report
  const state = projectTaskState(task)
  const range = formatTenthsRange(pin.time, pin.end)
  const stale = !crew.timeline || crew.timeline.sourceHash !== reviewSource(report) || crew.timeline.version !== report.baseVersion
  const bindings = order && pin.track && !stale ? subtitleBindings(crew.roster, pin.track) : []
  const linked = bindings.filter(binding => trackName(binding.trackId))
  const blocked = specialists.studio.policy === 'deny' ? '轨道编排已禁用'
    : stale ? '请回到对应工作稿'
    : pin.track && order ? subtitleRestriction(crew.roster, pin.track, id => locks.has(id)) : undefined
  const notice = error || crew.error || (linked.length && blocked === linkedSubtitleHint ? undefined : blocked) || task.captionWarning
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
  const go = (i: number) => {
    selectPin(i)
    seek(pins[i].time)
  }
  const navigate = (step: -1 | 1) => {
    const pos = (index + step + pins.length) % pins.length
    const label = step < 0 ? '上一处标记' : '下一处标记'
    return <HintTooltip label={label} meta={formatTenths(pins[pos].time)}>
      <Button type="button" size="icon-xs" variant="ghost" aria-label={label} onPointerEnter={() => preview(pos)}
        onPointerLeave={() => preview()} onFocus={() => preview(pos)} onBlur={() => preview()} onClick={() => go(pos)}>
        <UiIcon icon={step < 0 ? SemIcons.chevronLeft : SemIcons.chevronRight} size="xs" />
      </Button>
    </HintTooltip>
  }
  const samples = followup?.diff ?? []
  const pinFor = (time: number) => pins.findIndex(p => p.kind === 'subtitle' && p.track === pin.track && p.time === time)
  const here = matchingSample(pins, samples, pin.track, currentTime)
  const anchor = previewIndex != null ? pins[previewIndex] : undefined
  const peek = anchor?.track === pin.track && anchor?.kind === 'subtitle' ? samples.findIndex(d => d.time === anchor.time) : -1
  const manual = picked?.taskId === task.taskId && picked.pin === index && samples[picked.sample] ? picked.sample : undefined
  const selected = here >= 0 ? here : manual ?? Math.max(0, samples.findIndex(d => d.time === pin.time))
  const sample = samples[peek >= 0 ? peek : selected]
  const compare = !!sample && !retry
  const message = split ? '超过两行，请拆句后再审片' : compare ? (task.reflowed ?? samples.length) + ' 处断行' : action || pin.label
  const face = <span className="wb-review-people">
    <CrewFace role="review" botId={report.botId} />
    {followup && <CrewFace role="subtitle" botId={followup.botId} />}
  </span>
  return <section className="wb-review-handoff" aria-label="审片协作">
    <div className="wb-review-main">
      {crew.openMember ? <HintTooltip label="查看任务与依据" meta={task.botName || name}>
        <Button type="button" variant="ghost" size="xs" className="wb-review-person" aria-label="查看任务与依据"
          onClick={() => crew.openMember?.(task.botId, task.taskId, false, task.trackId)}>{face}</Button>
      </HintTooltip> : face}
      <div className="wb-review-copy">
        <HintTooltip label={task.botName || (followup ? name : '白白')} meta={action || pin.label}>
          <strong>{message}</strong>
        </HintTooltip>
        <div className="wb-review-meta">
          {followup && <span role="status"><i className="fm-dot" data-s={state.s} />{canApplyTask(task) ? '待采用' : state.label}</span>}
          {pin.track && <HintTooltip label={pin.track}><span>整轨 · {pin.track.split('/').at(-1)}</span></HintTooltip>}
        </div>
      </div>
      {compare ? <div className="wb-review-times" data-peek={peek >= 0 || undefined}>
        <SegmentedControl ariaLabel="断行样例" fit="content" value={String(selected)}
          options={samples.map((d, i) => ({ value: String(i), label: formatTenths(d.time) }))}
          onPreview={value => {
            const match = value == null ? -1 : pinFor(samples[Number(value)].time)
            preview(match < 0 ? undefined : match)
          }}
          onChange={value => {
            const i = Number(value)
            const match = pinFor(samples[i].time)
            pick({ taskId: task.taskId, pin: match < 0 ? index : match, sample: i })
            if (match >= 0) selectPin(match)
            seek(samples[i].time)
          }} />
        {task.reflowed != null && task.reflowed > samples.length && <small>前 {samples.length} 条</small>}
      </div> : <div className="wb-review-nav" role="group" aria-label="审片标记">
        {pins.length > 1 && navigate(-1)}
        <HintTooltip label={range} meta="定位原画面">
          <Button type="button" variant="ghost" size="xs" onClick={() => seek(pin.time)}>{formatTenths(pin.time)}
            {pins.length > 1 && <small>{index + 1}/{pins.length}</small>}
          </Button>
        </HintTooltip>
        {pins.length > 1 && navigate(1)}
      </div>}
      <div className="wb-review-controls">
        {crew.append && !stale && (retry || split) && <HintTooltip label="写进导演草稿">
          <Button type="button" variant="ghost" size="icon-sm" aria-label="写进导演草稿" disabled={pending} onClick={draft}><UiIcon icon={SemIcons.edit} size="sm" /></Button>
        </HintTooltip>}
        {retry && linked.map(binding => <HintTooltip key={binding.trackId} label="沿用轨道规则" meta={pin.track}>
          <Button type="button" variant="outline" size="sm" disabled={busy} aria-label={'查看轨道 · ' + trackName(binding.trackId)}
            onClick={() => openTrack(binding.trackId)}><UiIcon icon={SemIcons.link} size="xs" />{trackName(binding.trackId)}</Button>
        </HintTooltip>)}
        {order && retry && !blocked && <Button type="button" size="sm" disabled={busy} aria-label={'交给' + name + '断行'}
          onClick={() => void run(() => crew.dispatch(order, undefined, range + ' · 整轨 ' + pin.track))}>交给{name}<UiIcon icon={SemIcons.forward} size="xs" /></Button>}
        {followup && canCancelTask(followup) && <Button type="button" size="xs" variant="outline" disabled={pending}
          onClick={() => void run(() => crew.change(followup, 'cancel'))}>停止</Button>}
        {followup?.state === 'awaiting_info' && !followup.answered && !blocked && followup.choices?.map(choice =>
          <Button type="button" variant="outline" size="xs" key={choice} disabled={busy}
            onClick={() => void run(() => crew.dispatch({ botId: followup.botId, previousTaskId: followup.taskId, answer: choice }))}>
            {followup.field === 'maxChars' ? choice + ' 字' : choice}
          </Button>)}
        {followup && canApplyTask(followup) && !blocked && <Button type="button" size="sm" disabled={busy}
          aria-label="采用整轨候选" onClick={() => void run(() => crew.change(followup, 'apply'))}>采用整轨</Button>}
      </div>
      <HintTooltip label="收起审片标记" meta="Esc"><Button type="button" variant="ghost" size="icon-xs" aria-label="收起审片标记"
        onClick={close}><UiIcon icon={SemIcons.close} size="sm" /></Button></HintTooltip>
    </div>
    {compare && <CaptionPair key={task.taskId + '-' + sample.time} sample={sample} applied={task.state === 'applied'} />}
    {notice && <p role="alert">{notice}</p>}
  </section>
}
