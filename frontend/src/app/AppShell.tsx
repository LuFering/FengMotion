import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { SidebarNav, SidebarFooter } from '@/app/SidebarNav'
import { PendingAssetsButton, PendingAssetsDrawer } from '@/features/assets/components/PendingAssets'
import { PendingDrawerContext } from '@/features/assets/hooks/usePendingDrawer'
import { LibraryDrawer } from '@/app/LibraryDrawer'
import { deliverToComposer, usePendingAssets, type DeliverableAsset, type PendingFxCard, type PendingRefCard } from '@/features/assets/hooks/usePendingAssets'
import { toast as emitToast } from '@/shared/lib/toast'
import { AppToast } from '@/app/AppToast'
import { LIBRARY_VIEWS, NAV, navOwnerOf, type ViewId } from '@/shared/navigation/views'
import type { ProjectSummary } from '@/features/project/model/projects'
import { UiIcon, SemIcons, STATUS_ICON } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { QuickSearch } from '@/app/QuickSearch'
import { ProjectThumb } from '@/app/ProjectThumb'
import { formatProjectMeta, formatRecentTime, sortRecent, type QuickPage } from '@/app/quickSearchModel'
import { APP_SHORTCUTS } from '@/shared/navigation/shortcuts'

/**
 * 应用外壳 —— 侧栏 + 内容区。
 *
 * 结构对应 paba.tv 的 #app：
 *   #app
 *   ├── <aside class="hm-sidebar">   68px 图标轨（可展开 216px）
 *   └── 内容区（各 pane 由 App 按当前视图渲染）
 *
 * 为什么单独抽出来：
 *   01 期要保证「六个导航页共用一致壳」。壳的 DOM 一旦散在 App 里，
 *   每加一个视图就会再抄一遍侧栏。这里收成唯一一份。
 *
 * ⚠️ 顶部标签栏（paba 的 .tabbar）已删除 —— 它与侧栏是同一份导航，
 *    且运行时 `display: none`（死代码）。导航只有侧栏一处。
 * ⚠️ 本组件只管壳，不判断当前显示哪个 pane：视图分发仍留在 App，
 *    因为「目录 / 项目 / 工作台」共用同一个 ViewId，判断逻辑属于路由不属于壳。
 */
/** 参考片段拖拽时的参数包暂存键（与 RefLibrary 共用） */
const REF_STASH_KEY = 'fm-ref-card-stash-v1'
const FX_STASH_KEY = 'fm-fx-card-stash-v1'

/** 取出特效卡参数包（与参考片段同一套取回逻辑） */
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

/**
 * 从暂存表里取出这些 ID 对应的参考参数包。
 * 为什么不在 DataTransfer 里直接传：它只能携带字符串，参数包（含六项分析+说明）
 * 塞进去既容易超限也难维护；只传 ID、落点再取回更稳。
 * 取到后从表里删掉，避免长期堆积。
 */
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

export function AppShell({
  view, onNavigate, onOpenLibrary, wallpaper, onOpenSettings, onToggleNav,
  onDeliverPending, returnToCreation, deliveryTargetLabel,
  projects = [], openProject = null, onOpenProject, onNewProject,
  theme, onThemeChange, onOpenProjectChat,
  children,
}: {
  view: ViewId
  onNavigate: (id: ViewId) => void
  onOpenLibrary?: () => void
  /** 壳层背景壁纸（设置 → 外观）；undefined = 不挂壁纸层 */
  wallpaper?: { id: string; src: string | null; dim: number } | null
  onOpenSettings: () => void
  onToggleNav: () => void
  returnToCreation?: { label: string; onReturn: () => void }
  deliveryTargetLabel?: string
  /** 把待发送素材放进某个对话的输入框。返回 false = 当前没有可用的对话，
   *  此时清单原样保留（绝不假装发送成功、也不清空）。 */
  onDeliverPending?: (list: DeliverableAsset[]) => boolean
  projects?: ProjectSummary[]
  openProject?: string | null
  onOpenProject?: (id: string) => void
  onNewProject?: () => void
  /** 当前主题；与 onThemeChange 成对传入时渲染侧栏底部的三段切换胶囊 */
  theme?: 'light' | 'dark' | 'tactile'
  onThemeChange?: (theme: 'light' | 'dark' | 'tactile') => void
  /** 最近创作行悬停快捷操作：直接进入该项目的对话；不传则不渲染该按钮 */
  onOpenProjectChat?: (id: string) => void
  children: ReactNode
}) {
  const pending = usePendingAssets()
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [libOpen, setLibOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)

  const recentProjects = useMemo(() => sortRecent(projects).slice(0, 12), [projects])

  const quickPages = useMemo<QuickPage[]>(() => {
    const owner = navOwnerOf(view)
    return [
      ...NAV.filter((n) => !n.library && !n.placeholder && n.id).map((n) => ({
        id: `view:${n.id}`,
        label: n.label,
        hint: '主页面',
        current: owner === n.id,
        run: () => onNavigate(n.id as ViewId),
      })),
      ...LIBRARY_VIEWS.map((v) => ({
        id: `lib:${v.id}`,
        label: v.label,
        hint: v.hint ?? '资源库',
        current: view === v.id,
        run: () => onNavigate(v.id),
      })),
      { id: 'action:settings', label: '设置', hint: '主题 / 引擎 / 渲染偏好', run: onOpenSettings },
    ]
  }, [view, onNavigate, onOpenSettings])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return
      const mod = e.ctrlKey || e.metaKey
      if (mod && !e.altKey && !e.shiftKey) {
        const lower = e.key.toLowerCase()
        if (lower === 'k') {
          e.preventDefault()
          setShortcutsOpen(false)
          setSearchOpen((prev) => !prev)
          return
        }
        if (lower === 'b') {
          e.preventDefault()
          onToggleNav()
          return
        }
        if (e.key === ',') {
          e.preventDefault()
          setShortcutsOpen(false)
          onOpenSettings()
          return
        }
      }
      if (e.key === 'Escape' && shortcutsOpen) {
        e.preventDefault()
        setShortcutsOpen(false)
        return
      }
      if (!mod && !e.altKey && e.key === '?') {
        const target = e.target as HTMLElement | null
        if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return
        if (!shortcutsOpen && document.querySelector('[role="dialog"]')) return
        e.preventDefault()
        setShortcutsOpen((prev) => !prev)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onToggleNav, onOpenSettings, shortcutsOpen])

  /* 仅工作台全屏（wb-fullscreen-active）完全隐藏侧栏时设为 inert；
     普通收缩态（hm-nav-hidden）保留 56px 图标导航栏供直接点击与聚焦。 */
  useEffect(() => {
    const aside = document.getElementById('hm-sidebar')
    if (!aside) return
    const sync = () => {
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

  const openPendingDrawer = useCallback(() => setDrawerOpen(true), [])

  return (
    <PendingDrawerContext.Provider value={openPendingDrawer}>
    <div id="app">
      {/* 壁纸层：贴在 z-index 0，壳层内容（含监看器画面）都在它之上，
          所以「播放器画面不受壁纸影响」是结构上成立的，不靠额外规则去修。
          只在当前视图命中显示范围时才挂载 —— 不命中就把这一层整个拿掉。 */}
      {wallpaper && (
        <div className="fm-wall" aria-hidden="true"
             data-wall={wallpaper.id}
             style={{
               '--wall-dim': String(wallpaper.dim / 100),
               ...(wallpaper.src ? { backgroundImage: `url(${wallpaper.src})` } : null),
             } as React.CSSProperties} />
      )}
      <aside className="hm-sidebar" id="hm-sidebar" aria-label="主导航">
        <div className="hm-sidebar-head">
          <Button
            variant="ghost"
            type="button"
            className="hm-brand-home"
            aria-label="回到首页"
            onClick={() => onNavigate('home')}
          >
            <img src="./assets/brand/fengmotion-mark.png" alt="" width={18} height={18} />
            <span>FengMotion</span>
          </Button>
          <span className="hm-rail-spacer" aria-hidden="true" />
          <Button
            variant="ghost"
            type="button"
            className="hm-rail-toggle"
            aria-label="收起导航栏"
            title="收起导航栏 (Ctrl B)"
            onClick={onToggleNav}
          >
            <svg className="ui-icon" aria-hidden="true"><use href="./assets/paba-icons.svg#panel-left-close" /></svg>
          </Button>
          <Button
            variant="ghost"
            type="button"
            className="hm-rail-brand-expand"
            aria-label="展开导航栏"
            title="展开导航栏 (Ctrl B)"
            onClick={onToggleNav}
          >
            <img className="hm-rail-brand-logo" src="./assets/brand/fengmotion-mark.png" alt="" width={20} height={20} />
            <svg className="hm-rail-brand-drawer ui-icon" aria-hidden="true"><use href="./assets/paba-icons.svg#panel-left-open" /></svg>
          </Button>
        </div>

        <Button
          variant="ghost"
          type="button"
          className="hm-rail-search"
          aria-label="搜索项目与页面（Ctrl K）"
          title="搜索项目与页面 (Ctrl K)"
          onClick={() => setSearchOpen(true)}
        >
          <UiIcon icon={SemIcons.search} size="sm" />
          <span>搜索项目与页面</span>
          <kbd>Ctrl K</kbd>
        </Button>

        <SidebarNav
          current={view}
          onNavigate={onNavigate}
          onOpenLibrary={onOpenLibrary ?? (() => setLibOpen((open) => !open))}
          libraryOpen={libOpen}
          projectCount={projects.length}
        />

        <div className="hm-rail-recent-head">
          <span>最近创作</span>
          {onNewProject && (
            <Button
              variant="ghost"
              type="button"
              className="hm-rail-new-btn"
              aria-label="新建创作"
              title="新建创作"
              onClick={onNewProject}
            >
              <UiIcon icon={SemIcons.edit} size="sm" />
            </Button>
          )}
        </div>

        <ul className="hm-rail-recent-list" aria-label="最近创作项目">
          {recentProjects.length === 0 ? (
            <li className="hm-rail-recent-empty">还没有创作项目</li>
          ) : (
            recentProjects.map((project) => {
              const isSelected = project.id === openProject && (view === 'production' || view === 'conversation')
              return (
                <li key={project.id} className="hm-rail-recent-row">
                  <button
                    type="button"
                    className="hm-rail-recent-item"
                    aria-current={isSelected ? 'page' : undefined}
                    title={project.name}
                    onClick={() => onOpenProject?.(project.id)}
                  >
                    <ProjectThumb project={project} className="hm-rail-thumb" />
                    <span className="hm-rail-recent-copy">
                      <strong>{project.name}</strong>
                      <span
                        className="hm-rail-recent-meta"
                        data-running={project.stage === 'rendering' ? 'true' : undefined}
                      >
                        {project.stage === 'rendering' && (
                          <UiIcon
                            icon={STATUS_ICON.running.icon}
                            size="xs"
                            tone={STATUS_ICON.running.tone}
                            className="ico-spin"
                          />
                        )}
                        {formatProjectMeta(project)}
                      </span>
                    </span>
                    <small>{formatRecentTime(project.updatedAt)}</small>
                    {isSelected && <span className="sr-only">（当前项目）</span>}
                  </button>
                  {onOpenProjectChat && (
                    <button
                      type="button"
                      className="hm-rail-recent-act"
                      aria-label={`进入 ${project.name} 对话`}
                      title="进入项目对话"
                      onClick={(e) => {
                        e.stopPropagation()
                        onOpenProjectChat(project.id)
                      }}
                    >
                      <UiIcon icon={SemIcons.creation} size="xs" />
                    </button>
                  )}
                </li>
              )
            })
          )}
        </ul>

        <SidebarFooter onOpenSettings={onOpenSettings}
                      onOpenShortcuts={() => setShortcutsOpen(true)}
                      onNewProject={onNewProject}
                      theme={theme}
                      onThemeChange={onThemeChange}
                      returnToCreation={returnToCreation}
                      pendingSlot={
                        <PendingAssetsButton
                          onOpen={() => setDrawerOpen(true)}
                          onAdd={(ids) => {
                            /* 拖进来的是两样东西：素材 ID、参考片段 ID。
                               两者都存在同一个「待发送」里，但入列逻辑不同 ——
                               素材要去素材库查，参考的参数随条目自带。
                               所以先按暂存表把参考片段认出来，剩下的当素材。 */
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
                          toast={emitToast} />
                      } />
      </aside>

      <div className="hm-sheet-viewport">
        {children}
      </div>

      {/* 侧栏隐藏后的恢复入口：贴在左上角，随内容一起淡入。
          没有它就只能刷新页面才能找回导航。 */}
      <button type="button" className="hm-sidebar-restore" aria-label="显示导航栏" title="显示导航栏"
              onClick={onToggleNav}>
        <svg className="ui-icon" aria-hidden="true"><use href="./assets/paba-icons.svg#panel-left-open" /></svg>
      </button>

      <QuickSearch
        open={searchOpen}
        onOpenChange={setSearchOpen}
        projects={projects}
        openProject={openProject}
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
        onSend={(list) => {
          /* 优先用外部注入的投递器（工作台对话），否则落到全局注册的当前输入框 */
          const ok = onDeliverPending ? onDeliverPending(list) : deliverToComposer(list)
          if (!ok && !onDeliverPending) emitToast('请先在「我的创作」打开项目，再添加资源。待发送清单已保留。')
          return ok
        }} />

      {shortcutsOpen && (
        <div
          className="hm-shortcuts-backdrop"
          role="presentation"
          onClick={() => setShortcutsOpen(false)}
        >
          <div
            className="hm-shortcuts-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="快捷键速查"
            onClick={(e) => e.stopPropagation()}
          >
            <header className="hm-shortcuts-head">
              <h2>快捷键速查</h2>
              <button
                type="button"
                className="hm-shortcuts-close"
                aria-label="关闭快捷键速查"
                onClick={() => setShortcutsOpen(false)}
              >
                <UiIcon icon={SemIcons.close} size="sm" />
              </button>
            </header>
            <ul className="hm-shortcuts-list">
              {APP_SHORTCUTS.map((item) => (
                <li key={`${item.area}:${item.name}`} className="hm-shortcuts-row">
                  <span className="hm-shortcuts-name">{item.name}</span>
                  <span className="hm-shortcuts-area">{item.area}</span>
                  <span className="hm-shortcuts-keys">
                    {item.keys.map((k) => <kbd key={k}>{k}</kbd>)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      <AppToast />
    </div>
    </PendingDrawerContext.Provider>
  )
}
