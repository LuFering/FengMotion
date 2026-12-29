import { CrewDisclosure } from './CrewDisclosure'
import { useAgents } from '../agents/context'
import { Textarea } from '@/shared/ui/textarea'
import { useEffect, useState } from 'react'
import { studioHttpApi } from '@/api'
import { environmentImageUrl, readEnvironmentFacts, type CaptureStep, type EnvironmentFacts, type EnvironmentLiveCapture,
  type ProjectEnvironmentItem } from '@/api/projectEnvironments'
import { MenuSelect } from '@/shared/components/MenuSelect'
import { SegmentedControl } from '@/shared/ui/segmented-control'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { errorMessage } from '@/shared/lib/errorMessage'
import { toast } from '@/shared/lib/toast'
import { actions, captureEvidence, pickedControl, planError, stepFor, themes, visibleControls } from '../model/scout'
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

type Quote = (reference: string) => void

const controlRoles: Record<string, string> = {
  button: '按钮', a: '链接', link: '链接', input: '输入框', textarea: '文本框', select: '选择框',
  tab: '页签', switch: '开关', menuitem: '菜单项', h1: '标题', h2: '标题', h3: '标题',
}

function CapturePreview({ source, shot, state, onQuote }: {
  source: string; shot: EnvironmentLiveCapture; state: ReturnType<typeof captureEvidence>['state']; onQuote?: Quote
}) {
  const [image, setImage] = useState<'pending' | 'ready' | 'mismatch' | 'missing'>('pending')
  const [marked, mark] = useState(-1)
  const controls = image === 'ready' ? visibleControls(shot, state?.controls ?? []) : []
  const selected = controls[marked]
  const theme = themes.find(t => t.value === shot.theme)?.label || shot.theme
  const quote = ['实拍「' + shot.label + '」', shot.id, selected && (controlRoles[selected.role] || '元素') + '「' + selected.name + '」',
    selected && 'x ' + selected.rect.x + ' · y ' + selected.rect.y].filter(Boolean).join(' · ')
  return <>
    <div className="bt-scout-monitor">
      {image === 'missing' ? <small role="alert">这张实拍暂时无法读取，请检查授权环境。</small>
        : <Button type="button" className="bt-scout-picture" variant="ghost" disabled={!controls.length}
          aria-label="在实拍中定位元素" style={{ maxWidth: shot.height > 0 ? 280 * shot.width / shot.height : undefined }}
          onClick={event => {
            if (!event.detail) return mark((marked + 1) % controls.length)
            const box = event.currentTarget.getBoundingClientRect()
            mark(pickedControl(controls, (event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height))
          }}>
          <img src={source} alt={shot.label} onError={() => setImage('missing')}
            onLoad={({ currentTarget: img }) => setImage(img.naturalWidth === shot.width && img.naturalHeight === shot.height ? 'ready' : 'mismatch')} />
          {selected && <i className="bt-scout-marker" aria-hidden="true" style={{
            left: selected.left * 100 + '%', top: selected.top * 100 + '%',
            width: (selected.right - selected.left) * 100 + '%', height: (selected.bottom - selected.top) * 100 + '%',
          }} />}
        </Button>}
    </div>
    <div className="bt-scout-row bt-scout-locate">
      {controls.length > 0 && <MenuSelect quiet icon={<UiIcon icon={SemIcons.target} size="sm" />} label="" ariaLabel="实拍元素定位"
        value={String(marked)} onChange={value => mark(Number(value))}
        options={[{ value: '-1', label: '点选画面元素 · ' + controls.length },
          ...controls.map(({ name, role }, i) => ({ value: String(i), label: name + ' · ' + (controlRoles[role] || role) }))]} />}
      <small aria-live="polite">{image === 'mismatch' ? '尺寸与记录不符，已停用定位' : selected
        ? `x ${selected.rect.x} · y ${selected.rect.y} · ${selected.rect.w} × ${selected.rect.h}`
        : [theme, shot.width + ' × ' + shot.height, shot.nodeCount + ' 个节点'].filter(Boolean).join(' · ')}</small>
      {onQuote && image === 'ready' && <Button variant="outline" size="xs" onClick={() => onQuote(quote)}>
        <UiIcon icon={SemIcons.frameRef} size="xs" />{selected ? '引用元素' : '引用画面'}
      </Button>}
    </div>
    {state && <small className="bt-scout-origin">来源 · {[state.url, shot.domPath].filter(Boolean).join(' · ')}</small>}
  </>
}

function Evidence({ project, item, compact, onQuote }: {
  project: string; item: ProjectEnvironmentItem; compact: boolean; onQuote?: Quote
}) {
  const [facts, setFacts] = useState<EnvironmentFacts>()
  const [failure, setFailure] = useState('')
  const [selected, setSelected] = useState('')
  const [before, setBefore] = useState(false)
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
  const index = facts?.index?.envId === item.id && facts.index.authority === 'fact' ? facts.index : undefined
  const captures = item.liveCaptures ?? []
  const { shot, state, from, prior, steps } = captureEvidence(item.id, captures, selected, facts)
  const current = before && from ? from : shot
  return <>
    {failure && <p role="alert">{failure}</p>}
    {shot && current && <section className="bt-scout-evidence" aria-label="实拍证据">
      <div className="bt-scout-row">
        <UiIcon icon={SemIcons.camera} size="sm" />
        <strong>{current.label}</strong>
        {from && <SegmentedControl ariaLabel="对照实拍" value={before ? 'before' : 'after'}
          options={[{ value: 'before', label: '上一步' }, { value: 'after', label: '当前' }]}
          onChange={value => setBefore(value === 'before')} />}
      </div>
      {(from || steps.length > 0) && <small className="bt-scout-path">
        {[from?.label, ...steps, shot.label].filter(Boolean).join(' → ')}
      </small>}
      <div className="bt-scout-viewer">
        {captures.length > 1 && <div className="bt-scout-strip" aria-label="实拍序列">
          {captures.map((cap, i) => <Button size="sm" variant="ghost" key={cap.id} aria-pressed={cap.id === current.id}
            onClick={() => { setSelected(cap.id); setBefore(false) }}>
            <img alt="" src={environmentImageUrl(http, project, item.id, cap.id)} />
            <span>{i + 1} · {cap.label}</span>
          </Button>)}
        </div>}
        <div className="bt-scout-focus">
          <CapturePreview key={current.id} shot={current} state={current === shot ? state : prior}
            onQuote={onQuote} source={environmentImageUrl(http, project, item.id, current.id)} />
        </div>
      </div>
    </section>}
    {index && <CrewDisclosure className="bt-scout-index" initial={!compact && !shot}
      label={`事实索引 · ${index.sources.length} 个来源 · ${index.assets.length} 项资产`}>
      <div>
        {index.topology.map((node, i) => <p key={i}><b>{{ route: '路由', component: '组件', import: '引用' }[node.kind]}</b>
          <span>{node.name}</span><code>{node.relativePath} #L{node.line}</code></p>)}
        {index.assets.map(asset => <p key={asset.staticPath}><b>资产</b><span>{asset.source || asset.name}</span><code>{asset.staticPath}</code></p>)}
        {!index.topology.length && !index.assets.length && <small>当前来源中未识别到路由、组件或品牌资产。</small>}
        <CrewDisclosure label="原始来源">{index.sources.map(src => <div key={src.relativePath}>{src.relativePath}
          {src.unavailable ? ' · 不可读' : src.truncated ? ' · 节选' : ''}</div>)}</CrewDisclosure>
      </div>
    </CrewDisclosure>}
  </>
}

export function ScoutPanel({ project, item, crew, compact = false, expanded, toggle, draft }: {
  project: string; item: ProjectEnvironmentItem; crew: Crew; compact?: boolean; expanded?: boolean; toggle?: () => void
  draft?: { text: string; change: (text: string) => void }
}) {
  const [open, setOpen] = useState(false)
  const [question, setQuestion] = useState('')
  const { specialists } = useAgents()
  const { history, busy, error, send } = useScoutOrder(crew, item.id, item.name)
  const denied = specialists.environment.policy === 'deny'
  const blocked = denied || !!crew.error || busy || !crew.roster?.environment
  const show = expanded ?? open
  const latest = history[0]
  const quote: Quote = reference => {
    const text = draft?.text ?? question
    const line = '参考「' + item.name + '」的' + reference
    if (text.split('\n').includes(line)) return toast('这条实拍依据已在草稿中')
    const next = text ? text + '\n' + line : line
    if (next.length > 8000) return toast('草稿空间不足，请缩短提问后再引用')
    if (draft) draft.change(next)
    else setQuestion(next)
    toast('已放入析境提问草稿')
  }
  return <section className="bt-scout-panel" aria-label={'勘景 · ' + item.name}>
    {compact && !denied && <div className="bt-scout-ask">
      <Textarea aria-label={'向环境勘景专员提问 · ' + item.name} rows={1} disabled={blocked} value={question} maxLength={8000}
        placeholder="核对授权环境，例如首页用了哪些品牌素材？" onChange={event => setQuestion(event.target.value)} />
      <Button size="sm" disabled={blocked || !question.trim()}
        onClick={() => void send(question.trim(), { mode: 'advisory' }, () => setQuestion(''))}>提问</Button>
    </div>}
    {denied ? <small>已禁用勘景，可查看此前的核验记录。</small>
      : !crew.roster?.environment ? <small>{crew.roster ? '当前服务未提供环境勘景。' : '正在读取勘景权限…'}</small>
      : <div className="bt-scout-row">
        <Button size="sm" variant="outline" disabled={blocked} onClick={() => void send('整理当前环境的事实索引', { mode: 'index' })}>
          {item.capabilities?.factIndex ? '刷新事实索引' : '整理事实索引'}
        </Button>
        <Button size="sm" variant="ghost" aria-expanded={show} onClick={toggle ?? (() => setOpen(!open))}>多状态抓拍</Button>
      </div>}
    {show && !denied && crew.roster?.environment && <PlanEditor url={item.liveUrl || ''} busy={blocked}
      submit={(url, steps) => void send('按声明步骤抓拍界面', { mode: 'capture', url, steps })} />}
    {error && <p role="alert">{error}</p>}
    {compact && latest && <CrewCard task={latest} crew={crew} />}
    <Evidence key={[project, item.id, item.syncedAt, item.capabilities?.factIndex, latest?.taskId, latest?.state].join('/')}
      project={project} item={item} compact={compact} onQuote={!blocked && (compact || draft) ? quote : undefined} />
  </section>
}
