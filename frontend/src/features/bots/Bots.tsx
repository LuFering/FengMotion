import { EnvironmentDesk } from './components/EnvironmentDesk'
import { ArchitectDesk, CrewPresets, Connections } from './components/StudioTools'
import { ModelCapsule } from '@/features/harness/components/ModelCapsule'
import { CrewCard, CopyOutput } from './components/CrewCards'
import { useCrewTracks, type CrewTrack } from './services/crewTracks'
import { SegmentedControl } from '@/shared/ui/segmented-control'
import { trackRoleOf } from './model/projectTasks'
import { CrewContext } from './components/crewContext'
import { TrackCrew } from './components/TrackCrew'
import { useCallback, useContext, useEffect, useEffectEvent, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/popover'
import { BotWorkspace } from './components/BotWorkspace'
import { PairContext, type PairLocation } from './components/pairContext'
import { pairedResults, partnerFor, prepareShot } from './model/pair'
import { beginBotSend, setDrafts, taskKey, useBotDrafts } from './model/botDrafts'
import { availableMembers, initialDraft, newPreviews, appendExcerpt } from './model/members'
import { resolveBotLaunch } from './model/workbench'
import { MemberFace } from './components/BotParts'
import { FollowupAssignment } from './components/Assignment'
import { registryId } from './services/memberProfiles'
import { useProjectTasks } from './components/useProjectTasks'
import { featuredTask, latestTask, projectTaskActive, projectTaskAbility, tasksByMember, type ProjectBotTask } from './model/projectTasks'
import { ProjectTaskDetails } from './components/ProjectTask'
import { creationPhaseLabel, creationRunLabel } from '@/features/chat/model/creationTurn'
import { handoffDraft, handoffRun, identity, nextMember, primaryField, type ComposerDraft } from './model/team'
import { BotBrief } from './components/BotBrief'
import { BotManuscript } from './components/BotManuscript'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/shared/ui/dialog'
import { HintTooltip } from '@/shared/ui/tooltip'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/shared/ui/dropdown-menu'
import { MenuSelect } from '@/shared/components/MenuSelect'
import { EmptyState } from '@/shared/components/fm/EmptyState'
import { LoadingState } from '@/shared/components/fm/LoadingState'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { toast } from '@/shared/lib/toast'
import { availabilityOf, refreshHarnesses } from '@/features/harness/hooks/useHarnesses'
import { mergeHarnessesForDisplay } from '@/features/harness/model/harnesses'
import { refreshCreation } from '@/features/chat/services/creationTurnsStore'
import { BOT_TEMPLATES } from './model/templates'
import { adoptedSources, canFollowUp, duplicateName, missingRequired, retryBriefExtra, taskStateOf, threadOf, validateBot } from './model/botModel'
import { adoptionsOf, createBot, getBotStoreSnapshot, deleteBot, duplicateBot, lastUsedBotId, restoreBot, runsOf, setBotThread, updateBot, useBotStore } from './model/botStore'
import { adoptRun, cancelBotRun, resetBotThread, resumeBotRuns, sendToBot, useStoppingRunIds, type SendToBotArgs } from './services/botRunner'
import type { Bot, BotAdoption, BotRun, BotsPageProps, BotTemplate } from './model/types'
import { BotTaskList, type TaskItem } from './components/BotTaskList'
import { BotHandoff } from './components/BotHandoff'
import { BotOverview } from './components/BotOverview'
import { BotExecution } from './components/BotExecution'
import { BotThread } from './components/BotThread'
import { BotComposer } from './components/BotComposer'
import { BotProfile, type ProfileSection } from './components/BotProfile'
import { useBotEngine } from './components/useBotEngine'
import { useBotThread, useBotTurns } from './components/useBotThread'
import { TASK_STATE_VIEW, fmtStamp, isActiveRun, runStateView, plainFirstLine } from './components/botFormat'
import './styles/bots.css'

type SidePanel = { view: 'dispatch'; taskId: string } | { view: 'handoff'; runId: string } | { view: 'overview' } | { view: 'edit'; focus: ProfileSection | null } | { view: 'flow'; sessionId: string }

const PROJECT_KEY = 'fengmotion:bots:project'
function readStoredProject(): string | null {
  try { return localStorage.getItem(PROJECT_KEY) } catch { return null }
}
function storeProject(id: string) {
  try { localStorage.setItem(PROJECT_KEY, id) } catch { /* 本机存储不可用：仅本次有效 */ }
}

const latestOf = <T,>(list: T[], at: (x: T) => string) =>
  list.reduce<T | null>((best, x) => (!best || Date.parse(at(x)) > Date.parse(at(best)) ? x : best), null)

/** 项目内延续最近的对话。内置成员可先预览，开始编辑才保存。 */
export function Bots(props: BotsPageProps) {
  const { bots, runs, adoptions, saveError } = useBotStore()
  const stopping = useStoppingRunIds()
  const { drafts, sending, sendErrors } = useBotDrafts()
  const [launch] = useState(() => props.projects.some((p) => p.id === props.launch?.projectId) ? props.launch : undefined)
  const [previews, setPreviews] = useState(newPreviews)
  const available = useMemo(() => availableMembers(bots, previews), [bots, previews])
  const [entry] = useState(() => resolveBotLaunch(launch, available, runs))
  useEffect(() => { if (launch) storeProject(launch.projectId) }, [launch])

  /* ── 项目：页头统一决定 ── */
  const [pickedProject, setPickedProject] = useState<string | null>(() => launch?.projectId ?? readStoredProject())
  const projectId = useMemo(() => {
    const known = (id: string | null | undefined) => (id && props.projects.some((p) => p.id === id) ? id : null)
    const lastRun = latestOf(runs.filter((r) => known(r.projectId)), (r) => r.startedAt)
    return known(pickedProject) ?? known(lastRun?.projectId) ?? props.projects[0]?.id ?? null
  }, [pickedProject, runs, props.projects])
  const { onProjectChange } = props
  useEffect(() => { onProjectChange?.(projectId) }, [onProjectChange, projectId])
  const project = props.projects.find((p) => p.id === projectId)
  const [panels, setPanels] = useState<Record<string, SidePanel | null>>(() => entry?.panel ? { [entry.botId]: entry.panel } : {})
  const [pair, setPair] = useState<{ project: string; ids: string[] } | null>(entry?.pair ?? null)
  const [jump, setJump] = useState<PairLocation | undefined>(entry?.jump)
  const [deleting, setDeleting] = useState<Bot | null>(null)
  const assignOnFirstSelect = useRef(launch?.view === 'members' && launch.assign === true)
  const pickProject = (id: string) => {
    assignOnFirstSelect.current = false
    setPanels({})
    setPair(null)
    setJump(undefined)
    setTasksOpen(null)
    setPickedProject(id)
    storeProject(id)
  }

  const [picked, setPicked] = useState<Record<string, string | null>>(() => launch && entry ? { [launch.projectId]: entry.botId } : {})
  const activate = (id: string | null) => {
    const key = projectId ?? ''
    setPicked((prev) => prev[key] === id ? prev : { ...prev, [key]: id })
  }
  const [focusKeys, setFocusKeys] = useState<Record<string, number>>({})
  const focus = (key: string) => setFocusKeys((prev) => ({ ...prev, [key]: (prev[key] ?? 0) + 1 }))

  /* 每次运行记录变化都交给 runner：同一 run 只接一次由它内部的 attachedRunIds 去重 */
  useEffect(() => { resumeBotRuns(runs) }, [runs])

  const dispatch = useProjectTasks(projectId)
  const tracks = useCrewTracks(projectId)
  const [presets, setPresets] = useState(launch?.view === 'presets')
  const byMember = useMemo(() => tasksByMember(projectId, available, dispatch.items), [projectId, available, dispatch.items])
  const priority = featuredTask(dispatch.items)
  const owner = priority && available.find((member) => byMember.get(member.id)?.includes(priority))
  const manualRuns = runs.filter((r) => r.projectId === projectId)
  const lastManual = latestOf(manualRuns, (run) => run.startedAt)
  // 明确选择后始终留在该成员。手动选人浮窗打开期间不因首批任务到达而切换。
  const useOwner = owner && launch?.view !== 'members' && (!lastManual || (!isActiveRun(lastManual)
    && (projectTaskActive(priority) || priority.state === 'awaiting_info' || Date.parse(priority.updatedAt) > Date.parse(lastManual.startedAt))))
  const recentId = useOwner ? owner.id : lastUsedBotId(bots, manualRuns)
  const selected = available.find((b) => b.id === (picked[projectId ?? '']))
    ?? available.find((b) => b.id === recentId) ?? available[0]
  const [tasksOpen, setTasksOpen] = useState<string | null>(() => launch?.view === 'members' && launch.assign ? selected.id : null)
  // 在 Bot 页内从顶栏切换成员，沿用页面的选择逻辑，不重挂整个工作区。
  const lastLaunch = useRef(props.launch)
  const followActivity = useEffectEvent(() => {
    const target = props.launch
    if ((target?.view !== 'chat' && target?.view !== 'template' && target?.view !== 'crew') || !props.projects.some(p => p.id === target.projectId)) return
    const member = resolveBotLaunch(target, available, runs)
    if (!member) return
    pickProject(target.projectId)
    if (member.panel) setPanels({ [member.botId]: member.panel })
    setPicked(prev => ({ ...prev, [target.projectId]: member.botId }))
  })
  useEffect(() => {
    if (props.launch !== lastLaunch.current) followActivity()
    lastLaunch.current = props.launch
  }, [props.launch])
  const saveMember = (member: Bot) => {
    const template = BOT_TEMPLATES.find((t) => t.id === member.templateId)
    if (template && !bots.some((b) => b.id === member.id)) createBot(template, member.id)
  }
  const paired = pair && pair.project === projectId && pair.ids.includes(selected.id)
    ? pair.ids.flatMap((id) => available.find((b) => b.id === id) ?? []) : []
  const members = paired.length === 2 ? paired : [selected]
  const setSelectedId = (id: string | null, replace = selected.id) => {
    if (!id) setPair(null)
    else if (projectId && members.length === 2 && !members.some((m) => m.id === id)) {
      setPair({ project: projectId, ids: members.map((m) => m.id === replace ? id : m.id) })
    }
    setPanels((prev) => ({ ...prev, [replace]: null, ...(id ? { [id]: null } : {}) }))
    activate(id)
  }

  const items = useMemo<TaskItem[]>(() => !projectId ? [] : available.map((bot) => {
    const id = taskKey(projectId, bot.id)
    const task = sending[id] ? 'running' : taskStateOf(bot, projectId, runs, adoptions)
    return { bot, task, draft: drafts[id], dispatch: featuredTask(byMember.get(bot.id) ?? []) }
  }), [available, runs, adoptions, projectId, sending, drafts, byMember])

  const onCreate = (template: BotTemplate | null) => {
    assignOnFirstSelect.current = false
    setTasksOpen(null)
    const bot = createBot(template)
    const addingCopy = template && bots.some((b) => b.templateId === template.id && !b.copyOfTemplate)
    if (addingCopy) {
      updateBot(bot.id, { copyOfTemplate: true, name: duplicateName(identity(bot).name, available.map((b) => identity(b).name)) })
    }
    setSelectedId(bot.id)
    if (!template || addingCopy) setPanels((prev) => ({ ...prev, [bot.id]: { view: 'edit', focus: 'who' } }))
    else if (projectId) focus(taskKey(projectId, bot.id))
  }
  const onDuplicate = (bot: Bot) => {
    const copy = duplicateBot(bot.id)
    if (!copy) return
    toast(`已复制为「${copy.name}」`)
    setSelectedId(copy.id, bot.id)
  }
  const onDelete = (bot: Bot) => {
    if (runs.some((r) => r.botId === bot.id && isActiveRun(r)) || props.projects.some((p) => sending[taskKey(p.id, bot.id)])) {
      toast('它还在处理上一条消息，先停止再删除')
      return
    }
    const index = bots.findIndex((b) => b.id === bot.id)
    const neighbor = bots[index + 1] ?? bots[index - 1] ?? null
    const snapshot = deleteBot(bot.id)
    if (!snapshot) return
    if (previews.some((p) => p.id === bot.id)) setPreviews(newPreviews())
    setPair(null)
    setSelectedId(members.find((b) => b.id !== bot.id)?.id ?? neighbor?.id ?? null)
    toast(`已删除「${bot.name || '未命名 Bot'}」`, {
      action: { label: '撤销', run: () => { restoreBot(snapshot); setSelectedId(snapshot.bot.id) } },
    })
  }

  const send = useCallback(async (bot: Bot, args: Omit<SendToBotArgs, 'bot' | 'onSessionCreated'>, clearDraft: boolean) => {
    const key = taskKey(args.projectId, bot.id)
    const finish = beginBotSend(key, clearDraft)
    try {
      await sendToBot({ bot, ...args, onSessionCreated: props.onSessionCreated })
    } catch (error) {
      finish(error instanceof Error ? error.message : '没有发出去，请重试。')
      return false
    }
    finish(null)
    // 追问不会重建订阅，主动重读当前会话的创作回合。
    refreshCreation(args.projectId)
    return true
  }, [props.onSessionCreated])

  const dialogs = <>
    {presets && <CrewPresets project={project?.name} tracks={tracks} crew={dispatch} close={() => setPresets(false)}
      members={available.filter(m => trackRoleOf(m)).map(m => ({ value: registryId(m, available), label: identity(m).name }))} />}
          <Dialog open={!!deleting} onOpenChange={(open) => { if (!open) setDeleting(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>从所有项目删除「{deleting && identity(deleting).name}」？</DialogTitle>
            <DialogDescription>本机会移除这位成员的资料、任务和采用记录。工作台里的对话和已写入的项目方案会保留。</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild><Button variant="outline">取消</Button></DialogClose>
            <Button variant="destructive" onClick={() => {
              if (deleting) onDelete(deleting)
              setDeleting(null)
            }}>从所有项目删除</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
  </>
  if (!projectId || !project) {
    const panel = panels[selected.id]
    const close = () => setPanels({})
    return <section className="bots-page bt bt-studio bt-global" aria-label="Bot">
      {dialogs}
      <div className="bt-stage">
        <header className="bt-workspace-bar">
          <Popover open={tasksOpen === selected.id} onOpenChange={open => setTasksOpen(open ? selected.id : null)}>
            <PopoverTrigger asChild>
              <Button size="sm" variant="ghost" className="bt-task-trigger">
                <span className="bt-faces">{available.slice(0, 3).map(m => <MemberFace bot={m} size={24} key={m.id} />)}</span>
                <span>全局班底</span><UiIcon icon={SemIcons.chevronDown} size="xs" />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="bt bt-members" sideOffset={12} collisionPadding={12}>
              <BotTaskList global items={available.map(bot => ({ bot, task: 'idle' }))} selectedId={selected.id}
                onSelect={id => { setTasksOpen(null); setSelectedId(id) }} templates={BOT_TEMPLATES} onCreate={onCreate}
                onPresets={() => { setTasksOpen(null); setPresets(true) }} />
            </PopoverContent>
          </Popover>
          <Button variant="ghost" size="sm" onClick={() => setPresets(true)}>班底方案</Button>
        </header>
        {props.projectsLoading ? <LoadingState rows={2} variant="list" label="正在读取项目" />
          : props.projectError && <EmptyState tone="error" title="暂时读不到项目" body="全局成员仍可管理。"
            action={{ label: '重新读取', onClick: props.onRetryProjects }} />}
        <GlobalMember key={selected.id} bot={selected} props={props} error={saveError} open={panel?.view === 'edit'}
          edit={() => { saveMember(selected); setPanels({ [selected.id]: { view: 'edit', focus: null } }) }}
          close={close} duplicate={() => onDuplicate(selected)} remove={() => setDeleting(selected)} />
      </div>
    </section>
  }

  const draftFor = (member: Bot): ComposerDraft => drafts[taskKey(projectId, member.id)] ?? initialDraft(member, project)
  const switchTask = (id: string, assign = false, replace = selected.id) => {
    const member = available.find((b) => b.id === id)
    if (!member) return
    if (assign) {
      saveMember(member)
      const current = draftFor(member)
      setDrafts((d) => ({ ...d, [taskKey(projectId, id)]: { ...current, assigning: true } }))
    }
    setTasksOpen(null)
    setSelectedId(id, replace)
    focus(taskKey(projectId, id))
  }
  const prepareDrafts = (from: Bot, runId: string, ids: string[]) => {
    const run = handoffRun(projectId, from.id, runId, runs, adoptions)
    if (!run) { toast('这份稿件的本机原文已不可用'); return }
    const targets = items.filter(({ bot, task }) => bot.id !== from.id && task !== 'running' && ids.includes(bot.id))
    if (!targets.length || targets.length !== ids.length) { toast('成员状态有变化，请重新选择'); return }
    const changes: Record<string, ComposerDraft> = {}
    for (const { bot } of targets) {
      saveMember(bot)
      changes[taskKey(projectId, bot.id)] = handoffDraft(projectId, from, run, bot, draftFor(bot))
    }
    setDrafts((prev) => ({ ...prev, ...changes }))
    switchTask(targets[0].bot.id)
    if (targets.length > 1) toast(`已准备 ${targets.length} 份草稿，可在项目成员中逐一确认`)
  }
  const pending = items.filter(({ task, draft }) => task !== 'running' && draft?.assigning)
  const faces = pending.length ? pending.map((item) => item.bot) : available
  const pass = (from: Bot, to: Bot, run: BotRun, index: number) => {
    if (items.some((i) => i.bot.id === to.id && i.task === 'running')) return
    const next = prepareShot(projectId, from, run, index, to, draftFor(to))
    if (!next) { toast('对方的镜头要求已修改，请先发送或清空后再交接'); return }
    saveMember(to)
    setDrafts((d) => ({ ...d, [taskKey(projectId, to.id)]: next }))
    switchTask(to.id, false, to.id)
  }
  const locate = (source: PairLocation) => {
    const from = members.find((b) => b.id === source.botId)
    if (!from || !runs.some((r) => r.id === source.runId && r.botId === from.id && r.projectId === projectId
      && r.sessionId === threadOf(from, projectId) && r.state === 'completed')) {
      toast('这份原稿不在当前并肩对话中')
      return
    }
    setPanels((prev) => ({ ...prev, [from.id]: null }))
    activate(from.id)
    setJump({ ...source })
  }
  const adopted = new Set(adoptions.filter((a) => a.projectId === projectId).map((a) => a.runId))
  const tools = (member: Bot) => (
    <div className="bt-tools">
      <Popover open={tasksOpen === member.id} onOpenChange={(open) => {
        if (!open) assignOnFirstSelect.current = false
        setTasksOpen(open ? member.id : null)
      }}>
        <PopoverTrigger asChild>
          <Button type="button" variant="ghost" size="sm" className="bt-task-trigger"
                  aria-label={pending.length ? `项目成员，${pending.length} 项待确认` : '项目成员'}>
            <span className="bt-faces">{faces.slice(0, 3).map((b) => <MemberFace bot={b} size={24} key={b.id} />)}</span>
            <span className="bt-picker-label">{pending.length ? `${pending.length} 项待确认` : '项目成员'}</span><UiIcon icon={SemIcons.chevronDown} size="xs" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" sideOffset={12} collisionPadding={12} className="bt bt-members" aria-label="项目成员">
          <BotTaskList bindings={dispatch.roster?.bindings} onPresets={() => { setTasksOpen(null); setPresets(true) }} items={items} selectedId={member.id} onSelect={(id, assign) => {
            const shouldAssign = assign ?? assignOnFirstSelect.current
            assignOnFirstSelect.current = false
            switchTask(id, shouldAssign, member.id)
          }} templates={BOT_TEMPLATES} onCreate={onCreate} />
        </PopoverContent>
      </Popover>
    </div>
  )
  const projectPicker = (
    <>
      {(
        <HintTooltip label={'返回《' + project.name + '》的工作台'} side="bottom">
          <Button type="button" variant="ghost" size="icon-sm" aria-label="返回工作台" onClick={() => {
            if (launch?.view === 'crew' && launch.projectId === projectId) {
              const task = dispatch.items.find(t => t.taskId === launch.taskId)
              props.onLocate({ projectId, sessionId: launch.sessionId, trackId: launch.trackId, clipId: task?.selection?.clipId,
                seconds: task && taskSeconds(task) })
            } else if (props.workbench?.projectId === projectId) props.workbench.onReturn()
            else props.onLocate({ projectId })
          }}>
            <UiIcon icon={SemIcons.back} size="sm" />
          </Button>
        </HintTooltip>
      )}
      <MenuSelect className="bt-project-pick" label="" quiet ariaLabel="当前项目" alwaysShowValue
                    icon={<UiIcon icon={SemIcons.folder} size="xs" />}
                    value={projectId} options={props.projects.map((p) => ({ value: p.id, label: p.name }))}
                    onChange={pickProject} />
    </>
  )

  return (
    <section className="bots-page bt bt-studio" aria-label="Bot">
      {dialogs}
      <div className="bt-stage">
      <BotWorkspace members={members} activeId={selected.id} projectPicker={projectPicker} duration={project.targetDuration}
        onActivate={activate} onSwap={() => setPair({ project: projectId, ids: members.map((m) => m.id).reverse() })}
        onMode={(duo) => {
          const partner = duo && partnerFor(selected, available)
          activate(selected.id)
          setPanels({})
          setPair(partner ? { project: projectId, ids: [selected.id, partner.id] } : null)
        }}
        render={(member, partner) => {
          const key = taskKey(projectId, member.id)
          return (
            <PairContext key={key} value={partner ? {
              results: pairedResults(projectId, partner, runs, adopted),
              partner, active: member.id === selected.id, cover: project.cover,
              busy: items.some((i) => i.bot.id === partner.id && i.task === 'running'),
              pass: (run, index) => pass(member, partner, run, index), locate,
              jump: jump?.botId === member.id ? jump : undefined,
            } : null}>
              <BotConversation tracks={tracks} passText={(text) => {
                const target = partner ?? nextMember(member, available.filter(m => m.templateId !== 'architect' && m.templateId !== 'environment'))
                  ?? available.find(m => m.id !== member.id && m.templateId !== 'architect' && m.templateId !== 'environment')
                if (!target) return
                saveMember(target)
                const draft = appendExcerpt(target, projectId, draftFor(target), text)
                setDrafts(previous => ({ ...previous, [taskKey(projectId, target.id)]: draft }))
                switchTask(target.id, false, member.id)
                toast('已放入' + identity(target).name + '的委托草稿')
              }} dispatch={dispatch} delegated={byMember.get(member.id) ?? []} bot={member} project={project} props={props} allRuns={runs} adoptions={adoptions} saveError={saveError}
                task={items.find((i) => i.bot.id === member.id)?.task ?? 'idle'}
                items={items} onSwitch={(id, assign) => switchTask(id, assign, member.id)}
                onPrepare={(runId, ids) => prepareDrafts(member, runId, ids)} saved={bots.some((b) => b.id === member.id)}
                draft={draftFor(member)} onDraft={(next) => { saveMember(member); setDrafts((d) => ({ ...d, [key]: next })) }}
                sending={!!sending[key]} sendError={sendErrors[key] ?? null}
                stoppingIds={stopping} focusKey={focusKeys[key] ?? 0} onSend={send}
                tools={tools(member)} panel={panels[member.id] ?? null}
                onPanel={(content) => {
                  if (content?.view === 'edit') saveMember(member)
                  setPanels((prev) => ({ ...prev, [member.id]: content }))
                }}
                onDuplicate={() => onDuplicate(member)} onDelete={() => setDeleting(member)} />
            </PairContext>
          )
        }} />
      </div>
    </section>
  )
}

type SendFn = (bot: Bot, args: Omit<SendToBotArgs, 'bot' | 'onSessionCreated'>, clearDraft: boolean) => Promise<boolean>

function BotConversation({ tracks, passText, dispatch, delegated, bot, project, props, allRuns, adoptions, saveError, task, items, onSwitch, onPrepare, draft, onDraft, sending, sendError, stoppingIds, saved, focusKey, onSend, tools, panel, onPanel, onDuplicate, onDelete }: {
  bot: Bot
  project: BotsPageProps['projects'][number]
  tracks: CrewTrack[]
  passText: (text: string) => void
  dispatch: ReturnType<typeof useProjectTasks>
  delegated: ProjectBotTask[]
  props: BotsPageProps
  allRuns: BotRun[]
  adoptions: BotAdoption[]
  saveError: string | null
  task: TaskItem['task']
  items: TaskItem[]
  onSwitch: (botId: string, assign?: boolean) => void
  onPrepare: (runId: string, ids: string[]) => void
  draft: ComposerDraft
  onDraft: (next: ComposerDraft) => void
  sending: boolean
  sendError: string | null
  stoppingIds: ReadonlySet<string>
  saved: boolean
  focusKey: number
  onSend: SendFn
  tools: ReactNode
  panel: SidePanel | null
  onPanel: (content: SidePanel | null) => void
  onDuplicate: () => void
  onDelete: () => void
}) {
  const { id: projectId, name: projectName } = project
  const [filter, setFilter] = useState('all')
  const isArchitect = bot.templateId === 'architect' || bot.templateId === 'environment'
  const target = props.launch?.view === 'crew' && props.launch.projectId === projectId ? props.launch.taskId : undefined
  const returnTask = (task: ProjectBotTask, draft?: string, seconds = taskSeconds(task)) =>
    props.onLocate({ projectId, sessionId: task.sessionId === 'crew-' + projectId ? undefined : task.sessionId,
      trackId: task.trackId, clipId: task.selection?.clipId, seconds, draft })
  const panelId = useId()
  const { probe, view: engine } = useBotEngine(bot)
  const pair = useContext(PairContext)
  const side = useRef<HTMLElement>(null)
  const profileButton = useRef<HTMLButtonElement>(null)
  const flowButton = useRef<HTMLButtonElement>(null)
  const onProfile = (focus: ProfileSection | null) => onPanel({ view: 'edit', focus })
  const showOverview = () => onPanel({ view: 'overview' })
  const [reviseKey, setReviseKey] = useState(0)
  const [paper, setPaper] = useState<{ id: string; jump?: PairLocation } | null>(null)
  const setPaperFor = (id: string | null) => setPaper(id ? { id, jump: pair?.jump } : null)
  const sources = useMemo(() => adoptedSources(projectId, items.map((i) => i.bot), allRuns, adoptions)
    .filter((source) => source.botId !== bot.id), [projectId, items, allRuns, adoptions, bot.id])
  const [followSignal, setFollowSignal] = useState(0)
  const [adopting, setAdopting] = useState<string | null>(null)
  const sessionId = threadOf(bot, projectId)

  /* 这条线上的 Bot 运行（正序） */
  const lineRuns = useMemo(() => (
    sessionId ? allRuns.filter((r) => r.botId === bot.id && r.projectId === projectId && r.sessionId === sessionId)
      .sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt)) : []
  ), [allRuns, bot.id, projectId, sessionId])
  const latest = lineRuns.at(-1) ?? null
  const turns = useBotTurns(projectId, sessionId)
  const active = [...turns.values()].find((turn) => turn.running)
  const running = isActiveRun(latest) || sending || !!active
  /* 每次运行结束、或发出新一轮时重读消息，让真实回复接替合成条目 */
  const refreshKey = `${active?.requestId ?? ''}:${lineRuns.length}:${latest?.id ?? ''}:${latest?.state ?? ''}`
  const thread = useBotThread(projectId, sessionId, refreshKey)

  const projectAdoptions = useMemo(() => adoptionsOf(adoptions, bot.id, projectId), [adoptions, bot.id, projectId])
  const lastAdoption = latestOf(projectAdoptions, (a) => a.adoptedAt)

  /* 有对话线时：已有运行、读到了消息、或消息读取失败，都按追问处理——读失败不能当首轮，否则会新建会话顶掉原来的对话线 */
  const mode: 'brief' | 'followup' = sessionId && (!thread.loaded || lineRuns.length > 0 || (thread.loaded && !thread.error && thread.messages.length > 0) || !!thread.error) ? 'followup' : 'brief'
  const opening = mode === 'brief' && !isArchitect && !delegated.length
  const direct = !opening && !draft.assigning
  const threadBroken = mode === 'followup' && !!thread.error
  const issues = validateBot(bot)
  const missing = mode === 'brief' && !direct ? missingRequired(bot.inputs, draft.values) : []

  /* 必填缺失的提示与引擎状态无关：引擎状态未知时也照样告诉用户还缺什么 */
  const block = issues.length === 0 && mode === 'brief' && missing.length > 0
    ? draft.intent?.startsWith('优化脚本') && missing.includes('主题') ? '请粘贴想优化的原稿' : `还缺：${missing.join('、')}` : null
  const engineReady = engine.state === 'available'
  const askBlocked = bot.outputMode === 'ask' && !engine.readOnlyPlan
  const sendDisabled = (!!sessionId && !thread.loaded)
    || issues.length > 0
    || !engineReady
    || engine.modelInvalid
    || askBlocked
    || threadBroken
    || (mode === 'brief' && missing.length > 0)

  const submit = (text: string) => {
    if (running) return
    if (sendDisabled) {
      if (engine.modelInvalid) { toast(engine.modelInvalidReason ?? '已选模型已失效，请重新选择'); return }
      if (askBlocked) { toast(engine.readOnlyPlanReason ?? '当前引擎不支持只读模式，请切换输出方式或更换引擎'); return }
      if (block) toast(block)
      return
    }
    setFollowSignal((n) => n + 1)
    const shot = draft.source?.shot
    if (mode === 'followup' && canFollowUp(bot, allRuns, projectId)) void onSend(bot, { projectId, mode: 'followup', text, shot }, true)
    else if (direct) {
      const field = primaryField(bot)
      void onSend(bot, { projectId, mode: 'brief', direct: true, text, shot,
        values: field ? { ...initialDraft(bot, project).values, [field.key]: text } : {} }, true)
    } else void onSend(bot, { projectId, mode: 'brief', values: draft.values, extra: text, shot }, true)
  }
  const startBrief = () => submit(mode === 'brief' ? [draft.intent, draft.text].filter(Boolean).join('\n') : draft.text)
  const followUp = useCallback((text: string) => {
    if (!canFollowUp(bot, allRuns, projectId)) return
    setFollowSignal((n) => n + 1)
    void onSend(bot, { projectId, mode: 'followup', text }, false)
  }, [bot, allRuns, projectId, onSend])
  const retryLast = () => {
    if (!latest || running || sendDisabled) return
    if (latest.outputMode !== bot.outputMode) return toast('输出方式已修改，请重新确认分配。')
    if (latest.turn === 'followup') {
      if (!canFollowUp(bot, allRuns, projectId)) return toast('当前对话还不能继续，请重新读取任务状态。')
      void onSend(bot, { projectId, mode: 'followup', text: latest.prompt, shot: latest.shot }, false)
    } else {
      const extra = retryBriefExtra(bot, latest)
      if (extra === null) return toast('角色指令已修改，请重新确认分配。')
      /* 首轮重试要新开会话：先记下旧线，没发出去就恢复，不让原来的对话线丢失 */
      const oldSession = sessionId
      resetBotThread(bot.id, projectId)
      void onSend(bot, { projectId, mode: 'brief', values: latest.inputs, extra, shot: latest.shot }, false).then((ok) => {
        if (!ok && oldSession) setBotThread(bot.id, projectId, oldSession)
      })
    }
  }
  const stop = () => {
    if (latest && isActiveRun(latest)) cancelBotRun(latest).catch((error: unknown) => toast(error instanceof Error ? error.message : '没能停止'))
  }
  const openWorkbench = () => { if (sessionId) props.onOpenRun(projectId, sessionId) }

  /* ── 手动稿件追加到项目方案，工程候选由派遣详情处理 ── */
  const memberRuns = useMemo(() => allRuns.filter(r => r.projectId === projectId && r.botId === bot.id), [allRuns, projectId, bot.id])
  const runByUserMessage = useMemo(() => new Map(memberRuns.map(r => [r.userMessageId, r])), [memberRuns])
  const adoptable = [...lineRuns].reverse().find((r) => r.state === 'completed' && r.reply?.trim()) ?? null
  const adoptableOpen = adoptable && !projectAdoptions.some((a) => a.runId === adoptable.id) ? adoptable : null
  const manuscript = latest?.state === 'completed' && latest.reply?.trim() && !running && !threadBroken && !sendError ? latest : null
  const showPaper = manuscript && paper?.id === manuscript.id && paper.jump === pair?.jump && !draft.assigning
  const adopt = (run: BotRun) => {
    setAdopting(run.id)
    adoptRun({ bot, run })
      .then(() => toast('已追加到项目方案'))
      .catch((error: unknown) => toast(error instanceof Error ? error.message : '没能写入项目方案'))
      .finally(() => setAdopting(null))
  }
  const next = pair?.partner ?? nextMember(bot, items.map((i) => i.bot))
  const nextBusy = next && items.some((item) => item.bot.id === next.id && item.task === 'running')
  const member = identity(bot)
  const showHandoff = (runId: string) => onPanel({ view: 'handoff', runId })
  const handoff = panel?.view === 'handoff' ? handoffRun(projectId, bot.id, panel.runId, allRuns, projectAdoptions) : undefined
  const adoptionFor = (userMessageId: string | null) => {
    const run = userMessageId ? runByUserMessage.get(userMessageId) : undefined
    if (!run) return null
    const adoption = projectAdoptions.find((a) => a.runId === run.id)
    if (adoption) {
      const isLatestAdoption = lastAdoption?.runId === run.id && !adoptableOpen
      return (
        <div className="bt-adopted-row">
          <p className="bt-adopted"><i className="fm-dot" data-s="done" aria-hidden="true" />已写入项目方案 · {fmtStamp(adoption.adoptedAt)}</p>
          {isLatestAdoption && !running && (
            <div className="bt-next-actions">
              <Button type="button" variant="ghost" size="sm" className="bt-next" disabled={nextBusy}
                      onClick={() => next ? onPrepare(run.id, [next.id]) : openWorkbench()}>
                {next ? <><MemberFace bot={next} size={24} />{nextBusy ? identity(next).name + ' 正在忙' : '交给' + identity(next).title}</> : '去工作台继续制作'}
                <UiIcon icon={SemIcons.chevronRight} size="xs" />
              </Button>
              <Button type="button" variant="ghost" size="sm" className="bt-collaborate"
                      aria-expanded={handoff?.id === run.id} onClick={() => handoff?.id === run.id ? onPanel(null) : showHandoff(run.id)}>
                <UiIcon icon={SemIcons.branch} size="xs" />分工协作
              </Button>
            </div>
          )}
        </div>
      )
    }
    const linked = pair && run.shot && run.state === 'completed' && run.reply?.trim()
    if ((adoptableOpen?.id === run.id || linked) && !running) {
      const current = latest?.id === run.id
      const shortcut = linked && bot.templateId === 'visual' ? '采用这版'
        : !projectAdoptions.length && bot.templateId === 'script' ? '采用分镜' : null
      return (
        <div className="bt-adopt">
          {pair && bot.templateId === 'visual' && latest?.id === run.id && canReply && (
            <Button type="button" variant="ghost" size="sm" className="bt-read" disabled={sendDisabled}
              onClick={() => void onSend(bot, { projectId, mode: 'followup', shot: run.shot,
                text: '保留上一版的镜头内容和时长，换一个构图、光线和色彩方向，附上新的 #RRGGBB 色值。' }, false)}>
              <UiIcon icon={SemIcons.refresh} size="xs" />换个方向
            </Button>
          )}
          <HintTooltip label="将这份原文追加到项目方案" side="top">
            <Button type="button" size="sm" variant={current ? 'default' : 'outline'} className={current ? 'bt-adopt-btn' : 'bt-read'}
              disabled={adopting === run.id} onClick={() => adopt(run)}>
              <UiIcon icon={adopting === run.id ? SemIcons.loading : SemIcons.check} size="xs" className={adopting === run.id ? 'animate-spin' : undefined} />
              {adopting === run.id ? '正在写入…' : shortcut || '追加到项目方案'}
            </Button>
          </HintTooltip>
          {shortcut && <small className="bt-readonly">写入项目方案</small>}
          {!showPaper && !pair && <Button type="button" variant="ghost" size="sm" className="bt-read"
              onClick={() => setReviseKey((n) => n + 1)}>再改一处</Button>}
        </div>
      )
    }
    return null
  }

  const extraFor = (userMessageId: string | null) => {
    const run = userMessageId && runByUserMessage.get(userMessageId)
    if (!run) return null
    const text = run.reply
    return <>
      {adoptionFor(userMessageId)}
      {run.state === 'completed' && text && <div className="bt-crew-actions">
        <CopyOutput text={text} />
        <Button size="xs" variant="outline" onClick={() => props.onLocate({ projectId, sessionId: run.sessionId, draft: text })}>放入工作台草稿</Button>
        <Button size="xs" variant="ghost" onClick={() => passText(text)}>交给下一位成员</Button>
        <Button size="xs" variant="ghost" onClick={() => props.onOpenRun(projectId, run.sessionId)}>回到工作台</Button>
      </div>}
      <small className="bt-exec-meta">{[run.engine?.model || run.engine?.harness, run.finishedAt &&
        (Math.max(0, Date.parse(run.finishedAt) - Date.parse(run.startedAt)) / 1000).toFixed(1) + ' 秒', '直接对话'].filter(Boolean).join(' · ')}</small>
    </>
  }

  /* ── 输入区上方的内联提示 ── */
  const allHarnesses = mergeHarnessesForDisplay(probe.harnesses)
  const allUnavailable = probe.listState === 'ready' && allHarnesses.every((h) => availabilityOf(probe, h.id).state !== 'available')
  const engineProblem = probe.listState === 'failed' || probe.listState === 'not_implemented' || allUnavailable
  const notice = saveError ? (
    <p className="bt-inline" data-tone="error" role="alert"><i className="fm-dot" data-s="failed" aria-hidden="true" />没能保存到本机：{saveError}</p>
  ) : sendError ? (
    <p className="bt-inline" data-tone="error" role="alert"><i className="fm-dot" data-s="failed" aria-hidden="true" />{sendError}</p>
  ) : engineProblem ? (
    <p className="bt-inline" data-tone="warn" role="status">
      <i className="fm-dot" data-s="waiting" aria-hidden="true" />
      <span>{allUnavailable ? '本机没有可用的执行引擎' : (probe.note ?? '读不到本机引擎清单')}</span>
      <Button type="button" variant="ghost" size="xs" className="bt-quiet-btn" onClick={() => void refreshHarnesses(true)}>重新检测</Button>
      <Button type="button" variant="ghost" size="xs" className="bt-quiet-btn" onClick={props.onOpenSettings}>打开设置</Button>
    </p>
  ) : engine.modelInvalid ? (
    <p className="bt-inline" data-tone="warn" role="status">
      <i className="fm-dot" data-s="waiting" aria-hidden="true" />
      <span>{engine.modelInvalidReason ?? '已选模型不在当前目录中，请重新选择'}</span>
      <Button type="button" variant="ghost" size="xs" className="bt-quiet-btn" onClick={() => onProfile('how')}>重新选择</Button>
    </p>
  ) : askBlocked ? (
    <p className="bt-inline" data-tone="warn" role="status">
      <i className="fm-dot" data-s="waiting" aria-hidden="true" />
      <span>{engine.readOnlyPlanReason ?? '当前引擎不支持只读模式（ask），请改用「直接改工作稿」或切换引擎'}</span>
      <Button type="button" variant="ghost" size="xs" className="bt-quiet-btn" onClick={() => onProfile('how')}>修改设置</Button>
    </p>
  ) : issues.length > 0 ? (
    <p className="bt-inline" data-tone="warn" role="status">
      <i className="fm-dot" data-s="waiting" aria-hidden="true" />
      <span>{issues[0].message}</span>
      <Button type="button" variant="ghost" size="xs" className="bt-quiet-btn"
              onClick={() => onProfile(issues[0].field === 'instruction' ? 'advanced' : issues[0].field === 'inputs' ? 'asks' : issues[0].field === 'engine' ? 'how' : 'who')}>去资料卡补上</Button>
    </p>
  ) : null

  const flowAvailable = sessionId && (running || latest || thread.error || thread.messages.length > 0)
  const adoptedAt = projectAdoptions.find((item) => item.runId === latest?.id)?.adoptedAt
  const viewStatus = latest && latest.state !== 'completed' ? runStateView(latest.state) : TASK_STATE_VIEW[task]
  const status = latest ? viewStatus.label : '执行记录'
  const canReply = !running && canFollowUp(bot, allRuns, projectId)
  const stopping = !!latest && stoppingIds.has(latest.id)
  const note = BOT_TEMPLATES.find((t) => t.id === bot.templateId)?.note ?? null

  const label = stopping ? '正在停止' : active ? creationRunLabel(active) : latest?.state === 'submitting' ? '正在发送'
    : isActiveRun(latest) && latest?.phase ? creationPhaseLabel(latest.phase) : '正在响应'
  const state = running ? 'running' : viewStatus.s
  const currentTask = panel?.view === 'dispatch' ? latestTask(delegated, panel.taskId) : undefined
  const showTask = (task: ProjectBotTask) => onPanel({ view: 'dispatch', taskId: task.taskId })
  const view = (panel?.view === 'flow' && (!flowAvailable || panel.sessionId !== sessionId))
    || (panel?.view === 'handoff' && !handoff) ? null : panel?.view === 'dispatch' && !currentTask ? 'overview' : panel?.view
  const flowOpen = view === 'flow'
  const closePanel = () => {
    onPanel(null)
    const trigger = flowOpen ? flowButton : profileButton
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }))
  }
  const dismissOnEscape = useEffectEvent((event: KeyboardEvent) => {
    if ((pair && !pair.active) || event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
    // 窄窗切换会隐藏主对话，焦点可能落回 body。独立菜单和弹层优先处理 Escape。
    if (event.target !== document.body && !side.current?.parentElement?.contains(event.target as Node)) return
    closePanel()
  })
  useEffect(() => {
    if (!view) return
    side.current?.focus({ preventScroll: true })
    const handleKey = (event: KeyboardEvent) => dismissOnEscape(event)
    document.addEventListener('keydown', handleKey)
    return () => document.removeEventListener('keydown', handleKey)
  }, [view])

  const role = (
    <div className="bt-identity" data-live={running && sessionId ? true : undefined}>
      <Button type="button" variant="ghost" className="bt-who" ref={profileButton}
              onClick={() => view === 'edit' ? closePanel() : onProfile(null)}
              aria-expanded={view === 'edit'} aria-controls={view === 'edit' ? panelId : undefined}
              aria-label="资料与配置" title={member.title + ' · 资料与配置'}>
        <MemberFace bot={bot} size={80} />
        <span className="bt-name"><b>{member.title}</b><UiIcon icon={SemIcons.chevronDown} size="xs" /></span>
      </Button>
      {sessionId && flowAvailable && (
        <HintTooltip label={flowOpen ? '收起执行流' : running ? '查看实时执行流' : '回看执行流'} side="bottom">
          <Button ref={flowButton} type="button" variant="ghost" size="xs" className="bt-flow-trigger" data-s={state}
                  aria-expanded={flowOpen} aria-controls={flowOpen ? panelId : undefined}
                  aria-label={`${running ? label : status}，${flowOpen ? '收起' : '查看'}执行流`}
                  onClick={() => onPanel(flowOpen ? null : { view: 'flow', sessionId })}>
            <i className="fm-dot" data-s={state} aria-hidden="true" />
            <span>{running ? label : status}</span>
            <UiIcon icon={SemIcons.panelRight} size="xs" />
          </Button>
        </HintTooltip>
      )}
    </div>
  )
  const changeEngine = (selection: Bot['engine']) => {
    if (!saved) onDraft(draft)
    updateBot(bot.id, { engine: selection })
  }
  const modelPicker = <ModelCapsule probe={probe} resolved={engine.resolved} disabled={running}
    bot={{ followsGlobal: engine.followsGlobal, onFollowGlobal: () => changeEngine(null) }}
    onSelect={changeEngine} onOpenSettings={() => onProfile('how')} />
  const lastDelivery = lastAdoption && allRuns.find((run) => run.projectId === projectId && run.botId === bot.id && run.id === lastAdoption.runId)
  const recent = (lastDelivery && <Button type="button" variant="ghost" className="bt-dispatch-link"
    onClick={() => props.onOpenRun(projectId, lastDelivery.sessionId)}>
    <span className="bt-record-icon"><UiIcon icon={SemIcons.fileText} size="sm" /></span>
    <span><b>{plainFirstLine(lastAdoption.heading)}</b><small>已写入项目方案 · {fmtStamp(lastAdoption.adoptedAt)}</small></span>
    <UiIcon icon={SemIcons.external} size="sm" />
  </Button>)

  return (
    <main className="bt-chat" aria-label={member.title}>
      <div className="bt-convo">
        <header className="bt-convo-bar">
          {tools}
          {!opening && role}
          <div className="bt-convo-actions">
            {projectTaskAbility(bot) && <CrewContext value={dispatch}>
              <TrackCrew name="项目委托" role={trackRoleOf(bot)!} preferredId={registryId(bot, getBotStoreSnapshot().bots)} label="委托" />
            </CrewContext>}
            {manuscript && (
              <Button type="button" variant="ghost" size="sm" className="bt-paper-toggle" onClick={() => setPaperFor(showPaper ? null : manuscript.id)}>
                <UiIcon icon={showPaper ? SemIcons.chevronLeft : SemIcons.fileText} size="xs" />{showPaper ? '回到对话' : '稿件'}
              </Button>
            )}
            <HintTooltip label="项目记录" side="bottom">
              <Button type="button" variant="ghost" size="icon-sm" className="bt-icon-btn bt-history" aria-label="项目记录" onClick={showOverview}>
                <UiIcon icon={SemIcons.history} size="sm" />
              </Button>
            </HintTooltip>
            <DropdownMenu>
              <HintTooltip label="更多" side="bottom">
                <DropdownMenuTrigger asChild>
                  <Button type="button" variant="ghost" size="icon-sm" className="bt-icon-btn" aria-label="更多操作">
                    <UiIcon icon={SemIcons.more} size="sm" />
                  </Button>
                </DropdownMenuTrigger>
              </HintTooltip>
              <DropdownMenuContent align="end" className="fm-menu bt-member-menu">
                <DropdownMenuItem className="fm-menu-item" onSelect={() => onProfile(null)}>
                  <UiIcon icon={SemIcons.sliders} size="sm" />资料与配置
                </DropdownMenuItem>
                {sessionId && (
                  <DropdownMenuItem className="fm-menu-item" disabled={running} onSelect={() => resetBotThread(bot.id, projectId)}>
                    <UiIcon icon={SemIcons.plus} size="sm" />新对话
                  </DropdownMenuItem>
                )}
                {sessionId && (
                  <DropdownMenuItem className="fm-menu-item" onSelect={openWorkbench}>
                    <UiIcon icon={SemIcons.external} size="sm" />在工作台打开这段对话
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem className="fm-menu-item" title={`在「${projectName}」里的记录`} onSelect={showOverview}>
                  <UiIcon icon={SemIcons.history} size="sm" />
                  <span className="bt-project-record">
                    在「<span className="fm-menu-text">{projectName}</span>」里的记录
                  </span>
                </DropdownMenuItem>
                {saved && !isArchitect && <DropdownMenuItem className="fm-menu-item" onSelect={onDuplicate}>
                  <UiIcon icon={SemIcons.copy} size="sm" />复制这个 Bot
                </DropdownMenuItem>}
                {saved && <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem className="fm-menu-item" variant="destructive" onSelect={onDelete}>
                    <UiIcon icon={SemIcons.trash} size="sm" />从所有项目删除成员…
                  </DropdownMenuItem>
                </>}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>

        {bot.templateId === 'environment' ? <EnvironmentDesk key={projectId + (target ?? '')} project={projectId}
          crew={dispatch} target={target} details={showTask} text={draft.values.request ?? draft.text}
          change={request => onDraft({ ...draft, assigning: false, text: '', values: { ...draft.values, request } })} />
          : isArchitect ? <ArchitectDesk open={props.onSkills} /> : opening ? (
          <div className="bt-opening">
            <div className="bt-welcome">
              {role}
              <BotBrief recent={recent} idPrefix={pair ? panelId + '-' : undefined} bot={bot} project={project} draft={draft} onDraft={onDraft} sources={sources}
                        note={note} notice={notice} modelPicker={modelPicker}
                        disabled={sendDisabled} running={running} block={block} onStart={startBrief} focusKey={focusKey} />
            </div>
          </div>
        ) : showPaper ? (
          <>
            <BotManuscript key={manuscript.id} bot={bot} runs={lineRuns} extraFor={extraFor}
                           onRevise={() => { setPaperFor(null); setReviseKey((n) => n + 1) }} />
            {notice}
          </>
        ) : (
          <>
            <div className="bt-filter">
              <SegmentedControl value={filter} ariaLabel="筛选任务" onChange={setFilter}
                options={[{ value: 'all', label: '全部' }, { value: 'workbench', label: '工作台派遣' }, { value: 'adopted', label: '已采用' }]} />
              {dispatch.error && <Button variant="ghost" size="xs" onClick={dispatch.reload}>连接中断 · 重试</Button>}
            </div>
            <BotThread previous={memberRuns.filter(r => r.sessionId !== sessionId)} delegated={delegated} target={target} filter={filter} adopted={new Set(projectAdoptions.map(a => a.runId))}
                       renderTask={t => <CrewCard task={t} studio details={() => showTask(t)} handoff={passText} locate={() => returnTask(t)}
                         crew={{ ...dispatch, append: text => returnTask(t, text), seek: seconds => returnTask(t, undefined, seconds) }} />}
                       bot={bot} projectId={projectId} sessionId={sessionId} thread={thread} runs={lineRuns}
                       onSend={canReply ? followUp : undefined}
                       onOverview={showOverview} onOpenWorkbench={openWorkbench} onRetryLast={latest && !running && !sendDisabled ? retryLast : undefined}
                       turns={turns} running={running} extraFor={extraFor} followSignal={followSignal} />
            <div className="bt-composer-zone">
              <div className="bt-entry-mode"><SegmentedControl ariaLabel="委托方式" value={direct ? 'chat' : 'form'}
                options={[{ value: 'chat', label: '直接聊' }, { value: 'form', label: '按表单派单' }]}
                onChange={v => onDraft({ ...draft, assigning: v === 'form' })} /></div>
              {notice}
              {draft.assigning && mode === 'brief' ? (
                <BotBrief recent={null} delegated idPrefix={pair ? panelId + '-' : undefined} bot={bot} project={project}
                  draft={draft} onDraft={onDraft} sources={sources} note={note} notice={null} modelPicker={modelPicker}
                  disabled={sendDisabled} running={running} block={block} onStart={startBrief} focusKey={focusKey} />
              ) : draft.assigning ? (
                <FollowupAssignment bot={bot} project={project} draft={draft} onDraft={onDraft}
                  disabled={sendDisabled || !draft.text.trim()} running={running} onConfirm={startBrief} />
              ) : (
                <BotComposer bot={bot} draftKey={taskKey(projectId, bot.id)} text={draft.text} modelPicker={modelPicker}
                             running={running} canStop={isActiveRun(latest)} stopping={stopping}
                             sendDisabled={sendDisabled} block={block}
                             onSubmit={submit} onStop={stop}
                             focusKey={focusKey + reviseKey}
                             addMenu={[
                               { id: 'assign', label: '分配任务', icon: SemIcons.checkSquare, disabled: running, onSelect: () => onDraft({ ...draft, assigning: true }) },
                               { id: 'asks', label: '改它要问的信息', hint: '资料卡 · 它会问你要什么', icon: SemIcons.sliders, onSelect: () => onProfile('asks') },
                               { id: 'how', label: '换引擎或输出方式', hint: '资料卡 · 它怎么做', icon: SemIcons.settings, onSelect: () => onProfile('how') },
                               ...(sessionId ? [
                                 { id: 'new', label: '开始新对话', hint: '当前对话留在工作台里', icon: SemIcons.plus, separatorBefore: true, disabled: running, onSelect: () => resetBotThread(bot.id, projectId) },
                                 { id: 'open', label: '在工作台打开这段对话', icon: SemIcons.external, onSelect: openWorkbench },
                               ] : []),
                             ]} />
              )}
            </div>
          </>
        )}
      </div>
      {view && (
        <aside id={panelId} ref={side} tabIndex={-1} className={`bt-side bt-${view === 'edit' ? 'sheet' : view}`}
               aria-label={`${member.name} · ${flowOpen ? '执行流' : currentTask ? '派遣详情' : view === 'edit' ? '编辑资料' : handoff ? '分工协作' : '角色资料'}`}>
          {handoff && (
            <BotHandoff key={handoff.id} from={bot} run={handoff} items={items}
                        onPrepare={(ids) => onPrepare(handoff.id, ids)} onClose={closePanel} />
          )}
          {currentTask && <ProjectTaskDetails key={currentTask.taskId} bot={bot} task={currentTask} projectName={projectName}
            crew={dispatch} onChange={dispatch.change} stale={!!dispatch.error} onOpen={() => returnTask(currentTask)}
            onBack={showOverview} onClose={closePanel} />}
          {view === 'overview' && (
            <BotOverview delegated={delegated} dispatchError={dispatch.error} reload={dispatch.reload} onTask={showTask}
                         bot={bot} projectName={projectName} runs={runsOf(allRuns, bot.id).filter((r) => r.projectId === projectId)}
                         adoptions={projectAdoptions} running={running} assigning={!!draft.assigning}
                         onHandoff={showHandoff} onEdit={() => onProfile('who')} onOpenRun={(r) => props.onOpenRun(projectId, r.sessionId)}
                         onAssign={() => { setPaperFor(null); onSwitch(bot.id, true) }} onClose={closePanel} />
          )}
          {view === 'edit' && panel?.view === 'edit' && (
            <BotProfile connections={!isArchitect && <Connections id={registryId(bot, getBotStoreSnapshot().bots)} project={projectId} tracks={tracks} props={props} crew={dispatch} />}
                        key={panel.focus} focus={panel.focus} bot={bot} issues={issues} saveError={saveError}
                        probe={probe} engine={engine} values={draft.values} extra={[draft.intent, draft.text].filter(Boolean).join('\n')}
                        onPatch={(patch) => updateBot(bot.id, patch)} onBack={showOverview} onClose={closePanel}
                        onDuplicate={onDuplicate} onDelete={onDelete} />
          )}
          {flowOpen && sessionId && (
            <BotExecution key={sessionId} label={label} onClose={closePanel} bot={bot} projectId={projectId} sessionId={sessionId}
              thread={thread} runs={lineRuns} task={task} projectName={projectName} adoptedAt={adoptedAt}
              running={running} stopping={stopping} queued={!!active?.queued}
              onCancel={latest && isActiveRun(latest) && !stopping ? () => cancelBotRun(latest) : undefined}
              onOpenWorkbench={openWorkbench} onSend={canReply ? followUp : undefined}
              onRetry={latest && !running && !sendDisabled ? retryLast : undefined} followSignal={followSignal} />
          )}
        </aside>
      )}
    </main>
  )
}

function taskSeconds(task: ProjectBotTask) {
  const time = task.selection?.timeRange?.startMs ?? task.scope?.atMs ?? task.scope?.startMs ?? task.sampleMs
  return time == null ? task.selection?.atSeconds : time / 1000
}

function GlobalMember({ bot, props, error, open, edit, close, duplicate, remove }: {
  bot: Bot; props: BotsPageProps; error: string | null; open: boolean
  edit: () => void; close: () => void; duplicate: () => void; remove: () => void
}) {
  const { probe, view } = useBotEngine(bot)
  const trigger = useRef<HTMLButtonElement>(null)
  const drawer = useRef<HTMLElement>(null)
  const person = identity(bot)
  useEffect(() => {
    if (open) drawer.current?.focus()
  }, [open])
  return <main className="bt-chat" onKeyDown={e => {
    if (open && e.key === 'Escape' && !e.defaultPrevented) { close(); trigger.current?.focus() }
  }}>
    <div className="bt-convo">
      <div className="bt-opening">
        <div className="bt-welcome bt-global-welcome">
          <div className="bt-identity">
            <Button variant="ghost" className="bt-who" ref={trigger} aria-label="资料与配置" aria-expanded={open} onClick={open ? close : edit}>
              <MemberFace bot={bot} size={80} />
              <span className="bt-name"><b>{person.title}</b><UiIcon icon={SemIcons.chevronDown} size="xs" /></span>
            </Button>
          </div>
          {bot.templateId === 'architect' ? <ArchitectDesk open={props.onSkills} /> :
            <>
              <p className="bt-invite">{bot.description || person.specialty}</p>
              <dl className="bt-global-info">
                <div><dt>交付内容</dt><dd>{bot.deliverable || person.specialty}</dd></div>
                <div><dt>执行模型</dt><dd>{bot.engine?.model || bot.engine?.harness || '跟随全局引擎'}</dd></div>
                {!!bot.inputs.length && <div><dt>委托时可提供</dt><dd>{bot.inputs.map(field => field.label).join('、')}</dd></div>}
              </dl>
              <div className="bt-choices">
                <Button size="sm" onClick={edit}><UiIcon icon={SemIcons.sliders} size="sm" />配置与试跑</Button>
                <Button size="sm" variant="outline" onClick={props.onHome}>新建视频项目</Button>
              </div>
              <p className="bt-invite">{bot.templateId === 'environment' ? '选择项目后即可查看授权环境、整理索引和勘景。' : '成员配置可跨项目复用。选择项目后即可连接轨道、派单和查看交付。'}</p>
            </>}
        </div>
      </div>
    </div>
    {open && <aside className="bt-side bt-sheet" ref={drawer} tabIndex={-1} aria-label={person.name + ' · 编辑资料'}>
      <BotProfile bot={bot} onClose={close} onBack={close} focus={null} probe={probe} engine={view} issues={validateBot(bot)}
        values={{}} extra="" saveError={error} onPatch={patch => updateBot(bot.id, patch)} onDuplicate={duplicate} onDelete={remove} />
    </aside>}
  </main>
}
