import { TaskPreviewProvider } from '@/features/bots/components/TaskPreview'
import { BotTitleSlot, PartnerContext } from '@/features/bots/agents/context'
import { BotContacts } from '@/features/bots/components/BotContacts'
import type { MemberTarget } from '@/features/bots/model/members'
import type { Activity, IslandTarget } from './islandActivity'
import { useIslandActivities } from './useIslandActivities'
import { partnerSignals } from './islandFeed'
import { resolveProjectStatus, sortProjectsByActivity } from '@/features/project/model/projectLiveStatus'
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode } from 'react'
import { NavigationDivider } from './NavigationDivider'
import { SidebarNav, SidebarFooter } from '@/app/SidebarNav'
import { AppTitleBar } from '@/app/AppTitleBar'
import { PendingAssetsButton, PendingAssetsDrawer, type PendingCapacity } from '@/features/assets/components/PendingAssets'
import { PendingDrawerContext } from '@/features/assets/hooks/usePendingDrawer'
import { LibraryDrawer } from '@/app/LibraryDrawer'
import { deliverToComposer, usePendingAssets, type DeliverableAsset, type PendingFxCard, type PendingRefCard } from '@/features/assets/hooks/usePendingAssets'
import { toast as emitToast } from '@/shared/lib/toast'
import { AppToast } from '@/app/AppToast'
import { LIBRARY_VIEWS, NAV, navOwnerOf, type ViewId } from '@/shared/navigation/views'
import type { ProjectSummary } from '@/features/project/model/projects'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { HintTooltip } from '@/shared/ui/tooltip'
import { useSlidingIndicator } from '@/shared/hooks/useSlidingIndicator'
import { QuickSearch } from '@/app/QuickSearch'
import { ProjectThumb } from '@/app/ProjectThumb'
import { formatRecentTime, type QuickPage } from '@/app/quickSearchModel'
import type { Settings } from '@/features/settings/model/settings-model'

/** 参考片段拖拽时的参数包暂存键（与 RefLibrary 共用） */
const REF_STASH_KEY = 'fm-ref-card-stash-v1'
const FX_STASH_KEY = 'fm-fx-card-stash-v1'

function takeFxCards(ids: string[]): PendingFxCard[] {
  try {
    const raw = sessionStorage.getItem(FX_STASH_KEY)
    if (!raw) return []
    const map = JSON.parse(raw) as Record<string, PendingFxCard>
    const hit = ids.map((id) => map[id]).filter((c): c is PendingFxCard => !!c)
    if (hit.length > 0) {
      for (const c of hit) delete map[c.fxId]
      sessionStorage.setItem(FX_STASH_KEY, JSON.stringify(map))
    }
    return hit
  } catch {
    return []
  }
}

function takeRefCards(ids: string[]): PendingRefCard[] {
  try {
    const raw = sessionStorage.getItem(REF_STASH_KEY)
    if (!raw) return []
    const map = JSON.parse(raw) as Record<string, PendingRefCard>
    const hit = ids.map((id) => map[id]).filter((c): c is PendingRefCard => !!c)
    if (hit.length > 0) {
      for (const c of hit) delete map[c.segmentId]
      sessionStorage.setItem(REF_STASH_KEY, JSON.stringify(map))
    }
    return hit
  } catch {
    return []
  }
}

/** 侧栏顶部「新建创作」与最近创作的加号共用命名入口 */
function SidebarComposeButton({
  onNewProject,
  compact = false,
  collapsed = false,
}: {
  onNewProject: () => void
  compact?: boolean
  collapsed?: boolean
}) {
  if (compact) {
    return (
      <Button
        variant="ghost"
        type="button"
        className="hm-rail-recent-add"
        aria-label="新建创作"
        aria-haspopup="dialog"
        onClick={onNewProject}
      >
        <UiIcon icon={SemIcons.plus} size="xs" />
      </Button>
    )
  }

  return (
    <HintTooltip enabled={collapsed} label="新建创作">
      <Button
        variant="ghost"
        type="button"
        className="hm-rail-compose"
        aria-label="新建创作"
        aria-haspopup="dialog"
        onClick={onNewProject}
      >
        <UiIcon icon={SemIcons.edit} size="md" strokeWidth={1.5} />
        <span className="hm-nav-text">新建创作</span>
      </Button>
    </HintTooltip>
  )
}

function fadeMaskStyle(fade: { top: boolean; bottom: boolean }): React.CSSProperties | undefined {
  if (!fade.top && !fade.bottom) return undefined
  const top = fade.top ? 'transparent 0, #000 18px' : '#000 0'
  const bottom = fade.bottom ? '#000 calc(100% - 18px), transparent 100%' : '#000 100%'
  const mask = `linear-gradient(to bottom, ${top}, ${bottom})`
  return { WebkitMaskImage: mask, maskImage: mask }
}

/**
 * L 型一体画布外壳：
 *   #app.fm-shell-root
 *   ├── <AppTitleBar>                 全宽 40px 顶栏（品牌/折叠 | 中上侧 Agent 实时状态中枢 | 搜索/主题）
 *   └── <div.fm-shell-body>
 *       ├── <aside#hm-sidebar>        无缝纯黑左侧导航栏（支持 48px 图标轨折合）
 *       ├── <NavigationDivider>       8px 无感拖拽分隔槽
 *       └── <div.hm-sheet-viewport>   中右下 16px 圆角浮岛主内容框
 */
export function AppShell({
  view, onNavigate, onOpenLibrary, theme = 'dark', onChangeTheme, onOpenSettings, settingsOpen = false, onToggleNav,
  onDeliverPending, returnToCreation, deliveryTargetLabel, deliveryCapacity,
  projects = [], projectStatus = 'ready', onRetryProjects, openProject = null, onOpenProject, onNewProject,
  activities = [], onOpenActivity, onActivitySettled, memberProjectId, onOpenMember, onOpenPartner,
  children,
}: {
  view: ViewId
  onNavigate: (id: ViewId) => void
  onOpenLibrary?: () => void
  theme?: Settings['theme']
  onChangeTheme?: (next: Settings['theme']) => void
  onOpenSettings: () => void
  settingsOpen?: boolean
  onToggleNav: () => void
  returnToCreation?: { label: string; onReturn: () => void }
  deliveryTargetLabel?: string
  deliveryCapacity?: PendingCapacity
  onDeliverPending?: (list: DeliverableAsset[]) => boolean
  projects?: ProjectSummary[]
  projectStatus?: 'loading' | 'failed' | 'ready'
  onRetryProjects?: () => void
  openProject?: string | null
  onOpenProject?: (id: string) => void
  onNewProject?: () => void
  activities?: Activity[]
  onActivitySettled?: () => void
  memberProjectId?: string | null
  onOpenPartner: (id?: string) => void
  onOpenMember?: (target: MemberTarget, excerpt?: string) => void
  onOpenActivity?: (target: IslandTarget) => void
  children: ReactNode
}) {
  const pending = usePendingAssets()
  const [botTitle, setBotTitle] = useState<HTMLDivElement | null>(null)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [libOpen, setLibOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [navCollapsed, setNavCollapsed] = useState(() => (
    typeof document !== 'undefined' && document.body.classList.contains('hm-nav-hidden')
  ))

  const scrollRef = useRef<HTMLDivElement | null>(null)
  const [scrollFade, setScrollFade] = useState({ top: false, bottom: false })

  const updateScrollFade = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    const top = el.scrollTop > 2
    const bottom = el.scrollTop + el.clientHeight < el.scrollHeight - 2
    setScrollFade((prev) => (prev.top === top && prev.bottom === bottom ? prev : { top, bottom }))
  }, [])

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    updateScrollFade()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(updateScrollFade)
    ro.observe(el)
    for (const child of el.children) ro.observe(child)
    return () => ro.disconnect()
  }, [updateScrollFade, projects.length])

  const feed = useIslandActivities(activities, view === 'production' ? openProject : null)
  const inspector = useRef<((id: string) => void) | null>(null)
  const partnerView = useMemo(() => ({
    signals: partnerSignals(feed.all), reportStage: feed.reportStage, inspect: (id: string) => inspector.current?.(id), reading: feed.setReadingPartners,
  }), [feed.all, feed.reportStage, feed.setReadingPartners])
  const liveActivities = feed.items
  const settleTimer = useRef<number | undefined>(undefined)
  const refreshSettled = useEffectEvent(() => onActivitySettled?.())
  useEffect(() => () => window.clearTimeout(settleTimer.current), [])
  const prevRunningRef = useRef<Set<string>>(new Set())
  useEffect(() => {
    const runningNow = new Set(
      liveActivities.filter((item) => item.status === 'running' && !item.mock).map((item) => item.id),
    )
    let settled = false
    for (const prevId of prevRunningRef.current) {
      if (!runningNow.has(prevId)) { settled = true; break }
    }
    prevRunningRef.current = runningNow
    if (!settled || !onActivitySettled) return
    window.clearTimeout(settleTimer.current)
    settleTimer.current = window.setTimeout(() => refreshSettled(), 400)
  }, [liveActivities, onActivitySettled])
  /* 侧栏相对时间每分钟轻量刷新，确保「刚刚 / 16 分钟前」持续准确 */
  const [, setTimeTick] = useState(0)
  useEffect(() => {
    const timer = window.setInterval(() => setTimeTick((n) => n + 1), 60_000)
    return () => window.clearInterval(timer)
  }, [])
  const recentProjects = useMemo(
    () => sortProjectsByActivity(projects, liveActivities).slice(0, 12),
    [projects, liveActivities],
  )
  const currentProject = view === 'production' || view === 'render' ? openProject : null
  const recentRef = useSlidingIndicator({
    activeKey: currentProject,
    selector: '.hm-rail-recent-item[aria-current="page"]',
    deps: [navCollapsed, recentProjects],
  })

  const quickPages = useMemo<QuickPage[]>(() => {
    const owner = navOwnerOf(view)
    return [
      ...NAV.filter((n) => !n.library && !n.placeholder && n.id).map((n) => ({
        id: `view:${n.id}`,
        label: n.label, icon: n.icon,
        hint: n.id === 'home'
          ? '写下想法，开始创作'
          : n.id === 'conversation'
            ? '创作汇总与项目目录'
            : n.id === 'bots'
              ? '全局 Bot、子 Bot 与项目授权'
              : '制作方案与编排画布',
        current: owner === n.id,
        run: () => onNavigate(n.id as ViewId),
      })),
      ...LIBRARY_VIEWS.map((v) => ({
        id: `lib:${v.id}`,
        label: v.label, icon: v.icon,
        hint: v.hint ?? '资源库',
        current: view === v.id,
        run: () => onNavigate(v.id),
      })),
      { id: 'action:settings', label: '设置', icon: 'settings', hint: '主题 / 引擎 / 对话与本地服务', run: onOpenSettings },
    ]
  }, [view, onNavigate, onOpenSettings])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (settingsOpen || e.defaultPrevented || e.altKey || e.shiftKey || e.isComposing) return
      if (!(e.ctrlKey || e.metaKey)) return
      const key = e.key.toLowerCase()
      if (key === 'k') {
        e.preventDefault()
        setSearchOpen((prev) => !prev)
      } else if (key === 'b' && !searchOpen && !document.body.classList.contains('wb-fullscreen-active')) {
        e.preventDefault()
        onToggleNav()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onToggleNav, settingsOpen, searchOpen])

  useEffect(() => {
    const sync = () => {
      setNavCollapsed(document.body.classList.contains('hm-nav-hidden'))
      const aside = document.getElementById('hm-sidebar')
      if (!aside) return
      const fullscreenHidden = document.body.classList.contains('wb-fullscreen-active')
      if (fullscreenHidden && aside.contains(document.activeElement)) {
        (document.activeElement as HTMLElement | null)?.blur()
      }
      aside.inert = fullscreenHidden
    }
    sync()
    const mo = new MutationObserver(sync)
    mo.observe(document.body, { attributes: true, attributeFilter: ['class'] })
    return () => mo.disconnect()
  }, [])

  // 窄窗可以从控制台用 Ctrl+B 再打开导航。底层面板保持原状，不接收焦点或 Escape。
  useEffect(() => {
    if (view !== 'production' || navCollapsed) return
    const island = document.querySelector<HTMLElement>('.hm-sheet-viewport')
    const nav = document.getElementById('hm-sidebar')
    if (!island || !nav) return
    const narrow = window.matchMedia('(max-width: 1023px)')
    const previous = document.activeElement
    const sync = () => {
      island.inert = narrow.matches && !document.body.classList.contains('wb-fullscreen-active')
      if (island.inert) nav.querySelector<HTMLElement>('.hm-rail-toggle')?.focus({ preventScroll: true })
    }
    sync()
    narrow.addEventListener('change', sync)
    const observer = new MutationObserver(() => {
      if (island.inert !== (narrow.matches && !document.body.classList.contains('wb-fullscreen-active'))) sync()
    })
    observer.observe(document.body, { attributes: true, attributeFilter: ['class'] })
    return () => {
      observer.disconnect()
      narrow.removeEventListener('change', sync)
      const restore = island.inert && document.body.classList.contains('hm-nav-hidden')
      island.inert = false
      if (restore) {
        const target = previous instanceof HTMLElement && previous.isConnected && island.contains(previous)
          ? previous : nav.querySelector<HTMLElement>('.hm-rail-brand-expand')
        target?.focus({ preventScroll: true })
      }
    }
  }, [view, navCollapsed])

  useEffect(() => {
    if (view !== 'production' || navCollapsed || searchOpen || settingsOpen || drawerOpen || libOpen) return
    const closeNav = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
      if (!window.matchMedia('(max-width: 1023px)').matches || document.body.classList.contains('wb-fullscreen-active')) return
      if (document.querySelector(':is([role="dialog"], [role="menu"]):not([inert] *):not([inert])')) return
      event.preventDefault()
      onToggleNav()
    }
    window.addEventListener('keydown', closeNav)
    return () => window.removeEventListener('keydown', closeNav)
  }, [view, navCollapsed, searchOpen, settingsOpen, drawerOpen, libOpen, onToggleNav])

  const openPendingDrawer = useCallback(() => setDrawerOpen(true), [])

  return (
    <PendingDrawerContext.Provider value={openPendingDrawer}>
      <TaskPreviewProvider><PartnerContext value={partnerView}>
      <div id="app" className="fm-shell-root">
        <AppTitleBar
          navCollapsed={navCollapsed}
          onToggleNav={onToggleNav}
          theme={theme}
          onChangeTheme={onChangeTheme}
          partners={<div className="fm-tb-partners" ref={setBotTitle}>
            {view !== 'bots' && <BotContacts choose={bot => onOpenPartner(bot?.id)} />}
          </div>}
          island={{
            feed, inspector, projects, onOpenActivity, onNewProject, memberProjectId, onOpenMember,
            recent: recentProjects.filter(p => view !== 'production' || p.id !== openProject),
            onOpenSearch: () => setSearchOpen(true),
            blocked: searchOpen || settingsOpen,
          }}
        />

        <div className="fm-shell-body">
          {view === 'production' && !navCollapsed && (
            <div className="hm-workbench-nav-backdrop" aria-hidden="true" onPointerDown={onToggleNav} />
          )}
          <aside className="hm-sidebar" data-workbench={view === 'production' || undefined} id="hm-sidebar" aria-label="主导航">
            <div className="hm-sidebar-brand-row">
              <Button
                variant="ghost"
                type="button"
                className="hm-sidebar-brand"
                aria-label="FengMotion 首页"
                onClick={() => onNavigate('home')}
              >
                <img src="./assets/brand/fengmotion-mark.png" alt="" width={18} height={18} />
                <span className="hm-nav-text">FengMotion</span>
              </Button>

              <HintTooltip enabled={!navCollapsed} label="收起导航栏" kbd={['Ctrl', 'B']}>
                <Button
                  variant="ghost"
                  type="button"
                  className="hm-rail-toggle"
                  aria-label="收起导航栏"
                  aria-expanded={!navCollapsed}
                  onClick={onToggleNav}
                >
                  <UiIcon icon={SemIcons.panelLeftClose} size="md" strokeWidth={1.5} />
                </Button>
              </HintTooltip>

              <HintTooltip enabled={navCollapsed} label="展开导航栏" kbd={['Ctrl', 'B']}>
                <Button
                  variant="ghost"
                  type="button"
                  className="hm-rail-brand-expand"
                  aria-label="展开导航栏"
                  aria-expanded={!navCollapsed}
                  onClick={onToggleNav}
                >
                  <img className="hm-rail-brand-logo" src="./assets/brand/fengmotion-mark.png" alt="" width={18} height={18} />
                  <UiIcon icon={SemIcons.panelLeftOpen} size="md" strokeWidth={1.5} className="hm-rail-brand-drawer" />
                </Button>
              </HintTooltip>
            </div>

            {onNewProject && (
              <div className="hm-sidebar-top">
                <SidebarComposeButton onNewProject={onNewProject} collapsed={navCollapsed} />
              </div>
            )}

            <div
              className="hm-sidebar-scroll"
              ref={scrollRef}
              onScroll={updateScrollFade}
              style={fadeMaskStyle(scrollFade)}
            >
              <SidebarNav
                current={view}
                onNavigate={onNavigate}
                onOpenLibrary={onOpenLibrary ?? (() => setLibOpen((open) => !open))}
                libraryOpen={libOpen}
                projectCount={projects.length}
                collapsed={navCollapsed}
              />

              <div className="hm-rail-recent-group">
                <div className="hm-rail-recent-head">
                  <span className="hm-rail-recent-title">
                    最近创作
                    {recentProjects.length > 0 && <em className="hm-rail-recent-count">{recentProjects.length}</em>}
                  </span>
                  <span className="hm-rail-recent-tools">
                    {onNewProject && <SidebarComposeButton onNewProject={onNewProject} compact />}
                    <Button variant="ghost" size="icon-sm" className="hm-rail-recent-all" aria-label="查看全部项目" onClick={() => onNavigate('conversation')}>
                      <UiIcon icon={SemIcons.chevronRight} size="xs" />
                    </Button>
                  </span>
                </div>

                <ul ref={recentRef} className="hm-rail-recent-list fm-slide" aria-label="最近创作项目">
                  <li className="fm-slide-thumb" aria-hidden="true" />
                  {recentProjects.length === 0 ? (
                    <li className="hm-rail-recent-empty">
                      <span role="status">{projectStatus === 'loading' ? '正在读取项目…' : projectStatus === 'failed' ? '暂时读不到项目' : '还没有创作项目'}</span>
                      {projectStatus === 'failed' && onRetryProjects && (
                        <Button variant="ghost" size="xs" aria-label="重新读取最近创作" onClick={onRetryProjects}>
                          <UiIcon icon={SemIcons.refresh} size="xs" />重试
                        </Button>
                      )}
                    </li>
                  ) : (
                    recentProjects.map((project) => {
                      const isSelected = project.id === currentProject
                      const status = resolveProjectStatus(project, liveActivities)
                      return (
                        <li key={project.id}>
                          <HintTooltip label={project.name}>
                            <button
                              type="button"
                              className="hm-rail-recent-item"
                              aria-current={isSelected ? 'page' : undefined}
                              onClick={() => onOpenProject?.(project.id)}
                            >
                              <ProjectThumb project={project} className="hm-rail-thumb" />
                              <span className="hm-rail-recent-copy">
                                <span className="hm-rail-recent-top">
                                  <strong>{project.name}</strong>
                                </span>
                                <span className="hm-rail-recent-meta">
                                  <i className="hm-rail-stage-dot" data-tone={status.tone} data-live={status.live || undefined} aria-hidden="true" />
                                  <span>{status.label}</span>
                                  <small>{formatRecentTime(status.activityAt)}</small>
                                </span>
                              </span>
                              {isSelected && <span className="sr-only">（当前项目）</span>}
                            </button>
                          </HintTooltip>
                        </li>
                      )
                    })
                  )}
                </ul>
              </div>
            </div>

            <SidebarFooter
              onOpenSettings={onOpenSettings}
              returnToCreation={returnToCreation}
              collapsed={navCollapsed}
              theme={theme}
              onChangeTheme={onChangeTheme}
              pendingSlot={
                <PendingAssetsButton
                  collapsed={navCollapsed}
                  onOpen={() => setDrawerOpen(true)}
                  onAdd={(ids) => {
                    const refCards = takeRefCards(ids)
                    const fxCards = takeFxCards(ids)
                    const special = new Set([
                      ...refCards.map((c) => c.segmentId),
                      ...fxCards.map((c) => c.fxId),
                    ])
                    const assetIds = ids.filter((id) => !special.has(id))
                    const nRef = refCards.length > 0 ? pending.addRef(refCards) : 0
                    const nFx = fxCards.length > 0 ? pending.addFx(fxCards) : 0
                    const nAsset = assetIds.length > 0 ? pending.add(assetIds) : 0
                    return nRef + nFx + nAsset
                  }}
                  toast={emitToast}
                />
              }
            />
          </aside>

          <NavigationDivider workbench={view === 'production'} folded={navCollapsed} onToggle={onToggleNav} />

          <div className="hm-sheet-viewport" data-slot="island">
            <BotTitleSlot value={botTitle}>{children}</BotTitleSlot>
          </div>
        </div>

        <button type="button" className="hm-sidebar-restore" aria-label="显示导航栏" title="显示导航栏"
                onClick={onToggleNav}>
          <UiIcon icon={SemIcons.panelLeftOpen} size="md" />
        </button>

        <QuickSearch
          open={searchOpen}
          onOpenChange={setSearchOpen}
          projects={projects}
          projectStatus={projectStatus}
          onRetryProjects={onRetryProjects}
          openProject={openProject}
          project={memberProjectId === undefined ? recentProjects[0] : projects.find(p => p.id === memberProjectId)}
          onOpenMember={onOpenMember}
          onOpenActivity={onOpenActivity}
          pages={quickPages}
          onOpenProject={onOpenProject}
        />

        {!onOpenLibrary && (
          <LibraryDrawer
            open={libOpen}
            current={view}
            onClose={() => setLibOpen(false)}
            onPick={(id) => { setLibOpen(false); onNavigate(id) }}
          />
        )}

        <PendingAssetsDrawer
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          targetLabel={deliveryTargetLabel}
          capacity={deliveryCapacity}
          onChooseProject={view === 'production' || deliveryCapacity ? undefined : () => {
            setDrawerOpen(false)
            onNavigate('conversation')
          }}
          onSend={(list) => {
            const ok = onDeliverPending ? onDeliverPending(list) : deliverToComposer(list)
            if (!ok && !onDeliverPending) emitToast('请先在「我的创作」打开项目，再添加资源。待发送清单已保留。')
            return ok
          }}
        />

        <AppToast settingsOpen={settingsOpen} />
      </div>
      </PartnerContext></TaskPreviewProvider>
    </PendingDrawerContext.Provider>
  )
}
