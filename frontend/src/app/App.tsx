import type { BotSettingsTarget } from '@/features/bots/agents/catalog'
import { AgentProvider } from '@/features/bots/agents/AgentProvider'
import type { Adapter } from '@/features/bots/agents/catalog'
import { notifyRender } from '@/features/settings/model/notifications'
import { onProjectRendered } from '@/features/project/services/projectRenderEvents'
import '@/styles/card-details.css'
import type { WorkflowLaunch } from '@/features/workflow/Workflow'
import { lazy, Suspense, useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { LibraryTabHistory, type LibraryTab } from '@/features/library/libraryTabHistory'
import { useChat } from '@/features/chat/hooks/useChat'
import { launchTheme } from './launch/state'
import { newIdempotencyKey } from '@/api/config'
import { useSessions } from '@/features/chat/hooks/useSessions'
import { NewProjectDialog, type NewProjectState } from '@/features/project/components/NewProjectDialog'
import { errorMessage } from '@/shared/lib/errorMessage'
import { CreationGate, runCreationFlow, suggestProjectName, useProjects } from '@/features/project/hooks/useProjects'
import { useAgentTasks } from '@/features/creation/hooks/useAgentTasks'
import { VIEW_META, type ViewId } from '@/shared/navigation/views'
import { buildAppSearch, historyModeFor, locationFor, readAppLocation, resolveStartView, type AppLocation } from '@/app/appLocation'
import { AppShell } from '@/app/AppShell'
import { IslandPlayback } from './IslandPlayback'
import { usePlaybackProjectId } from '@/shared/hooks/usePreviewPlayback'
import { localActivities, type IslandTarget } from './islandActivity'
import { loadSettings, saveSettings, type Settings } from '@/features/settings/model/settings-model'
import { Home, type StartPayload } from '@/features/home/Home'
import { HomeSendTransition, type HomeArrival } from './HomeSendTransition'
import { prefersReducedMotion } from '@/shared/hooks/useReducedMotion'
import { prepareCreationEntry } from '@/features/creation/services/creationEntry'
import { getSessionDraft, setSessionDraft, useSessionDraft } from '@/features/chat/hooks/useDraftStore'
import { deliverToComposer, type DeliverableAsset } from '@/features/assets/hooks/usePendingAssets'
import { mergePendingDelivery, DRAFT_ATTACHMENT_LIMIT } from '@/app/pendingDelivery'
import { toast } from '@/shared/lib/toast'
import type { WorkbenchHomeTransfer, WorkbenchProps } from '@/features/workbench/Workbench'
import { appendDirectorDraft, prepareDirectorStart, type DraftReveal } from '@/features/workbench/services/agentHandoff'
import { useMemberSync } from '@/features/bots/services/memberProfiles'
import { prepareMember, type MemberTarget } from '@/features/bots/model/members'
import type { BotLaunch, CrewDestination } from '@/features/bots/model/types'
import { ProjectBar } from '@/features/project/components/ProjectBar'
import { EmptyState } from '@/shared/components/fm/EmptyState'
import { LoadingState } from '@/shared/components/fm/LoadingState'
import { ErrorState } from '@/shared/components/fm/ErrorState'
import { publishSignal } from '@/shared/lib/islandSignals'
import type { UpdateSnapshot } from '@/shared/lib/desktopBridge'
import { shouldAutoOpenUpdateModal, updateIslandSignal } from '@/features/settings/model/updateModel'
import { UpdateDialog } from '@/features/settings/components/UpdateDialog'
import { RenderDelivery } from '@/features/creation/RenderDelivery'
import { isTrustedNavMessage } from './navigationMessage'
import { GlobalTooltipBridge } from './GlobalTooltipBridge'
import { TooltipProvider } from '@/shared/ui/tooltip'
import { NavigationGuardProvider } from '@/shared/navigation/NavigationGuardProvider'
import { useNavigationGuard } from '@/shared/navigation/navigationGuardContext'
import { LocalDocumentsBoundary } from '@/shared/local-documents/LocalDocumentsBoundary'
import { installThemeDebug } from '@/app/themeDebug'
import { HOME_KEY, moveSkillChoice } from '@/features/skills/model/skillChoice'
import { setHarnessSelection } from '@/features/harness/hooks/useHarnessSelection'

/**
 * 应用外壳
 *
 *   #app
 *   ├── <aside id="hm-sidebar">     48px 图标轨与可调宽导航
 *   ├── <div id="pane-home">        首页
 *   ├── <div id="pane-flow">        工作台
 *   └── <main id="pane-*">          其余视图
 *
 * AppShell 承载侧栏，导航声明见 shared/navigation/views.ts。
 */

type View = ViewId

/** 窄于 lg（1024px）自动收起侧栏 */
const NARROW_NAV_QUERY = '(max-width: 1023px)'
const WORKBENCH_NAV_QUERY = '(max-width: 1199px)'

const loadWorkbench = () => import('@/features/workbench/Workbench')
const Workbench = lazy(() => loadWorkbench().then(m => ({ default: m.Workbench })))
const ProjectsHome = lazy(() => import('@/features/project/ProjectsHome').then(m => ({ default: m.ProjectsHome })))
const SettingsScreen = lazy(() => import('@/features/settings/SettingsScreen').then((m) => ({ default: m.SettingsScreen })))
const Assets = lazy(() => import('@/features/assets/Assets').then((m) => ({ default: m.Assets })))
const EnvironmentLibrary = lazy(() => import('@/features/library/EnvironmentLibrary'))
const FxLibrary = lazy(() => import('@/features/fx/FxLibrary').then((m) => ({ default: m.FxLibrary })))
const RefLibrary = lazy(() => import('@/features/reference/RefLibrary').then((m) => ({ default: m.RefLibrary })))
const Workflow = lazy(() => import('@/features/workflow/Workflow').then((m) => ({ default: m.Workflow })))
const Bots = lazy(() => import('@/features/bots/Bots').then((m) => ({ default: m.Bots })))

type AppProps = { onReady?: () => void }

export default function App({ onReady }: AppProps) {
  return <LocalDocumentsBoundary><NavigationGuardProvider><AppContent onReady={onReady} /></NavigationGuardProvider></LocalDocumentsBoundary>
}

function LibraryPages({ children }: { children: React.ReactNode }) {
  const [previous, remember] = useState<LibraryTab>()
  return <LibraryTabHistory value={{ previous, remember }}>{children}</LibraryTabHistory>
}

function AppContent({ onReady }: AppProps) {
  useMemberSync()
  const navigation = useNavigationGuard()
  /** 开发调试入口：?view=production&project=token 直接进工作台；普通访问不变。 */
  /* 只在首次渲染读一次：之后会清掉地址栏里的调试参数，深链逻辑仍要用到首次的值 */
  const [{ initialQuery, restoredId }] = useState(() => {
    const initialQuery = new URLSearchParams(window.location.search)
    let restoredId: string | null = null
    if (!['view', 'project', 'session'].some(key => initialQuery.has(key))) {
      const { startup } = loadSettings()
      if (startup === 'last') {
        try { restoredId = localStorage.getItem('fengmotion:last-project') } catch { /* 回到列表 */ }
      }
      if (startup !== 'home') initialQuery.set('view', restoredId ? 'production' : 'conversation')
      if (restoredId) initialQuery.set('project', restoredId)
    }
    return { initialQuery, restoredId }
  })
  /** 启动视图：?view= 参数（认 workbench 等别名）> 首页。
      独立对话页已移除：带 project 的 conversation/chat 深链一律直达该项目工作台；不带 project 时显示项目列表。 */
  const [view, setView] = useState<View>(() => {
    const hasProject = Boolean(initialQuery.get('project'))
    const start = resolveStartView(initialQuery.get('view'), hasProject, (v) => v in VIEW_META, 'home')
    if (start.unknown) console.warn(`[FengMotion] 地址里的 view=${start.unknown} 不认识，已打开${start.view === 'production' ? '工作台' : '默认页面'}`)
    return (start.view === 'conversation' && hasProject ? 'production' : start.view) as View
  })
  const [lastLibraryView, setLastLibraryView] = useState<LibraryTab>(() => {
    const raw = initialQuery.get('view')
    return raw === 'reference' || raw === 'knowledge' || raw === 'environments' ? raw : 'assets'
  })
  /**
   * 制作工作台是**两级**的：
   *   null      → 一级：项目目录（铺满页面）
   *   '<id>'    → 二级：该项目的工作台
   * 用独立的 openProject 而不是复用 view，因为「目录」和「工作台」
   * 共用一个 ViewId（production），但页面完全不同。
   */
  const [openProject, setOpenProject] = useState<string | null>(initialQuery.get('project'))
  const tasks = useAgentTasks()
  const projects = useProjects()
  /**
   * 侧栏 / 列表「新建项目」的同步互斥锁（#12）：双击或两个入口同帧触发时只建一个项目 + 一个会话。
   * 用普通变量而不是 state，因为 `disabled` 要到下一次渲染才生效，挡不住同帧的第二下点击。
   */
  const creationGate = useRef(new CreationGate()).current
  const botCreation = useRef<{ name: string; key: string } | null>(null)
  const [newProject, setNewProject] = useState<NewProjectState | null>(null)
  const openNewProject = () => {
    if (window.matchMedia(NARROW_NAV_QUERY).matches) document.body.classList.add('hm-nav-hidden')
    setNewProject({ name: suggestProjectName(projects.list), projectId: null, busy: false, error: '', requestKey: null })
  }
  const threads = useSessions()
  /* 调试入口：?session=<id> 直达某条会话（配合 ?view=conversation&project=）。
     会话列表加载完成后才认这个 id，否则会被「默认选第一条」的逻辑覆盖掉。 */
  const deepLinkSession = initialQuery.get('session')
  /* 深链只生效一次：原先依赖整个 threads，会话列表每变一次就把用户新选的会话拉回深链那条 */
  const deepLinkConsumed = useRef(false)
  const activeAtStart = useRef(threads.activeId)
  useEffect(() => {
    if (!deepLinkSession || deepLinkConsumed.current) return
    /* 会话列表还没回来时先不动 —— 否则会被「默认选第一条」覆盖掉。
       但列表回来前用户已经手动换了会话，就以用户为准，深链作废。
       所属项目由下方「当前项目跟着打开的对话走」effect 对齐。 */
    if (!threads.sessions.some((s) => s.id === deepLinkSession)) {
      if (threads.activeId && threads.activeId !== deepLinkSession && threads.activeId !== activeAtStart.current) deepLinkConsumed.current = true
      return
    }
    deepLinkConsumed.current = true
    if (threads.activeId !== deepLinkSession) threads.setActiveId(deepLinkSession)
  }, [deepLinkSession, threads])
  /** 当前项目 —— 项目管理组的每个视图都要它 */
  const current = projects.list.find((p) => p.id === openProject) ?? null
  useEffect(() => onProjectRendered(({ projectId, version }) => {
    if (version != null) notifyRender(projectId, version)
  }), [])
  if (view === 'production' && restoredId && openProject === restoredId && !current && !projects.loading && !projects.error) {
    setOpenProject(null)
    setView('conversation')
  }
  useEffect(() => {
    if (view !== 'production' || !current) return
    try { localStorage.setItem('fengmotion:last-project', current.id) } catch { /* 本机存储不可用 */ }
  }, [view, current])
  const currentProjectName = current?.name
  useEffect(() => {
    const pageName = VIEW_META[view].title
    const projectPage = view === 'conversation' || view === 'production' || view === 'render'
    document.title = currentProjectName && projectPage ? `${currentProjectName} · ${pageName} · FengMotion` : `${pageName} · FengMotion`
  }, [view, currentProjectName])
  /** 项目加载完成后读取各项目的已存会话（后端契约 agent.md §2）。
      只读一次/项目：refresh 内部按项目去重，切换视图不会反复打请求。 */
  const refreshSessionsForProjects = threads.refresh
  const loadedProjectIds = projects.list.map((p) => p.id).join(',')
  /** 按需拉取项目会话：首页启动时不并发轰炸全部项目接口，仅在进入业务视图或有当前项目时加载。 */
  useEffect(() => {
    if (projects.loading) return
    if (view === 'home') {
      if (openProject) void refreshSessionsForProjects([openProject])
      return
    }
    for (const id of loadedProjectIds ? loadedProjectIds.split(',') : []) {
      void refreshSessionsForProjects([id])
    }
    // loadedProjectIds 以字符串作依赖：projects.list 每次渲染是新数组，会让 effect 每帧重跑
  }, [projects.loading, loadedProjectIds, refreshSessionsForProjects, view, openProject])
  /* 进入工作台或切换项目时强制重读当前项目的会话列表。 */
  const productionVisible = view === 'production'
  const reloadSessions = threads.reload
  useEffect(() => {
    if (!productionVisible || !openProject) return
    void reloadSessions(openProject)
  }, [productionVisible, openProject, reloadSessions])
  /* 「返回项目目录」：项目列表页已移除，回「我的创作」（对话视图）。
     保留当前选中项目，便于从对话视图一键回工作台。 */
  /** 工作台与对话区共享的当前项目激活会话：
   *  1. 优先读取 threads.activeId（若属于当前 openProject）；
   *  2. 其次恢复该项目上次在工作台明确选择的会话；
   *  3. 再次回退到当前 openProject 下最新活跃的一条会话；
   *  4. 若该项目暂无任何会话，则为 null。
   */
  /** 某项目「该用哪条会话」的唯一规则：当前激活（且属于该项目）→ 该项目上次在工作台用的 → 该项目最新一条。
      工作台、项目总览「打开」、对话页「去工作台」三处共用，避免各自回退到「最新一条」把用户正在看的会话换掉。 */
  const sessionForProject = useCallback((projectId: string | null): string | null => {
    if (!projectId) return null
    const own = (id: string | null | undefined) => !!id && threads.sessions.some((x) => x.id === id && x.projectId === projectId)
    if (own(threads.activeId)) return threads.activeId
    try {
      const saved = localStorage.getItem(`fengmotion:workbench-session:${projectId}`)
      if (own(saved)) return saved
    } catch { /* 忽略存储不可用 */ }
    const projectSessions = threads.sessions
      .filter((s) => s.projectId === projectId)
      .sort((a, b) => b.updatedAt - a.updatedAt)
    return projectSessions[0]?.id ?? null
  }, [threads.activeId, threads.sessions])
  const [botReturnSession, setBotReturnSession] = useState<{ projectId: string; sessionId: string | null } | null>(null)
  /* 离开工作台时自动释放 Bot 返回钉住态，避免日后从首页/工作流/后退回到同项目时被旧钉住会话劫持。 */
  if (view !== 'production' && botReturnSession) setBotReturnSession(null)
  /* 从 Bot「返回工作台」时钉住离开前的会话。会话已被删除、或不属于当前项目时不再钉住，
     按项目常规规则重新选会话，免得工作台一直停在一个不存在的会话上。 */
  const pinnedBotReturn = botReturnSession && botReturnSession.projectId === openProject
    && (botReturnSession.sessionId === null
      || threads.sessions.some((session) => session.id === botReturnSession.sessionId && session.projectId === openProject))
    ? botReturnSession
    : null
  const activeWorkbenchSessionId = useMemo(() => (pinnedBotReturn ? pinnedBotReturn.sessionId : sessionForProject(openProject)),
    [pinnedBotReturn, sessionForProject, openProject])

  /* 当前项目跟着打开的对话走。
     启动时会恢复上次打开的对话，但当前项目（openProject）只认地址栏，于是对话内容显示出来了，
     左栏却没选中、「工作台」也是灰的，非要点一下那条对话才能用。现在对话一确定，就把它所属的项目设为当前项目。
     只在对话所属项目变化时跟一次：之后用户在左栏换项目、或在工作台切项目，不会被拉回去。 */
  const activeSessionProject = threads.sessions.find((s) => s.id === threads.activeId)?.projectId ?? null
  const urlProject = useRef(initialQuery.get('project'))
  const alignSessionProject = useEffectEvent((owner: string | null | undefined) => {
    if (!owner || owner === openProject) return
    /* 地址栏指定了项目（调试直达）时，首次不覆盖它 */
    if (urlProject.current && openProject === urlProject.current) { urlProject.current = null; return }
    setOpenProject(owner)
  })
  // 只响应会话归属变化，手动换项目不回跳。
  useEffect(() => { alignSessionProject(activeSessionProject) }, [activeSessionProject])

  /* 启动时没有上次打开的对话（第一次用、或那条已被删）：会话列表读完后，打开最近活跃的一条。
     只做一次，不在之后用户主动清空选择时又自动选上。 */
  const autoOpened = useRef(false)
  useEffect(() => {
    if (autoOpened.current || projects.loading || threads.loading || threads.sessions.length === 0) return
    /* 会话按项目分批读回：所有项目都读完才判断，否则上次那条可能只是所在项目还没读到 */
    if (!projects.list.every((p) => threads.loadedProjects.has(p.id))) return
    autoOpened.current = true
    if (threads.activeId && threads.sessions.some((s) => s.id === threads.activeId)) return
    /* 地址栏直达的会话已在列表里：交给深链 effect，不在同一帧再选「最新一条」把它顶掉
       （两处同帧各调一次 setActiveId，后调的赢） */
    if (deepLinkSession && threads.sessions.some((s) => s.id === deepLinkSession)) return
    const latest = [...threads.sessions].filter((s) => !s.archived).sort((a, b) => b.updatedAt - a.updatedAt)[0]
    if (latest) threads.setActiveId(latest.id)
  }, [projects.loading, projects.list, threads.loading, threads.loadedProjects, threads.sessions, threads.activeId, threads, deepLinkSession])

  /** 记下某项目在工作台用的会话（键见契约 §5，只写属于该项目的会话） */
  const rememberWorkbenchSession = (projectId: string, sessionId: string) => {
    try { localStorage.setItem(`fengmotion:workbench-session:${projectId}`, sessionId) } catch { /* 忽略存储不可用 */ }
  }
  const handleSelectWorkbenchSession = useCallback((sessionId: string) => {
    threads.setActiveId(sessionId)
    setBotReturnSession(null)
    /* 只把属于当前项目的会话记成该项目的工作台会话：
       只点了项目头（换了 openProject）而激活会话还停在别的项目时，不能把它写进新项目的记忆 */
    const owner = threads.sessions.find((x) => x.id === sessionId)?.projectId
    if (openProject && owner === openProject) rememberWorkbenchSession(openProject, sessionId)
  }, [openProject, threads])

  /* 「返回项目列表」：回到「我的创作」（ProjectsHome），保留当前选中项目。 */
  const openList = useCallback(() => {
    if (activeWorkbenchSessionId) threads.setActiveId(activeWorkbenchSessionId)
    setView('conversation')
  }, [activeWorkbenchSessionId, threads])
  // 复刻页（项目指挥中心）通过 postMessage 请求跨页导航
  const setNavActiveSession = threads.setActiveId
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      // 仅接收当前窗口自身或严格同源（排除 'null' 沙箱源）发来的导航请求，防止外部/沙箱页面触发视图切换
      if (!isTrustedNavMessage(e.origin, window.location.origin, e.source === window)) return
      const d = e.data as { type?: string; id?: string; projectId?: string } | null
      if (!d) return
      if (d.type !== 'fm-nav' || !d.id) return
      navigation.request(() => {
        setBotReturnSession(null)
        if (d.id === '__list') { openList(); return }
        if (d.id === '__home') { setView('home'); return }
        if (d.projectId) setOpenProject(d.projectId)
        const nextView = (d.id === 'conversation' || d.id === 'chat') && d.projectId ? 'production' : d.id
        if (nextView === 'production' && d.projectId) {
          setNavActiveSession(sessionForProject(d.projectId))
        }
        setView(nextView as Parameters<typeof setView>[0])
      })
    }
    window.addEventListener('message', onMsg)
    return () => window.removeEventListener('message', onMsg)
  }, [navigation, openList, sessionForProject, setNavActiveSession])
  const [homeTransfer, setHomeTransfer] = useState<WorkbenchHomeTransfer | null>(null)
  const [draftReveal, setDraftReveal] = useState<DraftReveal | null>(null)
  if (draftReveal && (view !== 'production' || draftReveal.projectId !== openProject || draftReveal.sessionId !== activeWorkbenchSessionId)) {
    setDraftReveal(null)
  }
  // 动效只留一份文本摘要和起点。工作台消费交接时可以立即上传、发送，不必等动画。
  const [arrival, setArrival] = useState<HomeArrival | null>(null)
  const finishArrival = useCallback(() => setArrival(null), [])
  if (arrival && (view !== 'production' || arrival.projectId !== openProject || arrival.sessionId !== activeWorkbenchSessionId)) {
    setArrival(null)
  }
  // 离开工作台时清掉未消费的首页交接，防止跨视图残留后回到工作台误自动发送。
  if (view !== 'production' && homeTransfer) setHomeTransfer(null)
  else if (homeTransfer?.agentTextVersion != null && (homeTransfer.projectId !== openProject || homeTransfer.sessionId !== activeWorkbenchSessionId)) {
    setHomeTransfer(null)
  }
  const [botProject, setBotProject] = useState<string | null>()
  const [crewDestination, setCrewDestination] = useState<CrewDestination>()
  if (view !== 'production' && crewDestination) setCrewDestination(undefined)
  // 跨页面点名只切换初始对话，不创建成员或提交委托。
  const [initialPartner, setInitialPartner] = useState<string>()
  if (view !== 'bots' && initialPartner) setInitialPartner(undefined)
  const [botLaunch, setBotLaunch] = useState<BotLaunch>()
  const [botTurn, setBotTurn] = useState<{ projectId?: string | null; requestId: string }>()
  if (view !== 'bots' && botTurn) setBotTurn(undefined)
  // 仅工作台内明确选择的那一次使用目标，日后从导航打开仍按 Bot 自己的偏好恢复。
  if (view !== 'bots' && botLaunch) setBotLaunch(undefined)
  const [workflowLaunch, setWorkflowLaunch] = useState<WorkflowLaunch | null>(null)
  if (view !== 'methods' && workflowLaunch) setWorkflowLaunch(null)
  const homeStarting = useRef(false)
  const homePreparedProject = useRef<string | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsMounted, setSettingsMounted] = useState(false)
  /* 设置弹窗不是由 DialogTrigger 打开的，关闭后焦点会掉到 body：记下打开前的焦点，关闭时还回去 */
  const settingsReturnFocus = useRef<HTMLElement | null>(null)
  const [botSettings, setBotSettings] = useState<BotSettingsTarget>()
  const [showUpdates, setShowUpdates] = useState(false)
  const openSettings = () => {
    settingsReturnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setSettingsMounted(true)
    setSettingsOpen(true)
  }
  const openBotSettings = (target: BotSettingsTarget) => {
    setBotSettings(target)
    openSettings()
  }
  const closeSettings = useCallback(() => {
    setSettingsOpen(false)
    setBotSettings(undefined)
    setShowUpdates(false)
    const el = settingsReturnFocus.current
    settingsReturnFocus.current = null
    /* 弹窗有退场动画，卸载后 Radix 才把焦点交给 body：等弹窗真正离开 DOM 再还焦点（最多等 600ms） */
    const startedAt = performance.now()
    const tick = () => {
      if (document.querySelector('.set-dlg') && performance.now() - startedAt < 600) { window.requestAnimationFrame(tick); return }
      if (document.activeElement === document.body || document.activeElement === null) {
        const target = el?.isConnected && el.offsetParent !== null && !el.closest('[inert]')
          ? el : document.querySelector<HTMLElement>('.hm-sidebar-restore')
        target?.focus()
      }
    }
    window.requestAnimationFrame(tick)
  }, [])
  const [settings, applySettings] = useState<Settings>(() => {
    const settings = loadSettings()
    return { ...settings, theme: launchTheme(settings, matchMedia('(prefers-color-scheme: dark)').matches) }
  })
  const [settingsPersisted, setSettingsPersisted] = useState(true)
  const setSettings = useCallback((next: Settings) => {
    applySettings(next)
    setSettingsPersisted(saveSettings(next))
  }, [applySettings, setSettingsPersisted])
  /* 更新状态文案。只在桌面壳里有；浏览器/开发态恒为 null。
     有值时在页面顶部显示一条窄条 —— 用户必须能看到「有新版本」，
     否则更新检查等于没做（主进程早就发状态，但此前没人接收）。 */
  const [updateStatus, setUpdateStatus] = useState<string | null>(null)
  const [updateSnapshot, setUpdateSnapshot] = useState<UpdateSnapshot | null>(null)
  const [updateModalOpen, setUpdateModalOpen] = useState(false)
  const updateSnapshotRef = useRef<UpdateSnapshot | null>(null)
  const chat = useChat()
  /** 切视图**不清**项目上下文：项目管理组的子视图（素材/交付）都挂在
      当前项目上；要回列表就走 openList()（项目条上的「全部项目」或总览的返回）。 */
  const go = (v: string) => {
    /* 窄窗下侧栏是临时唤出的：选完去处就收回，不让它一直遮挡内容 */
    if (window.matchMedia(NARROW_NAV_QUERY).matches) document.body.classList.add('hm-nav-hidden')
    if (v === 'assets' || v === 'reference' || v === 'knowledge' || v === 'environments') setLastLibraryView(v)
    if (v !== view) navigation.request(() => {
      setView(v as View)
    })
  }
  const openCreation = (id: string) => navigation.request(() => {
    setBotReturnSession(null)
    if (window.matchMedia(NARROW_NAV_QUERY).matches) document.body.classList.add('hm-nav-hidden')
    setOpenProject(id)
    threads.setActiveId(sessionForProject(id))
    setView('production')
  })

  const inWorkbench = view === 'production'
  const compactNavQuery = inWorkbench ? WORKBENCH_NAV_QUERY : NARROW_NAV_QUERY
  const navPreference = inWorkbench ? 'fengmotion:workbench-nav-hidden' : 'fengmotion:nav-hidden'
  const activeProject = view === 'bots' && botProject !== undefined ? botProject ?? undefined : current?.id
  const directorSession = activeProject === openProject ? activeWorkbenchSessionId : sessionForProject(activeProject ?? null)
  /** 项目相同也可能已经切换对话。每次导航或换会话均使旧的异步交接失效。 */
  const locationRef = useRef({ view, openProject, activeProject, directorSession })
  useLayoutEffect(() => {
    locationRef.current = { view, openProject, activeProject, directorSession }
  }, [view, openProject, activeProject, directorSession])
  /**
   * 侧栏「新建创作」与项目列表「新建项目」共用的创建流程（#12 / #24）：
   * 同步锁保证至多一个在途创建；项目建好但会话失败时保留 projectId 供重试；
   * 用户在等待期间切走则只建不导航。
   */
  const startBlankCreation = async (name: string) => {
    if (!newProject || !creationGate.tryAcquire()) return
    // 创建可能已落盘但响应丢失。同一次命名确认重试时复用请求键，改名则另起一次。
    const requestKey = newProject.name === name && newProject.requestKey ? newProject.requestKey : newIdempotencyKey()
    setNewProject({ ...newProject, name, requestKey, busy: true, error: '' })
    const origin = { ...locationRef.current }
    try {
      await runCreationFlow({
        pendingProjectId: newProject.projectId,
        setPendingProjectId: projectId => setNewProject(prev => prev && { ...prev, projectId }),
        createProject: (onCreated) => projects.createBlank(name, onCreated, requestKey),
        createSession: (projectId) => threads.create({ projectId, projectSetup: newProject.projectId ? 'retry' : 'create' }),
        isStale: () => {
          const now = locationRef.current
          return now.view !== origin.view || now.openProject !== origin.openProject
        },
        navigate: ({ projectId, sessionId }) => {
          setBotReturnSession(null)
          setSessionDraft(projectId, sessionId, { intentAction: 'modify' })
          setOpenProject(projectId)
          threads.setActiveId(sessionId)
          rememberWorkbenchSession(projectId, sessionId)
          setView('production')
        },
      })
      setNewProject(null)
    } catch (e) {
      setNewProject(prev => prev && { ...prev, busy: false, error: errorMessage(e, '创建失败，请重试。') })
    } finally {
      creationGate.release()
    }
  }
  const toggleNav = () => {
    const hidden = document.body.classList.toggle('hm-nav-hidden')
    if (window.matchMedia(compactNavQuery).matches) return
    try { localStorage.setItem(navPreference, hidden ? '1' : '0') } catch { /* 隐私模式下忽略 */ }
  }
  useEffect(() => {
    const mq = window.matchMedia(compactNavQuery)
    const apply = () => {
      if (document.body.classList.contains('wb-fullscreen-active')) return
      if (mq.matches) { document.body.classList.add('hm-nav-hidden'); return }
      let saved = inWorkbench
      try {
        const value = localStorage.getItem(navPreference)
        if (value !== null) saved = value === '1'
      } catch { /* 保留当前视图的默认宽度 */ }
      document.body.classList.toggle('hm-nav-hidden', saved)
    }
    apply()
    mq.addEventListener('change', apply)
    return () => mq.removeEventListener('change', apply)
  }, [compactNavQuery, inWorkbench, navPreference])
  /** 切主题：短暂加上 theme-switching，期间全局禁用过渡，各区块同一帧换色（样式见 styles/theme-v3.css） */
  const changeTheme = useCallback((theme: Settings['theme'], keepFollow = false) => {
    document.documentElement.classList.add('theme-switching')
    applySettings((prev) => {
      const next = { ...prev, theme, followSystemTheme: keepFollow ? prev.followSystemTheme : false }
      setSettingsPersisted(saveSettings(next))
      return next
    })
    window.setTimeout(() => document.documentElement.classList.remove('theme-switching'), 320)
  }, [applySettings, setSettingsPersisted])

  /** 跟随系统明暗主题：开启后随操作系统偏好在深色与浅色间实时切换 */
  useEffect(() => {
    if (!settings.followSystemTheme || typeof window === 'undefined' || !window.matchMedia) return
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const sync = () => {
      const target: Settings['theme'] = mq.matches ? 'dark' : 'light'
      applySettings((prev) => {
        if (!prev.followSystemTheme || prev.theme === target) return prev
        const next = { ...prev, theme: target }
        setSettingsPersisted(saveSettings(next))
        return next
      })
    }
    sync()
    mq.addEventListener('change', sync)
    return () => mq.removeEventListener('change', sync)
  }, [settings.followSystemTheme])

  // studio-shell 控制侧栏与主区尺寸，homeon 控制首页纸片样式。
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', settings.theme)
    document.body.classList.add('studio-shell')   // 本产品所有视图都在 shell 内
    /* 侧栏隐藏状态的恢复见上方「窄窗自动收起」effect */
    document.body.classList.toggle('flowon', view === 'production')
  }, [view, settings.theme])
  /* 视图 / 项目 / 会话 ⇄ 地址栏（J1-4）：刷新或 Electron 重载回到原处，不再按 startView 掉回首页。
     换视图 pushState（可后退），同视图换项目/会话 replaceState；拼装规则见 app/appLocation.ts。
     首屏仍由 initialQuery 读入（上方 view / openProject / deepLinkSession）。 */
  const sessionInUrl = view === 'production' ? activeWorkbenchSessionId : threads.activeId
  // 从资源库返回具体创作位置，而不是再次寻找项目与会话。仅记录真实创作页。
  const [creationReturn, setCreationReturn] = useState<AppLocation | null>(null)
  if (view === 'home' || view === 'conversation' || view === 'production') {
    const here = locationFor({ view, project: openProject, session: sessionInUrl ?? null })
    if (creationReturn?.view !== here.view || creationReturn.project !== here.project || creationReturn.session !== here.session) {
      setCreationReturn(here)
    }
  }
  const returnLocation = creationReturn ?? (current
    ? locationFor({ view: 'production', project: current.id, session: activeWorkbenchSessionId }) : null)
  const resourceView = ['assets', 'knowledge', 'environments', 'reference', 'methods', 'bots'].includes(view)
  const returnToCreation = resourceView && returnLocation ? {
    label: returnLocation.view === 'home' ? '首页'
      : projects.list.find((project) => project.id === returnLocation.project)?.name ?? '我的创作',
    onReturn: () => navigation.request(() => {
      if (window.matchMedia(NARROW_NAV_QUERY).matches) document.body.classList.add('hm-nav-hidden')
      setOpenProject(returnLocation.project)
      if (view === 'bots' && returnLocation.view === 'production' && returnLocation.project) {
        setBotReturnSession({ projectId: returnLocation.project, sessionId: returnLocation.session })
      } else setBotReturnSession(null)
      if (returnLocation.session) threads.setActiveId(returnLocation.session)
      const nextView = returnLocation.view === 'conversation' && returnLocation.project ? 'production' : returnLocation.view
      setView(nextView as View)
    }),
  } : undefined
  const deliveryTarget = resourceView && returnLocation?.project && returnLocation.session
    && threads.sessions.some((session) => session.id === returnLocation.session && session.projectId === returnLocation.project)
    && projects.list.some((project) => project.id === returnLocation.project) ? returnLocation : null
  const { draft: targetDraft } = useSessionDraft(deliveryTarget?.project, deliveryTarget?.session)
  const deliveryCapacity = deliveryTarget ? {
    limit: DRAFT_ATTACHMENT_LIMIT, existing: targetDraft.attachments.map((a) => a.assetId),
  } : undefined
  const deliveryProjectName = projects.list.find((project) => project.id === deliveryTarget?.project)?.name
  const deliverySessionName = threads.sessions.find((session) => session.id === deliveryTarget?.session)?.title
  const deliveryTargetLabel = deliveryTarget ? (deliveryProjectName === deliverySessionName
    ? deliveryProjectName : [deliveryProjectName, deliverySessionName].filter(Boolean).join(' / ')) : undefined
  const focusDeliveredDraft = useRef(false)
  useEffect(() => {
    if (view !== 'production' || !focusDeliveredDraft.current) return
    const startedAt = performance.now()
    let frame = 0
    const focus = () => {
      // 输入组件异步挂在 Shadow DOM；等待真实 textarea 就绪再交还焦点。
      const surface = document.querySelector<HTMLElement>('.fw-compose [data-motion-surface]')
      const input = surface?.shadowRoot?.querySelector<HTMLTextAreaElement>('textarea')
        ?? document.querySelector<HTMLTextAreaElement>('.fw-compose textarea')
      if (input && !input.disabled && !document.querySelector('[aria-modal="true"]')) {
        input.focus()
        focusDeliveredDraft.current = false
      } else if (performance.now() - startedAt < 2000) frame = window.requestAnimationFrame(focus)
      else focusDeliveredDraft.current = false
    }
    frame = window.requestAnimationFrame(focus)
    return () => window.cancelAnimationFrame(frame)
  }, [view, threads.activeId])
  const deliverPending = (items: DeliverableAsset[]): boolean => {
    if (!deliveryTarget) {
      const delivered = deliverToComposer(items)
      if (!delivered) toast('请先在「我的创作」打开一个项目，再添加资源。待发送清单已保留。')
      return delivered
    }
    if (navigation.hasUnsaved()) {
      toast('请先保存或放弃当前更改，再添加到工作台。待发送清单已保留。')
      return false
    }
    const existing = getSessionDraft(deliveryTarget.project, deliveryTarget.session)
    const merged = mergePendingDelivery(existing.attachments, items)
    if (!merged.ok) { toast(merged.reason); return false }
    setSessionDraft(deliveryTarget.project, deliveryTarget.session, { attachments: merged.attachments })
    focusDeliveredDraft.current = true
    setOpenProject(deliveryTarget.project)
    threads.setActiveId(deliveryTarget.session)
    setView('production')
    toast(merged.added ? `已添加 ${merged.added} 项到输入框，尚未发送` : '所选资源已在输入框中，尚未发送')
    return true
  }
  const lastLocation = useRef<AppLocation | null>(null)
  const urlFor = (loc: AppLocation) => `${window.location.pathname}${buildAppSearch(loc, window.location.search)}${window.location.hash}`
  useEffect(() => {
    // 列表仍在内存里记住焦点项目。带项目的 conversation 地址是旧版工作台深链。
    const next = view === 'conversation'
      ? { view, project: null, session: null }
      : locationFor({ view, project: openProject, session: sessionInUrl ?? null })
    const mode = historyModeFor(lastLocation.current, next)
    lastLocation.current = next
    if (mode === 'none') return
    const url = urlFor(next)
    if (url === `${window.location.pathname}${window.location.search}${window.location.hash}`) return
    if (mode === 'push') window.history.pushState(window.history.state, '', url)
    else window.history.replaceState(window.history.state, '', url)
  }, [view, openProject, sessionInUrl])
  /* 浏览器 / 壳的后退前进：地址已经变了。有未保存内容时先把地址改回当前处，再交给离开守卫；
     用户选「留下」就停在原处，选「放弃 / 保存后离开」才切过去。 */
  const setActiveSession = threads.setActiveId
  useEffect(() => {
    const onPop = () => {
      const read = readAppLocation(window.location.search)
      const rawView = read?.view ?? 'home'
      const normalizedView = (rawView === 'conversation' || rawView === 'chat') && read?.project ? 'production' : rawView
      const target = locationFor({ view: normalizedView in VIEW_META ? normalizedView : 'home', project: read?.project ?? null, session: read?.session ?? null })
      const here = lastLocation.current
      if (navigation.hasUnsaved() && here) window.history.pushState(window.history.state, '', urlFor(here))
      navigation.request(() => {
        setBotReturnSession(null)
        lastLocation.current = target
        window.history.replaceState(window.history.state, '', urlFor(target))
        if (target.project) setOpenProject(target.project)
        if (target.session) setActiveSession(target.session)
        setView(target.view as View)
      })
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [navigation, setActiveSession])
  /** 开发构建挂 window.__fengmotionTheme，给三主题验收用（契约见 app/themeDebug.ts）；生产构建不挂 */
  useEffect(() => {
    if (!import.meta.env.DEV) return
    return installThemeDebug((theme) => {
      document.documentElement.classList.add('theme-switching')
      setSettings({ ...settings, theme })
      window.setTimeout(() => document.documentElement.classList.remove('theme-switching'), 320)
    })
  }, [settings, setSettings])

  const [entering, setEntering] = useState(Boolean(onReady))
  useEffect(() => {
    if (!entering || projects.loading) return
    const frame = requestAnimationFrame(() => {
      setEntering(false)
      onReady?.()
    })
    return () => cancelAnimationFrame(frame)
  }, [entering, onReady, projects.loading])

  /**
   * 订阅桌面壳的更新状态。
   *
   * 壳的 preload 可能没有这个通道（老版本），所以按可选处理：
   * 拿不到就什么都不做，不报错。
   */
  useEffect(() => {
    const bridge = typeof window === 'undefined' ? undefined : window.fengmotion
    if (!bridge) return
    const applySnapshot = (next: UpdateSnapshot) => {
      const prev = updateSnapshotRef.current
      updateSnapshotRef.current = next
      setUpdateSnapshot(next)
      publishSignal(updateIslandSignal(next))
      // 自动检查永不直接弹出弹窗，只在灵动岛轻提醒；手动检查发现新版时自动打开弹窗。
      if (shouldAutoOpenUpdateModal(prev, next)) {
        setUpdateModalOpen(true)
      } else if (next.source === 'manual' && prev?.phase === 'checking' && next.phase === 'up-to-date') {
        toast(`当前已是最新版本 v${next.currentVersion}`)
      } else if (next.source === 'manual' && prev?.phase === 'checking' && next.phase === 'error') {
        setUpdateModalOpen(true)
      }
    }
    if (bridge.onUpdateState) {
      const off = bridge.onUpdateState(applySnapshot)
      void bridge.getUpdateState?.().then((initial) => {
        if (initial) applySnapshot(initial)
      }).catch(() => undefined)
      return off
    }
    if (!bridge.onUpdateStatus) return
    return bridge.onUpdateStatus((message) => {
      setUpdateStatus(message)
      const progress = message.match(/^正在下载更新 (\d+)%/)
      publishSignal({ id: 'update', source: 'system', destination: 'update',
        stage: /失败/.test(message) ? '更新下载失败' : message,
        status: progress ? 'running' : /失败/.test(message) ? 'failed' : /发现新版本/.test(message) ? 'waiting' : 'done',
        progress: progress ? Number(progress[1]) / 100 : undefined })
    })
  }, [])

  const handleCheckUpdates = useCallback(() => {
    const bridge = typeof window === 'undefined' ? undefined : window.fengmotion
    if (!bridge?.checkForUpdates) return
    void bridge.checkForUpdates().catch((err) => {
      toast(`检查更新失败：${errorMessage(err, '请稍后重试')}`)
    })
  }, [])

  const handleDownloadUpdate = useCallback((autoRestart: boolean) => {
    const bridge = typeof window === 'undefined' ? undefined : window.fengmotion
    if (!bridge?.downloadUpdate) return
    void bridge.downloadUpdate({ autoRestart }).catch((err) => {
      toast(`下载更新失败：${errorMessage(err, '请稍后重试')}`)
    })
  }, [])

  const handleCancelUpdateDownload = useCallback(() => {
    void window.fengmotion?.cancelUpdateDownload?.().catch(() => undefined)
  }, [])

  const handleSetUpdateAutoRestart = useCallback((enabled: boolean) => {
    void window.fengmotion?.setUpdateAutoRestart?.(enabled).catch(() => undefined)
  }, [])

  const handleQuitAndInstall = useCallback(() => {
    void window.fengmotion?.quitAndInstall?.().catch((err) => {
      toast(`未能启动安装：${errorMessage(err, '请手动前往 GitHub Releases 下载')}`)
    })
  }, [])

  const handleOpenReleasePage = useCallback(() => {
    void window.fengmotion?.openReleasePage?.()
  }, [])

  /** 界面字号：同步到根属性，作用于全局与对话正文阅读尺度 */
  useEffect(() => {
    if (settings.fontScale === 'normal') {
      delete document.documentElement.dataset.fontScale
    } else {
      document.documentElement.dataset.fontScale = settings.fontScale
    }
  }, [settings.fontScale])

  /** 减弱动效：手动开启时压平全局动画/过渡（CSS 见 settings.css） */
  useEffect(() => {
    document.documentElement.dataset.motion = settings.reduceMotion ? 'reduce' : 'normal'
  }, [settings.reduceMotion])

  /** 制作工作台：必须有当前项目（列表已归项目管理，这里不再兼当目录） */
  const isFlow = view === 'production' && current !== null
  const playbackProject = usePlaybackProjectId()
  const keepPreview = current?.id === playbackProject
  /** production 无项目时不再落项目列表（已移除），回对话视图 */
  const isCatalog = false
  const SUB_VIEWS = ['assets', 'render']
  const isSub = SUB_VIEWS.includes(view as string)

  const activities = useMemo(() => localActivities(chat.messages, tasks.records, openProject, tasks.cancel), [chat.messages, tasks.records, openProject, tasks.cancel])
  const [activityRound, setActivityRound] = useState<WorkbenchProps['activityRound']>(null)
  if (activityRound && (view !== 'production' || activityRound.projectId !== openProject)) setActivityRound(null)
  const openMember = (target: MemberTarget, excerpt?: string) => {
    navigation.request(() => {
      const project = projects.list.find(p => p.id === target.projectId)
      if (!project) return
      const launch = prepareMember(target, project, excerpt)
      if (typeof launch === 'string') { toast(launch); return }
      if (window.matchMedia(NARROW_NAV_QUERY).matches) document.body.classList.add('hm-nav-hidden')
      setBotLaunch(launch)
      setView('bots')
    })
  }
  const openActivity = ({ projectId, sessionId, messageId, version, approvalId, workflowId, botId, registryId, taskId, trackId, repository, destination }: IslandTarget) => {
    if (destination === 'update') {
      if (updateSnapshotRef.current) setUpdateModalOpen(true)
      else { setShowUpdates(true); openSettings() }
      return
    }
    if (repository || (destination === 'methods' && !workflowId)) {
      navigation.request(() => {
        setWorkflowLaunch({ projectId: projectId ?? '', skills: true, repository })
        setView('methods')
      })
      return
    }
    if (destination === 'assets' || destination === 'reference') {
      navigation.request(() => {
        if (destination === 'assets') setOpenProject(projectId)
        setView(destination)
      })
      return
    }
    if (!projectId || !projects.list.some(p => p.id === projectId)) return
    navigation.request(() => {
      if (window.matchMedia(NARROW_NAV_QUERY).matches) document.body.classList.add('hm-nav-hidden')
      if (registryId) {
        setBotLaunch({ view: 'crew', projectId, registryId, taskId, trackId, sessionId: sessionId ?? undefined })
        setView('bots')
      } else if (botId) {
        setBotLaunch({ view: 'chat', projectId, botId })
        setView('bots')
      } else if (workflowId) {
        setWorkflowLaunch({ projectId, workflowId })
        setView('methods')
      } else {
        const own = sessionId && threads.sessions.some(s => s.projectId === projectId && s.id === sessionId)
        setBotReturnSession(null)
        setOpenProject(projectId)
        threads.setActiveId(own ? sessionId : sessionForProject(projectId))
        if (own) rememberWorkbenchSession(projectId, sessionId)
        if (version) {
          setActivityRound({ projectId, version })
        } else if (approvalId && sessionId) {
          setActivityRound({ projectId, sessionId, messageId: 'approval:' + approvalId })
        } else setActivityRound(own && messageId ? { projectId, sessionId, messageId } : null)
        setView('production')
      }
    })
  }

  const openFromNotification = useEffectEvent((id: string, target?: import('@/shared/lib/desktopBridge').TaskLocation) => {
    closeSettings()
    if (target?.version) {
      openActivity({ projectId: id, version: target.version })
    } else if (target?.sessionId && threads.sessions.some(s => s.projectId === id && s.id === target.sessionId)) {
      openActivity({ projectId: id, sessionId: target.sessionId, messageId: target.messageId, approvalId: target.approvalId })
    } else openCreation(id)
  })
  useEffect(() => window.fengmotion?.onOpenProject?.((id, target) => openFromNotification(id, target)), [])

  const checkLeave = () => {
    if (navigation.hasUnsaved() || navigation.getSnapshot()) throw new Error('当前编辑还没有保存，请先保存或放弃更改。')
  }
  const adapter: Adapter = {
    openTurn: ({ actor, projectId, requestId }) => navigation.request(() => {
      if (projectId && !projects.list.some(project => project.id === projectId)) return
      if (window.matchMedia(NARROW_NAV_QUERY).matches) document.body.classList.add('hm-nav-hidden')
      setBotProject(projectId ?? null)
      setBotTurn(actor === 'global' ? { projectId, requestId } : undefined)
      setBotLaunch(actor === 'environment' && projectId ? { view: 'crew', registryId: 'environment', projectId, taskId: requestId } : undefined)
      setView('bots')
    }),
    scope: { view, projectId: activeProject, sessionId: directorSession, projects: projects.list.map(({ id, name }) => ({ id, name })),
      theme: settings.theme, followSystemTheme: settings.followSystemTheme },
    theme: (theme, follow) => {
      if (follow) setSettings({ ...settings, theme, followSystemTheme: true })
      else changeTheme(theme)
    },
    navigate: (next, id, focus) => {
      checkLeave()
      if (id && next === 'production') { openCreation(id); return }
      if (id) setOpenProject(id)
      if (focus === 'environment' && id) setBotLaunch({ view: 'crew', projectId: id, registryId: 'environment' })
      go(next)
    },
    openBotSettings,
    settings: updates => {
      setShowUpdates(updates)
      openSettings()
    },
    create: async (name, step) => {
      checkLeave()
      if (!creationGate.tryAcquire()) throw new Error('正在创建项目，请稍后再试。')
      const origin = locationRef.current
      try {
        step('1 / 2　创建项目')
        if (botCreation.current?.name !== name) botCreation.current = { name, key: newIdempotencyKey() }
        const project = await projects.createBlank(name, undefined, botCreation.current.key)
        botCreation.current = null
        step('2 / 2　准备工作台会话')
        const result = await threads.create({ projectId: project.id, projectSetup: 'create' })
        if (result.error || !result.session || result.session.origin !== 'server' || result.session.projectId !== project.id) {
          throw new Error('项目已建好，会话未能创建。请从「我的创作」打开它。')
        }
        const sessionId = result.session.id
        setSessionDraft(project.id, sessionId, { intentAction: 'modify' })
        rememberWorkbenchSession(project.id, sessionId)
        if (locationRef.current !== origin || navigation.hasUnsaved()) return '已创建，保留当前页面'
        setBotReturnSession(null)
        setOpenProject(project.id)
        threads.setActiveId(sessionId)
        setView('production')
        return '已创建并打开'
      } finally { creationGate.release() }
    },
    compose: async (projectId, text, send, step) => {
      const origin = locationRef.current
      const checkCurrent = () => {
        checkLeave()
        if (locationRef.current !== origin || projectId !== origin.activeProject) {
          throw new Error('页面、项目或会话已变化，未交给导演。')
        }
      }
      checkCurrent()
      const transfer = send ? await prepareDirectorStart(projectId, text, { create: threads.create, checkCurrent, step }) : null
      checkCurrent()
      const sessionId = transfer?.sessionId ?? origin.directorSession
      step(transfer ? '交给项目导演' : '追加到草稿')
      if (transfer) {
        setHomeTransfer(transfer)
      } else {
        const target = { projectId, sessionId }
        appendDirectorDraft(target, text)
        setDraftReveal(target)
      }
      if (window.matchMedia(WORKBENCH_NAV_QUERY).matches) document.body.classList.add('hm-nav-hidden')
      setOpenProject(projectId)
      setBotReturnSession(sessionId ? null : { projectId, sessionId })
      threads.setActiveId(sessionId)
      if (sessionId) rememberWorkbenchSession(projectId, sessionId)
      setView('production')
      return send ? '已交给工作台，发送与制作状态见导演区' : '已预填，尚未发送'
    },
  }

  return (
    <AgentProvider adapter={adapter}>
    <TooltipProvider delayDuration={180} skipDelayDuration={260}>
      <AppShell view={view as ViewId} onNavigate={go}
                onOpenLibrary={() => go(lastLibraryView)}
                theme={settings.theme}
                onChangeTheme={changeTheme}
                onOpenSettings={openSettings}
                settingsOpen={settingsOpen}
                returnToCreation={returnToCreation}
                onDeliverPending={deliverPending}
                deliveryTargetLabel={deliveryTargetLabel}
                deliveryCapacity={deliveryCapacity}
                onToggleNav={toggleNav}
                projects={projects.list}
                projectStatus={projects.loading ? 'loading' : projects.error ? 'failed' : 'ready'}
                onRetryProjects={() => void projects.refresh()}
                openProject={openProject}
                onOpenProject={openCreation}
                activities={activities}
                onOpenActivity={openActivity}
                onActivitySettled={() => void projects.refresh()}
                memberProjectId={view === 'bots' ? botProject : view === 'production' ? openProject : undefined}
                onOpenMember={openMember}
                onOpenPartner={id => navigation.request(() => {
                  if (window.matchMedia(NARROW_NAV_QUERY).matches) document.body.classList.add('hm-nav-hidden')
                  setInitialPartner(id)
                  setView('bots')
                })}
                onNewProject={openNewProject}>

        {/* 首页「开始」即发送：先建真实项目/会话并交接草稿与附件，统一进入工作台并在就绪后自动发送一次。 */}
        {view === 'home' && (
          <div id="pane-home">
            <Home projects={projects.list} skipEntrance={entering}
                  onStart={async (payload: StartPayload) => {
              if (homeStarting.current) return false
              homeStarting.current = true
              const source = document.querySelector<HTMLElement>('#pane-home .hf-composer')
              // 与创建请求并行预取工作台和对话分包，不阻塞创建和发送。
              void Promise.allSettled([loadWorkbench(), import('@/features/workbench/components/console/WorkbenchConsole')])
              try {
                const project = payload.workdir ? projects.list.find((p) => p.path === payload.workdir!.path) : null
                let projectId: string | null = project?.id ?? null
                let sessionId: string
                if (payload.intent === 'create' || !projectId) {
                  const prepared = await prepareCreationEntry({
                    projectId: projectId ?? homePreparedProject.current, title: payload.draft,
                  }, {
                    createProject: () => projects.createBlank(payload.draft.trim().split('\n')[0]?.slice(0, 32) || undefined),
                    createSession: (args) => threads.create({ ...args, firstText: payload.draft, workdir: payload.workdir }),
                    onProjectReady: (id) => { if (!projectId) homePreparedProject.current = id },
                  })
                  projectId = prepared.projectId
                  sessionId = prepared.sessionId
                } else {
                  const result = await threads.create({ projectId, firstText: payload.draft, workdir: payload.workdir })
                  if (result.error || !result.session) throw new Error(result.error || '对话尚未准备好，请重试。')
                  sessionId = result.session.id
                }
                // 等待中离开首页，不能让旧回调把用户拉回工作台或清空新草稿。
                if (source && !source.isConnected) {
                  homePreparedProject.current = null
                  return false
                }
                if (source && !prefersReducedMotion()) {
                  setArrival({
                    projectId, sessionId, origin: source.getBoundingClientRect(),
                    text: payload.draft.trim().slice(0, 140), count: payload.attachments.length,
                  })
                }
                // 首页选的引擎、模型、推理强度与技能交给新会话：避免用户在首页切了引擎进工作台却被静默忽略
                const engine = payload.harness?.id ? {
                  harness: payload.harness.id,
                  model: payload.harness.model || undefined,
                  reasoningEffort: payload.harness.reasoningEffort,
                } : undefined
                if (engine) setHarnessSelection(engine)
                moveSkillChoice(HOME_KEY, sessionId)
                // Hand the draft over; Workbench RightPanel auto-sends it once when ready.
                setBotReturnSession(null)
                setSessionDraft(projectId, sessionId, { text: payload.draft, intentAction: payload.intent === 'create' ? 'modify' : 'query' })
                setHomeTransfer({ projectId, sessionId, draft: payload.draft, files: payload.attachments, intent: payload.intent, engine })
                setOpenProject(projectId)
                threads.setActiveId(sessionId)
                rememberWorkbenchSession(projectId, sessionId)
                setView('production')
                homePreparedProject.current = null
              } finally { homeStarting.current = false }
            }} />
          </div>
        )}

        {/* 我的创作：画廊和列表共用项目入口，点击项目或新建一律进入工作台。 */}
        {view === 'conversation' && (
          <div id="pane-conversation" className="hm-main">
            <div className="hm-content" data-view="projects">
              <Suspense fallback={<LoadingState rows={4} variant="grid" label="正在加载我的创作" />}>
              <ProjectsHome
                currentProjectId={openProject}
                projects={projects.list}
                loading={projects.loading}
                error={projects.error}
                onRefresh={() => void projects.refresh()}
                onCreate={openNewProject}
                onOpen={openCreation}
                onRename={projects.rename}
                onArchive={async (id) => {
                  await projects.archive(id)
                  if (openProject === id) setOpenProject(null)
                }}
                onPurge={async (id) => {
                  await projects.purge(id)
                  if (openProject === id) setOpenProject(null)
                }}
              />
              </Suspense>
            </div>
          </div>
        )}

        {/* 制作工作台 · 二级：三栏工作台。
            原先这里有个 `current.id !== 'token'` 的分支，只有硬编码的演示项目
            `token` 能进工作台，其余项目一律显示「尚未接入」。结果是：用户在真实
            项目里点「带着这段对话去工作台」，被带到一堵墙前（真机验收可见）。
            工作台本身是完整的（Workbench.tsx），不该由项目 id 决定能不能进。 */}
        {(isFlow || keepPreview) && current && (
          <div id="pane-flow" inert={!isFlow} data-preview-background={!isFlow || undefined} data-home-arrival={arrival ? '' : undefined}>
            {arrival && <HomeSendTransition arrival={arrival} onFinish={finishArrival} />}
            <Suspense fallback={arrival
              ? <span className="sr-only" role="status">正在打开工作台对话</span>
              : <LoadingState rows={4} variant="list" label="正在加载工作台" />}>
            <Workbench key={openProject!} chat={chat} tasks={tasks}
                       background={!isFlow} settingsOpen={settingsOpen}
                       activityRound={activityRound}
                       onActivityConsumed={() => setActivityRound(null)}
                       threads={threads}
                       sessionId={activeWorkbenchSessionId}
                       sessionPinned={pinnedBotReturn !== null}
                       onSelectSession={isFlow ? handleSelectWorkbenchSession : undefined}
                       crewDestination={crewDestination} onCrewLocated={() => setCrewDestination(undefined)}
                       onOpenBots={(target) => {
                         if (locationRef.current.view !== 'production' || target.projectId !== locationRef.current.openProject) return
                         if (target.view === 'crew' && target.configure) {
                           openBotSettings({ domain: target.registryId === 'environment' ? 'environment' : 'studio', memberId: target.registryId })
                           return
                         }
                         navigation.request(() => {
                           if (locationRef.current.view !== 'production' || target.projectId !== locationRef.current.openProject) return
                           setBotLaunch(target)
                           setView('bots')
                         })
                       }}
                       onOpenWorkflow={(target) => {
                         setWorkflowLaunch(target)
                         setView('methods')
                       }}
                       homeTransfer={homeTransfer}
                       onHomeTransferConsumed={() => setHomeTransfer(value => value === homeTransfer ? null : value)}
                       draftReveal={draftReveal}
                       onDraftRevealed={() => setDraftReveal(value => value === draftReveal ? null : value)}
                       onNavigate={(next) => {
                         if (next === 'conversation' && activeWorkbenchSessionId) {
                           threads.setActiveId(activeWorkbenchSessionId)
                         }
                         setView(next)
                       }}
                       projectId={openProject!}
                       projects={projects.list}
                       onUpdatePictureSpec={projects.updatePictureSpec}
                       onOpenSettings={openSettings}
                       onBack={openList}
                       onSwitchProject={openCreation} />
            </Suspense>
          </div>
        )}

        {/* 其余视图（对话视图已在上面单独分发）
            home 必须排除：它上面已有专门的一屏（#pane-home + 首页动效），
            这里再进来一次会生成一个空的 .hm-main，顶着同一个 id，
            把 #app 撑高一整个视口 —— 页面多出一屏空白、滚动条乱跳。 */}
        {!isFlow && !isCatalog && view !== 'conversation' && view !== 'home' && (
          <div id={`pane-${view}`} className="hm-main">
            <div className="hm-content" data-view={view}>
              {/* 项目管理组的视图都挂在当前项目上：顶上先给一条项目条
                  （创作资产 = 全幅复刻页，无项目条） */}
              {isSub && current && view !== 'assets' && (
                <ProjectBar project={current} view={view}
                            onNav={(id) => go(id)} onBack={openList}
                            onOpenWorkbench={() => setView('production')} />
              )}
              {isSub && !current && view !== 'assets' && (
                <EmptyState icon="folder-open" title="还没有打开的项目"
                            body="发布与验收针对具体项目。先在「我的创作」里打开一个项目。"
                            action={{ label: '去我的创作', onClick: openList }} />
              )}
              {/* 进入「工作台」但没有当前项目：原先这里什么都不渲染，
                  整页只剩侧栏 —— 看起来像白屏，用户不知道发生了什么。
                  明确告诉他还没选项目，并给一条回列表的路。 */}
              {view === 'production' && !current && (
                projects.loading ? <LoadingState rows={3} variant="list" label="正在读取项目" />
                  : projects.error ? <ErrorState title="暂时读不到项目" body="本地服务没有返回项目列表，现有项目和文件不会因此丢失。" onRetry={() => void projects.refresh()} />
                  : <EmptyState icon="folder-open" title={openProject ? '这个项目暂时不在列表中' : '还没有打开的项目'}
                            body={openProject ? '它可能已归档或移除。返回「我的创作」选择一个项目。' : '先在「我的创作」里选一个项目，或从首页开始。'}
                            action={{ label: '去我的创作', onClick: openList }}
                            secondary={{ label: '回首页新建', onClick: () => go('home') }} />
              )}
              {isSub && current && view === 'render' && (
                <RenderDelivery project={current} tasks={tasks} onOpenWorkbench={() => go('production')} />
              )}
              {(view === 'assets' || view === 'knowledge' || view === 'environments' || view === 'reference') && (
                <LibraryPages>
                  {/* 创作资产是例外：既可作为项目内的上下文视图，
                      也可作为不带项目过滤的全局入口 */}
                  {/* key 跟随当前项目：换项目时分类重新停在新项目上 */}
                  {isSub && view === 'assets' && (
                    <Suspense fallback={<LoadingState rows={6} variant="grid" label="正在加载素材库" />}>
                      <Assets key={current?.id ?? 'all'} currentProjectId={current?.id ?? null}
                              projects={projects.list.map((p) => ({ id: p.id, name: p.name }))}
                              onSwitchLibrary={(id) => go(id)}
                              onBack={() => (returnToCreation ? returnToCreation.onReturn() : go('home'))}
                              backLabel={returnToCreation ? `返回「${returnToCreation.label}」` : '返回首页'} />
                    </Suspense>
                  )}
                  {view === 'environments' && <Suspense fallback={<LoadingState rows={3} variant="grid" label="正在加载环境源" />}>
                    <EnvironmentLibrary project={current} projects={projects.list} onSwitch={go}
                      onBack={() => returnToCreation ? returnToCreation.onReturn() : go('home')} />
                  </Suspense>}
                  {view === 'knowledge' && (
                    <Suspense fallback={<LoadingState rows={6} variant="grid" label="正在加载特效库" />}>
                      <FxLibrary projects={projects}
                                 onSwitchLibrary={(id) => go(id)}
                                 onBack={() => (returnToCreation ? returnToCreation.onReturn() : go('home'))}
                                 backLabel={returnToCreation ? `返回「${returnToCreation.label}」` : '返回首页'} />
                    </Suspense>
                  )}
                  {view === 'reference' && (
                    <Suspense fallback={<LoadingState rows={6} variant="grid" label="正在加载参考片库" />}>
                      <RefLibrary onSwitchLibrary={(id) => go(id)}
                                  onBack={() => (returnToCreation ? returnToCreation.onReturn() : go('home'))}
                                  backLabel={returnToCreation ? `返回「${returnToCreation.label}」` : '返回首页'} />
                    </Suspense>
                  )}
                </LibraryPages>
              )}
              {view === 'methods' && (
                <Suspense fallback={<LoadingState rows={4} variant="list" label="正在加载工作流" />}>
                  <Workflow launch={workflowLaunch} projects={projects}
                            onLaunchConsumed={() => setWorkflowLaunch(null)}
                            onOpenProject={(id) => {
                    setBotReturnSession(null)
                    setOpenProject(id)
                    threads.setActiveId(sessionForProject(id))
                    setView('production')
                  }} onOpenWorkbench={(id) => {
                    setBotReturnSession(null)
                    setOpenProject(id)
                    threads.setActiveId(sessionForProject(id))
                    setView('production')
                  }} />
                </Suspense>
              )}
              {view === 'bots' && (
                <Suspense fallback={<LoadingState rows={4} variant="list" label="正在加载 Bot" />}>
                  <Bots globalTarget={botTurn} initialPartner={initialPartner} currentProjectId={current?.id} projects={projects.list} projectsLoading={projects.loading} projectError={!!projects.error}
                        onSkills={packageId => navigation.request(() => {
                          setWorkflowLaunch({ projectId: botProject ?? '', skills: true, packageId })
                          setView('methods')
                        })}
                        onLocate={target => navigation.request(() => {
                          const id = target.projectId
                          const sessionId = target.sessionId ?? (returnLocation?.project === id && returnLocation.view === 'production'
                            ? returnLocation.session : sessionForProject(id))
                          setCrewDestination({ ...target, sessionId: sessionId ?? undefined })
                          setOpenProject(id)
                          setBotReturnSession({ projectId: id, sessionId: sessionId ?? null })
                          threads.setActiveId(sessionId ?? null)
                          setView('production')
                        })}
                        launch={botLaunch} onProjectChange={setBotProject}
                        workbench={returnLocation?.view === 'production' && returnLocation.project && returnToCreation
                          ? { projectId: returnLocation.project, onReturn: returnToCreation.onReturn } : undefined}
                        onRetryProjects={() => void projects.refresh()} onHome={() => go('home')}
                        onSessionCreated={(projectId) => { void refreshSessionsForProjects([projectId], { force: true }) }}
                        onOpenRun={(projectId, sessionId) => {
                          /* 打开某个 Bot 运行记录对应的工作台会话：以它为准，不再沿用此前「返回工作台」钉住的会话 */
                          setBotReturnSession(null)
                          rememberWorkbenchSession(projectId, sessionId)
                          void refreshSessionsForProjects([projectId], { force: true }).finally(() => {
                            navigation.request(() => {
                              if (window.matchMedia(NARROW_NAV_QUERY).matches) document.body.classList.add('hm-nav-hidden')
                              setOpenProject(projectId)
                              threads.setActiveId(sessionId)
                              setView('production')
                            })
                          })
                        }} />
                </Suspense>
              )}
            </div>
          </div>
        )}
        {/* 设置：居中弹窗（Esc / 遮罩 / X 关闭），首次打开时按需加载 */}
        {settingsMounted && (
          <Suspense fallback={null}>
            <SettingsScreen botSettings={botSettings} updates={showUpdates} open={settingsOpen} onClose={closeSettings}
                            playback={<IslandPlayback onReturn={id => { closeSettings(); if (!isFlow) openCreation(id) }} />}
                            settings={settings} onChange={setSettings}
                            persistenceError={!settingsPersisted}
                            onRetrySave={() => setSettingsPersisted(saveSettings(settings))}
                            onThemeChange={changeTheme}
                            updateStatus={updateStatus}
                            updateSnapshot={updateSnapshot}
                            onCheckUpdates={handleCheckUpdates}
                            onOpenUpdateModal={() => setUpdateModalOpen(true)} />
          </Suspense>
        )}

        <UpdateDialog
          open={updateModalOpen}
          onOpenChange={setUpdateModalOpen}
          snapshot={updateSnapshot}
          onCheckUpdates={handleCheckUpdates}
          onDownload={handleDownloadUpdate}
          onCancelDownload={handleCancelUpdateDownload}
          onSetAutoRestart={handleSetUpdateAutoRestart}
          onQuitAndInstall={handleQuitAndInstall}
          onOpenReleasePage={handleOpenReleasePage}
        />

        {newProject && (
          <NewProjectDialog
            state={newProject}
            onConfirm={name => navigation.request(() => void startBlankCreation(name))}
            onClose={() => setNewProject(null)}
          />
        )}
      </AppShell>
      <GlobalTooltipBridge />
    </TooltipProvider>
    </AgentProvider>
  )
}
