import { useRef, useState } from 'react'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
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
  const order = <TrackOrder key={JSON.stringify([crew.projectId, target.id, target.dispatchTrackId, binding, target.selection?.clipId, crew.timeline?.sourceHash])}
    target={target} object={object} crew={crew} binding={binding} />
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
      onClick={e => e.stopPropagation()} onCloseAutoFocus={event => {
        if (disconnectedByPointer.current) event.preventDefault()
        disconnectedByPointer.current = false
      }}>
      <header className="bt-connection">
        <div>
          <strong>{[target.name, clip?.clipName].filter(Boolean).join(' · ')}</strong>
          <small>{crew.projectName} · {binding ? '已连接' : '单次委托'}</small>
        </div>
        {task || target.locked || target.disabled ? <CrewPolicy domain="studio" projectId={crew.projectId}
          ceiling={delegationCeiling({ binding, botId: task?.botId ?? binding?.botId ?? target.role, locked: target.locked })} />
          : at != null && at >= 0 && <span className="bt-order-time"><UiIcon icon={SemIcons.clock} size="xs" />{formatTenths(at)}</span>}
      </header>
      {target.id && link && <div className="bt-crew-actions bt-connected">
        <small>{binding ? summary : name}</small>
        <Button size="xs" variant="ghost" disabled={pending} onClick={event => void run(async () => {
          const byPointer = event.detail > 0
          await crew.disconnect(target.id!, binding?.botId, link.tasks.map(t => t.taskId))
          disconnectedByPointer.current = byPointer
          setOpen(false)
        })}>断开连接</Button>
      </div>}
      {error && <p role="alert">{error}</p>}
      {link?.tasks.map(item => <CrewCard key={item.taskId} task={item} crew={crew} locked={target.locked} />)}
      {task && <div className="bt-crew-actions">
        {binding && status?.s !== 'running' && <Button size="xs" variant="ghost" disabled={pending}
          onClick={() => void run(() => crew.disconnect(target.id!, binding.botId, [task.taskId], true))}>关闭本次结果，保留连接</Button>}
        <small>断开后仍可在顶栏查看任务。{status?.s === 'running' && '要中止执行，请点「停止」。'}</small>
      </div>}
      {target.locked || target.disabled ? <small role="status">{target.locked ? '轨道已锁定，解锁后可委托。' : '当前对象不可编辑。'}</small>
        : task ? <CrewDisclosure label="再次委托或调整规则">{order}</CrewDisclosure> : order}
    </PopoverContent>
  </Popover>
}

const orders = {
  subtitle: { action: '试排整轨字幕', scope: '工程引用的整条字幕' },
  visual: { action: '查找缺图', scope: '整份工作稿的图片引用' },
  review: { action: '试渲检查', scope: '整份工作稿的入口与合成' },
  script: { action: '起草分镜', scope: '分镜提纲' },
  polish: { action: '润色口播', scope: '口播文稿' },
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
  const problem = invalidWidth ? '每行最多字数应为 2 至 80 之间的整数。'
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
    undefined, [object, order.scope, caption && track.trim(), caption && `每行最多 ${maxChars} 字`, impact].filter(Boolean).join(' · '))
    setNotice('已委托' + member.name + '，可在顶栏查看进度')
  }
  const options = !!target.id || helpers.length > 0 || (caption && oneOff)
  return <div className="bt-crew-form">
    <div className="bt-order-member">
      <MenuSelect quiet label="" ariaLabel="选择轨道成员" value={botId} placeholder="改选搭档" disabled={pending}
        icon={member && <CrewFace role={member.role} botId={botId} />}
        options={crew.roster!.members.map(m => ({ value: m.botId, label: m.name + ' · ' + roleTitle(m.role) }))}
        onChange={value => {
          const rule = binding?.botId === value ? binding : undefined
          setBot(value); setHelperId(''); setNotice('')
          setMode(rule?.mode ?? 'review'); setWidth(rule?.maxChars ?? 16); setTrack(rule?.track ?? '')
        }} />
      <CrewPolicy domain="studio" projectId={crew.projectId}
        ceiling={delegationCeiling({ binding, botId, locked: target.locked })} />
    </div>
    {!member || !order ? <small>原专员不可用，请重新选择。</small> : <>
      {copy ? <>
        <Textarea value={text} aria-label="原稿或要求" placeholder={member.role === 'script' ? '描述想拍的内容、时长和风格…' : '输入要润色的口播原文…'}
          maxLength={8000} disabled={pending} onChange={e => setText(e.target.value)} />
        {instruction && <small className="bt-order-instruction">补充要求 · {instruction}</small>}
      </> : <p className="bt-order-scope">
        {caption ? <>整条字幕按每行最多 <b>{maxChars || '—'}</b> 字断行，保留原文和时间码。{!track.trim() && '多条引用时先请你选轨。'}</>
          : member.role === 'review' ? '抽样试渲整份工作稿，检查入口与合成，标出可疑画面。'
          : '在整份工作稿里查找缺图和可用原件，需要替代图片时先问你。'}
      </p>}
      {caption && track.trim() && <small>引用字幕 · {track.trim()}</small>}
      <small className="bt-order-impact" data-auto={mode === 'auto' || undefined}>
        {!copy && target.selection && '所选位置仅供定位 · '}{impact}
      </small>
      {helper && <small>辅助技能 · {helper.name} · v{helper.revision}，不运行技能包内脚本。</small>}
      <div className="bt-order-actions">
        <Button size="sm" disabled={invalid || !!needsBinding || (copy && !text.trim())} onClick={() => void run(request)}>
          {advisory && !copy ? '只看建议' : mode === 'auto' && caption ? '试排并自动合入' : order.action}
        </Button>
        {options && <CrewDisclosure label={target.id ? '委托选项' : '本次选项'} className="bt-order-options">
          {caption && (target.id || oneOff) && <label>每行最多字数<Input type="number" aria-label="每行最多字数" value={maxChars || ''} min={2} max={80} disabled={pending} aria-invalid={invalidWidth}
            onChange={e => setWidth(Number(e.target.value))} /></label>}
          {helpers.length > 0 && <MenuSelect field label="辅助技能" ariaLabel="选择已挂载技能" disabled={pending} value={helper?.skillId ?? ''} onChange={setHelperId}
            options={[{ value: '', label: '这次不用' }, ...helpers.map(m => ({ value: m.skillId, label: m.name + ' · v' + m.revision }))]} />}
          {target.id && !copy && <>
            <MenuSelect field label="采用方式" ariaLabel="采用方式" disabled={pending} value={mode} onChange={v => setMode(v as TrackBinding['mode'])}
              options={[{ value: 'review', label: '试渲后由我采用' }, { value: 'advisory', label: '只提建议' },
                ...(caption ? [{ value: 'auto', label: '指定字幕自动合入' }] : [])]} />
            {caption && <Input placeholder={mode === 'auto' ? '必填 · captions/…' : '字幕文件（可留空，由专员核对）'}
              aria-label="字幕文件" value={track} disabled={pending} aria-invalid={invalidTrack || missingTrack} onChange={e => setTrack(e.target.value)} />}
          </>}
          {mode === 'auto' && <small>仅限项目引用的 captions/… 文件。合入后保留恢复点。</small>}
          {target.id && <div className="bt-order-save">
            <small>{binding ? oneOff ? '保存后将更换本轨搭档' : '更新本轨的连接规则' : '让这位搭档常驻本轨'}</small>
            <Button size="sm" variant="outline" disabled={invalid || (!!binding && !oneOff && !changed)} onClick={() => void run(save)}>
              <UiIcon icon={SemIcons.link} size="sm" />{binding ? '保存规则' : '连接 Bot'}</Button>
          </div>}
        </CrewDisclosure>}
      </div>
      {problem ? <small className="bt-order-warning" role="status">{problem}</small>
        : needsBinding ? <small>请先在委托选项中保存连接规则，再发起委托。</small>
        : binding && oneOff && <small>本次委托不会更换轨道搭档。</small>}
    </>}
    {notice && <small role="status">{notice}</small>}
    {(error || crew.error) && <p role="alert">{error || crew.error}</p>}
  </div>
}
