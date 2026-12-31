import { createPortal } from 'react-dom'
import { useContext, useEffect, useMemo, useState } from 'react'
import { MenuSelect } from '@/shared/components/MenuSelect'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { statusOf } from '@/shared/lib/status'
import { toast } from '@/shared/lib/toast'
import { Button } from '@/shared/ui/button'
import { ActionComposer } from './components/ActionComposer'
import { HintTooltip } from '@/shared/ui/tooltip'
import { MemberFace } from './components/BotParts'
import { BotContacts } from './components/BotContacts'
import { StudioGlyph } from './components/StudioGlyph'
import { Journal } from './components/Journal'
import { canDelegate, DOMAINS, policies, type Domain, type Policy } from './agents/catalog'
import { labels } from './agents/sessionEffects'
import { BotTitleSlot, useAgents } from './agents/context'
import { ProjectDesk } from './components/ProjectDesk'
import { registryId } from './services/memberProfiles'
import { BOT_TEMPLATES } from './model/templates'
import { availableMembers } from './model/members'
import { createBot, getBotStoreSnapshot, useBotStore } from './model/botStore'
import { resolveBotLaunch } from './model/workbench'
import { resumeBotRuns } from './services/botRunner'
import { identity } from './model/team'
import type { BotsPageProps } from './model/types'
import './styles/space.css'

const stateOf = (policy: Policy) => statusOf(policy === 'allow' ? 'done' : policy === 'ask' ? 'waiting' : 'idle').s

export function Bots(props: BotsPageProps & { currentProjectId?: string; initialPartner?: string; globalTarget?: { projectId?: string | null; requestId: string } }) {
  const { projects, launch, onProjectChange } = props
  const { bots, runs, saveError } = useBotStore()
  const { specialists, sessions, focusDomain, consumeDomain, registry, previews, openBotSettings } = useAgents()
  const members = useMemo(() => availableMembers(bots, previews), [bots, previews])
  const [selection, select] = useState<string | null | undefined>(props.globalTarget ? props.globalTarget.projectId ?? null : undefined)
  const [globalTarget, setGlobalTarget] = useState(props.globalTarget)
  const titleSlot = useContext(BotTitleSlot)
  const [memberId, setMember] = useState(props.initialPartner)
  const [expanded, expand] = useState<Domain | undefined>(() => !props.initialPartner ? undefined
    : members.find(m => m.id === props.initialPartner)?.templateId === 'environment' ? 'environment' : 'studio')
  const [target, setTarget] = useState(launch)
  const [previous, remember] = useState<BotsPageProps['launch']>()
  const [history, showHistory] = useState(false)
  const project = projects.find(p => p.id === (selection === undefined ? launch?.projectId ?? props.currentProjectId : selection))
  const member = expanded === 'environment' ? members.find(m => registryId(m, members) === 'environment')
    : memberId === undefined ? members.find(m => m.templateId !== 'environment') : members.find(m => m.id === memberId)
  const partner = expanded && canDelegate(expanded) ? member : undefined
  const chosen = expanded && DOMAINS[expanded]
  const spec = expanded && specialists[expanded]
  const linked = !!project && !!spec?.projects.includes(project.id)
  const projectGreen = linked && spec?.policy !== 'deny' && spec?.greenProjects.includes(project.id)
  const effectivePolicy = projectGreen ? 'allow' : spec?.policy === 'allow' && expanded && canDelegate(expanded) && !linked
    ? 'ask' : spec?.policy
  const choose = (domain?: Domain, botId?: string) => {
    expand(domain)
    if (domain === 'studio') setMember(botId)
    setTarget(undefined)
    showHistory(false)
  }
  const visit = async (domain: Domain) => {
    try {
      await registry.shortcut(domain === 'studio' && project ? { kind: 'open', projectId: project.id } : { kind: 'visit', domain })
    }
    catch (e) { toast(e instanceof Error ? e.message : '无法打开专员。') }
  }
  useEffect(() => { onProjectChange?.(project?.id ?? null) }, [onProjectChange, project?.id])
  useEffect(() => { resumeBotRuns(runs) }, [runs])
  useEffect(() => {
    if (focusDomain === 'environment') consumeDomain()
  }, [focusDomain, consumeDomain])
  if (props.globalTarget !== globalTarget) {
    setGlobalTarget(props.globalTarget)
    if (props.globalTarget) {
      select(props.globalTarget.projectId ?? null)
      choose()
    }
  }
  if (launch && launch !== previous && projects.some(p => p.id === launch.projectId)) {
    remember(launch)
    showHistory(false)
    const entry = resolveBotLaunch(launch, members, runs)
    select(launch.projectId)
    setTarget(launch)
    const chosen = members.find(m => m.id === entry?.botId)
    const specific = launch.view !== 'members' && launch.view !== 'presets'
    setMember(chosen?.templateId === 'environment' ? undefined : entry?.botId ?? (specific ? '' : undefined))
    expand(chosen?.templateId === 'environment' || launch.view === 'crew' && launch.registryId === 'environment' ? 'environment' : 'studio')
  }
  const resolveSender = () => {
    // 审批期间可能从设置修改了模型，发送时按原成员 id 重新读取。
    const stored = getBotStoreSnapshot().bots
    const current = availableMembers(stored, previews).find(item => item.id === member?.id)
    if (!current) throw new Error('这位专员已不可用。')
    if (stored.some(item => item.id === current.id)) return current
    const template = BOT_TEMPLATES.find(t => t.id === current.templateId)
    if (!template) throw new Error('缺少成员模板，请重新选择。')
    return createBot(template, current.id)
  }
  const noProject = !project && !props.projectsLoading
  const policy = chosen && effectivePolicy && <span className="agent-policy">
    <i className="fm-dot" data-s={stateOf(effectivePolicy)} />{chosen.name} · {projectGreen ? '项目绿灯' : policies[effectivePolicy]}
  </span>
  const assignment = expanded && chosen && spec && effectivePolicy &&
    <div className="agent-assigned">
      {!(expanded === 'studio' && project && member) && policy}
      {linked && canDelegate(expanded) && <span>{spec.harness && spec.policy !== 'deny' ? '导演可调用' : '导演不可调用'}</span>}
      <span className="agent-spacer" />
      {project && projectGreen && <Button size="xs" variant="ghost" onClick={() =>
        registry.configure(expanded, { greenProjects: spec.greenProjects.filter(id => id !== project.id) })}>收回项目绿灯</Button>}
      {project && <Button size="xs" variant="ghost" onClick={() =>
        registry.configure(expanded, { projects: linked
          ? spec.projects.filter(id => id !== project.id) : [...spec.projects, project.id] })}>
        <UiIcon icon={linked ? SemIcons.check : SemIcons.plus} size="xs" />
        {linked ? '取消指派' : '指派给当前项目'}</Button>}
    </div>
  const openSettings = () => openBotSettings({
    domain: expanded ?? 'global', memberId: expanded === 'studio' && member ? registryId(member, members) : undefined,
  })
  return <div className="agent-space" aria-label="Bot 空间">
    <header className="agent-bar">
      {(expanded || history) && <HintTooltip label={history ? '回到对话' : '回到全局 Bot'} side="bottom">
        <Button variant="ghost" size="icon-sm" aria-label={history ? '回到对话' : '回到全局 Bot'}
          onClick={() => history ? showHistory(false) : choose()}><UiIcon icon={SemIcons.back} size="md" /></Button>
      </HintTooltip>}
      {titleSlot && createPortal(<BotContacts selected={partner?.id} global={!expanded} projectId={project?.id}
        choose={bot => choose(!bot ? undefined : bot.templateId === 'environment' ? 'environment' : 'studio', bot?.id)} />, titleSlot)}
      <div className="agent-contact-title">
        {partner ? <MemberFace bot={partner} size={24} /> : expanded && <StudioGlyph domain={expanded} />}
        <strong>{partner ? identity(partner).name : chosen?.name ?? '全局 Bot'}</strong>
      </div>
      {projects.length > 0 && <>
        <span className="agent-divider" />
        <MenuSelect label="" quiet ariaLabel="协作项目" icon={<UiIcon icon={SemIcons.creation} size="sm" />}
          value={project?.id ?? '@app'} options={[{ value: '@app', label: '全应用' }, ...projects.map(p => ({ value: p.id, label: p.name }))]}
          placeholder="选择项目" onChange={id => { select(id === '@app' ? null : id); setTarget(undefined); showHistory(false) }} />
      </>}
      <span className="agent-spacer" />
      {project && <HintTooltip label="打开项目工作台" side="bottom">
        <Button variant="ghost" aria-label="打开项目工作台" size="sm" onClick={() => void visit('studio')}>
          <span>工作台</span><UiIcon icon={SemIcons.external} size="sm" />
        </Button>
      </HintTooltip>}
      <HintTooltip label={history ? '回到对话' : '协作记录'} side="bottom">
        <Button variant="ghost" size="icon-sm" aria-label="协作记录" aria-pressed={history} onClick={() => showHistory(!history)}>
          <UiIcon icon={SemIcons.history} size="md" />
        </Button>
      </HintTooltip>
      <HintTooltip label={expanded ? '专员设置' : 'Bot 设置'} side="bottom">
        <Button variant="ghost" size="icon-sm" aria-label={expanded ? '专员设置' : 'Bot 设置'} onClick={openSettings}>
          <UiIcon icon={SemIcons.settings} size="md" /></Button>
      </HintTooltip>
    </header>
    <div className="agent-page">
      {!history && (!expanded || expanded === 'environment') && sessions.roster.some(g => !expanded || g.actor === expanded) &&
        <div className="agent-assigned" aria-label="工具绿灯">{sessions.roster.filter(g => !expanded || g.actor === expanded).map(g =>
          <Button key={g.actor + ':' + g.tool} size="xs" variant="ghost" onClick={() => void sessions.revoke(g)}>收回绿灯 · {labels[g.tool] ?? g.tool}</Button>)}</div>}
      {props.projectError && <p role="alert">暂时无法读取项目。<Button size="xs" variant="ghost" onClick={props.onRetryProjects}>重试</Button></p>}
      {saveError && <p role="alert">{saveError}</p>}
      {history ? <Journal /> : !expanded ? <ActionComposer key={project?.id ?? ''} project={project} members={members} select={choose} target={project?.id === (globalTarget?.projectId ?? undefined) ? globalTarget?.requestId : undefined} /> :
        chosen && spec && <>
          {(!canDelegate(expanded) || !project || !member) && assignment}
          {!canDelegate(expanded) ? <div className="agent-hello agent-tool" data-domain={expanded}>
            <StudioGlyph domain={expanded} />
            <h2>{chosen.name}</h2>
            <p>{chosen.job}。{spec.policy === 'deny' ? '这位专员已禁用。' : '请在' + chosen.home + '中选择要检查的内容。'}</p>
            <Button size="sm" onClick={() => void visit(expanded)}>前往{chosen.home}<UiIcon icon={SemIcons.forward} size="sm" /></Button>
          </div> : !project ? <div className="agent-hello">
            <h2>{chosen.name}</h2>
            <p>{noProject ? '先选择创作项目，再向专员委托任务。' : '正在读取项目…'}</p>
            {noProject && !projects.length && <Button size="sm" onClick={() => choose()}>回到全局 Bot 新建项目</Button>}
          </div> : !member ? <p role="alert">该成员已不可用，请重新选择。</p>
            : <ProjectDesk key={project.id + expanded} domain={expanded} projectId={project.id}
              props={props} assignment={assignment} policy={policy} members={members} target={target} member={member} resolveSender={resolveSender}
              picker={<MenuSelect label="" ariaLabel="项目任务专员" quiet value={member.id}
                options={members.filter(m => m.templateId !== 'environment')
                  .map(m => ({ value: m.id, label: identity(m).title }))} onChange={id => choose('studio', id)} />} />}
        </>}
    </div>
  </div>
}
