import { useRef, useState } from 'react'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { Textarea } from '@/shared/ui/textarea'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/popover'
import { HintTooltip } from '@/shared/ui/tooltip'
import { MenuSelect } from '@/shared/components/MenuSelect'
import { featuredTask, projectTaskState, roleFor, roleTitle, type CrewRole, type TrackBinding } from '../model/projectTasks'
import { CrewCard, CrewFace } from './CrewCards'
import { useCrewAction, useCrew, type Crew } from './crewContext'

interface Target {
  id?: string
  name: string
  preferredId?: string
  dispatchTrackId?: string
  role: CrewRole
  text?: string
  selection?: object
  disabled?: boolean
  label?: string
  tracks?: { id: string; role: CrewRole }[]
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
  const rule = binding && (binding.mode === 'auto' ? '自动采用' : binding.mode === 'advisory' ? '只提建议' : '人工采用')
  const summary = [bound?.name, rule, bound?.role === 'subtitle' && binding && `每行 ${binding.maxChars} 字`].filter(Boolean).join(' · ')
  const title = link ? [target.name, status ? name + ' · ' + status.label : summary].join(' · ')
    : target.label ?? (target.id ? '连接 Bot · ' + target.name : '派给成员 · ' + target.name)
  if (!crew?.roster) return fallback ?? null
  const state = !link ? undefined : !status ? 'idle' : status.s === 'running' ? 'running' : 'waiting'
  return <Popover open={open} onOpenChange={setOpen}>
    {!link && fallback}
    <HintTooltip label={title}><PopoverTrigger asChild>
      <Button type="button" variant="ghost" size="xs" data-link={state}
        className={'bt-crew-trigger' + (target.id && !link ? ' bt-connect-track' : '')}
        disabled={!link && target.disabled} aria-label={title}>
        {link && fallback}
        <UiIcon icon={SemIcons.link} size="sm" className="bt-link-symbol" />
        {link && role && <CrewFace role={role} botId={task?.botId ?? binding?.botId} />}
        {target.label}
        {status && <i className="fm-dot" data-s={state} aria-hidden="true" />}
      </Button>
    </PopoverTrigger></HintTooltip>
    <PopoverContent align="start" collisionPadding={10} className="bt-crew-panel" onClick={e => e.stopPropagation()}
      onCloseAutoFocus={event => {
        // 鼠标断开后不把焦点送给已隐藏的按钮，键盘用户仍可接着操作。
        if (disconnectedByPointer.current) event.preventDefault()
        disconnectedByPointer.current = false
      }}>
      {target.id && link && <header className="bt-connection">
        <div><strong>{binding ? '已连接' : '单次委托'} · {target.name}</strong><small>{binding ? summary : name}</small></div>
        <Button size="xs" variant="outline" disabled={pending} onClick={event => void run(async () => {
          const byPointer = event.detail > 0
          await crew.disconnect(target.id!, binding?.botId, link.tasks.map(t => t.taskId))
          disconnectedByPointer.current = byPointer
          setOpen(false)
        })}>断开连接</Button>
      </header>}
      {error && <p role="alert">{error}</p>}
      {link?.tasks.map(item => <CrewCard key={item.taskId} task={item} crew={crew} />)}
      {task && <div className="bt-crew-actions">
        {binding && status?.s !== 'running' && <Button size="xs" variant="ghost" disabled={pending}
          onClick={() => void run(() => crew.disconnect(target.id!, binding.botId, [task.taskId], true))}>关闭本次结果，保留连接</Button>}
        <small>断开后仍可在顶栏查看任务。{status?.s === 'running' && '要中止执行，请点「停止」。'}</small>
      </div>}
      {task ? <details className="bt-crew-form"><summary>成员与规则</summary>
        <TrackForm key={binding?.botId} target={target} crew={crew} binding={binding} />
      </details> : <TrackForm key={binding?.botId} target={target} crew={crew} binding={binding} />}
    </PopoverContent>
  </Popover>
}

function TrackForm({ target, crew, binding }: { target: Target; crew: Crew; binding?: TrackBinding }) {
  const [botId, setBot] = useState<string>(binding?.botId ?? target.preferredId ?? target.role)
  const [mode, setMode] = useState<TrackBinding['mode']>(binding?.mode ?? 'review')
  const [maxChars, setWidth] = useState(binding?.maxChars ?? 16)
  const [track, setTrack] = useState(binding?.track ?? '')
  const [helperId, setHelperId] = useState('')
  const [text, setText] = useState(target.text ?? '')
  const [notice, setNotice] = useState('')
  const { pending, run, error } = useCrewAction()
  const member = crew.roster!.members.find(m => m.botId === botId)
  if (!member) return <p role="alert">{binding ? '成员已移除，请断开并重新选择。' : '正在同步成员，请稍后重试。'}</p>
  const helpers = crew.roster?.helpers?.filter(m => m.botId === botId) ?? []
  const helper = helpers.find(m => m.skillId === helperId)
  const copy = member.role === 'script' || member.role === 'polish'
  const caption = member.role === 'subtitle'
  const oneOff = target.id && binding?.botId !== botId
  const needsBinding = oneOff && caption && (mode === 'auto' || !!track)
  const invalid = caption && (!Number.isInteger(maxChars) || maxChars < 2 || maxChars > 80 || mode === 'auto' && !track)
  const save = async () => {
    if (target.id) await crew.bind({ trackId: target.id, botId, mode, maxChars: caption ? maxChars : 16, track: caption && track || undefined })
    setNotice('已保存轨道规则')
  }
  return <div className="bt-crew-form">
    {!binding && <strong>{target.name}</strong>}
    {!!target.tracks?.length && <details>
      <summary>班底模板 · 仅分配空闲轨道</summary>
      <div className="bt-crew-actions">
        {[['产品宣传', 14], ['知识口播', 16], ['双语短剧', 12]].map(([label, width]) =>
          <Button key={label} variant="outline" size="xs" disabled={pending} onClick={() => void run(async () => {
            const open = target.tracks!.filter(t => !crew.roster!.bindings.some(b => b.trackId === t.id))
            for (const t of open) await crew.bind({ trackId: t.id, botId: t.role, mode: 'review', maxChars: Number(width) })
            setNotice('已为 ' + open.length + ' 条轨道分配成员，字幕每行 ' + width + ' 字')
          })}>{label}</Button>)}
      </div>
    </details>}
    <MenuSelect field label="成员" ariaLabel="选择轨道成员" value={botId} options={crew.roster!.members.map(m => ({ value: m.botId, label: m.name }))}
      onChange={value => { setBot(value); setHelperId(''); setMode('review'); setNotice('') }} />
    <small>{member.description || roleTitle(member.role)}</small>
    {helpers.length > 0 && <MenuSelect field label="辅助技能" ariaLabel="选择已挂载技能" value={helper?.skillId ?? ''} onChange={setHelperId}
      options={[{ value: '', label: '这次不用' }, ...helpers.map(m => ({ value: m.skillId, label: m.name + ' · v' + m.revision }))]} />}
    {helper && <small>用已核对的说明辅助断行或提出视觉建议，需调用所选模型。不会运行包内脚本。</small>}
    {copy && <Textarea value={text} aria-label="原稿或要求" placeholder="原稿或要求" maxLength={8000} onChange={e => setText(e.target.value)} />}
    {caption && <>
      <label>每行字数<Input type="number" value={maxChars || ''} min={2} max={80} onChange={e => setWidth(Number(e.target.value))} /></label>
      {target.id && <Input placeholder="字幕文件（可留空，由成员核对）" aria-label="字幕文件" value={track} onChange={e => setTrack(e.target.value)} />}
    </>}
    {target.id && !copy && <MenuSelect field label="采用方式" ariaLabel="采用方式" value={mode} onChange={v => setMode(v as TrackBinding['mode'])}
      options={[{ value: 'review', label: '试渲后由我采用' }, { value: 'advisory', label: '只提建议' },
        ...(caption ? [{ value: 'auto', label: '指定字幕自动合入' }] : [])]} />}
    {mode === 'auto' && <small>请输入工程引用的 captions/… 文件。试渲通过后自动更新字幕引用，保留恢复点。</small>}
    {needsBinding && <small>指定字幕文件或开启自动采用时，请先保存连接。</small>}
    {!copy && <small>{caption ? '仅处理已引用的字幕文件，多轨时请确认目标。' : '检查当前工作稿全片。'}</small>}
    <div className="bt-crew-actions">
      {target.id && <Button size="xs" variant="outline" disabled={pending || invalid} onClick={() => void run(save)}>{binding ? '保存规则' : '连接 Bot'}</Button>}
      <Button size="xs" disabled={pending || invalid || !!needsBinding || copy && !text.trim() || !!crew.error} onClick={() => void run(async () => {
        if (binding && binding.botId === botId) await save()
        await crew.dispatch({ botId, trackId: target.id ?? target.dispatchTrackId, maxChars: caption ? maxChars : undefined,
          text: copy ? text : undefined, selection: { ...target.selection,
            ...(mode === 'advisory' && { advisory: true }), ...(helper && { helperId: helper.skillId, helperRevision: helper.revision }) } })
        setNotice('已委托' + member.name + '，可在顶栏查看进度')
      })}>{oneOff ? '仅委托一次' : '委托' + member.name}</Button>
    </div>
    {notice && <small role="status">{notice}</small>}
    {(error || crew.error) && <p role="alert">{error || crew.error}</p>}
  </div>
}
