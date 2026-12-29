import { useEffect, useState } from 'react'
import { studioHttpApi } from '@/api'
import { listSkills } from '@/api/skills'
import { getSkillIntegration, type SkillIntegration } from '@/api/skillIntegrations'
import type { SkillPackage } from '@/api/skillPresets'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/shared/ui/dialog'
import { Input } from '@/shared/ui/input'
import { Textarea } from '@/shared/ui/textarea'
import { SegmentedControl } from '@/shared/ui/segmented-control'
import { MenuSelect } from '@/shared/components/MenuSelect'
import { errorMessage } from '@/shared/lib/errorMessage'
import { readHarnessSelection } from '@/features/harness/hooks/useHarnessSelection'
import { CATEGORY_LABEL, CATEGORY_ORDER } from '@/features/workbench/model/timelineGroups'
import { isTrackLocked } from '@/features/workbench/model/lockedTracks'
import { useAgents } from '../agents/context'
import type { Bot, BotsPageProps } from '../model/types'
import { identity } from '../model/team'
import { useCrewAction, type Crew } from './crewContext'
import type { CrewTrack } from '../services/crewTracks'
import { ProfileGroup } from './BotParts'
import { fmtStamp } from './botFormat'

type Preset = { name: string; maxChars: number; mode: 'review' | 'advisory'; roles: Record<string, string> }
type Presets = { revision: number; items: Preset[] }
const presetsPath = '/bot-members/presets'

export function CrewPresets({ project, crew, tracks, members, close }: {
  project?: string; crew: Crew; tracks: CrewTrack[]; members: { value: string; label: string }[]; close: () => void
}) {
  const [data, setData] = useState<Presets>()
  const { specialists } = useAgents()
  const [index, setIndex] = useState(0)
  const [notice, setNotice] = useState('')
  const { run, pending, error } = useCrewAction()
  useEffect(() => {
    let alive = true
    void studioHttpApi().http.get<Presets>(presetsPath).then(result => {
      if (!result.items?.length) throw new Error()
      if (alive) setData(result)
    }).catch(() => { if (alive) setNotice('读取轨道方案失败，请重新打开。') })
    return () => { alive = false }
  }, [])
  const preset = data?.items[index]
  const change = (patch: Partial<Preset>) => {
    if (data) setData({ ...data, items: data.items.map((p, i) => i === index ? { ...p, ...patch } : p) })
    setNotice('')
  }
  const assignments = !preset ? [] : tracks.flatMap(track => {
    const botId = preset.roles[track.category]
    if (!botId || crew.links.has(track.id) || track.locked || (crew.projectId && isTrackLocked(crew.projectId, track.id))) return []
    return [{ trackId: track.id, botId, mode: preset.mode, maxChars: preset.maxChars }]
  })
  const invalid = !preset || !Number.isInteger(preset.maxChars) || preset.maxChars < 2 || preset.maxChars > 80
    || Object.values(preset.roles).some(id => id && !members.some(m => m.value === id))
  const save = () => run(async () => {
    setNotice('')
    setData(await studioHttpApi().http.post<Presets>(presetsPath, data))
    setNotice('已保存全局方案')
  })
  const apply = () => run(async () => {
    setNotice('')
    const result = await crew.bindFree(assignments)
    setNotice('已连接 ' + result.assigned + ' 条轨道，原有连接和任务保持不变。')
  })
  return <Dialog open onOpenChange={open => { if (!open) close() }}><DialogContent className="bt-presets">
    <DialogHeader><DialogTitle>轨道委托方案</DialogTitle>
      <DialogDescription>{project ? project + ' · 只分配未锁定的空闲轨道。应用到项目不会覆盖全局方案。' : '全局方案可跨项目复用。选择项目后即可应用。'}</DialogDescription>
    </DialogHeader>
    {preset && data && <fieldset disabled={pending}>
      <SegmentedControl ariaLabel="选择方案" value={String(index)} onChange={value => { setIndex(Number(value)); setNotice('') }}
        options={data.items.map((item, i) => ({ value: String(i), label: item.name }))} />
      {CATEGORY_ORDER.map(category => <div key={category}><span>{CATEGORY_LABEL[category]}</span>
        <MenuSelect field label="" ariaLabel={CATEGORY_LABEL[category] + '执行成员'} value={preset.roles[category]}
          options={[{ value: '', label: '不分配' }, ...members]}
          onChange={id => change({ roles: { ...preset.roles, [category]: id } })} />
      </div>)}
      <label>字幕每行字数<Input type="number" min={2} max={80} value={preset.maxChars} onChange={e => change({ maxChars: Number(e.target.value) })} /></label>
      <div>采用方式<MenuSelect field label="" ariaLabel="采用方式" value={preset.mode}
        options={[{ value: 'review', label: '人工采用' }, { value: 'advisory', label: '只提建议' }]}
        onChange={mode => change({ mode: mode as Preset['mode'] })} /></div>
      {invalid && <p role="alert">请检查成员是否可用，字数应为 2 至 80 的整数。</p>}
      {project && !tracks.length && <p>暂无可核验的轨道，请先在工作台打开当前工作稿。</p>}
      <footer><Button variant="outline" disabled={invalid} onClick={() => void save()}>保存全局方案</Button>
        <Button disabled={invalid || !assignments.length || !crew.roster || !!crew.error || specialists.studio.policy === 'deny'}
          onClick={() => void apply()}>应用到 {assignments.length} 条空闲轨道</Button></footer>
    </fieldset>}
    {(notice || error) && <p role="status">{error || notice}</p>}
  </DialogContent></Dialog>
}

type Trial = { text: string; engine: string; model: string; elapsedMs: number }
export function TrialPanel({ bot }: { bot: Bot }) {
  const [text, setText] = useState('')
  const [result, setResult] = useState<Trial>()
  const { run, pending, error } = useCrewAction()
  const trial = () => run(async () => {
    setResult(undefined)
    const engine = bot.engine ?? readHarnessSelection()
    const instruction = [bot.description, bot.instruction].filter(Boolean).join('\n')
    setResult(await studioHttpApi().http.post<Trial>('/bot-members/trial',
      { ...engine, name: identity(bot).name, instruction, text }, { timeoutMs: 120000 }))
  })
  return <div data-section="trial"><ProfileGroup title="快速试跑" hint="使用当前模型，只处理样本，不读写项目。">
    <div className="bt-sample">
      <Textarea className="bt-field" aria-label="试跑样本" placeholder="输入一段样本或任务要求…" rows={3} maxLength={1200} value={text}
        onChange={event => setText(event.target.value)} />
      <Button disabled={pending || !text.trim()} size="sm" onClick={() => void trial()}>{pending ? '试跑中…' : '试跑一次'}</Button>
      <div role="status">{result && <><small>{result.engine} · {result.model} · {(result.elapsedMs / 1000).toFixed(1)} 秒</small>
        <p>{result.text}</p></>}{error}</div>
    </div>
  </ProfileGroup></div>
}

export function Connections({ id, crew, tracks, project, props }: {
  id: string; crew: Crew; tracks: CrewTrack[]; project: string; props: BotsPageProps
}) {
  const bindings = crew.roster?.bindings.filter(b => b.botId === id)
  const helpers = crew.roster?.helpers?.filter(h => h.botId === id)
  const { run, error, pending } = useCrewAction()
  return <div className="bt-connections" data-section="links">
    <ProfileGroup title="已连接轨道">
      {!bindings?.length && <p>{bindings ? '当前项目暂无连接' : '正在读取连接'}</p>}
      {bindings?.map(b => <div key={b.trackId}>
        <b>{tracks.find(t => t.id === b.trackId)?.name ?? b.trackId}</b>
        <small>{b.mode === 'auto' ? '自动采用' : b.mode === 'review' ? '人工采用' : '只提建议'}
          {crew.roster?.members.find(m => m.botId === id)?.role === 'subtitle' && ' · 每行 ' + b.maxChars + ' 字'}</small>
        <Button variant="ghost" size="xs" onClick={() => props.onLocate({ projectId: project, trackId: b.trackId })}>去工作台定位</Button>
        <Button variant="outline" size="xs" disabled={pending} onClick={() => void run(() => crew.disconnect(b.trackId, id,
          crew.links.get(b.trackId)?.tasks.filter(t => t.botId === id).map(t => t.taskId) ?? []))}>断开连接</Button>
      </div>)}
    </ProfileGroup>
    <ProfileGroup title="已挂载技能">
      {!helpers?.length && <p>{crew.roster ? '当前项目暂无辅助技能' : '正在读取技能'}</p>}
      {helpers?.map(helper => <div key={helper.skillId}><b>{helper.name} · v{helper.revision}</b>
        <Button variant="outline" size="xs" disabled={pending} onClick={() => void run(() => crew.unmount(id, helper.skillId, helper.revision))}>卸载</Button>
      </div>)}
      <Button size="xs" variant="ghost" onClick={() => props.onSkills()}>到技能中心挂载</Button>
    </ProfileGroup>
    {(error || crew.error) && <p role="alert">{error || crew.error}</p>}
  </div>
}

type Reading = { name: string; fact: SkillIntegration }
export function ArchitectDesk({ open }: { open: BotsPageProps['onSkills'] }) {
  const [data, setData] = useState<{ packages: SkillPackage[]; records: Reading[]; failed: number }>()
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let live = true
    async function read() {
      const [packages, skills] = await Promise.all([studioHttpApi().skillPresets.listSkillPackages(), listSkills()])
      const records: Reading[] = []
      let failed = 0
      const linked = skills.filter(s => packages.some(p => p.id === s.packageId))
      for (let i = 0; live && i < linked.length; i += 4) {
        await Promise.all(linked.slice(i, i + 4).map(async skill => {
          try {
            const fact = await getSkillIntegration(skill.id)
            if (fact.revision > 0 && fact.source.packageId === skill.packageId) records.push({ name: skill.name, fact })
          } catch { failed++ }
        }))
      }
      if (live) setData({ packages, failed, records: records.sort((a, b) => (b.fact.checkedAt ?? '').localeCompare(a.fact.checkedAt ?? '')) })
    }
    void read().catch(reason => { if (live) setError(errorMessage(reason, '技能包读取失败')) })
    return () => { live = false }
  }, [retry])
  return <section className="bt-desk">
    <header><div><h2>技能解读</h2><p>核对 GitHub 来源、制作步骤与运行条件。</p></div>
      <Button size="sm" onClick={() => open()}>打开技能导入中心</Button></header>
    {error && <p role="alert">{error}<Button variant="ghost" onClick={() => { setError(''); setRetry(retry + 1) }}>重试</Button></p>}
    {!data && !error && <p>正在读取技能包…</p>}
    {data && <>
      <h3>已导入的 GitHub 技能包</h3>
      {!data.packages.length && <p>还没有导入的技能包</p>}
      {data.packages.map(pkg => {
        const records = data.records.filter(r => r.fact.source.packageId === pkg.id)
        return <Button key={pkg.id} variant="ghost" className="bt-package" onClick={() => open(pkg.id)}>
          <span><b>{pkg.owner}/{pkg.repo}</b><small>{pkg.commitSha.slice(0, 8)} · {fmtStamp(pkg.importedAt)}</small></span>
          <span>{records.length ? records.filter(r => r.fact.executionReady).length + ' / ' + records.length + ' 已就绪' : data.failed ? '待核实' : '待解读'}</span>
        </Button>
      })}
      <h3>最近解读</h3>
      {data.failed > 0 && <p role="alert">{data.failed} 项说明暂未读到</p>}
      {!data.records.length && !data.failed && <p>保存的接入说明与条件检查将显示在这里。</p>}
      {data.records.slice(0, 8).map(({ name, fact }) => <div key={fact.skillId} className="bt-reading">
        <b>{name}</b><small>v{fact.revision} · {fact.checkedAt ? fmtStamp(fact.checkedAt) : '草稿'} · {fact.spec.steps.length} 步</small>
        {fact.spec.overview && <p>{fact.spec.overview}</p>}
        <Button variant="outline" size="xs" onClick={() => open(fact.source.packageId)}>查看解读</Button>
      </div>)}
    </>}
  </section>
}
