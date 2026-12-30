import { useLayoutEffect, useRef, useState } from 'react'
import { useScrollFollow } from '@/features/chat/hooks/thread/useScrollFollow'
import { HintTooltip } from '@/shared/ui/tooltip'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { useAgents } from '../agents/context'
import { threadOf } from '../model/botModel'
import type { dialogueEntries } from '../model/dialogue'
import { identity } from '../model/team'
import type { Bot, BotAdoption, BotsPageProps } from '../model/types'
import { MemberFace } from './BotParts'
import { ConversationTask } from './ConversationTask'
import type { Crew } from './crewContext'
import { Activity, Answer, ApprovalSlot, Question } from './Dialogue'
import { useBotReplies } from './useBotThread'
import { RunReply } from './RunReply'

const greetings: Record<string, [string, string, string]> = {
  script: ['告诉我想拍什么、片子多长，我来安排画面和口播。', '设计开场的三秒', '写一版完整分镜'],
  polish: ['把原稿发给我，我来试试怎样念起来更自然。', '改成日常口吻', '压缩成 30 秒口播'],
  visual: ['给我一段场景描述，一起定下光线、色彩和构图。', '试试柔和胶片感', '用自然光拍出层次'],
  review: ['把你的疑问告诉我，我会对照项目里的文字资料帮你审稿。', '检查开头的节奏', '找出叙事断点'],
  subtitle: ['贴一段文稿给我，我来安排字幕的停顿和换行。', '每行最多 16 字', '只断句，不改原文'],
  architect: ['发来技能说明，我帮你梳理接入条件和制作步骤。', '检查依赖和限制', '列出每步的输入和交付物'],
}

type Props = {
  member: Bot
  registry: string
  projectId: string
  entries: ReturnType<typeof dialogueEntries>
  crew: Crew
  adoptions: BotAdoption[]
  targetKey?: string
  disabled: boolean
  onOpen: BotsPageProps['onOpenRun']
  onLocate: BotsPageProps['onLocate']
  suggest?: (idea: string) => void
  quote?: (id: string) => void
  send?: (text: string) => void
}

export function ProjectDialogue({ member, projectId, entries, registry, adoptions, targetKey, disabled, onOpen, onLocate, crew, suggest, quote, send }: Props) {
  const { active } = useAgents()
  const pending = active?.projectId === projectId && active.domain === 'studio' &&
    (active.memberId ? active.memberId === member.id : active.registryId === registry) ? active : undefined
  const owner = entries.find(e => e.key === pending?.entryKey)
  const tail = pending && !owner
  const scroller = useRef<HTMLDivElement>(null)
  const target = useRef<HTMLElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const fixed = useRef<HTMLDivElement>(null)
  const [followNew, resume] = useState(false)
  const anchored = !!targetKey && !followNew
  const { away, toBottom } = useScrollFollow(scroller, anchored ? fixed : content,
    anchored ? null : JSON.stringify(['bot', projectId, member.id]), '[data-question-form-interactive="true"]')
  const [all, reveal] = useState(false)
  const intro = member.templateId && Object.hasOwn(greetings, member.templateId) ? greetings[member.templateId] : undefined
  const [welcome, ...ideas] = intro ?? [identity(member).specialty || '把这次的任务交给我吧。']
  const missing = !!targetKey && !entries.some(entry => entry.key === targetKey)
  const start = all || (targetKey && !missing) || owner ? 0 : Math.max(entries.length - 6, 0)
  const current = threadOf(member, projectId)
  const visible = entries.slice(start)
  const runs = visible.flatMap(e => 'run' in e ? [e.run] : [])
  const history = useBotReplies(projectId, runs)
  const latest = runs.at(-1)
  const nextInSession = new Map<string, string>()
  const following = new Map<string, string>()
  for (const row of runs.slice().reverse()) {
    const next = following.get(row.sessionId)
    if (next) nextInSession.set(row.id, next)
    following.set(row.sessionId, row.userText)
  }
  const approval = pending && (pending.phase === 'approval'
    ? <ApprovalSlot project={projectId} member={member.id} registry={registry} />
    : <Activity>{pending.delegation ? '正在发送' : pending.step}</Activity>)
  // 深链打开时优先定位来源。新发消息后恢复与工作台相同的贴底跟随。
  if (tail && anchored) resume(true)
  const sent = tail ? pending.id : undefined
  useLayoutEffect(() => {
    if (sent) toBottom()
  }, [sent, toBottom])
  useLayoutEffect(() => {
    const el = scroller.current
    if (anchored && el && target.current) el.scrollTop = target.current.offsetTop - 16
  }, [targetKey, missing, anchored])
  return <div className="agent-thread">
    <div className="agent-dialogue" aria-label="项目对话" role="region" ref={scroller}>
      <div ref={content} className="agent-messages">
        {!missing && !entries.length && !tail && <div className="agent-hello">
          <MemberFace bot={member} size={48} />
          <h2>你好，我是{identity(member).name}</h2>
          <p>{welcome}</p>
          {suggest && ideas.length > 0 && <div>{ideas.map(idea =>
            <Button key={idea} size="sm" variant="ghost" onClick={() => suggest(idea)}>{idea}<UiIcon icon={SemIcons.external} size="xs" /></Button>,
          )}</div>}
        </div>}
        {start > 0 && <Button variant="ghost" size="xs" className="agent-earlier" onClick={() => reveal(true)}>
          <UiIcon icon={SemIcons.history} size="xs" />更早的对话
        </Button>}
        {history.error && <div className="agent-earlier" role="alert">部分执行过程未能读回
          <Button variant="ghost" size="xs" onClick={history.retry}>重新读取</Button>
        </div>}
        {visible.map((entry, i) => {
          const previous = entries[start + i - 1]
          const row = 'run' in entry ? entry.run : undefined
          const task = 'task' in entry ? entry.task : undefined
          const previousSession = i && 'run' in previous ? previous.run.sessionId : current
          const location = task && { projectId, sessionId: task.sessionId, trackId: task.trackId }
          return <article key={entry.key} className="agent-turn" data-run-id={row?.id} data-task-id={task?.taskId}
            ref={entry.key === targetKey ? target : undefined}>
            {row && row.sessionId !== previousSession &&
              <p className="agent-session-label">{row.sessionId === current ? '当前会话' : '历史会话'}</p>}
            {row && <RunReply member={member} row={row} saved={history.reply(row)} onLocate={onLocate}
              nextUserText={nextInSession.get(row.id)} isLast={row === latest && row.sessionId === current}
              send={row === latest && row.sessionId === current ? send : undefined} disabled={disabled} onOpen={onOpen} quote={quote} suggest={suggest}
              adopted={adoptions.some(a => a.botId === member.id && a.projectId === projectId && a.runId === row.id)} />}
            {task && location && <Answer member={member} time={task.updatedAt}>
              <ConversationTask task={task} crew={{ ...crew, seek: seconds => onLocate({ ...location, seconds }) }}
                locate={() => onLocate(location)} />
            </Answer>}
            {entry === owner && <div className="agent-in-response">{approval}</div>}
          </article>
        })}
        {missing && <article ref={target} role="status">{targetKey.startsWith('task:') && !crew.roster
          ? crew.error || '正在读取任务…' : '本项目中找不到指定的委托记录。'}</article>}
        {tail && <article className="agent-turn">
          {pending.delegation && pending.detail && <Question text={pending.detail} />}
          <Answer member={member}>{approval}</Answer>
        </article>}
      </div>
    </div>
    {away && <HintTooltip label="回到最新"><Button className="agent-follow" variant="outline" size="icon-sm"
      aria-label="回到最新" onClick={() => { resume(true); toBottom('smooth') }}>
      <UiIcon icon={SemIcons.arrowDown} size="sm" />
    </Button></HintTooltip>}
  </div>
}
