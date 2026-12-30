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
import { CrewCard } from './CrewCards'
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
  const text = item ? scoutText(drafts[draftKey], item.id, firstId) : ''
  const change = (value: string, submitted?: string) => {
    if (!item) return
    setDrafts(old => {
      const current = old[draftKey]
      if (submitted !== undefined && scoutText(current, item.id, firstId) !== submitted) return old
      return { ...old, [draftKey]: updateScoutDraft(current, item.id, firstId, value) }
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
  const { specialists } = useAgents()
  const blocked = busy || !!crew.error || !!failure || specialists.environment.policy === 'deny' || !crew.roster?.environment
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
  useEffect(() => {
    if (targetTask) focus.current?.scrollIntoView({ block: 'nearest' })
  }, [targetTask, item?.id])
  const history = crew.items.filter(t => t.projectId === project && t.botId === 'environment' && (!t.envId || t.envId === item?.id || t.taskId === target))
  const submit = (mode: 'capture' | 'advisory') => void send(text.trim(), { mode }, () => change('', text))
  return <>
    <div className="bt-scout-desk">
      <div className="bt-scout-content">
        <div className="bt-scout-row">
          {!!items?.length && <MenuSelect field ariaLabel="当前授权环境" label="" value={item?.id ?? ''} placeholder="选择授权环境" hint={item?.displaySource} onChange={id => { setQuote(undefined); setSelected(id) }}
            options={items.map(e => ({ value: e.id, label: e.name }))} />}
          {!item && <BotModelButton member={member} disabled={busy} />}
          <Button size="sm" variant="outline" onClick={() => setDialog(true)}>{items?.length ? '管理环境' : '注入环境'}</Button>
        </div>
        {failure ? <p role="alert">{failure} <Button size="xs" variant="ghost" onClick={() => setRetry(v => v + 1)}>重试</Button></p>
          : !items ? <p>正在读取授权环境…</p> : !items.length ? <p>先注入产品目录或设计资料。析境会列出事实和来源，建议单独保留在对话中。</p>
          : !item ? <p>{crew.roster ? '未找到原任务的授权环境，请重新选择。' : '正在核对原任务…'}</p>
          : <div className="bt-scout-source">
            <ScoutPanel key={item.id} item={item} project={project} crew={crew} draft={blocked ? undefined : { text, change: placeQuote }} />
          </div>}
        {!!history.length && <h3>勘景记录</h3>}
        {crew.error && <p role="alert">连接中断 <Button variant="ghost" size="xs" onClick={crew.reload}>重新连接</Button></p>}
        {history.map(task => <div key={task.taskId} data-task={task.taskId} ref={task.taskId === target ? focus : undefined}>
          {task.upstreamInput?.requirement && <p className="bt-scout-question">{task.upstreamInput.requirement}</p>}
          <CrewCard task={task} crew={crew} studio details={() => details(task)} />
        </div>)}
      </div>
    </div>
    {item && <div className="bt-scout-composer">
      <Textarea ref={field} aria-label="向析境提问" rows={2} maxLength={8000} disabled={blocked} value={text}
        onChange={e => { setQuote(undefined); change(e.target.value) }}
        placeholder="引用实拍，或描述想看的页面…" />
      <div className="bt-scout-row">
        {error ? <small role="alert">{error}</small> : quoted && <div className="bt-scout-undo">
          <small role="status"><UiIcon icon={SemIcons.check} size="xs" />已引用</small>
          <Button size="xs" variant="ghost" disabled={blocked} onClick={() => {
            change(quoted.prior, quoted.next)
            setQuote(undefined)
            field.current?.focus({ preventScroll: true })
          }}>撤销引用</Button>
        </div>}
        <BotModelButton member={member} disabled={busy} />
        <Button size="sm" variant="outline" disabled={blocked || !text.trim() || !item.liveUrl} onClick={() => submit('capture')}>按描述补采</Button>
        <Button size="sm" disabled={blocked || !text.trim()} onClick={() => submit('advisory')}>询问析境</Button>
      </div>
    </div>}
    <CrewContext value={crew}>
      <EnvironmentInjectDialog projectId={project} open={dialog} onOpenChange={setDialog} />
    </CrewContext>
  </>
}
