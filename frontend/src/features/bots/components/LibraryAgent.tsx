import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from '@/shared/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/popover'
import { HintTooltip } from '@/shared/ui/tooltip'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { statusOf } from '@/shared/lib/status'
import { toast } from '@/shared/lib/toast'
import { DOMAINS } from '../agents/catalog'
import { useAgents } from '../agents/context'
import '../styles/library-agent.css'

interface Action {
  label: string
  title: string
  target?: string
  detail: string
  run: () => void
  undo?: () => void
}

interface Finding {
  label: string
  note?: string
  action?: Action
  objects?: { id: string; label: string; note: string; visual?: ReactNode; action: Action }[]
}

interface Report {
  summary: string
  findings: Finding[]
}

type Props = {
  domain: 'assets' | 'reference' | 'workflow'
  target: string
  /** 只传与本次检查有关的不可变数据，避免背景刷新或翻页后误用旧结果。 */
  scope: readonly unknown[]
} & ({ unavailable?: string; inspect: () => Report } | { unavailable: string; inspect?: never })

const tasks = {
  assets: { label: '检查素材', hint: '核对已有的内容指纹、授权、审核和标签，选出需要整理的素材。' },
  reference: { label: '检查标注', hint: '找出还没标记的影片和缺少观察或建议的片段。' },
  workflow: { label: '检查流程', hint: '核对流程输入与连线，只检查当前定义，不启动制作。' },
}

function matches(a: Props, b?: Props) {
  return b && a.domain === b.domain && a.target === b.target && !b.unavailable &&
    a.scope.length === b.scope.length && a.scope.every((value, i) => value === b.scope[i])
}

/** 每项都保留自己的对象和动作。较长的分组按需展开，避免淹没下一组。 */
function FindingGroup({ finding, pending, submit }: { finding: Finding; pending: boolean; submit: (action: Action) => void }) {
  const { label, note, action, objects = [] } = finding
  const [expanded, expand] = useState(false)
  const limit = 3
  return <section className="library-agent-finding" aria-label={label}>
    <div className="library-agent-caption">
      <div><strong>{label}</strong>{note && <small>{note}</small>}</div>
      {action && <Button variant="secondary" size="xs" disabled={pending} aria-label={action.title}
        onClick={() => submit(action)}>{action.label}<UiIcon icon={SemIcons.forward} size="xs" /></Button>}
    </div>
    {(expanded ? objects : objects.slice(0, limit)).map(item =>
      <Button key={item.id} variant="ghost" className="library-agent-object" disabled={pending}
        aria-label={item.action.title} aria-description={item.note} onClick={() => submit(item.action)}>
        {item.visual}
        <span>{item.label}<small>{item.note}</small></span>
        <small>{item.action.label}<UiIcon icon={SemIcons.chevronRight} size="xs" /></small>
      </Button>)}
    {objects.length > limit && <Button variant="ghost" size="xs" aria-expanded={expanded}
      onClick={() => expand(!expanded)}>{expanded ? '收起' : '再看 ' + (objects.length - limit) + ' 项'}</Button>}
  </section>
}

/** 检查只读。需要调整选择或定位时再单独授权，复核页面仍在且对象没有变化。 */
export function LibraryAgent(props: Props) {
  const { domain, target, inspect } = props
  const { specialists, perform, focusDomain, consumeDomain, scope, openBotSettings } = useAgents()
  const { policy, instruction, projects } = specialists[domain]
  const assigned = scope.projects.find(p => p.id === scope.projectId && projects.includes(p.id))
  const { name, icon } = DOMAINS[domain]
  const task = tasks[domain]
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const [checked, setChecked] = useState<{ source: Props; report: Report }>()
  const live = useRef<Props | undefined>(undefined)
  useLayoutEffect(() => {
    live.current = props
    return () => { live.current = undefined }
  })
  if (focusDomain === domain && !open) setOpen(true)
  useEffect(() => {
    if (focusDomain === domain) consumeDomain()
  }, [domain, focusDomain, consumeDomain])

  const deny = policy === 'deny'
  const unavailable = deny ? '已禁用这位专员。' : props.unavailable
  const report = !unavailable && checked && matches(checked.source, props) ? checked.report : undefined
  const submit = async (action?: Action) => {
    if (pending || unavailable || !inspect) return
    setPending(true)
    if (action) setOpen(false)
    try {
      await perform({
        domain, actor: 'specialist', title: action?.title ?? task.label,
        target: action?.target ?? target, detail: action?.detail, readOnly: !action, undo: action?.undo,
      }, () => {
        if (!matches(props, live.current)) throw new Error('对象已变化，请在当前页面重新检查。')
        if (action) action.run()
        else setChecked({ source: props, report: inspect() })
      })
    } catch (error) {
      toast(error instanceof Error ? error.message : '操作未完成，请重试。')
    } finally {
      setPending(false)
    }
  }
  return <Popover open={open} onOpenChange={setOpen}>
    <HintTooltip label={name} meta={deny ? '已禁用' : task.label} side="bottom">
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" size="sm" className="library-agent" data-specialist={domain}
          aria-label={name + '专员'}>
          <UiIcon icon={SemIcons.bot} size="sm" /><span>{name}</span>
        </Button>
      </PopoverTrigger>
    </HintTooltip>
    <PopoverContent className="library-agent-panel" data-domain={domain} align="end" sideOffset={8} collisionPadding={12} aria-label={name}>
      <header>
        <UiIcon icon={SemIcons[icon]} size="md" /><strong>{name}</strong>
        <small><i className="fm-dot" data-s={statusOf(deny ? 'idle' : policy === 'ask' ? 'waiting' : 'done').s} />
          {deny ? '已禁用' : policy === 'ask' ? '操作前审批' : '已开绿灯'}</small>
      </header>
      <div className="library-agent-target">{target}</div>
      {assigned && <small>协作项目 · {assigned.name}</small>}
      {instruction && !deny && <p className="library-agent-note">你的要求 · {instruction}</p>}
      <p aria-live="polite">{unavailable || report?.summary || task.hint}</p>
      {!!report?.findings.length && <div className="library-agent-results">
        {report.findings.map((finding, i) => <FindingGroup key={i + finding.label} finding={finding}
          pending={pending} submit={submit} />)}
      </div>}
      {deny && <Button variant="outline" size="sm" onClick={() => {
        setOpen(false)
        openBotSettings({ domain })
      }}>管理权限</Button>}
      {!unavailable && <footer>
        <small><UiIcon icon={SemIcons.scan} size="xs" />只读检查</small>
        <Button size="sm" variant={report ? 'ghost' : 'default'} disabled={pending} onClick={() => void submit()}>
          {pending ? '正在处理' : report ? '重新检查' : task.label}
        </Button>
      </footer>}
    </PopoverContent>
  </Popover>
}
