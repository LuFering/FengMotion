import { useEffect, useRef, useState } from 'react'
import { useScrollFollow } from '@/features/chat/hooks/thread/useScrollFollow'
import { studioHttpApi } from '@/api'
import { listProjectEnvironments, type ProjectEnvironmentItem } from '@/api/projectEnvironments'
import { EnvironmentInjectDialog } from '@/features/workbench/components/EnvironmentInjectDialog'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { Textarea } from '@/shared/ui/textarea'
import { MenuSelect } from '@/shared/components/MenuSelect'
import { errorMessage } from '@/shared/lib/errorMessage'
import { scoutChange, scoutText, updateScoutDraft } from '../model/scout'
import { scoutDraftKey, setDrafts, useBotDrafts } from '../model/botDrafts'
import type { Bot } from '../model/types'
import type { ProjectBotTask } from '../model/projectTasks'
import { CrewContext, type Crew } from './crewContext'
import { BotModelButton } from './BotModelButton'
import { useAgents } from '../agents/context'
import { ConversationTask } from './ConversationTask'
import { Question, Answer, ApprovalSlot } from './Dialogue'
import { SessionTurn } from './SessionTurn'
import { useSendShortcut } from '@/features/chat/hooks/composer/useSendShortcut'
import { ScoutPanel } from './ScoutPanel'

export function EnvironmentDesk({ member, project, crew, target, details }: {
  member: Bot
  project: string; crew: Crew; target?: string
  details: (task: ProjectBotTask) => void
}) {
  const [items, setItems] = useState<ProjectEnvironmentItem[]>()
  const [failure, setFailure] = useState('')
  const [dialog, setDialog] = useState(false)
  const [selected, setSelected] = useState('')
  const [quote, setQuote] = useState<{ env: string; prior: string; next: string }>()
  const field = useRef<HTMLTextAreaElement>(null)
  const [retry, setRetry] = useState(0)
  const version = scoutChange(crew.items)
  const targetTask = crew.items.find(t => t.projectId === project && t.taskId === target && t.botId === 'environment')
  const { specialists, sessions, active, scope } = useAgents()
  const turns = sessions.items.filter(t => t.actor === 'environment' && t.projectId === project)
  const linked = turns.find(t => t.requestId === target)?.steps.findLast(step => step.result?.envId)?.result
  const preferred = selected || targetTask?.envId || linked?.envId
  const item = preferred ? items?.find(e => e.id === preferred) : items?.[0]
  const { drafts } = useBotDrafts()
  const draftKey = scoutDraftKey(project)
  const firstId = items?.[0]?.id
  const draftId = item?.id ?? 'pending'
  const text = scoutText(drafts[draftKey], draftId, firstId)
  const [failureMessage, report] = useState('')
  const { compositionProps, onSendKeyDown } = useSendShortcut()
  const [expanded, setShowFacts] = useState<boolean>()
  const showFacts = expanded ?? (!target && !!item?.liveCaptures?.length)
  const located = useRef<string>(undefined)
  const unavailable = item?.syncStatus === 'source_missing' || item?.syncStatus === 'unlinked'
  const change = (value: string, submitted?: string) => {
    report('')
    setDrafts(old => {
      const current = old[draftKey]
      if (submitted !== undefined && scoutText(current, draftId, firstId) !== submitted) return old
      return { ...old, [draftKey]: updateScoutDraft(current, draftId, firstId, value) }
    })
  }
  const quoted = item && quote?.env === item.id && quote.next === text ? quote : undefined
  const placeQuote = (next: string) => {
    if (!item) return
    setQuote({ env: item.id, prior: text, next })
    change(next)
  }
  useEffect(() => {
    if (!quoted || !field.current) return
    field.current.focus({ preventScroll: true })
    field.current.setSelectionRange(text.length, text.length)
    field.current.scrollTop = field.current.scrollHeight
  }, [quoted, text])
  const [sending, setSending] = useState(false)
  const busy = sending || sessions.busy('environment')
  const newFacts = sessions.items.findLast(t => t.steps.some(s => s.result?.authority === 'fact' &&
    ['env_attach', 'env_refresh', 'env_capture'].includes(s.tool)))
  const feed = useRef<HTMLDivElement>(null)
  const blocked = !!active || busy || specialists.environment.policy === 'deny' || scope.projectId !== project
  const content = useRef<HTMLDivElement>(null)
  const { toBottom } = useScrollFollow(feed, content, 'environment/' + project, '.agent-approval')
  useEffect(() => {
    const controller = new AbortController()
    void listProjectEnvironments(studioHttpApi().http, project, controller.signal).then(data => {
      if (controller.signal.aborted) return
      setItems(data.items)
      setFailure('')
    }, cause => {
      if (!controller.signal.aborted) setFailure(errorMessage(cause, '读取环境失败'))
    })
    return () => controller.abort()
  }, [project, version, dialog, retry, newFacts?.requestId, newFacts?.steps.length, newFacts?.state])
  const entries = [
    ...crew.items.filter(t => t.projectId === project && t.botId === 'environment')
      .map(task => ({ time: task.startedAt ?? Date.parse(task.updatedAt), task })),
    ...turns.map(turn => ({ time: turn.createdAt, turn })),
  ].sort((a, b) => a.time - b.time)
  useEffect(() => {
    if (!items || !target || located.current === target) return
    const destination = Array.from(feed.current?.querySelectorAll('[data-task]') ?? []).find(node => node.getAttribute('data-task') === target)
    if (!destination) return
    located.current = target
    destination.scrollIntoView({ block: 'nearest' })
    destination.querySelector<HTMLElement>('.agent-approval')?.focus({ preventScroll: true })
  }, [target, items, entries.length])
  const submitText = async (capture = false) => {
    if (blocked || !text.trim()) return
    setSending(true)
    try {
      await sessions.send('environment', capture ? '请实拍当前授权环境。要求：' + text.trim() : text.trim(), { env: item?.id })
      change('', text)
      toBottom()
    } catch (e) { report(errorMessage(e, '委托未完成')) }
    finally { setSending(false) }
  }
  return <>
    <div className="bt-scout-desk agent-dialogue" ref={feed} aria-label="析境对话">
      <div className="bt-scout-content" ref={content}>
        <div className="bt-scout-row">
          {!!items?.length && <MenuSelect field ariaLabel="当前授权环境" label="" value={item?.id ?? ''} placeholder="选择授权环境" hint={item?.displaySource} onChange={id => { setQuote(undefined); setSelected(id); setShowFacts(undefined) }}
            options={items.map(e => ({ value: e.id, label: e.name }))} />}
          {item && !unavailable &&
            <Button size="sm" variant="ghost" aria-expanded={showFacts} onClick={() => setShowFacts(!showFacts)}>{showFacts ? '收起依据' : '查看依据'}</Button>}
          <Button size="sm" variant="outline" onClick={() => setDialog(true)}>{items?.length ? '管理环境' : '注入环境'}</Button>
        </div>
        {failure ? <p role="alert">{failure} <Button size="xs" variant="ghost" onClick={() => setRetry(v => v + 1)}>重试</Button></p>
          : !items ? <p>正在读取授权环境…</p> : !items.length ? <p>从环境源库挂载，或直接说「把 FengMotion 环境挂到这个项目里」。</p>
          : !item ? <p>{crew.roster ? '未找到原任务的授权环境，请重新选择。' : '正在核对原任务…'}</p>
          : !showFacts || unavailable ? <p>{item.name} · {item.staleReason || item.displaySource}</p> : <div className="bt-scout-source">
            <ScoutPanel key={item.id} item={item} project={project} crew={crew} onCaptured={updated => setItems(prev => prev?.map(e => e.id === updated.id ? updated : e))} draft={blocked ? undefined : { text, change: placeQuote }} />
          </div>}

        {crew.error && <p role="alert">历史委托连接中断 <Button variant="ghost" size="xs" onClick={crew.reload}>重新连接</Button></p>}
        {entries.map(entry => {
          if ('turn' in entry) return <SessionTurn key={entry.turn.requestId} turn={entry.turn} member={member} />
          const { task } = entry
          return <div key={task.taskId} data-task={task.taskId}>
            {task.upstreamInput?.requirement && <Question text={task.upstreamInput.requirement} />}
            <Answer member={member} time={task.updatedAt}>
              <ConversationTask task={task} crew={crew} locate={() => details(task)} />
            </Answer>
          </div>
        })}
        <ApprovalSlot project={project} member={member.id} registry="environment" />
      </div>
    </div>
    <div className="bt-scout-composer">
      <Textarea ref={field} aria-label="向析境提问" rows={2} maxLength={8000} disabled={blocked} value={text}
        onChange={e => { setQuote(undefined); change(e.target.value) }}
        {...compositionProps} onKeyDown={e => onSendKeyDown(e, () => submitText())}
        placeholder="挂载环境、刷新并查看变更，或询问析境…" />
      <div className="bt-scout-row">
        {failureMessage ? <small role="alert">{failureMessage}</small> : quoted && <div className="bt-scout-undo">
          <small role="status"><UiIcon icon={SemIcons.check} size="xs" />已引用</small>
          <Button size="xs" variant="ghost" disabled={blocked} onClick={() => {
            change(quoted.prior, quoted.next)
            setQuote(undefined)
            field.current?.focus({ preventScroll: true })
          }}>撤销引用</Button>
        </div>}
        <BotModelButton member={member} disabled={busy} />
        <Button size="sm" variant="outline" disabled={blocked || !text.trim() || unavailable || !item?.liveUrl} onClick={() => void submitText(true)}>按描述补采</Button>
        <Button size="sm" disabled={blocked || !text.trim()} onClick={() => void submitText()}>发送给析境</Button>
      </div>
    </div>
    <CrewContext value={crew}>
      <EnvironmentInjectDialog projectId={project} open={dialog} onOpenChange={setDialog} />
    </CrewContext>
  </>
}
