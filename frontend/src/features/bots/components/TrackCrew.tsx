import { useState } from 'react'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { Textarea } from '@/shared/ui/textarea'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/popover'
import { HintTooltip } from '@/shared/ui/tooltip'
import { MenuSelect } from '@/shared/components/MenuSelect'
import { featuredTask, projectTaskState, roleTitle, type CrewRole, type TrackBinding } from '../model/projectTasks'
import { CrewCard, CrewFace } from './CrewCards'
import { useCrewAction, useCrew, type Crew } from './crewContext'

interface Target {
  id?: string
  name: string
  role: CrewRole
  text?: string
  selection?: object
  disabled?: boolean
  label?: string
  tracks?: { id: string; role: CrewRole }[]
}

export function TrackCrew({ fallback, ...target }: Target & { fallback?: React.ReactNode }) {
  const crew = useCrew()
  const binding = crew?.roster?.bindings.find(b => b.trackId === target.id)
  const member = crew?.roster?.members.find(m => m.botId === (binding?.botId ?? target.role))
  if (!crew || !member) return fallback ?? null
  const task = featuredTask(crew.items.filter(t => target.id ? t.trackId === target.id : t.botId === member.botId))
  const status = task && projectTaskState(task)
  const title = target.name + ' · ' + member.name + (status ? ' · ' + status.label : ' · 委托成员')
  return <Popover>
    <HintTooltip label={title}><PopoverTrigger asChild>
      <Button type="button" variant="ghost" size="xs" className="bt-crew-trigger" disabled={target.disabled} aria-label={title}>
        <CrewFace role={member.role} />{target.label}
        {status && status.s !== 'done' && status.s !== 'idle' && <i className="fm-dot" data-s={status.s} />}
      </Button>
    </PopoverTrigger></HintTooltip>
    <PopoverContent align="start" collisionPadding={10} className="bt-crew-panel" onClick={e => e.stopPropagation()}>
      <TrackForm key={target.id ?? target.name} target={target} crew={crew} binding={binding} />
      {task && <CrewCard task={task} crew={crew} />}
    </PopoverContent>
  </Popover>
}

function TrackForm({ target, crew, binding }: { target: Target; crew: Crew; binding?: TrackBinding }) {
  const [botId, setBot] = useState<string>(binding?.botId ?? target.role)
  const [mode, setMode] = useState<TrackBinding['mode']>(binding?.mode ?? 'review')
  const [maxChars, setWidth] = useState(binding?.maxChars ?? 16)
  const [track, setTrack] = useState(binding?.track ?? '')
  const [helperId, setHelperId] = useState('')
  const [text, setText] = useState(target.text ?? '')
  const [notice, setNotice] = useState('')
  const { pending, run, error } = useCrewAction()
  const member = crew.roster!.members.find(m => m.botId === botId)!
  const helpers = crew.roster?.helpers?.filter(m => m.botId === botId) ?? []
  const helper = helpers.find(m => m.skillId === helperId)
  const copy = member.role === 'script' || member.role === 'polish'
  const caption = member.role === 'subtitle'
  const invalid = caption && (!Number.isInteger(maxChars) || maxChars < 2 || maxChars > 80 || mode === 'auto' && !track)
  const save = async () => {
    if (target.id) await crew.bind({ trackId: target.id, botId, mode, maxChars: caption ? maxChars : 16, track: caption && track || undefined })
    setNotice('已保存轨道规则')
  }
  return <div className="bt-crew-form">
    <strong>{target.name}</strong>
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
    <small>{member.instruction || member.description || roleTitle(member.role)}</small>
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
    {!copy && <small>{caption ? '仅处理已引用的字幕文件，多轨时请确认目标。' : '检查当前工作稿全片。'}</small>}
    <div className="bt-crew-actions">
      {target.id && <Button size="xs" variant="outline" disabled={pending || invalid} onClick={() => void run(save)}>保存规则</Button>}
      <Button size="xs" disabled={pending || invalid || copy && !text.trim() || !!crew.error} onClick={() => void run(async () => {
        if (target.id) await save()
        await crew.dispatch({ botId, trackId: target.id, maxChars: caption ? maxChars : undefined, text: copy ? text : undefined, selection: helper
          ? { ...target.selection, helperId: helper.skillId, helperRevision: helper.revision } : target.selection })
        setNotice('已委托' + member.name + '，可在顶栏查看进度')
      })}>{target.id ? '保存并委托' : '委托' + member.name}</Button>
    </div>
    {notice && <small role="status">{notice}</small>}
    {(error || crew.error) && <p role="alert">{error || crew.error}</p>}
  </div>
}
