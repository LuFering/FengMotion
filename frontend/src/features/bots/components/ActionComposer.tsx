import { useLayoutEffect, useRef, useState } from 'react'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { Textarea } from '@/shared/ui/textarea'
import { HintTooltip } from '@/shared/ui/tooltip'
import { MenuSelect } from '@/shared/components/MenuSelect'
import { useSendShortcut } from '@/features/chat/hooks/composer/useSendShortcut'
import type { RobotAttention } from '@/features/robot/useRobotDock'
import { RobotDock } from '@/features/robot/RobotDock'
import { domains, DOMAINS, type Command, type Domain, type Project } from '../agents/catalog'
import { EnvironmentDelivery } from './EnvironmentDelivery'
import { TaskProcess } from './ConversationTask'
import { TaskReceipt } from './TaskReceipt'
import { changeProjectTask } from '../services/projectTasks'
import { toast } from '@/shared/lib/toast'
import { parseCommand } from '../agents/commands'
import { BotModelButton } from './BotModelButton'
import { useAgents } from '../agents/context'
import { identity } from '../model/team'
import type { Bot } from '../model/types'
import { beginBotSend, setDrafts, taskKey, useBotDrafts } from '../model/botDrafts'
import { Activity, Answer, ApprovalSlot, Question } from './Dialogue'
import { outcome, receiptState } from './botFormat'
import { UndoReceipt } from './Journal'
import { StudioGlyph } from './StudioGlyph'

const modes = [
  { value: 'command', label: '应用指令' },
  { value: 'draft', label: '预填导演草稿' },
  { value: 'start', label: '交给导演制作' },
] as const
type Mode = typeof modes[number]['value']

function GlobalThread({ project, suggest, attention }: { attention: RobotAttention; project?: Project; suggest: (mode: Mode, text?: string) => void }) {
  const { active, history, scope } = useAgents()
  const rows = history.filter(r => r.chat && r.chat.projectId === project?.id).reverse()
  const pending = active?.chat && active.chat.projectId === project?.id ? active : undefined
  const feed = useRef<HTMLDivElement>(null)
  const latest = rows.at(-1)?.id
  useLayoutEffect(() => {
    const el = feed.current
    if (!el) return
    el.scrollTop = el.scrollHeight
  }, [pending?.id, latest, pending?.task?.state])
  const dark = scope.theme === 'dark'
  return <div className="agent-dialogue agent-global" role="region" aria-label="全局 Bot 对话" ref={feed}>
    {!rows.length && !pending && <div className="agent-hello">
      <RobotDock kind="welcome" {...attention} />
      <h1>你好，我是全局 Bot</h1>
      <p>我可以帮你建项目、找搭档，或把想法交给工作台导演。</p>
      <div>
        <Button variant="ghost" size="sm" onClick={() => suggest('command', '新建项目 ')}>
          <UiIcon icon={SemIcons.plus} size="sm" />新建项目</Button>
        {project && <Button variant="ghost" size="sm" onClick={() => suggest('draft')}>
          <UiIcon icon={SemIcons.edit} size="sm" />预填导演草稿</Button>}
        <Button variant="ghost" size="sm" onClick={() => suggest('command', dark ? '切换到浅色主题' : '切换到深色主题')}>
          <UiIcon icon={dark ? SemIcons.sun : SemIcons.moon} size="sm" />切换到{dark ? '浅色' : '深色'}主题</Button>
      </div>
    </div>}
    {rows.map(item => <article className="agent-turn" key={item.id}>
      <Question text={item.chat!.text} />
      <Answer time={new Date(item.at).toISOString()} avatar={!pending && item.id === latest
        ? <RobotDock kind="reply" replyId={item.id} {...attention} /> : undefined}>
        {item.task && <TaskProcess task={item.task} />}
        <div className="agent-result">
          <p><i className="fm-dot" data-s={receiptState(item)} />
            <span>{item.message && item.message !== '已完成' ? item.message : outcome[item.outcome] + ' · ' + item.title}</span>
          </p>
          <UndoReceipt item={item} />
        </div>
        {item.task && <><EnvironmentDelivery global task={item.task} /><TaskReceipt task={item.task} /></>}
        <small>{[item.target, item.basis].filter(Boolean).join(' · ')}</small>
      </Answer>
    </article>)}
    {pending && <article className="agent-turn">
      <Question text={pending.chat!.text} />
      <Answer avatar={<RobotDock kind="reply" replyId={pending.id} />}>
        {pending.task && <Button size="xs" variant="outline" onClick={() => void changeProjectTask(pending.task!.projectId, pending.task!, 'cancel')
          .catch(e => toast(e.message))}>停止</Button>}
        {pending.phase === 'running' ? <Activity>{pending.title} · {pending.step}</Activity>
          : <ApprovalSlot project={project?.id} />}
      </Answer>
    </article>}
    {!pending && <ApprovalSlot idle project={project?.id} />}
  </div>
}

export function ActionComposer({ project, select, members }: {
  project?: Project; select: (domain: Domain, botId?: string) => void; members: Bot[]
}) {
  const { registry, active, scope, issue, specialists } = useAgents()
  const { compositionProps, shortcut, onSendKeyDown } = useSendShortcut()
  const { drafts, sending } = useBotDrafts()
  const key = JSON.stringify(['app', project?.id, 'global'])
  const { text = '', intent } = drafts[key] ?? {}
  const mode = intent === 'start' || intent === 'draft' ? intent : 'command'
  const [column, track] = useState<number>()
  const follow = (input: HTMLTextAreaElement) => {
    const end = input.selectionStart
    track(Math.min(32, end - input.value.lastIndexOf('\n', end - 1) - 1))
  }
  const [error, report] = useState('')
  const field = useRef<HTMLTextAreaElement>(null)
  const edit = (value: string, next: Mode) => {
    report('')
    setDrafts(old => ({ ...old, [key]: { text: value, intent: next, values: {} } }))
  }
  const draft = (next: Mode, prefix = '') => {
    if (sending[key]) return
    if (prefix && text.trim() && prefix !== '新建项目 ' && text !== prefix) {
      report('输入框里还有草稿，请先处理或清空。')
    } else {
      edit(text.startsWith(prefix) ? text : prefix + text, next)
    }
    field.current?.focus()
  }
  // 点名只把本句带进同项目的草稿，保留搭档已有的文字。发送仍须当面确认。
  const mention = mode === 'command' && text.trim().match(/^[@＠]([^\s，,:：]+)[\s，,:：]*([\s\S]*)$/)
  const matches = mention ? members.filter(b => identity(b).name === mention[1] && b.templateId !== 'environment') : []
  const submit = async () => {
    if (!text.trim() || active) return
    if (project?.id !== scope.projectId) { report('请重新选择协作项目。'); return }
    if (mention && mention[1] !== '析境') {
      if (!project) { report('请先选择项目，再点名搭档。'); return }
      if (matches.length !== 1) { report('没有找到唯一的制作搭档，请从顶栏「创作搭档」中选择。'); return }
      const member = matches[0]
      const id = taskKey(project.id, member.id)
      const before = drafts[id]
      const content = before?.text || Object.values(before?.values ?? {}).filter(Boolean).join('\n')
      const next = [content, mention[2]].filter(Boolean).join('\n')
      if (next.length > 16000 || sending[id]) {
        report(sending[id] ? '搭档正在发送上一条委托，请稍后再试。' : '加上已有草稿将超过 16,000 字，请缩短这段话。')
        return
      }
      setDrafts(old => {
        const updated = { ...old }
        if (mention[2]) updated[id] = { ...before, text: next, values: {} }
        delete updated[key]
        return updated
      })
      select('studio', member.id)
      return
    }
    const action: Command | string = mode === 'command' ? parseCommand(text, scope) : project
      ? { kind: mode, text, projectId: project.id } : '请先选择项目。'
    if (typeof action === 'string') { report(action); return }
    report('')
    const previous = registry.read().history[0]?.id
    const finish = beginBotSend(key, true)
    try {
      await registry.dispatch(action, text)
      finish(null)
    } catch (e) {
      const message = e instanceof Error ? e.message : '未能执行。'
      finish(message)
      if (registry.read().history[0]?.id === previous) report(message)
    }
  }
  return <>
    <GlobalThread project={project} suggest={draft} attention={{ column, invalid: !!error }} />
    {(issue || error) && <p role="alert">{issue || error}</p>}
    {mention && matches.length === 1 && !error && <p className="agent-mention" role="status">
      将打开{mention[1]}的对话{mention[2] ? '，把要求放进草稿，暂不发送' : ''}。
    </p>}
    <nav aria-label="按工作区域找专员" className="agent-domains">
      {domains.map(domain => {
        const { name, home, job } = DOMAINS[domain]
        return <HintTooltip key={domain} label={job} meta={specialists[domain].policy === 'deny' ? '已禁用' : home} side="top">
          <Button variant="ghost" size="sm" aria-label={name + ' · ' + home} data-domain={domain} onClick={() => select(domain)}>
            <StudioGlyph domain={domain} />{name}
          </Button>
        </HintTooltip>
      })}
    </nav>
    <div className="agent-composer">
      <Textarea aria-label="协作要求" ref={field} rows={2} maxLength={20000} value={sending[key] ? '' : text} readOnly={!!sending[key]}
        placeholder={sending[key] ? active?.step ?? '正在发送…' : mode === 'command' ? '试试「打开素材库」，或 @小羽 写下你的想法…' :
          mode === 'draft' ? '写下要求，追加到所选项目的导演输入框…' : '描述要制作的视频，将在这个项目的新会话中发起制作…'}
        onFocus={e => follow(e.currentTarget)} onSelect={e => follow(e.currentTarget)} onBlur={() => track(undefined)}
        onChange={e => edit(e.target.value, mode)} {...compositionProps} onKeyDown={e => onSendKeyDown(e, submit)} />
      <div className="agent-tools">
        <MenuSelect disabled={!!sending[key]} ariaLabel="交给谁" label="" quiet icon={<UiIcon icon={mode === 'command' ? SemIcons.bot : SemIcons.creation} size="sm" />}
          value={mode} options={modes.map(m => ({ ...m, disabled: !project && m.value !== 'command' }))}
          onChange={value => draft(value as Mode)} />
        {project && mode === 'command' && <Button disabled={!!sending[key]} variant="ghost" size="sm" onClick={() => draft('start')}>
          <UiIcon icon={SemIcons.creation} size="sm" />发起制作</Button>}
        <div className="agent-spacer" />
        <BotModelButton disabled={!!sending[key]} />
        <HintTooltip label={mention ? '带到搭档对话' : '发送'} kbd={shortcut} side="top"><Button size="icon" aria-label="发送协作要求" className="agent-go"
          disabled={!text.trim() || !!active} onClick={() => void submit()}><UiIcon icon={mention ? SemIcons.forward : SemIcons.arrowUp} size="md" /></Button></HintTooltip>
      </div>
    </div>
  </>
}
