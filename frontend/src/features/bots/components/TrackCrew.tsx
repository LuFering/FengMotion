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
  const binding = link?.binding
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
  const order = <TrackForm key={[target.id, target.dispatchTrackId, binding?.botId, target.selection?.clipId, crew.timeline?.sourceHash].join('/')}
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
        <div><strong>{object}</strong><small>{crew.projectName}{link && ' · ' + (binding ? '已连接' : '单次委托')}</small></div>
        <CrewPolicy domain="studio" projectId={crew.projectId}
          ceiling={delegationCeiling({ binding, botId: binding?.botId ?? target.role, locked: target.locked })} />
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
      {link?.tasks.map(item => <CrewCard key={item.taskId} task={item} crew={crew} />)}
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

function TrackForm({ target, object, crew, binding }: { target: Target; object: string; crew: Crew; binding?: TrackBinding }) {
  const { specialists, openBotSettings } = useAgents()
  const { policy, instruction } = specialists.studio
  const [botId, setBot] = useState<string>(binding?.botId ?? target.preferredId ?? target.role)
  const [mode, setMode] = useState<TrackBinding['mode']>(binding?.mode ?? 'review')
  const [maxChars, setWidth] = useState(binding?.maxChars ?? 16)
  const [track, setTrack] = useState(binding?.track ?? '')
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
  const oneOff = target.id && binding?.botId !== botId
  // 修改持久规则必须单独保存。委托只发送一次，拒绝时不会事先写入新规则。
  const changed = binding?.botId === botId && (mode !== binding.mode || (caption &&
    (maxChars !== binding.maxChars || track.trim() !== (binding.track ?? ''))))
  const needsBinding = changed || (oneOff && caption && (mode === 'auto' || !!track.trim()))
  const invalid = pending || !!crew.error || !member || (caption && (!Number.isInteger(maxChars)
    || maxChars < 2 || maxChars > 80 || (mode === 'auto' && !track.trim())))
  const save = async () => {
    if (target.id) await crew.bind({ trackId: target.id, botId, mode, maxChars: caption ? maxChars : 16, track: caption && track.trim() || undefined }, target.name)
    setNotice('已保存轨道规则')
  }
  return <div className="bt-crew-form">
    <MenuSelect field label="委托给" ariaLabel="选择轨道成员" value={botId} placeholder="选择专员"
      options={crew.roster!.members.map(m => ({ value: m.botId, label: m.name + ' · ' + roleTitle(m.role) }))}
      onChange={value => {
        setBot(value); setHelperId(''); setMode('review'); setNotice(''); setWidth(16); setTrack('')
      }} />
    {!member ? <small>原专员不可用，请重新选择。</small> : <>
      {copy && <>
        <Textarea value={text} aria-label="原稿或要求" placeholder="输入原稿或说明你想要的效果" maxLength={8000} onChange={e => setText(e.target.value)} />
        {instruction && <small className="bt-order-instruction">补充要求 · {instruction}</small>}
      </>}
      {caption && <label>每行最多字数<Input type="number" aria-label="每行最多字数" value={maxChars || ''} min={2} max={80} onChange={e => setWidth(Number(e.target.value))} /></label>}
      {helpers.length > 0 && <MenuSelect field label="辅助技能" ariaLabel="选择已挂载技能" value={helper?.skillId ?? ''} onChange={setHelperId}
        options={[{ value: '', label: '这次不用' }, ...helpers.map(m => ({ value: m.skillId, label: m.name + ' · v' + m.revision }))]} />}
      {helper && <small>调用所选模型辅助处理，不运行技能包内脚本。</small>}
      {target.id && !copy && <CrewDisclosure label={bindingLabel(mode)} initial={mode === 'auto'}>
        <MenuSelect field label="采用方式" ariaLabel="采用方式" value={mode} onChange={v => setMode(v as TrackBinding['mode'])}
          options={[{ value: 'review', label: '试渲后由我采用' }, { value: 'advisory', label: '只提建议' },
            ...(caption ? [{ value: 'auto', label: '指定字幕自动合入' }] : [])]} />
        {caption && <Input placeholder="字幕文件（可留空，由专员核对）" aria-label="字幕文件" value={track} onChange={e => setTrack(e.target.value)} />}
      </CrewDisclosure>}
      {mode === 'auto' && <small>仅限项目引用的 captions/… 文件。试渲通过后自动更新字幕引用，保留恢复点。</small>}
      {needsBinding && <small>请先保存连接规则，再发起委托。</small>}
      {!copy && <small>{caption ? '仅处理工程引用的字幕，多条字幕时会请你确认。' : '以此处为线索，检查当前项目整份工作稿。'}</small>}
      <div className="bt-crew-actions bt-order-actions">
        {target.id && <Button size="sm" variant="ghost" disabled={invalid || (!!binding && !oneOff && !changed)} onClick={() => void run(save)}>
          <UiIcon icon={SemIcons.link} size="sm" />{binding ? '保存规则' : '连接 Bot'}</Button>}
        <Button size="sm" disabled={invalid || !!needsBinding || (copy && !text.trim())} onClick={() => void run(async () => {
          await crew.dispatch({ botId, trackId: target.id ?? target.dispatchTrackId, maxChars: caption ? maxChars : undefined,
            text: copy ? text : undefined, selection: { ...target.selection,
              sourceHash: target.selection?.sourceHash ?? crew.timeline?.sourceHash,
              ...(mode === 'advisory' && { advisory: true }), ...(helper && { helperId: helper.skillId, helperRevision: helper.revision }) } }, undefined, object)
          setNotice('已委托' + member.name + '，可在顶栏查看进度')
        })}>{oneOff ? '仅委托一次' : '委托' + member.name}</Button>
      </div>
    </>}
    {notice && <small role="status">{notice}</small>}
    {(error || crew.error) && <p role="alert">{error || crew.error}</p>}
  </div>
}
