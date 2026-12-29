import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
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
  target?: string
  detail: string
  run: () => void
  undo?: () => void
}

interface Report {
  summary: string
  output?: ReactNode
}

type Props = {
  domain: 'assets' | 'reference' | 'workflow'
  target: string
  /** 只传与本次检查有关的不可变数据，避免背景刷新或翻页后误用旧结果。 */
  scope: readonly unknown[]
} & ({ unavailable?: string; inspect: () => Report } | { unavailable: string; inspect?: never })

const tasks = {
  assets: { label: '检查素材', hint: '查重、授权、审核与标签' },
  reference: { label: '检查标注', hint: '片段、观察与借鉴建议' },
  workflow: { label: '检查流程', hint: '输入、连线与审片清单' },
}

function matches(a: Props, b?: Props) {
  return b && a.domain === b.domain && a.target === b.target && !b.unavailable &&
    a.scope.length === b.scope.length && a.scope.every((value, i) => value === b.scope[i])
}

type Preview = { ids: string[]; caption: string }
type InspectionState = {
  submit: (action: Action) => void
  preview: (item?: Preview) => void
  active?: string[]
  objectId?: string
}
const Inspection = createContext<InspectionState | null>(null)

/** 反向找回检查项。仅在结果可见时监听当前视图，列表复用或折叠时不在对象上留下监听器。 */
function InspectionResults({ trigger, children, ...state }: InspectionState & {
  trigger: RefObject<HTMLButtonElement | null>; children: ReactNode
}) {
  const [objectId, point] = useState<string>()
  useLayoutEffect(() => {
    const root = trigger.current?.closest<HTMLElement>('[data-agent-view], .wfe, .rfc')
    if (!root) return
    const locate = (target: EventTarget | null) => {
      const object = target instanceof Element && target.closest<HTMLElement>('[data-agent-object], .react-flow__node[data-id]')
      point(object && root.contains(object) ? object.dataset.agentObject ?? object.dataset.id : undefined)
    }
    const enter = (e: PointerEvent | FocusEvent) => locate(e.target)
    const leave = (e: PointerEvent | FocusEvent) => locate(e.relatedTarget)
    const controller = new AbortController()
    const options = { capture: true, signal: controller.signal }
    root.addEventListener('pointerover', enter, options)
    root.addEventListener('pointerout', leave, options)
    root.addEventListener('focusin', enter, options)
    root.addEventListener('focusout', leave, options)
    return () => controller.abort()
  }, [trigger])
  return <Inspection.Provider value={{ ...state, objectId }}>
    <div className="library-agent-results">{children}</div>
  </Inspection.Provider>
}

/** 瞬时标记只作用于发起检查的视图。避免聚焦原对象时意外播放视频、切换选区或移动画布。 */
function usePreview(trigger: RefObject<HTMLButtonElement | null>, ids?: string[]) {
  useLayoutEffect(() => {
    const root = trigger.current?.closest('[data-agent-view], .wfe, .rfc')
    if (!root || !ids?.length) return
    const targets = new Set(ids)
    const marked: Element[] = []
    for (const el of root.querySelectorAll('[data-agent-object], .react-flow__node[data-id], [data-agent-from]')) {
      const from = el.getAttribute('data-agent-from')
      const match = from ? targets.has(from) || targets.has(el.getAttribute('data-agent-to') ?? '')
        : targets.has(el.getAttribute('data-agent-object') ?? el.getAttribute('data-id') ?? '')
      if (match) {
        el.setAttribute('data-agent-preview', '')
        marked.push(el)
      }
    }
    return () => { for (const el of marked) el.removeAttribute('data-agent-preview') }
  }, [ids, trigger])
}

export function InspectionAction({ ids, hint, meta, className, children, ...action }: Action & {
  ids: string[]; hint?: string; meta?: string; className?: string; children: ReactNode
}) {
  const { submit, preview, active, objectId } = useContext(Inspection)!
  const show = () => preview({ ids, caption: [hint ?? action.label, meta].filter(Boolean).join(' · ') })
  const clear = () => preview()
  return <Button type="button" size="xs" variant="ghost" className={className} aria-label={action.label}
    aria-description={meta} data-active={(objectId ? ids.includes(objectId) : active === ids) || undefined} onFocus={show} onBlur={clear}
    onPointerEnter={show} onPointerLeave={clear} onClick={() => submit(action)}>
    {children}
  </Button>
}

export function InspectionItems<T>({ items, limit, render }: { items: T[]; limit: number; render: (item: T) => ReactNode }) {
  const [expanded, setExpanded] = useState(false)
  return <>
    {(expanded ? items : items.slice(0, limit)).map(render)}
    {items.length > limit && <Button variant="ghost" size="xs" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}
      aria-label={expanded ? '收起' : '再看 ' + (items.length - limit) + ' 项'}>
      {expanded ? '收起' : '+' + (items.length - limit)}
    </Button>}
  </>
}

/** 库页在原对象上方展开检查条。画布与放映模式保留紧贴工具栏的浮层。 */
export function LibraryAgent(props: Props) {
  const { domain, target, inspect } = props
  const { specialists, perform, focusDomain, consumeDomain, scope, openBotSettings } = useAgents()
  const { policy, instruction, projects } = specialists[domain]
  const assigned = scope.projects.find(p => p.id === scope.projectId && projects.includes(p.id))
  const { name, icon } = DOMAINS[domain]
  const task = tasks[domain]
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const [checked, setChecked] = useState<{ source: Props; report: Report }>()
  const live = useRef<Props | undefined>(undefined)
  useLayoutEffect(() => {
    live.current = props
    return () => { live.current = undefined }
  })
  useLayoutEffect(() => {
    setSlot(trigger.current?.closest('[data-agent-view]')?.querySelector<HTMLElement>('[data-agent-strip]') ?? null)
  }, [domain, open])
  if (focusDomain === domain && !open) setOpen(true)
  useEffect(() => {
    if (focusDomain === domain) consumeDomain()
  }, [domain, focusDomain, consumeDomain])
  useLayoutEffect(() => {
    if (!open || !slot) return
    slot.querySelector<HTMLElement>('[data-inspect], button')?.focus({ preventScroll: true })
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !(event.target instanceof Node) ||
        !(slot.contains(event.target) || trigger.current?.contains(event.target) || event.target === document.body)) return
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
      trigger.current?.focus({ preventScroll: true })
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open, slot])

  const deny = policy === 'deny'
  const unavailable = deny ? '已禁用这位专员。' : props.unavailable
  const report = !unavailable && checked && matches(checked.source, props) ? checked.report : undefined
  if (checked && !report) setChecked(undefined)
  const [active, preview] = useState<Preview>()
  if (active && (!open || pending || !report?.output)) preview(undefined)
  usePreview(trigger, active?.ids)
  const submit = async (action?: Action) => {
    if (pending || unavailable || !inspect) return
    setPending(true)
    if (action) setOpen(false)
    try {
      await perform({
        domain, actor: 'specialist', title: action?.label ?? task.label,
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
  const close = () => {
    setOpen(false)
    trigger.current?.focus({ preventScroll: true })
  }
  const control = <Button type="button" ref={trigger} variant="ghost" size="sm" className="library-agent"
    data-specialist={domain} aria-label={name + '专员'} aria-expanded={open}
    aria-controls={slot && open ? id : undefined} onClick={slot ? () => setOpen(!open) : undefined}>
    <UiIcon icon={SemIcons.bot} size="sm" /><span>{name}</span>
  </Button>
  const content = <>
    <header>
      <HintTooltip label={target} meta={assigned && '协作项目 · ' + assigned.name} side="top">
        <strong><UiIcon icon={SemIcons[icon]} size="md" />{name}</strong>
      </HintTooltip>
      <span className="library-agent-summary" aria-live="polite" data-peek={!!active || undefined}>
        {active?.caption || unavailable || report?.summary || task.hint}
      </span>
      <small><i className="fm-dot" data-s={statusOf(deny ? 'idle' : policy === 'ask' ? 'waiting' : 'done').s} />
        {deny ? '已禁用' : policy === 'ask' ? '操作前审批' : '已开绿灯'}</small>
      {deny ? <Button variant="outline" size="xs" data-inspect="" onClick={() => {
        setOpen(false)
        openBotSettings({ domain })
      }}>管理权限</Button> : !unavailable && <HintTooltip side="top" label={report ? '重新检查' : '只读检查'} meta={target}>
        <Button type="button" data-inspect="" size={report ? 'icon-xs' : 'sm'} variant={report ? 'ghost' : 'default'}
          aria-label={report ? '重新检查' : task.label} aria-disabled={pending} onClick={() => void submit()}>
          {report ? <UiIcon icon={SemIcons.refresh} size="sm" /> : pending ? '检查中' : task.label}
        </Button>
      </HintTooltip>}
      <HintTooltip label="收起检查" kbd="Esc" side="top">
        <Button type="button" variant="ghost" size="icon-xs" aria-label="收起检查" onClick={close}>
          <UiIcon icon={SemIcons.close} size="sm" />
        </Button>
      </HintTooltip>
    </header>
    {instruction && !deny && <p className="library-agent-note">你的要求 · {instruction}</p>}
    {report?.output && open && !pending && <InspectionResults trigger={trigger} submit={submit} preview={preview} active={active?.ids}>
      {report.output}
    </InspectionResults>}
  </>
  if (slot) return <>
    <HintTooltip label={name} meta={target} side="bottom">{control}</HintTooltip>
    {open && createPortal(<section className="library-agent-panel" id={id} aria-label={name} data-domain={domain}>{content}</section>, slot)}
  </>
  return <Popover open={open} onOpenChange={setOpen}>
    <HintTooltip label={name} meta={deny ? '已禁用' : task.label} side="bottom">
      <PopoverTrigger asChild>{control}</PopoverTrigger>
    </HintTooltip>
    <PopoverContent className="library-agent-panel" data-domain={domain} align="end" sideOffset={8} collisionPadding={12} aria-label={name}>
      {content}
    </PopoverContent>
  </Popover>
}
