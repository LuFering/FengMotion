import { useEffect, useState, type ReactNode } from 'react'
import { studioHttpApi } from '@/api'
import { MenuSelect } from '@/shared/components/MenuSelect'
import { errorMessage } from '@/shared/lib/errorMessage'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/shared/ui/dialog'
import { Input } from '@/shared/ui/input'
import { SegmentedControl } from '@/shared/ui/segmented-control'
import { isTrackLocked } from '@/features/workbench/model/lockedTracks'
import { CATEGORY_LABEL, CATEGORY_ORDER } from '@/features/workbench/model/timelineGroups'
import { useAgents } from '../agents/context'
import { useBotStore } from '../model/botStore'
import { availableMembers } from '../model/members'
import { trackRoleOf } from '../model/projectTasks'
import { identity } from '../model/team'
import { useCrewTracks } from '../services/crewTracks'
import { registryId } from '../services/memberProfiles'
import { useCrewAction, type Crew } from './crewContext'
import '../styles/track-presets.css'

type Preset = { name: string; maxChars: number; mode: 'review' | 'advisory'; roles: Record<string, string> }
type Catalog = { revision: number; items: Preset[] }
const path = '/bot-members/presets'
const modes = { review: '人工采用', advisory: '只提建议' }

function checkCatalog(data: Catalog) {
  if (!Number.isInteger(data?.revision) || !Array.isArray(data?.items) || !data.items.length ||
    data.items.some(p => !p?.name || !Object.hasOwn(modes, p.mode) || !Number.isInteger(p.maxChars) ||
      p.maxChars < 2 || p.maxChars > 80 || CATEGORY_ORDER.some(category => typeof p.roles?.[category] !== 'string'))) {
    throw new Error('未收到有效的轨道方案。')
  }
  return data
}

// 放在 DialogContent 内，只有打开方案时才读取。项目页只读取已保存的修订。
function LoadPresets({ children }: { children: (data: Catalog) => ReactNode }) {
  const [catalog, setCatalog] = useState<Catalog>()
  const [failure, setFailure] = useState('')
  const [attempt, retry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    void studioHttpApi().http.get<Catalog>(path, { signal }).then(checkCatalog).then(data => {
      if (!signal.aborted) setCatalog(data)
    }).catch(cause => {
      if (!signal.aborted) setFailure(errorMessage(cause, '读取轨道方案失败。'))
    })
    return () => controller.abort()
  }, [attempt])
  if (failure) return <p role="alert">{failure} <Button size="xs" variant="outline"
    onClick={() => { setFailure(''); retry(attempt + 1) }}>重试</Button></p>
  return catalog ? children(catalog) : <p role="status">正在读取轨道方案…</p>
}

function PresetPicker({ data, index, select }: { data: Catalog; index: number; select: (index: number) => void }) {
  return <SegmentedControl ariaLabel="选择方案" value={String(index)} onChange={value => select(Number(value))}
    options={data.items.map((item, i) => ({ value: String(i), label: item.name }))} />
}

export function TrackPresetSettings() {
  return <Dialog>
    <DialogTrigger asChild><Button type="button" size="sm" variant="outline">编辑轨道方案</Button></DialogTrigger>
    <DialogContent className="bt-presets">
      <DialogHeader>
        <DialogTitle>默认轨道方案</DialogTitle>
        <DialogDescription>设置各类轨道默认委托给谁。保存后可在项目中选用，已有连接保持不变。</DialogDescription>
      </DialogHeader>
      <LoadPresets>{data => <PresetEditor initial={data} />}</LoadPresets>
    </DialogContent>
  </Dialog>
}

function PresetEditor({ initial }: { initial: Catalog }) {
  const { bots } = useBotStore()
  const { previews } = useAgents()
  const members = availableMembers(bots, previews)
  const options = members.filter(trackRoleOf).map(m => ({ value: registryId(m, members), label: identity(m).name }))
  const [data, setData] = useState(initial)
  const [index, select] = useState(0)
  const [dirty, markDirty] = useState(false)
  const [saved, markSaved] = useState(false)
  const { run, pending, error } = useCrewAction()
  const preset = data.items[index]
  const change = (patch: Partial<Preset>) => {
    setData({ ...data, items: data.items.map((p, i) => i === index ? { ...p, ...patch } : p) })
    markDirty(true)
    markSaved(false)
  }
  const invalid = data.items.find(item => !Number.isInteger(item.maxChars) || item.maxChars < 2 || item.maxChars > 80 ||
    Object.values(item.roles).some(id => id && !options.some(option => option.value === id)))
  const save = () => run(async () => {
    const next = checkCatalog(await studioHttpApi().http.post<Catalog>(path, data))
    if (next.revision <= data.revision) throw new Error('未收到新修订，请重新核对轨道方案。')
    setData(next)
    markDirty(false)
    markSaved(true)
  })
  return <fieldset disabled={pending}>
    <PresetPicker data={data} index={index} select={select} />
    {CATEGORY_ORDER.map(category => <div key={category} className="bt-preset-row">
      <span>{CATEGORY_LABEL[category]}</span>
      <MenuSelect field label="" ariaLabel={CATEGORY_LABEL[category] + '执行成员'} value={preset.roles[category]}
        placeholder="成员已不可用" options={[{ value: '', label: '不分配' }, ...options]}
        onChange={id => change({ roles: { ...preset.roles, [category]: id } })} />
    </div>)}
    <label className="bt-preset-row">字幕每行字数<Input type="number" min={2} max={80} value={preset.maxChars || ''}
      onChange={e => change({ maxChars: Number(e.target.value) })} /></label>
    <div className="bt-preset-row">采用方式<MenuSelect field label="" ariaLabel="采用方式" value={preset.mode}
      options={Object.entries(modes).map(([value, label]) => ({ value, label }))}
      onChange={mode => change({ mode: mode as Preset['mode'] })} /></div>
    {invalid && <p role="alert">请核对「{invalid.name}」的专员与字幕字数，字数应为 2 至 80 的整数。</p>}
    {error && <p role="alert">{error}</p>}
    <footer>
      {saved && <p role="status">已保存全局方案</p>}
      <Button size="sm" disabled={pending || !!invalid || !dirty} onClick={() => void save()}>保存全局方案</Button>
    </footer>
  </fieldset>
}

interface Application {
  project?: string
  crew: Crew
  members: { value: string; label: string }[]
}

export function CrewPresets({ close, ...application }: Application & { close: () => void }) {
  const tracks = useCrewTracks(application.crew.projectId)
  return <Dialog open onOpenChange={open => { if (!open) close() }}>
    <DialogContent className="bt-presets">
      <DialogHeader>
        <DialogTitle>轨道委托方案</DialogTitle>
        <DialogDescription>{application.project || '当前项目'} · 只连接未锁定的空闲轨道，保留已有连接与任务。</DialogDescription>
      </DialogHeader>
      <LoadPresets>{data => <ApplyPreset {...application} tracks={tracks} data={data} />}</LoadPresets>
    </DialogContent>
  </Dialog>
}

function ApplyPreset({ crew, tracks, members, data }: Application & { data: Catalog; tracks: ReturnType<typeof useCrewTracks> }) {
  const { specialists } = useAgents()
  const [index, select] = useState(0)
  const [notice, setNotice] = useState('')
  const { run, pending, error } = useCrewAction()
  const preset = data.items[index]
  const available = tracks.filter(t => crew.projectId && !crew.links.has(t.id) && !t.locked && !isTrackLocked(crew.projectId, t.id))
  const assignments = available.flatMap(track => {
    const botId = preset.roles[track.category]
    return botId ? [{ trackId: track.id, botId, mode: preset.mode, maxChars: preset.maxChars }] : []
  })
  const missing = Object.values(preset.roles).some(id => id && !members.some(m => m.value === id))
    || assignments.some(item => !crew.roster?.members.some(m => m.botId === item.botId))
  const blocked = specialists.studio.policy === 'deny' ? '已禁用轨道编排。'
    : crew.error || (!crew.roster ? '正在核对项目专员…'
    : !tracks.length ? '暂无可核验的轨道，请先在工作台打开当前工作稿。'
    : !assignments.length ? '没有符合此方案的空闲轨道。'
    : missing ? '方案中有专员当前不可用，请在设置中调整。' : '')
  const apply = () => run(async () => {
    setNotice('')
    const result = await crew.bindFree(assignments)
    if (!Number.isInteger(result.assigned)) throw new Error('未收到连接数量，请在时间线核对。')
    setNotice('已连接 ' + result.assigned + ' 条轨道。')
  })
  return <fieldset disabled={pending}>
    <PresetPicker data={data} index={index} select={i => { select(i); setNotice('') }} />
    <dl className="bt-preset-preview">
      {CATEGORY_ORDER.map(category => {
        const id = preset.roles[category]
        const count = available.filter(t => category === t.category).length
        return <div key={category}>
          <dt>{CATEGORY_LABEL[category]}</dt>
          <dd>{id ? members.find(m => m.value === id)?.label ?? '成员已不可用' : '不分配'}</dd>
          <dd>{count} 条空闲</dd>
        </div>
      })}
    </dl>
    <p>字幕每行最多 {preset.maxChars} 字 · {modes[preset.mode]}</p>
    {error && <p role="alert">{error}</p>}
    {!error && (notice || blocked) && <p role="status">{notice || blocked}</p>}
    <footer><Button size="sm" disabled={pending || !!blocked} onClick={() => void apply()}>
      应用到 {assignments.length} 条空闲轨道
    </Button></footer>
  </fieldset>
}
