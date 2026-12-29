import { useEffect, useState } from 'react'
import { studioHttpApi } from '@/api'
import { environmentImageUrl, readEnvironmentFacts, type CaptureStep, type EnvironmentFacts,
  type ProjectEnvironmentItem } from '@/api/projectEnvironments'
import { MenuSelect } from '@/shared/components/MenuSelect'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { errorMessage } from '@/shared/lib/errorMessage'
import { actions, planError, stepFor, themes } from '../model/scout'
import { useScoutOrder } from './useScoutOrder'
import type { Crew } from './crewContext'
import { CrewCard } from './CrewCards'
import '../styles/scout.css'

function PlanEditor({ url, busy, submit }: {
  url: string; busy: boolean; submit: (url: string, steps: CaptureStep[]) => void
}) {
  const [address, setAddress] = useState(url)
  const [steps, setSteps] = useState<CaptureStep[]>([
    { action: 'capture', label: '初始界面' }, { action: 'theme', theme: 'light' }, { action: 'capture', label: '浅色界面' },
  ])
  const error = planError(steps)
  const update = (i: number, step: CaptureStep) => setSteps(prev => prev.map((s, k) => i === k ? step : s))
  return <div className="bt-scout-plan">
    <Input aria-label="本机页面地址" placeholder="http://127.0.0.1:5173" value={address} onChange={e => setAddress(e.target.value)} />
    {steps.map((step, i) => <div className="bt-scout-step" key={i}>
      <small>{i + 1}</small>
      <MenuSelect field label="" ariaLabel={'第 ' + (i + 1) + ' 步'} value={step.action} options={actions} onChange={v => update(i, stepFor(v))} />
      {step.action === 'theme' ? <MenuSelect field label="" ariaLabel="目标主题" value={step.theme} options={themes}
        onChange={v => update(i, { action: 'theme', theme: v as typeof step.theme })} />
        : step.action === 'wait' ? <Input type="number" min={0} max={3000} aria-label="等待毫秒数" value={step.ms}
          onChange={e => update(i, { ...step, ms: Number(e.target.value) })} />
        : step.action === 'capture' ? <Input placeholder="画面名称" aria-label="画面名称" maxLength={60} value={step.label ?? ''}
          onChange={e => update(i, { ...step, label: e.target.value })} />
        : <Input placeholder="CSS 选择器，如 #menu" aria-label="控件选择器" maxLength={200} value={step.selector}
          onChange={e => update(i, { ...step, selector: e.target.value })} />}
      <Button size="xs" variant="ghost" aria-label={'删除第 ' + (i + 1) + ' 步'} onClick={() => setSteps(steps.filter((_, k) => i !== k))}>移除</Button>
    </div>)}
    <div className="bt-scout-row">
      <Button size="xs" variant="outline" disabled={steps.length >= 12} onClick={() => setSteps([...steps, stepFor('capture')])}>添加步骤</Button>
      <small>{error || '仅本机同源 · 最多 12 步、8 张'}</small>
      <Button size="sm" disabled={busy || !address.trim() || !!error} onClick={() => submit(address.trim(), steps)}>开始连拍</Button>
    </div>
  </div>
}

function Evidence({ project, item, compact }: { project: string; item: ProjectEnvironmentItem; compact: boolean }) {
  const [facts, setFacts] = useState<EnvironmentFacts>()
  const [failure, setFailure] = useState('')
  const [selected, setSelected] = useState('')
  const { http } = studioHttpApi()
  const indexed = item.capabilities?.factIndex === true
  useEffect(() => {
    if (!indexed) return
    const controller = new AbortController()
    void readEnvironmentFacts(http, project, item.id, controller.signal).then(data => {
      if (!controller.signal.aborted) setFacts(data)
    }, cause => {
      if (!controller.signal.aborted) setFailure(errorMessage(cause, '索引暂不可用'))
    })
    return () => controller.abort()
  }, [http, project, item.id, indexed])
  const index = facts?.index
  const captures = item.liveCaptures ?? []
  const shot = captures.find(c => c.id === selected) ?? captures.at(-1)
  const state = facts?.interactions?.states.find(s => s.id === shot?.id)
  const from = captures.find(c => c.id === state?.from)
  return <>
    {failure && <p role="alert">{failure}</p>}
    {index && <details className="bt-scout-index" open={!compact}>
      <summary>事实索引 · {index.sources.length} 个来源 · {index.assets.length} 项资产</summary>
      <div>
        {index.topology.map((node, i) => <p key={i}><b>{{ route: '路由', component: '组件', import: '引用' }[node.kind]}</b>
          <span>{node.name}</span><code>{node.relativePath} #L{node.line}</code></p>)}
        {index.assets.map(asset => <p key={asset.staticPath}><b>资产</b><span>{asset.source || asset.name}</span><code>{asset.staticPath}</code></p>)}
        {!index.topology.length && !index.assets.length && <small>当前来源中未识别到路由、组件或品牌资产。</small>}
        <details><summary>原始来源</summary>{index.sources.map(src => <div key={src.relativePath}>{src.relativePath}
          {src.unavailable ? ' · 不可读' : src.truncated ? ' · 节选' : ''}</div>)}</details>
      </div>
    </details>}
    {shot && <>
      <div className="bt-scout-strip" aria-label="实拍序列">
        {captures.map((cap, i) => <Button size="sm" variant="ghost" key={cap.id} aria-pressed={cap.id === shot.id} onClick={() => setSelected(cap.id)}>
          <img alt={cap.label} src={environmentImageUrl(http, project, item.id, cap.id)} />
          <span>{i + 1} · {cap.label}</span>
        </Button>)}
      </div>
      <small>{shot.theme} · {shot.width} × {shot.height} · {shot.nodeCount} 个节点</small>
      {state && <details className="bt-scout-index" open={!compact}>
        <summary>交互因果表 · {state.label}</summary>
        <div>
          <div>{[from?.label, ...state.actions.map(a => [actions.find(s => s.value === a.action)?.label, a.name || a.theme || (a.ms != null ? a.ms + ' ms' : '')].join(' ')), state.label].filter(Boolean).join(' → ')}</div>
          {state.controls.map(({ name, role, rect }, i) => <p key={i}><b>{role}</b><span>{name}</span>
            <code>x {rect.x} · y {rect.y} · {rect.w} × {rect.h}</code></p>)}
          <small>{state.url} · {shot.domPath}</small>
        </div>
      </details>}
    </>}
  </>
}

export function ScoutPanel({ project, item, crew, compact = false, expanded, toggle }: {
  project: string; item: ProjectEnvironmentItem; crew: Crew; compact?: boolean; expanded?: boolean; toggle?: () => void
}) {
  const [open, setOpen] = useState(false)
  const { history, busy, error, send } = useScoutOrder(crew, item.id)
  const show = expanded ?? open
  const latest = history[0]
  return <section className="bt-scout-panel" aria-label={'勘景 · ' + item.name}>
    <div className="bt-scout-row">
      <Button size="sm" variant="outline" disabled={busy} onClick={() => void send('整理当前环境的事实索引', { mode: 'index' })}>
        {item.capabilities?.factIndex ? '刷新并挂载事实索引' : '由析境整理事实索引'}
      </Button>
      <Button size="sm" variant="outline" aria-expanded={show} onClick={toggle ?? (() => setOpen(!open))}>声明式多状态抓拍</Button>
    </div>
    {show && <PlanEditor url={item.liveUrl || ''} busy={busy}
      submit={(url, steps) => void send('按声明步骤抓拍界面', { mode: 'capture', url, steps })} />}
    {error && <p role="alert">{error}</p>}
    {compact && latest && <CrewCard task={latest} crew={crew} />}
    <Evidence key={item.syncedAt + (latest?.taskId ?? '') + latest?.state} project={project} item={item} compact={compact} />
  </section>
}
