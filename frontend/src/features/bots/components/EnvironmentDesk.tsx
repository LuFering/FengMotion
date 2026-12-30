import { useEffect, useRef, useState } from 'react'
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
import { parseEnvironment } from '../agents/commands'
import { useSendShortcut } from '@/features/chat/hooks/composer/useSendShortcut'
import { useScoutOrder } from './useScoutOrder'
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
  const preferred = selected || targetTask?.envId
  const item = preferred ? items?.find(e => e.id === preferred) : target && !targetTask ? undefined : items?.[0]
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
  const { send, busy, error } = useScoutOrder(crew, item?.id ?? '', item?.name)
  const { specialists, registry, active } = useAgents()
  const feed = useRef<HTMLDivElement>(null)
  const blocked = !!active || busy || !!crew.error || !!failure || specialists.environment.policy === 'deny' || !crew.roster?.environment
  const focus = useRef<HTMLDivElement>(null)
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
  }, [project, version, dialog, retry])
  const history = crew.items.filter(t => t.projectId === project && t.botId === 'environment').reverse()
  const latest = history.at(-1)?.taskId
  useEffect(() => {
    const el = feed.current
    if (!el) return
    if (target && target !== located.current) {
      if (!focus.current || !items) return
      located.current = target
      focus.current.scrollIntoView({ block: 'nearest' })
    } else if (latest) el.scrollTop = el.scrollHeight
  }, [latest, target, version, items])
  const submitText = async () => {
    if (blocked || !text.trim()) return
    const cmd = parseEnvironment(text, project)
    if (typeof cmd === 'string') { report(cmd); return }
    if (!cmd) {
      if (!item || unavailable) { report('请先挂载环境，例如「把 FengMotion 环境挂到这个项目里」。'); return }
      submit('advisory')
      return
    }
    try {
      await registry.environment({ ...cmd, query: cmd.query || (cmd.kind !== 'environment.attach' ? item?.id ?? '' : '') }, text.trim(), true)
      change('', text)
    } catch (e) { report(errorMessage(e, '委托未完成')) }
  }
  const submit = (mode: 'capture' | 'advisory') => void send(text.trim(), { mode }, () => change('', text))
  return <>
    <div className="bt-scout-desk agent-dialogue" ref={feed} aria-label="析境对话">
      <div className="bt-scout-content">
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
            <ScoutPanel key={item.id} item={item} project={project} crew={crew} draft={blocked ? undefined : { text, change: placeQuote }} />
          </div>}

        {crew.error && <p role="alert">连接中断 <Button variant="ghost" size="xs" onClick={crew.reload}>重新连接</Button></p>}
        {history.map(task => <div key={task.taskId} data-task={task.taskId} ref={task.taskId === target ? focus : undefined}>
          {task.upstreamInput?.requirement && <Question text={task.upstreamInput.requirement} />}
          <Answer member={member} time={task.updatedAt}>
            <ConversationTask task={task} crew={crew} locate={() => details(task)} />
          </Answer>
        </div>)}
        <ApprovalSlot project={project} member={member.id} registry="environment" />
      </div>
    </div>
    <div className="bt-scout-composer">
      <Textarea ref={field} aria-label="向析境提问" rows={2} maxLength={8000} disabled={blocked} value={text}
        onChange={e => { setQuote(undefined); change(e.target.value) }}
        {...compositionProps} onKeyDown={e => onSendKeyDown(e, submitText)}
        placeholder="挂载环境、刷新并查看变更，或询问析境…" />
      <div className="bt-scout-row">
        {error || failureMessage ? <small role="alert">{error || failureMessage}</small> : quoted && <div className="bt-scout-undo">
          <small role="status"><UiIcon icon={SemIcons.check} size="xs" />已引用</small>
          <Button size="xs" variant="ghost" disabled={blocked} onClick={() => {
            change(quoted.prior, quoted.next)
            setQuote(undefined)
            field.current?.focus({ preventScroll: true })
          }}>撤销引用</Button>
        </div>}
        <BotModelButton member={member} disabled={busy} />
        <Button size="sm" variant="outline" disabled={blocked || !text.trim() || unavailable || !item?.liveUrl} onClick={() => submit('capture')}>按描述补采</Button>
        <Button size="sm" disabled={blocked || !text.trim()} onClick={() => void submitText()}>{parseEnvironment(text, project) ? '发送给析境' : '询问析境'}</Button>
      </div>
    </div>
    <CrewContext value={crew}>
      <EnvironmentInjectDialog projectId={project} open={dialog} onOpenChange={setDialog} />
    </CrewContext>
  </>
}
