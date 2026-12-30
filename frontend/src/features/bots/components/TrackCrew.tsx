import { useId, useMemo, useRef, useState } from 'react'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { Slider } from '@/shared/ui/slider'
import { SegmentedControl } from '@/shared/ui/segmented-control'
import { Textarea } from '@/shared/ui/textarea'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/popover'
import { HintTooltip } from '@/shared/ui/tooltip'
import { MenuSelect } from '@/shared/components/MenuSelect'
import { formatTenths } from '@/shared/lib/time'
import { useAgents } from '../agents/context'
import { bindingLabel, delegationCeiling } from '../model/crewDelegation'
import { featuredTask, projectTaskState, roleFor, roleTitle, type CrewRole, type TrackBinding } from '../model/projectTasks'
import { CrewCard, CrewFace } from './CrewCards'
import { CrewPolicy } from './CrewPolicy'
import { CrewDisclosure } from './CrewDisclosure'
import { useCrewAction, useCrew, type Crew } from './crewContext'

interface Target {
  id?: string
  name: string
  preferredId?: string
  dispatchTrackId?: string
  role: CrewRole
  text?: string
  selection?: { atSeconds?: number; clipId?: string; sourceHash?: string; frame?: number; rect?: object; src?: string | null }
  disabled?: boolean
  locked?: boolean
  label?: string
}

export function TrackCrew({ fallback, ...target }: Target & { fallback?: React.ReactNode }) {
  const crew = useCrew()
  const [open, setOpen] = useState(false)
  const disconnectedByPointer = useRef(false)
  const { run, pending, error } = useCrewAction()
  const link = target.id ? crew?.links.get(target.id) : undefined
  // 画面点选也可能命中已连接的轨道。只显示实际生效的规则，调整连接仍回到轨头。
  const binding = link?.binding ?? (target.dispatchTrackId ? crew?.links.get(target.dispatchTrackId)?.binding : undefined)
  const task = featuredTask(link?.tasks ?? [])
  const bound = crew?.roster?.members.find(m => m.botId === binding?.botId)
  const status = task && projectTaskState(task)
  const role = task ? roleFor(task) : bound?.role
  const name = task?.botName ?? (task ? roleTitle(roleFor(task)) : bound?.name)
  const summary = [bound?.name, binding && bindingLabel(binding.mode), bound?.role === 'subtitle' && binding && `每行 ${binding.maxChars} 字`].filter(Boolean).join(' · ')
  const title = link ? [target.name, status ? name + ' · ' + status.label : summary].join(' · ')
    : target.label ?? (target.id ? '委托轨道编排 · ' + target.name : '委托专员 · ' + target.name)
  if (!crew?.roster) return fallback ?? null
  const state = !link ? undefined : status?.s ?? 'idle'
  const at = target.selection?.atSeconds
  const selected = crew.picked?.clip
  const clip = target.id && selected?.trackId === target.id && selected.clipId === target.selection?.clipId ? selected : undefined
  const object = [target.name, clip?.clipName, at != null && at >= 0 && formatTenths(at)].filter(Boolean).join(' · ')
  const titleText = [target.name, clip?.clipName].filter(Boolean).join(' · ')
  const order = <TrackOrder key={JSON.stringify([crew.projectId, target.id, target.dispatchTrackId, binding, target.selection?.clipId, crew.timeline?.sourceHash])}
    target={target} object={object} crew={crew} binding={binding} />
  const hasHistory = task || target.locked || target.disabled
  return <Popover open={open} onOpenChange={setOpen}>
    {!link && fallback}
    <HintTooltip label={title} meta={target.locked ? '已锁定 · 仅查看' : '只作用于当前项目'}><PopoverTrigger asChild>
      <Button type="button" variant="ghost" size="xs" data-link={state}
        data-crew-track={target.id} className={'bt-crew-trigger' + (target.id && !link ? ' bt-connect-track' : '')}
        disabled={!link && target.disabled} aria-label={title}>
        {link && fallback}
        <UiIcon icon={SemIcons.link} size="sm" className="bt-link-symbol" />
        {link && role && <CrewFace role={role} botId={task?.botId ?? binding?.botId} />}
        {target.label}
        {status && <i className="fm-dot" data-s={state} aria-hidden="true" />}
      </Button>
    </PopoverTrigger></HintTooltip>
    <PopoverContent align="start" collisionPadding={12} sideOffset={8} className="bt-crew-panel" aria-label="项目内委托"
      tabIndex={-1} onOpenAutoFocus={event => {
        // 已连接时首个按钮是「断开」。先让读屏读出面板，避免 Enter 误断开。
        if (event.target instanceof HTMLElement) {
          event.preventDefault()
          event.target.focus({ preventScroll: true })
        }
      }}
      onClick={e => e.stopPropagation()} onCloseAutoFocus={event => {
        if (disconnectedByPointer.current) event.preventDefault()
        disconnectedByPointer.current = false
      }}>
      <header className="bt-connection">
        <HintTooltip label={titleText} meta={crew.projectName} side="top">
          <strong>{titleText}</strong>
        </HintTooltip>
        {at != null && at >= 0 && <HintTooltip label="所选位置仅供定位" side="top">
          <span className="bt-order-time"><UiIcon icon={SemIcons.clock} size="xs" />{formatTenths(at)}</span>
        </HintTooltip>}
        {target.id && link && <HintTooltip label="断开连接" meta={task ? '保留在途任务和历史记录' : summary} side="top">
          <Button aria-label="断开连接" size="xs" variant="ghost" disabled={pending} onClick={event => void run(async () => {
            const byPointer = event.detail > 0
            await crew.disconnect(target.id!, binding?.botId, link.tasks.map(t => t.taskId))
            disconnectedByPointer.current = byPointer
            setOpen(false)
          })}><UiIcon icon={SemIcons.link} size="xs" />断开</Button>
        </HintTooltip>}
      </header>
      {hasHistory && <div className="bt-crew-actions bt-connected">
        <small>{binding ? summary : name}</small>
        <CrewPolicy domain="studio" projectId={crew.projectId}
          ceiling={delegationCeiling({ binding, botId: task?.botId ?? binding?.botId ?? target.role, locked: target.locked })} />
      </div>}
      {error && <p role="alert">{error}</p>}
      {link?.tasks.map(item => <CrewCard key={item.taskId} task={item} crew={crew} locked={target.locked} />)}
      {task && <div className="bt-crew-actions">
        {binding && status?.s !== 'running' && <Button size="xs" variant="ghost" disabled={pending}
          onClick={() => void run(() => crew.disconnect(target.id!, binding.botId, [task.taskId], true))}>关闭本次结果，保留连接</Button>}
      </div>}
      {target.locked || target.disabled ? <small role="status">{target.locked ? '轨道已锁定，解锁后可委托。' : '当前对象不可编辑。'}</small>
        : task ? <CrewDisclosure label="再次委托或调整规则">{order}</CrewDisclosure> : order}
    </PopoverContent>
  </Popover>
}

const orders = {
  subtitle: { action: '试排整轨字幕', scope: '整条字幕', icon: SemIcons.text, hint: '只调整断行，保留原文与时间码。多条引用时先选文件。' },
  visual: { action: '查找缺图', scope: '全片图片', icon: SemIcons.image, hint: '检查工作稿中的图片引用，使用替代图前先问你。' },
  review: { action: '试渲检查', scope: '整份工作稿', icon: SemIcons.film, hint: '抽样试渲，检查入口与合成，标出可疑画面。' },
  script: { action: '起草分镜', scope: '分镜提纲', icon: SemIcons.layers, hint: '按你的要求起草分镜，不写入工程。' },
  polish: { action: '润色口播', scope: '口播文稿', icon: SemIcons.audio, hint: '使用输入框里的口播原文，不写入工程。' },
}

/** 只对照时间线里读到的原文，不推测实际字幕文件或专员断行结果。 */
function CaptionWidth({ value, change, disabled, invalid, text }: {
  value: number; change: (n: number) => void; disabled: boolean; invalid: boolean; text?: string
}) {
  const length = Math.max(2, Math.min(80, Math.round(value)))
  const longest = useMemo(() => text?.split('\n').map(line => Array.from(line))
    .reduce((a, b) => b.length > a.length ? b : a), [text])
  const overflow = longest && longest.length > value
  return <div className="bt-caption-width">
    <div className="bt-caption-scale">
      <span>每行</span>
      <Slider aria-label="调整每行字数" aria-valuetext={length + ' 字'} min={2} max={80} step={1} disabled={disabled}
        value={[length]} onValueChange={([next]) => change(next)} />
      <Input type="number" aria-label="每行最多字数" value={value || ''} min={2} max={80} disabled={disabled}
        aria-invalid={invalid} onChange={event => change(Number(event.target.value))} />
      <span>字</span>
    </div>
    {!!longest?.length && !invalid && <HintTooltip label="当前轨道的最长一行" meta="仅对照轨内文字，实际断行以字幕文件为准" side="top">
      <div className="bt-caption-sample" data-over={overflow || undefined}>
        <span>轨内原文</span>
        <span>{longest.slice(0, length).join('')}<em>{longest.slice(length).join('')}</em></span>
        <span aria-hidden="true" className="bt-caption-ticks">
          {Array.from({ length }, (_, i) => <i key={i} data-used={i < longest.length || undefined} />)}
        </span>
        <span>{overflow ? '超 ' + (longest.length - length) : longest.length} 字</span>
      </div>
    </HintTooltip>}
  </div>
}

function TrackOrder({ target, object, crew, binding }: { target: Target; object: string; crew: Crew; binding?: TrackBinding }) {
  const { specialists, openBotSettings } = useAgents()
  const { policy, instruction } = specialists.studio
  const initialBot = target.id ? binding?.botId ?? target.preferredId ?? target.role : target.preferredId ?? target.role
  const initialRule = binding?.botId === initialBot ? binding : undefined
  const [botId, setBot] = useState<string>(initialBot)
  const [mode, setMode] = useState<TrackBinding['mode']>(initialRule?.mode ?? 'review')
  const [maxChars, setWidth] = useState(initialRule?.maxChars ?? 16)
  const [track, setTrack] = useState(initialRule?.track ?? '')
  const [helperId, setHelperId] = useState('')
  const [text, setText] = useState(target.text ?? '')
  const [expanded, expand] = useState(false)
  const optionsId = useId()
  const [notice, setNotice] = useState('')
  const { pending, run, error } = useCrewAction()
  const member = crew.roster!.members.find(m => m.botId === botId)
  if (policy === 'deny') return <div className="bt-crew-actions">
    <small role="status">已禁用轨道编排</small>
    <Button variant="outline" size="xs" onClick={() => openBotSettings({ domain: 'studio', memberId: botId })}>管理权限</Button>
  </div>
  const helpers = crew.roster?.helpers?.filter(m => m.botId === botId) ?? []
  const helper = helpers.find(m => m.skillId === helperId)
  const copy = member?.role === 'script' || member?.role === 'polish'
  const caption = member?.role === 'subtitle'
  const oneOff = binding?.botId !== botId
  // 修改持久规则必须单独保存。委托只发送一次，拒绝时不会事先写入新规则。
  const changed = binding?.botId === botId && (mode !== binding.mode || (caption &&
    (maxChars !== binding.maxChars || track.trim() !== (binding.track ?? ''))))
  const needsBinding = changed || (oneOff && caption && (mode === 'auto' || !!track.trim()))
  const invalidWidth = caption && (!Number.isInteger(maxChars) || maxChars < 2 || maxChars > 80)
  // 与轨道连接接口的项目相对路径约束一致，避免用户审批后才得知文件名不合法。
  const invalidTrack = caption && !!track.trim() && !/^captions\/[\p{L}\p{M}\p{N} _.-]{1,150}\.(json|srt)$/u.test(track.trim())
  const missingTrack = caption && mode === 'auto' && !track.trim()
  const problem = invalidWidth ? '每行限 2 至 80 个字，请输入整数。'
    : invalidTrack ? '请填写项目内的字幕路径，如 captions/main.srt 或 captions/main.json。'
    : missingTrack ? '自动合入需要指定字幕文件。' : ''
  const invalid = pending || !!crew.error || !member || !!problem
  const save = async () => {
    if (target.id) await crew.bind({ trackId: target.id, botId, mode, maxChars: caption ? maxChars : 16, track: caption && track.trim() || undefined }, target.name)
    setNotice('已保存轨道规则')
  }
  const advisory = mode === 'advisory'
  const order = member && orders[member.role]
  const impact = copy ? '只交稿，不改工程' : advisory ? '只提建议，不写入工作稿'
    : mode === 'auto' ? '试渲通过后自动合入字幕' : '试渲后由你采用'
  const request = async () => {
    if (!member || !order) return
    setNotice('')
    await crew.dispatch({ botId, trackId: target.id ?? target.dispatchTrackId, maxChars: caption ? maxChars : undefined,
      text: copy ? text : undefined, selection: { ...target.selection,
        sourceHash: target.selection?.sourceHash ?? crew.timeline?.sourceHash,
        ...(advisory && { advisory: true }), ...(helper && { helperId: helper.skillId, helperRevision: helper.revision }) } },
    undefined, [object, order.scope, caption && track.trim(), caption && `每行最多 ${maxChars} 字`, (oneOff || copy) && impact].filter(Boolean).join(' · '))
    setNotice('已委托' + member.name + '，可在顶栏查看进度')
  }
  const options = (!!target.id && !copy) || helpers.length > 0
  const showOptions = options && expanded
  const mustSave = needsBinding && !!target.id
  const saveLabel = binding ? oneOff ? '更换搭档' : '保存规则' : '连接 Bot'
  const canSave = !!target.id && (oneOff || changed)
  const reset = (id: string) => {
    const rule = binding?.botId === id ? binding : undefined
    setBot(id); setHelperId(''); setNotice('')
    setMode(rule?.mode ?? 'review'); setWidth(rule?.maxChars ?? 16); setTrack(rule?.track ?? '')
  }
  return <div className="bt-crew-form">
    <div className="bt-order-member">
      <MenuSelect quiet label="" ariaLabel="选择轨道成员" value={botId} placeholder="改选搭档" disabled={pending}
        icon={member && <CrewFace role={member.role} botId={botId} />}
        options={crew.roster!.members.map(m => ({ value: m.botId, label: m.name + ' · ' + roleTitle(m.role) }))}
        onChange={reset} />
      <CrewPolicy domain="studio" projectId={crew.projectId}
        ceiling={delegationCeiling({ binding, botId, locked: target.locked })} />
    </div>
    {!member || !order ? <small>原专员不可用，请重新选择。</small> : <>
      <div className="bt-order-flow">
        <HintTooltip label={order.hint} meta={target.selection && '所选位置仅供定位'} side="top">
          <span><UiIcon icon={order.icon} size="sm" />{order.scope}</span>
        </HintTooltip>
        {caption && track.trim() && !showOptions && <HintTooltip side="top" label={track.trim()}>
          <small>{track.trim().split('/').at(-1)}</small>
        </HintTooltip>}
        <UiIcon icon={SemIcons.forward} size="xs" />
        <span data-auto={mode === 'auto' || undefined}>
          {copy ? '只交稿' : advisory ? '只提建议' : mode === 'auto' ? '试渲通过后自动合入' : '试渲后由我确认'}
        </span>
      </div>
      {caption && <CaptionWidth value={maxChars} change={setWidth} disabled={pending || (!target.id && !oneOff)}
        invalid={invalidWidth} text={target.text} />}
      {copy && <>
        <Textarea value={text} aria-label="原稿或要求" placeholder={member.role === 'script' ? '描述想拍的内容、时长和风格…' : '输入要润色的口播原文…'}
          maxLength={8000} disabled={pending} onChange={e => setText(e.target.value)} />
        {instruction && <small className="bt-order-instruction">补充要求 · {instruction}</small>}
      </>}
      {options && <div className="bt-order-options" id={optionsId} hidden={!showOptions}>
        {target.id && !copy && <>
          <fieldset disabled={pending}>
            <SegmentedControl ariaLabel="采用方式" value={mode} onChange={setMode}
              options={[{ value: 'review', label: '我确认' }, { value: 'advisory', label: '只提建议' },
                ...(caption ? [{ value: 'auto' as const, label: '自动合入' }] : [])]} />
          </fieldset>
          {caption && <Input placeholder={mode === 'auto' ? '必填 · captions/…' : '字幕文件（可选）'}
            aria-label="字幕文件" value={track} disabled={pending} aria-invalid={invalidTrack || missingTrack} onChange={e => setTrack(e.target.value)} />}
        </>}
        {helpers.length > 0 && <MenuSelect field label="辅助技能" ariaLabel="选择已挂载技能" disabled={pending} value={helper?.skillId ?? ''} onChange={setHelperId}
          options={[{ value: '', label: '这次不用' }, ...helpers.map(m => ({ value: m.skillId, label: m.name + ' · v' + m.revision }))]} />}
      </div>}
      {helper && !showOptions && <small>辅助技能 · {helper.name} · v{helper.revision}</small>}
      {problem ? <small className="bt-order-warning" role="status">{problem}</small>
        : binding && oneOff && <small>本次委托保留{crew.roster?.members.find(m => m.botId === binding.botId)?.name || '原搭档'}的连接</small>}
      <div className="bt-order-actions">
        {options && <Button type="button" size="xs" variant="ghost" aria-label="委托选项" aria-expanded={showOptions} aria-controls={optionsId}
          disabled={pending} onClick={() => expand(!showOptions)}><UiIcon icon={SemIcons.sliders} size="sm" />选项</Button>}
        {mustSave && <HintTooltip label="恢复当前规则" side="top">
          <Button type="button" variant="ghost" aria-label="恢复当前规则" size="icon-xs" disabled={pending}
            onClick={() => reset(initialBot)}><UiIcon icon={SemIcons.undo} size="sm" /></Button>
        </HintTooltip>}
        {canSave && <HintTooltip label={saveLabel} meta="单独确认，保存后再委托" side="top">
          <Button type="button" size={mustSave ? 'sm' : 'xs'} variant={mustSave ? 'default' : 'outline'}
            disabled={invalid} aria-label={saveLabel} onClick={() => void run(save)}>
            <UiIcon icon={SemIcons.link} size="sm" />{mustSave || binding ? saveLabel : '连接'}
          </Button>
        </HintTooltip>}
        {!mustSave && <Button type="button" size="sm" disabled={invalid || (copy && !text.trim())} onClick={() => void run(request)}>
          {advisory && !copy ? '只看建议' : mode === 'auto' && caption ? '试排并自动合入' : order.action}
        </Button>}
      </div>
    </>}
    {notice && <small role="status">{notice}</small>}
    {(error || crew.error) && <p role="alert">{error || crew.error}</p>}
  </div>
}
