import { useEffect, useRef, useState } from 'react'
import { studioHttpApi } from '@/api'
import { cancelWorktreeRender } from '@/api/sourceRender'
import { cancelCreationTurn } from '@/features/chat/services/creationTurnsStore'
import { MemberPortrait } from '@/features/bots/components/BotParts'
import { useAgents } from '@/features/bots/agents/context'
import { useTaskPreview } from '@/features/bots/components/taskPreviewContext'
import { useTaskConnection } from '@/features/bots/components/useProjectTasks'
import { useCrewAction } from '@/features/bots/components/crewContext'
import { canApplyTask, canCancelTask, type ProjectBotTask } from '@/features/bots/model/projectTasks'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import type { ProjectSummary } from '@/features/project/model/projects'
import type { Activity, IslandTarget } from './islandActivity'
import { islandDelivery, islandTrack } from './islandFeed'
import type { IslandFeed } from './useIslandActivities'
import { IslandPlayback } from './IslandPlayback'
import { formatRecentTime } from './quickSearchModel'

function TaskActions({ task, dismiss }: { task: ProjectBotTask; dismiss: () => void }) {
  const { scope } = useAgents()
  const inProject = (scope.view === 'production' || scope.view === 'bots') && scope.projectId === task.projectId
  const crew = useTaskConnection(task.projectId)
  const { pending, run, error } = useCrewAction()
  const current = crew.items.find(t => t.taskId === task.taskId)
  const disabled = pending || !!crew.error || current?.state !== task.state || current.answered
  const asking = task.state === 'awaiting_info' && !task.answered && !task.targetFile && !task.targetFiles
  return <>
    {inProject && asking && task.choices?.map(choice => <Button key={choice} aria-label={task.field === 'maxChars' ? '每行 ' + choice + ' 字' : choice} size="xs" variant="outline" disabled={disabled}
      onClick={() => void run(() => crew.dispatch({ botId: task.botId, previousTaskId: task.taskId, answer: choice }))}>
      {task.field === 'maxChars' ? choice + ' 字' : choice}
    </Button>)}
    {canCancelTask(task) && <Button size="xs" variant="outline" disabled={disabled}
      onClick={() => void run(() => crew.change(task, 'cancel'))}>停止</Button>}
    {inProject && canApplyTask(task) && <Button size="xs" disabled={disabled || current?.sourceHash !== task.sourceHash}
      onClick={() => void run(() => crew.change(task, 'apply'))} aria-label="采用到工作稿">采用</Button>}
    {task.state === 'delivered' && <>
      <Button size="xs" variant="ghost" disabled={pending} onClick={dismiss} aria-label="忽略提醒，保留候选">忽略提醒</Button>
    </>}
    {crew.error && <Button size="xs" variant="outline" onClick={crew.reload}>重新连接</Button>}
    {error && <small role="alert">{error}</small>}
  </>
}

function stopAction(item: Activity) {
  if (item.status !== 'running' || item.stage === '正在停止') return
  if (item.stop) return item.stop
  const { projectId, requestId } = item
  if (!projectId || !requestId) return
  if (item.source === 'render') return async () => {
    const job = await cancelWorktreeRender(studioHttpApi().http, projectId, requestId)
    if (!job) throw new Error('出片状态已变化，请回工作台核对')
  }
  if (item.source === 'creation' || item.source === 'workflow') return () => cancelCreationTurn(projectId, requestId)
}

type Open = (target: IslandTarget) => void
function LiveRow({ item, project, open, dismiss, at }: {
  at?: number; item: Activity; project?: ProjectSummary; open: Open; dismiss: () => void
}) {
  const { pending, run, error } = useCrewAction()
  const [failedFrame, setFailedFrame] = useState<string>()
  const { scope } = useAgents()
  const { task, projectId, requestId, frameTag, progress } = item
  const frame = frameTag && projectId && requestId
    ? studioHttpApi().config.baseUrl + '/projects/' + encodeURIComponent(projectId) + '/creation-jobs/' + encodeURIComponent(requestId) + '/progress-frame?v=' + encodeURIComponent(frameTag)
    : item.thumb
  const stop = !at && stopAction(item)
  const owner = item.delegate?.name ?? item.botName
  const face = item.delegate?.face ?? item.face
  const detail = task?.state === 'awaiting_info' && !task.answered ? task.question || task.summary : task?.summary
  const preview = useTaskPreview(projectId, task?.taskId)
  const localTask = !!task && projectId === scope.projectId
  const delivered = islandDelivery(task)
  const isUpdate = item.destination === 'update'
  const download = !at && !isUpdate && item.source === 'system' && item.status === 'waiting' && window.fengmotion?.downloadUpdate
  const label = isUpdate ? '查看更新详情' : item.approvalId ? '去审批' : item.registryId ? '查看委托' : item.botId ? '看对话' : item.workflowId ? '看工作流'
    : item.destination === 'methods' ? '查看导入' : item.destination === 'assets' || item.destination === 'reference' ? '打开资源库' : '回工作台'
  const title = [owner, project?.name, task?.track || task?.trackId].filter(Boolean).join(' · ')
  const stage = (item.mock ? '演示 · ' : '') + (item.delegation ?? item.stage)
  const info = [title, stage, detail].filter(Boolean).join('，')
  const subject = localTask ? owner : task ? project?.name || '项目不可用' : title
  const message = delivered ? [islandTrack(task), delivered].filter(Boolean).join(' · ') : detail || stage
  return <div {...preview} className="fm-live-row" data-state={item.status} data-local-task={localTask} aria-label={info} role="group">
    <span className="sr-only" role="status">{info}</span>
    {face && <MemberPortrait {...face} size={24} />}
    {frame && failedFrame !== frame && <img alt="最新自检帧" src={frame} onError={() => setFailedFrame(frame)} />}
    <Button variant="ghost" className="fm-live-info" aria-label={label + '，' + info}
      disabled={!project && !item.destination} onClick={() => open(item)}>
      {subject && <b>{subject}</b>}
      <span>{message}</span>
    </Button>
    {at != null && <time>{formatRecentTime(new Date(at).toISOString())}</time>}
    {progress != null && <span>{Math.round(progress * 100)}%</span>}
    {item.status === 'running' && !!item.startedAt && <Elapsed start={item.startedAt} />}
    {task && project && item.status !== 'done' && item.status !== 'failed' && <TaskActions task={task} dismiss={dismiss} />}
    {isUpdate && !at && <Button size="xs" onClick={() => open(item)}>查看详情</Button>}
    {download && <Button size="xs" disabled={pending} onClick={() => void run(() => download())}>下载更新</Button>}
    {stop && <Button variant="outline" size="xs" disabled={pending} onClick={() => void run(async () => stop())}>停止</Button>}
    {error && <small role="alert">{error}</small>}
  </div>
}

export function Elapsed({ start }: { start: number }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const refresh = () => setNow(Date.now())
    const timer = window.setInterval(refresh, 1000)
    return () => window.clearInterval(timer)
  }, [])
  const total = Math.max(0, Math.floor((now - start) / 1000))
  const two = (n: number) => String(n).padStart(2, '0')
  return <span className="fm-island-time" role="timer">{two(Math.floor(total / 60))}:{two(total % 60)}</span>
}

/** 当前任务、并行播放和会话历史沿同一条轨道逐项切换，动作始终绑定正在阅读的任务。 */
export function IslandRail({ feed, projects, current, open, playback, close }: {
  feed: IslandFeed; projects: ProjectSummary[]; current?: Activity; open: Open; playback: boolean; close: () => void
}) {
  // 显式点名可直达在主行被父回合收拢的委托，仍按任务身份执行原有操作。
  const live = [...feed.items, ...feed.all.filter(i => i.ambient || (i.id === current?.id && !feed.items.includes(i)))]
  const history = feed.history.filter(h => !live.some(i => i.id === h.id))
  const entries = [...live, ...history]
  const ids = entries.map(i => i.id)
  if (playback) ids.push('player')
  const [id, setId] = useState(current?.id ?? (playback ? 'player' : ids[0]))
  const index = Math.max(0, ids.indexOf(id))
  const item = entries[index]
  const at = history.find(h => h.id === item?.id)?.at
  const step = (by: number) => setId(ids[(index + by + ids.length) % ids.length])
  const multiple = ids.length > 1
  const rail = useRef<HTMLDivElement>(null)
  useEffect(() => { rail.current?.focus({ preventScroll: true }) }, [])
  return <div ref={rail} tabIndex={-1} className="fm-island-rail" data-commission={!!item?.task} role="group" aria-label="创作实况" onKeyDown={event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.stopPropagation()
    event.preventDefault()
    rail.current?.focus({ preventScroll: true })
    if (multiple) step(event.key === 'ArrowRight' ? 1 : -1)
  }}>
    {multiple && <Button size="icon-xs" variant="ghost" className="fm-live-prev" aria-label="上一条实况" onClick={() => step(-1)}>
      <UiIcon icon={SemIcons.chevronLeft} size="sm" />
    </Button>}
    <div className="fm-live-track" key={item?.id ?? 'player'} onClickCapture={event => {
      // 按钮提交后可能立即禁用或消失，先把焦点留在实况行，Esc 和左右键仍能接续。
      if ((event.target as Element).closest('.fm-live-row button:not(.fm-live-info)')) {
        rail.current?.focus({ preventScroll: true })
      }
    }}>
      {at != null && <UiIcon icon={SemIcons.history} size="sm" />}
      {item ? <LiveRow item={item} project={projects.find(p => p.id === item.projectId)}
        at={at} open={open} dismiss={() => feed.dismiss(item.id)} />
        : playback ? <IslandPlayback onReturn={projectId => open({ projectId })} /> : <span>暂无动态</span>}
    </div>
    {multiple && <Button size="xs" variant="ghost" aria-label="下一条实况" onClick={() => step(1)}>
      <span className="fm-live-count">{index + 1}/{ids.length}</span><UiIcon icon={SemIcons.chevronRight} size="sm" />
    </Button>}
    <Button size="icon-xs" variant="ghost" className="fm-live-exit" aria-label="退出实况" onClick={close}><UiIcon icon={SemIcons.undo} size="sm" /></Button>
  </div>
}
