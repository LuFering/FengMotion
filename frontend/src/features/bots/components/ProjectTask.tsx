import { TaskReceipt } from './TaskReceipt'
import { CrewCard } from './CrewCards'
import type { Crew } from './crewContext'
import { useState } from 'react'
import { isApiError } from '@/api/errors'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { errorMessage } from '@/shared/lib/errorMessage'
import { Button } from '@/shared/ui/button'
import { canApplyTask, canCancelTask, projectFileLabel, projectTaskSource, projectTaskState, projectTaskTitle, roleFor, type ProjectBotTask } from '../model/projectTasks'
import type { Bot } from '../model/types'
import type { TaskAction } from '../services/projectTasks'
import { identity } from '../model/team'
import { MemberFace } from './BotParts'
import { fmtStamp } from './botFormat'

const icons = { environment: SemIcons.scan, architect: SemIcons.terminal, script: SemIcons.fileText, polish: SemIcons.text, subtitle: SemIcons.text, visual: SemIcons.image, review: SemIcons.film }

export function ProjectTaskLink({ task, onOpen, expanded, projectName }: {
  task: ProjectBotTask
  onOpen: () => void
  expanded?: boolean
  projectName?: string
}) {
  const state = projectTaskState(task)
  return (
    <Button type="button" variant="ghost" className="bt-dispatch-link" onClick={onOpen} aria-expanded={expanded}>
      <span className="bt-record-icon"><UiIcon icon={icons[roleFor(task)]} size="md" /></span>
      <span>
        <b>{projectTaskTitle(task)}{projectName && ' · ' + projectName}</b>
        <small><i className="fm-dot" data-s={state.s} aria-hidden="true" />{state.label} · {projectTaskSource(task)}
          {projectName && <span>{task.question || task.summary || '工作台派遣'}</span>}
        </small>
      </span>
      <time dateTime={task.updatedAt}>{fmtStamp(task.updatedAt)}</time>
      <UiIcon icon={SemIcons.chevronRight} size="xs" />
    </Button>
  )
}

/** 操作限定于此项目的这一项服务端派遣。追问和再次派遣都回原会话。 */
export function ProjectTaskDetails({ task, bot, projectName, onChange, onOpen, onClose, onBack, stale, crew }: {
  crew?: Crew
  task: ProjectBotTask
  bot: Bot
  projectName: string
  onChange: (task: ProjectBotTask, action: TaskAction) => Promise<void>
  onOpen: () => void
  onClose: () => void
  onBack: () => void
  stale: boolean
}) {
  const state = projectTaskState(task)
  const [pending, setPending] = useState<TaskAction>()
  const [failure, setFailure] = useState<{ message: string; state: ProjectBotTask['state']; sourceChanged: boolean }>()
  const error = failure?.state === task.state ? failure : undefined
  const submit = async (action: TaskAction) => {
    if (pending || stale) return
    setPending(action)
    setFailure(undefined)
    try {
      await onChange(task, action)
    } catch (reason) {
      const sourceChanged = action === 'apply' && isApiError(reason) && reason.details?.rawCode === 'source_changed'
      setFailure({ state: task.state, sourceChanged, message: errorMessage(reason, action === 'apply' ? '没能应用到工作稿' : '没能停止任务') })
    } finally {
      setPending(undefined)
    }
  }
  const waiting = task.state === 'awaiting_info' && !task.answered
  const retry = error?.sourceChanged || task.state === 'interrupted' || task.state === 'failed' || task.state === 'cancelled'
  const files = task.changedFiles ?? []
  const abbreviated = files.filter((file) => projectFileLabel(task, file) !== file)
  return (
    <>
      <header className="bt-flow-head">
        <MemberFace bot={bot} size={40} />
        <div>
          <h2>{task.botName ?? identity(bot).name} · {projectTaskTitle(task)}</h2>
          <p>{projectTaskSource(task)} · {fmtStamp(task.updatedAt)}</p>
        </div>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="收起派遣详情" onClick={onClose}>
          <UiIcon icon={SemIcons.close} size="sm" />
        </Button>
      </header>
      <section className="bt-flow-summary" aria-label="工作台派遣详情">
        {crew && task.manual ? <CrewCard key={task.taskId} task={task} crew={crew} /> : <>
        <div className="bt-flow-state" role="status"><i className="fm-dot" data-s={state.s} aria-hidden="true" />{state.label}</div>
        <p className="bt-flow-project"><UiIcon icon={SemIcons.folder} size="xs" />{projectName}</p>
        {task.summary && task.summary !== task.question && <p>{task.summary}</p>}
        {task.question && <div>{!waiting && <h3>原问题</h3>}<p>{task.question}</p>
          {!!task.choices?.length && <ul>{task.choices.map((choice, index) => <li key={index}>{choice}</li>)}</ul>}
        </div>}
        <TaskReceipt task={task} />
        {task.error && task.error !== task.summary && <p className="bt-err">{task.error}</p>}
        {task.copy && <div><h3>成员稿件</h3><p>{task.copy}</p></div>}
        {task.track && <div><h3>原字幕轨</h3><p>{task.track}{!!task.maxChars && ' · 每行最多 ' + task.maxChars + ' 字'}</p></div>}
        {task.replacement && <div><h3>{task.match === 'expectedSha256' ? '指纹匹配的原件' : '指定的替代图片'}</h3><p>{task.replacement}</p></div>}
        {!!files.length && <div><h3>{task.state === 'applied' ? '已写入工作稿' : '涉及文件'}</h3>
          <ul>{files.map((file) => <li key={file}>{projectFileLabel(task, file)}</li>)}</ul>
        </div>}
        {!!task.frames?.length && <div><h3>试渲帧</h3><p className="num">{task.frames.join('、')}</p></div>}
        {stale && <p className="bt-warn" role="status">暂时无法更新任务，已暂停操作。</p>}
        {error && <p className="bt-err" role="alert">{error.message}</p>}
        <div className="bt-flow-buttons">
          {canApplyTask(task) && !error?.sourceChanged && <Button size="sm" type="button" className="bt-adopt-btn" disabled={!!pending || stale} onClick={() => void submit('apply')}>
            <UiIcon icon={SemIcons.check} size="sm" />{pending === 'apply' ? '正在应用…' : '采用到工作稿'}
          </Button>}
          {canCancelTask(task) && <Button size="sm" type="button" variant="outline" disabled={!!pending || stale} onClick={() => void submit('cancel')}>
            <UiIcon icon={SemIcons.stop} size="xs" />{pending === 'cancel' ? '正在停止…' : '停止任务'}
          </Button>}
          <Button size="sm" variant={waiting ? 'default' : 'ghost'} className={waiting ? 'bt-adopt-btn' : undefined} type="button" onClick={onOpen}>
            {waiting ? '去工作台回答' : retry ? '回工作台重新派遣' : '查看来源对话'}<UiIcon icon={SemIcons.external} size="sm" />
          </Button>
        </div>
        </>}
        {(task.sourceHash || abbreviated.length > 0) && <details className="bt-fingerprints">
          <summary>{abbreviated.length ? '文件路径和指纹' : '文件指纹'}<UiIcon icon={SemIcons.chevronDown} size="xs" /></summary>
          {abbreviated.map((file) => <p key={file}><code>{file}</code></p>)}
          {task.sha256 && <p>图片 <code>{task.sha256}</code></p>}
          {task.sourceHash && <p>输入 <code>{task.sourceHash}</code></p>}
          {task.afterHash ? <p>应用后 <code>{task.afterHash}</code></p> : task.candidateHash && <p>交付 <code>{task.candidateHash}</code></p>}
        </details>}
      </section>
      <Button size="sm" type="button" variant="ghost" className="bt-flow-toggle" onClick={onBack}>
        <UiIcon icon={SemIcons.history} size="sm" />全部任务记录
      </Button>
    </>
  )
}
