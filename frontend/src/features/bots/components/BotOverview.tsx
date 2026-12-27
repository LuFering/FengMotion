import { useState } from 'react'
import { isFormAnswersMessage } from '@/features/chat/model/questionForm'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { fmtDay } from '@/shared/lib/status'
import { Button } from '@/shared/ui/button'
import { SegmentedControl } from '@/shared/ui/segmented-control'
import { HintTooltip } from '@/shared/ui/tooltip'
import { identity } from '../model/team'
import { BOT_STAGE_LABEL, type Bot, type BotAdoption, type BotRun } from '../model/types'
import { projectTaskAbility, type ProjectBotTask } from '../model/projectTasks'
import { ProjectTaskLink } from './ProjectTask'
import { MemberFace } from './BotParts'
import { fmtHm, fmtStamp, OUTPUT_LABEL, plainFirstLine, runStateView } from './botFormat'

const tabs = [
  { value: 'tasks', label: '任务', icon: <UiIcon icon={SemIcons.listView} size="sm" /> },
  { value: 'adopted', label: '已采用', icon: <UiIcon icon={SemIcons.archive} size="sm" /> },
  { value: 'role', label: '专长', icon: <UiIcon icon={SemIcons.sparkles} size="sm" /> },
] as const

/** 仅列出本项目、本成员的真实回合。旧回合淘汰后仍保留采用记录。 */
export function BotOverview({ delegated = [], dispatchError, reload, onTask, bot, projectName, runs, adoptions, running, assigning, onEdit, onAssign, onHandoff, onOpenRun, onClose }: {
  delegated: ProjectBotTask[]
  dispatchError?: string
  reload: () => void
  onTask: (task: ProjectBotTask) => void
  bot: Bot
  projectName: string
  runs: BotRun[]
  adoptions: BotAdoption[]
  running: boolean
  assigning: boolean
  onEdit: () => void
  onAssign: () => void
  onHandoff: (runId: string) => void
  onOpenRun: (run: BotRun) => void
  onClose: () => void
}) {
  const [tab, setTab] = useState<typeof tabs[number]['value']>('tasks')
  const member = identity(bot)
  const ability = projectTaskAbility(bot)
  const applied = delegated.filter((task) => task.state === 'applied')
  const taskLink = (task: ProjectBotTask) => <ProjectTaskLink key={task.taskId} task={task} onOpen={() => onTask(task)} />
  const groups = new Map<string, BotRun[]>()
  // 运行按时间倒序。和消息气泡一样，只认同一会话紧随提问的回答。
  const answered = new Set<string>()
  const following = new Map<string, BotRun>()
  for (const run of runs) {
    const next = following.get(run.sessionId)
    if (run.state === 'awaiting_info' && next && isFormAnswersMessage(next.prompt)) answered.add(run.id)
    following.set(run.sessionId, run)
    const day = fmtDay(run.startedAt)
    const group = groups.get(day) ?? []
    group.push(run)
    groups.set(day, group)
  }

  return (
    <>
      <Button type="button" className="bt-overview-close" variant="ghost" size="icon-sm" aria-label="收起角色资料" onClick={onClose}>
        <UiIcon icon={SemIcons.close} size="sm" />
      </Button>
      <div className="bt-overview-scroll">
        <header className="bt-portrait">
          <div>
            <MemberFace bot={bot} size={80} />
            <HintTooltip label="编辑 Bot 资料" side="bottom">
              <Button type="button" variant="ghost" size="icon-sm" aria-label="编辑 Bot 资料" onClick={onEdit}>
                <UiIcon icon={SemIcons.edit} size="sm" />
              </Button>
            </HintTooltip>
          </div>
          <h2>{member.title}</h2>
          <p><UiIcon icon={SemIcons.folder} size="xs" /><span>{projectName}</span></p>
        </header>
        <SegmentedControl className="bt-overview-tabs" ariaLabel="角色资料" options={[...tabs]} value={tab} onChange={setTab} />
        {tab === 'tasks' && (
          <section aria-label="项目任务">
            {ability && dispatchError && <div className="bt-inline" data-tone="error" role="alert">
              <span>工作台任务读取失败 · {dispatchError}</span>
              <Button type="button" variant="ghost" size="xs" onClick={reload}>重新读取</Button>
            </div>}
            {!!delegated.length && <div className="bt-delegated">
              <h3>工作台派遣</h3>
              {delegated.slice(0, 3).map(taskLink)}
              {delegated.length > 3 && <details><summary>更早的派遣 · {delegated.length - 3} 项<UiIcon icon={SemIcons.chevronDown} size="xs" /></summary>
                {delegated.slice(3).map(taskLink)}
              </details>}
            </div>}
            <div className="bt-duty">
              <div><h3>{ability ? '手动分配' : bot.deliverable || '项目任务'}</h3><p>{member.specialty || BOT_STAGE_LABEL[bot.stage]}</p></div>
              <Button type="button" variant="ghost" size="sm" onClick={onAssign} disabled={running}>
                {running ? '进行中' : assigning ? '继续分配' : '分配任务'}
              </Button>
            </div>
            {!runs.length && <p className="bt-overview-empty">{ability ? '还没有任务记录，手动分配后会在这里显示进度。' : '还没有任务记录，分配后会在这里显示进度。'}</p>}
            {[...groups].map(([day, items]) => (
              <details open key={day}>
                <summary>{day}<UiIcon icon={SemIcons.chevronDown} size="xs" /></summary>
                {items.map((run) => {
                  const adopted = adoptions.some((a) => a.runId === run.id)
                  const state = adopted ? { s: 'done', label: '已采用' }
                    : answered.has(run.id) ? { s: 'done', label: '已回答' } : runStateView(run.state)
                  return (
                    <Button key={run.id} type="button" variant="ghost" className="bt-record" onClick={() => onOpenRun(run)}>
                      <span className="bt-record-icon"><UiIcon icon={run.turn === 'brief' ? SemIcons.fileText : SemIcons.text} size="sm" /></span>
                      <span><b>{plainFirstLine(run.userText) || bot.deliverable || '项目任务'}</b>
                        <small><i className="fm-dot" data-s={state.s} aria-hidden="true" />{state.label} · {fmtHm(run.startedAt)}</small>
                      </span>
                      <UiIcon icon={SemIcons.external} size="xs" /><span className="sr-only">在工作台打开</span>
                    </Button>
                  )
                })}
              </details>
            ))}
          </section>
        )}
        {tab === 'adopted' && (
          <section aria-label="已采用的成果">
            {!!applied.length && <div className="bt-delegated"><h3>工作稿</h3>{applied.map(taskLink)}</div>}
            {!adoptions.length && !applied.length && <p className="bt-overview-empty">采用到《{projectName}》的成果会保存在这里。</p>}
            {adoptions.map((item) => {
              const run = runs.find((r) => r.id === item.runId)
              const content = <>
                <span className="bt-record-icon"><UiIcon icon={SemIcons.checkSquare} size="sm" /></span>
                <span><b>{plainFirstLine(item.heading)}</b><small>{fmtStamp(item.adoptedAt)}</small></span>
              </>
              return run ? (
                <div className="bt-adopted-entry" key={item.id}>
                  <Button type="button" variant="ghost" className="bt-record" onClick={() => onOpenRun(run)}>
                    {content}<UiIcon icon={SemIcons.external} size="xs" /><span className="sr-only">在工作台打开</span>
                  </Button>
                  {run.state === 'completed' && run.reply?.trim() && (
                    <HintTooltip label="分工协作" side="top">
                      <Button type="button" variant="ghost" size="icon-sm" aria-label={`分工协作 · ${plainFirstLine(item.heading)}`}
                              onClick={() => onHandoff(run.id)}>
                        <UiIcon icon={SemIcons.branch} size="sm" />
                      </Button>
                    </HintTooltip>
                  )}
                </div>
              ) : <div key={item.id} className="bt-record">{content}</div>
            })}
          </section>
        )}
        {tab === 'role' && (
          <section className="bt-expertise" aria-label="角色专长">
            {ability && <><h3>工作台派遣 · {ability.title}</h3><p>{ability.description}</p></>}
            <h3>{ability ? '手动分配' : BOT_STAGE_LABEL[bot.stage]}</h3>
            <p>{member.specialty || bot.greeting}</p>
            <h3>交付内容</h3>
            <p>{bot.deliverable || '按你的要求创作'} · {OUTPUT_LABEL[bot.outputMode]}</p>
            {!!bot.inputs.length && <>
              <h3>需要你提供</h3>
              <p>{bot.inputs.map((i) => i.label + (i.required ? '' : '（可选）')).join('、')}</p>
            </>}
          </section>
        )}
      </div>
    </>
  )
}
