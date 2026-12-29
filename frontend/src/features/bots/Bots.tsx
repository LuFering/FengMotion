import { useEffect, useMemo, useRef, useState } from 'react'
import { MenuSelect } from '@/shared/components/MenuSelect'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { statusOf } from '@/shared/lib/status'
import { toast } from '@/shared/lib/toast'
import { Button } from '@/shared/ui/button'

import { SegmentedControl } from '@/shared/ui/segmented-control'
import { Switch } from '@/shared/ui/switch'
import { Textarea } from '@/shared/ui/textarea'
import { ModelCapsule } from '@/features/harness/components/ModelCapsule'
import { ActionComposer } from './components/ActionComposer'
import { StudioGlyph } from './components/StudioGlyph'
import { Journal } from './components/Journal'
import { canDelegate, domains, DOMAINS, policies, policyOptions as options, type Domain, type Policy } from './agents/catalog'
import { useAgents } from './agents/context'
import { ProjectDesk } from './components/ProjectDesk'
import { useBotEngine } from './components/useBotEngine'
import { BOT_TEMPLATES } from './model/templates'
import { availableMembers, newPreviews } from './model/members'
import { createBot, updateBot, useBotStore } from './model/botStore'
import { resolveBotLaunch } from './model/workbench'
import { resumeBotRuns } from './services/botRunner'
import { identity } from './model/team'
import type { Bot, BotsPageProps } from './model/types'
import './styles/space.css'

const stateOf = (policy: Policy) => statusOf(policy === 'allow' ? 'done' : policy === 'ask' ? 'waiting' : 'idle').s

function SpecialistEditor({ domain, projectId }: { domain: Domain; projectId?: string }) {
  const { registry, specialists, scope } = useAgents()
  const current = specialists[domain]
  const { policy, harness, projects, greenProjects } = current
  const { name, job } = DOMAINS[domain]
  const [instruction, edit] = useState(current.instruction)
  const project = scope.projects.find(p => p.id === projectId)
  const assigned = !!project && projects.includes(project.id)
  const canRun = canDelegate(domain)
  return <div className="agent-config">
    <div>
      <label htmlFor={'agent-note-' + domain}>{canRun ? '职责与做法' : '检查备注'}</label>
      <Textarea id={'agent-note-' + domain} rows={3} maxLength={2000} value={instruction} placeholder={job} onChange={e => edit(e.target.value)} />
      <div className="agent-note-foot">
        <small>{canRun ? domain === 'studio' ? '用于脚本、润色等文本任务' : '用于勘景问答和按描述补采' : '在专员检查时展示，不改写检查规则'}</small>
        {current.instruction !== instruction && <Button size="xs" onClick={() => registry.configure(domain, { instruction: instruction.trim() })}>保存</Button>}
      </div>
    </div>
    <div>
      <div className="agent-setting">操作权限<SegmentedControl ariaLabel={name + '权限'} options={options} value={policy}
        onChange={value => registry.configure(domain, { policy: value })} /></div>
      {canRun && <div className="agent-setting">允许已指派项目的 Harness 调用
        <Switch aria-label={'允许 Harness 调用' + name} checked={harness} disabled={policy === 'deny' && !harness}
          onCheckedChange={next => registry.configure(domain, { harness: next })} /></div>}
      {project && <div className="agent-setting">
        <span>{project.name}</span>
        {greenProjects.includes(project.id) && <Button size="xs" variant="ghost" onClick={() =>
          registry.configure(domain, { greenProjects: greenProjects.filter(id => id !== project.id) })}>收回项目绿灯</Button>}
        <Button variant="outline" size="xs" onClick={() => registry.configure(domain, {
          projects: assigned ? projects.filter(id => id !== project.id) : [...projects, project.id],
        })}>{assigned ? '取消指派' : '指派到此项目'}</Button>
      </div>}
    </div>
  </div>
}

function Engine({ member, save, settings }: { member: Bot; save: () => void; settings: () => void }) {
  const { probe, view } = useBotEngine(member)
  const change = (engine: Bot['engine']) => { save(); updateBot(member.id, { engine }) }
  return <ModelCapsule disabled={false} probe={probe} resolved={view.resolved} onSelect={change} onOpenSettings={settings}
    bot={{ followsGlobal: view.followsGlobal, onFollowGlobal: () => change(null) }} />
}

export function Bots(props: BotsPageProps & { currentProjectId?: string }) {
  const { projects, launch, onProjectChange } = props
  const { bots, runs, saveError } = useBotStore()
  const { specialists, focusDomain, consumeDomain, registry } = useAgents()
  const [previews] = useState(newPreviews)
  const members = useMemo(() => availableMembers(bots, previews), [bots, previews])
  const [selection, select] = useState<string>()
  const [memberId, setMember] = useState<string>()
  const [expanded, expand] = useState<Domain>()
  const [editing, tune] = useState(false)
  const [target, setTarget] = useState(launch)
  const [previous, remember] = useState<BotsPageProps['launch']>()
  const region = useRef<HTMLDivElement>(null)
  const project = projects.find(p => p.id === (selection ?? launch?.projectId ?? props.currentProjectId))
    ?? (!selection && !launch ? projects[0] : undefined)
  const member = memberId === undefined ? members.find(m => m.templateId !== 'environment') : members.find(m => m.id === memberId)
  const chosen = expanded && DOMAINS[expanded]
  const spec = expanded && specialists[expanded]
  const projectGreen = project && spec && spec.policy !== 'deny' && spec.greenProjects.includes(project.id)
  const assigned = projects.filter(p => spec?.projects.includes(p.id)).map(p => p.name)
  const visit = async (domain: Domain) => {
    try { await registry.dispatch({ kind: 'visit', domain }) }
    catch (e) { toast(e instanceof Error ? e.message : '无法打开专员。') }
  }
  useEffect(() => { onProjectChange?.(project?.id ?? null) }, [onProjectChange, project?.id])
  useEffect(() => { resumeBotRuns(runs) }, [runs])
  useEffect(() => {
    if (focusDomain === 'environment') consumeDomain()
  }, [focusDomain, consumeDomain])
  if (launch && launch !== previous && projects.some(p => p.id === launch.projectId)) {
    remember(launch)
    const entry = resolveBotLaunch(launch, members, runs)
    select(launch.projectId)
    setTarget(launch)
    const chosen = members.find(m => m.id === entry?.botId)
    tune(launch.view === 'crew' && !!launch.configure)
    const specific = launch.view !== 'members' && launch.view !== 'presets'
    setMember(chosen?.templateId === 'environment' ? undefined : entry?.botId ?? (specific ? '' : undefined))
    expand(chosen?.templateId === 'environment' || launch.view === 'crew' && launch.registryId === 'environment' ? 'environment' : 'studio')
  }
  useEffect(() => {
    if (expanded) region.current?.scrollIntoView({ block: 'nearest' })
  }, [expanded, target])
  const save = () => {
    if (!member) throw new Error('这位专员已不可用。')
    const template = BOT_TEMPLATES.find(t => t.id === member.templateId)
    if (template && !bots.some(b => b.id === member.id)) createBot(template, member.id)
  }
  return <div className="agent-space" aria-label="Bot 空间">
    <div className="agent-page">
      <ActionComposer project={project} picker={!!projects.length &&
        <MenuSelect label="" quiet ariaLabel="协作项目" icon={<UiIcon icon={SemIcons.creation} size="sm" />}
          value={project?.id ?? ''} options={projects.map(p => ({ value: p.id, label: p.name }))}
          placeholder="选择项目" onChange={id => { select(id); setTarget(undefined); tune(false) }} />} />
      {props.projectError && <p role="alert">暂时无法读取项目。<Button size="xs" variant="ghost" onClick={props.onRetryProjects}>重试</Button></p>}
      {saveError && <p role="alert">{saveError}</p>}
      <div className="agent-section">
        <h2>找专员协作</h2>
        {project && <Button size="xs" variant="ghost" onClick={() => void visit('studio')}>
          打开项目工作台<UiIcon icon={SemIcons.forward} size="xs" /></Button>}
      </div>
      <div className="agent-team">
        {domains.map(domain => {
          const { name, home } = DOMAINS[domain]
          const s = specialists[domain]
          const selected = expanded === domain
          const linked = project && s.projects.includes(project.id)
          return <Button variant="ghost" key={domain} className="agent-specialist" data-domain={domain}
            aria-expanded={selected} aria-label={name + ' · ' + home} onClick={() => {
              expand(selected ? undefined : domain); setTarget(undefined); tune(false)
            }}>
            <StudioGlyph domain={domain} />
            <strong>{name}</strong><small>{home}</small>
            {s.policy === 'deny' || linked ? <span className="agent-linked"><i className="fm-dot"
              data-s={statusOf(s.policy === 'deny' ? 'idle' : 'done').s} />{s.policy === 'deny' ? '禁用' : '已指派'}</span> : null}
          </Button>
        })}
      </div>
      {expanded && chosen && spec && <section ref={region} key={expanded} className="agent-focus">
        <header>
          <strong>{chosen.name}</strong>
          <span>{chosen.job}</span>
          <Button size="xs" variant="ghost" onClick={() => tune(!editing)} aria-expanded={editing}>
            <UiIcon icon={SemIcons.sliders} size="xs" />职责与权限</Button>
          {expanded !== 'environment' && (!canDelegate(expanded) || project) && <Button size="sm" onClick={() => void visit(expanded)}>
            前往{chosen.home}<UiIcon icon={SemIcons.external} size="xs" /></Button>}
        </header>
        <div className="agent-assigned">
          <span><i className="fm-dot" data-s={stateOf(projectGreen ? 'allow' : spec.policy)} />
            {projectGreen ? '项目绿灯' : policies[spec.policy]}</span>
          {assigned.length ? '已指派到 ' + assigned.join('、') : '未指派'}
          {canDelegate(expanded) && <span>Harness {spec.harness && spec.policy !== 'deny' ? '仅可在已指派项目调用' : '未授权'}</span>}
          {project && !editing && <Button size="xs" variant="ghost"
            onClick={() => registry.configure(expanded, { projects: spec.projects.includes(project.id)
              ? spec.projects.filter(id => id !== project.id) : [...spec.projects, project.id] })}>
            {spec.projects.includes(project.id) ? '取消指派' : '指派给当前项目'}</Button>}
        </div>
        {editing && <SpecialistEditor domain={expanded} projectId={project?.id} />}
        {canDelegate(expanded) && !project && <p>先选择创作项目，再向专员委托任务。</p>}
        {canDelegate(expanded) && !member && <p role="alert">该成员已不可用，请重新选择。</p>}
        {project && member && canDelegate(expanded) && <ProjectDesk key={project.id + expanded} domain={expanded} projectId={project.id}
          props={props} members={members} target={target} member={member} save={save}
          picker={<MenuSelect label="" ariaLabel="项目任务专员" value={member.id} options={members.filter(m => m.templateId !== 'environment')
            .map(m => ({ value: m.id, label: identity(m).title }))} onChange={id => { setMember(id); setTarget(undefined) }} />}
          engine={<Engine member={member} save={save} settings={props.onOpenSettings} />} />}
      </section>}
      <Journal />
    </div>
  </div>
}
