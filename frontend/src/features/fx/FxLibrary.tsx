import { useSlidingIndicator } from '@/shared/hooks/useSlidingIndicator'
import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import '@/features/fx/styles/technique/page-chrome.css'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useStylePreviews, stylePreviewUrl } from '@/features/fx/hooks/useStylePreviews'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { FX_KINDS, type FxCategory, type FxExecType, type FxImpl, type FxInputKind, type FxKind, type FxTechnique } from '@/features/fx/model/fxTechniques'
import { listTechniques } from '@/features/fx/services/fxApiService'
import { STAGE_LABEL, type ProjectSummary } from '@/features/project/model/projects'
import { usePendingAssets } from '@/features/assets/hooks/usePendingAssets'
import { usePickMode } from '@/shared/pick-mode/usePickMode'
import { PickBar } from '@/shared/pick-mode/PickModeUI'
import { Dialog, DialogContent, DialogTitle } from '@/shared/ui/dialog'
import { CapabilityImportDialog } from '@/features/fx/components/CapabilityImportDialog'
import { FxDetailDialog } from '@/features/fx/components/FxDetailDialog'
import { groupByCategory, groupByKind, groupBySubcategory, wallOrder, COMPARE_MAX, COMPARE_MIN, KIND_PREVIEW } from '@/features/fx/model/fxDisplay'
import { FxCompareDialog } from '@/features/fx/components/FxCompareDialog'
import { Button } from '@/shared/ui/button'
import { FxContent } from '@/features/fx/components/FxContent'
import { useFxPreviews } from '@/features/fx/hooks/useFxPreviews'
import { FxPreviewRenderPanel } from '@/features/fx/components/FxPreviewRenderPanel'
import { originalSceneLoader } from '@/features/fx/components/fxOriginalRegistry'
import { FxMetaBar } from '@/features/fx/components/FxMetaBar'
import { type SortKey, type Scope, type FxLibState, EMPTY_TECHNIQUES, loadLibState } from '@/features/fx/model/fxLibraryStore'
import { useFxRecipeActions } from '@/features/fx/hooks/useFxRecipeActions'
import { useFxShortcuts } from '@/features/fx/hooks/useFxShortcuts'
import { useFxDrawer } from '@/features/fx/hooks/useFxDrawer'
import { useFilterReset } from '@/features/fx/hooks/useFilterReset'
import { useFxFilteredList } from '@/features/fx/hooks/useFxFilteredList'
import { useSemanticSearch } from '@/features/fx/hooks/useSemanticSearch'
import { useFxFavorites } from '@/features/fx/hooks/useFxFavorites'
import { useFxCatalogLoad } from '@/features/fx/hooks/useFxCatalogLoad'
import { useFxPending } from '@/features/fx/hooks/useFxPending'
import { useOriginalPosters } from '@/features/fx/hooks/useOriginalPosters'
import { LibraryHeaderTabs } from '@/features/library/LibraryHeaderTabs'
import type { ViewId } from '@/shared/navigation/views'

export interface FxLibraryProps {
  /** 「用于工作流」的目标项目：来自 GET /projects（App 的 useProjects），不读演示常量 PROJECTS（契约 §7） */
  projects?: { list: ProjectSummary[]; loading: boolean; error: string | null }
  onSwitchLibrary?: (id: ViewId) => void
  onBack?: () => void
  backLabel?: string
}

export function FxLibrary({ projects, onSwitchLibrary, onBack, backLabel }: FxLibraryProps = {}) {
  const [query, setQuery] = useState('')
  /* 顶层类型：组件特效 / 镜头 / 创作风格。三者用法不同；默认「全部」，一进来能看到三类各有多少 */
  const [kind, setKind] = useState<FxKind | 'all'>('all')
  const [sourceFilter, setSourceFilter] = useState('')
  const [scope, setScope] = useState<Scope>('all')
  const [cat, setCat] = useState<FxCategory | 'all'>('all')
  const [exec, setExec] = useState<FxExecType | 'all'>('all')
  const [inputKind, setInputKind] = useState<FxInputKind | 'all'>('all')
  const [impl, setImpl] = useState<FxImpl | 'all'>('all')
  const [maxComplexity, setMaxComplexity] = useState(5)
  const [previewKind, setPreviewKind] = useState<'all' | 'motion' | 'still'>('all')
  const [sort, setSort] = useState<SortKey>('cat')
  const [filtersOpen, setFiltersOpen] = useState(false)
  /* 「从 GitHub 导入技能」弹窗。入口是页头的一个按钮，不常驻任何内容。 */
  const [importOpen, setImportOpen] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [playingId, setPlayingId] = useState<string | null>(null)
  const [hoveredPreviewId, setHoveredPreviewId] = useState<string | null>(null)
  const [focusedPreviewId, setFocusedPreviewId] = useState<string | null>(null)
  const [originalPosters, setOriginalPosters] = useState<Record<string, { file: string; frame: number; frameSource: string; checksum: string }>>({})
  useOriginalPosters({ setOriginalPosters })
  /* 原始场景的预览视频由后端离线渲染：卡片悬停插队、顶栏面板批量控制共用同一份状态 */
  const previews = useFxPreviews()
  const pick = usePickMode()
  const pendingStore = usePendingAssets()
  const fxInPending = (id: string) => pendingStore.has(id)

  /* 特效 → 待发送条目。特效不是文件，带过去的是「做法」本身：
     分类、用途、实现方式、复杂度。这些正是 AI 照着复现所需的最小信息。
     只丢一个名字过去，等于让 AI 重新猜一遍。 */
  const { addFxToPending, stashFxCard } = useFxPending({ pendingStore })
  const [copyResult, setCopyResult] = useState<{ status: 'ok' | 'fail' } | null>(null)
  const [workflowFor, setWorkflowFor] = useState<FxTechnique | null>(null)
  const [toast, setToast] = useState<{ message: string } | null>(null)
  const [lib, setLib] = useState<FxLibState>(loadLibState)
  /* 技法目录与用户状态都来自服务端（原先是静态常量 + localStorage）。
     分开两个 state：目录加载失败时，界面仍可以显示「读取失败」而不是把
     收藏也一起清空。 */
  const [rawTechniques, setTechniques] = useState<FxTechnique[]>(EMPTY_TECHNIQUES)
  /* 创作风格没有成片：把离线录好的 demo 片段补进 previewVideo（后端已有视频时不覆盖），
     卡片悬停、详情、对比台、「有动态预览」筛选因此走同一条路，不用各自特判 */
  const stylePreviews = useStylePreviews()
  const techniques = useMemo(() => rawTechniques.map((t) => {
    if (t.previewVideo) return t
    const url = stylePreviewUrl(stylePreviews, t.sourcePath)
    return url ? { ...t, previewVideo: url } : t
  }), [rawTechniques, stylePreviews])
  const [catalogError, setCatalogError] = useState<string | null>(null)
  const [catalogLoading, setCatalogLoading] = useState(true)
  /* 语义检索给出的候选排序。null 表示「还没查过或查询为空」，
     此时沿用原本的目录顺序；空数组表示「查过但没有语义命中」。 */
  const [semanticOrder, setSemanticOrder] = useState<string[] | null>(null)
  /* 检索状态：只有 degraded 为 true 时才需要在界面上说明「这是字面匹配」。 */
  const [semanticNote, setSemanticNote] = useState<{ degraded: boolean; reason?: string } | null>(null)

  const searchRef = useRef<HTMLInputElement>(null)
  const modalRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)

  /* 首次加载：拉技法目录与用户状态。
     旧版收藏存在 localStorage，先批量推到服务端再清空本地标记 ——
     用户收藏过的技法不该因为换存储而消失。 */
  const { reload: reloadCatalog } = useFxCatalogLoad({ setCatalogError, setCatalogLoading, setLib, setTechniques })

  function showToast(msg: string) {
    setToast({ message: msg })
  }

  /**
   * 切换收藏。
   *
   * 以服务端返回为准而不是本地取反：多开窗口时，另一边可能已经改过。
   * 失败时不假装成功 —— 界面保持原状并提示。
   */
  const { pushRecent, toggleFavorite } = useFxFavorites({ lib, setLib, showToast })

  /* 语义检索：查询变化后延迟发起，避免每敲一个字都打一次接口。
     结果只用来排序，不做过滤 —— 过滤仍由下面的分面逻辑负责，
     否则「搜索一次就丢掉了分类/复杂度等筛选」会让人莫名其妙。 */
  useSemanticSearch({ query, setSemanticNote, setSemanticOrder })

  /** 只应用搜索：分类/范围的计数不受其它分面影响，避免数字塌陷 */
  const { current, kindSearched, counts, kindCounts, activeCount, sources, visible, sorted, uniformExec } = useFxFilteredList({ kind, cat, exec, impl, inputKind, lib, maxComplexity, previewKind, query, scope, selectedId, semanticOrder, sort, sourceFilter, techniques })
  /* 「只渲染当前筛选」的范围：当前结果里有原始源码（能离线渲染）的条目 */
  const previewScope = useMemo(() => sorted
    .filter((t) => t.sourceProject && t.sourcePath && originalSceneLoader(t.sourceProject, t.sourcePath))
    .map((t) => ({ project: t.sourceProject!, path: t.sourcePath! })), [sorted])

  const playing = current !== null && playingId === current.id
  /* 墙的实际顺序：按分类且未限定分类时分段，详情的上一条/下一条也走这个顺序 */
  /* 镜头与创作风格按来源子类分段（运镜 / 开场…、游戏 / 水墨…）；组件特效与「全部」按分类 */
  /* 「全部」按类型分三段（和标题行的类型页签同一套话）；没有任何筛选时每段先露两行，其余点「查看全部」 */
  const groups = sort === 'cat' && cat === 'all'
    ? (kind === 'all'
        ? groupByKind(sorted, scope === 'all' && activeCount === 0 ? KIND_PREVIEW : undefined)
        : kind === 'shot' || kind === 'style' ? groupBySubcategory(sorted) : groupByCategory(sorted))
    : null
  /* 对比台：取多选里的条目，最多 COMPARE_MAX 个。打开与否由多选状态推出：
     退出多选（确认 / 取消 / Esc）即关闭；再次进入多选时在入口处复位，不会自己弹出来 */
  const [compareRequested, setCompareOpen] = useState(false)
  const compareItems = pick.active && pick.selected.size <= COMPARE_MAX
    ? techniques.filter((x) => pick.selected.has(x.id)).slice(0, COMPARE_MAX)
    : []
  /* 选中数不足 COMPARE_MIN 时视为关闭，底栏随之回来，不会出现「弹窗没开、底栏也没了」 */
  const compareOpen = compareRequested && pick.active && compareItems.length >= COMPARE_MIN

  /* 段内小组 / 合成横排会改变实际顺序，详情翻页要跟墙面一致 */
  const wall = groups ? wallOrder(groups, Boolean(query.trim())) : sorted
  const wallIds = wall.map((t) => t.id)
  /* 详情翻页按当前筛选结果计数：概览段墙上只露前几张，但「1 / N」的 N 与筛选结果一致，翻页也能翻到没露出的 */
  const detailOrder = groups ? wallOrder(groups.map((g) => ({ ...g, preview: undefined })), Boolean(query.trim())) : sorted
  /* 多选里 Ctrl/⌘+A 全选墙上可见的；焦点在输入框里时让给文本全选 */
  useEffect(() => {
    if (!pick.active || compareOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (!(e.key === 'a' || e.key === 'A') || !(e.ctrlKey || e.metaKey)) return
      const el = e.target as HTMLElement | null
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return
      e.preventDefault()
      pick.selectAll(wallIds)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pick, wallIds, compareOpen])
  const { clearFilters, resetAll } = useFilterReset({ setCat, setExec, setImpl, setInputKind, setMaxComplexity, setPreviewKind, setQuery, setScope, setSourceFilter })

  const { openDrawer, closeDrawer } = useFxDrawer({ pushRecent, selectedId, setDrawerOpen, setSelectedId })

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), 2600)
    return () => window.clearTimeout(timer)
  }, [toast])
  useEffect(() => {
    if (!copyResult) return
    const timer = window.setTimeout(() => setCopyResult(null), 1800)
    return () => window.clearTimeout(timer)
  }, [copyResult])

  /** / 聚焦搜索；Esc 清搜索。抽屉打开时交给抽屉自己的键盘处理 */
  useFxShortcuts({ drawerOpen: drawerOpen || compareOpen, filtersOpen, query, searchRef, setFiltersOpen, setQuery })

  const { copyRecipe, recordWorkflowIntent } = useFxRecipeActions({ current, setCopied: status => setCopyResult({ status }), setWorkflowFor, showToast, workflowFor })

  const ALL_SCOPES: Array<{ id: Scope; label: string; count: number; icon: React.ReactNode }> = [
    { id: 'all', label: '全部', count: kindSearched.length, icon: null },
    { id: 'featured', label: '精选', count: counts.featured, icon: null },
    { id: 'favorites', label: '收藏', count: counts.favorites, icon: <UiIcon icon={SemIcons.star} size="xs" aria-hidden="true" /> },
    { id: 'recent', label: '最近使用', count: counts.recent, icon: <UiIcon icon={SemIcons.clock} size="xs" aria-hidden="true" /> },
  ]
  /* 「精选」为 0 时只会通向空页，未选中就不显示；收藏/最近有空态引导，保留。 */
  const SCOPES = ALL_SCOPES.filter((s) => s.id !== 'featured' || s.count > 0 || scope === 'featured')
  /* 只有一类可选时「全部」与该类同数，类型页签不再单列一层；总数改写在范围行「全部」上（R2-C2） */
  const kindTabs = [{ id: 'all' as const, label: '全部', hint: '三类都看' }, ...FX_KINDS]
    .filter((k) => k.id === 'all' || kind === k.id || (kindCounts.get(k.id) ?? 0) > 0)
  const emptyLibrary = !catalogLoading && !catalogError && techniques.length === 0
  const hideLibraryChrome = emptyLibrary || (techniques.length === 0 && (catalogLoading || Boolean(catalogError)))
  const showKinds = kindTabs.length > 2 || kind !== 'all'
  const kindsRef = useSlidingIndicator({ activeKey: kind, deps: [kindTabs.length, kindCounts] })

  return (
    <div className="fxlib fxlib-v2">
      <LibraryHeaderTabs active="knowledge" onSwitch={onSwitchLibrary} onBack={onBack} backLabel={backLabel}
        importAction={hideLibraryChrome ? undefined : { label: '导入来源', onClick: () => setImportOpen(true) }} />
      <CapabilityImportDialog open={importOpen} onOpenChange={setImportOpen} onImported={() => {
        void listTechniques().then((list) => { setTechniques(list); setCatalogError(null) })
          .catch(() => setCatalogError('刷新技法库失败'))
      }} />
      <section className="fx-panel" aria-label="特效库" inert={drawerOpen || workflowFor ? true : undefined}>
        {/* 页头一行：类型分段控件 + 右侧动作 */}
        {!hideLibraryChrome && <div className="fx-cmd">
        {/* 类型页签：组件特效 / 镜头 / 创作风格是三种用法不同的东西，先分开再谈分类。
            计数只受搜索影响，切页签时数字不塌陷；为 0 且未选中的页签不显示 */}
        {showKinds && <nav ref={kindsRef} className="fx-kinds fm-slide fm-slide-track" aria-label="类型">
          <span className="fm-slide-thumb" aria-hidden="true" />
          {kindTabs.map((k) => (
              <Button variant="ghost" size="sm" key={k.id} type="button" className="fx-kind" title={k.hint}
                      aria-pressed={kind === k.id} data-on={kind === k.id ? '' : undefined}
                      onClick={() => { setKind(k.id); setCat('all') }}>
                {k.label}
                {k.id !== 'all' && <em className="num">{kindCounts.get(k.id) ?? 0}</em>}
              </Button>
            ))}
        </nav>}
        <FxMetaBar
          SCOPES={SCOPES}
          activeCount={activeCount}
          cat={cat}
          clearFilters={clearFilters}
          counts={counts}
          exec={exec}
          filtersOpen={filtersOpen}
          impl={impl}
          inputKind={inputKind}
          maxComplexity={maxComplexity}
          previewKind={previewKind}
          query={query}
          scope={scope}
          searchRef={searchRef}
          searched={kindSearched}
          semanticNote={semanticNote}
          setCat={setCat}
          setExec={setExec}
          setFiltersOpen={setFiltersOpen}
          setImpl={setImpl}
          setInputKind={setInputKind}
          setMaxComplexity={setMaxComplexity}
          setPreviewKind={setPreviewKind}
          setQuery={setQuery}
          setScope={setScope}
          setSort={setSort}
          setSourceFilter={setSourceFilter}
          sort={sort}
          sourceFilter={sourceFilter}
          sources={sources}
          visible={visible}
          countsUnknown={catalogLoading || Boolean(catalogError)}
          showAllCount={!showKinds}
        />
          <div className="fx-cmd-actions">
            {/* 进入后原位换成「完成选择」：按钮不消失，右侧「导入来源」不跟着左移 */}
            {pick.active
              ? <Button variant="ghost" size="sm" type="button" className="pk-btn" data-on="" onClick={pick.exit} title="退出选择（Esc）">
                  <UiIcon icon={SemIcons.close} size="sm" className="pk-ico" />
                  退出选择
                </Button>
              : <Button variant="ghost" size="sm" type="button" className="pk-btn" title="选择 2–4 项并排对比或批量加入待发送" onClick={() => { setCompareOpen(false); pick.enter() }}><UiIcon icon={SemIcons.compare} size="sm" />对比</Button>}
            {/* 后台把原始源码渲染成预览视频：默认不跑，点了才开始；可暂停 / 继续 / 取消 */}
            <FxPreviewRenderPanel previews={previews} scopeRefs={previewScope} scopeLabel="当前筛选" />
          </div>
        </div>}

        <FxContent
          activeCount={activeCount}
          addFxToPending={addFxToPending}
          catalogError={catalogError}
          onRetryCatalog={reloadCatalog}
          catalogEmpty={techniques.length === 0}
          onImport={() => setImportOpen(true)}
          catalogLoading={catalogLoading}
          drawerOpen={drawerOpen}
          focusedPreviewId={focusedPreviewId}
          groups={groups}
          scrollKey={[kind, scope, cat, sourceFilter, sort, query.trim(), exec, impl, inputKind, maxComplexity, previewKind].join('|')}
          fxInPending={fxInPending}
          hoveredPreviewId={hoveredPreviewId}
          lib={lib}
          openDrawer={openDrawer}
          onShowKind={(k) => { setKind(k); setCat('all') }}
          originalPosters={originalPosters}
          pick={pick}
          previews={previews}
          query={query}
          resetAll={resetAll}
          scope={scope}
          setFocusedPreviewId={setFocusedPreviewId}
          setHoveredPreviewId={setHoveredPreviewId}
          setScope={setScope}
          sorted={sorted}
          stashFxCard={stashFxCard}
          toggleFavorite={toggleFavorite}
          uniformExec={uniformExec}
          visible={visible}
          wallIds={wallIds}
          workflowFor={workflowFor}
        />

        {/* 对比台打开时收起底栏：底栏 z-index 高于弹窗，会压住最后一行画面 */}
        {pick.active && !compareOpen && (
          <PickBar
            count={pick.selected.size}
            total={wall.length}
            noun="个特效"
            hint={pick.selected.size > COMPARE_MAX ? '最多对比 4 项，请减少选择' : '选 2–4 项对比，按住 Shift 连选'}
            allSelected={wallIds.length > 0 && wallIds.every((id) => pick.selected.has(id))}
            onClear={pick.clear}
            confirmLabel="加入待发送"
            extra={
              <Button type="button" variant="outline" size="xs" className="fx-cmp-open"
                      disabled={compareItems.length < COMPARE_MIN || pick.selected.size > COMPARE_MAX}
                      title={pick.selected.size > COMPARE_MAX ? `对比最多 ${COMPARE_MAX} 个` : `选 ${COMPARE_MIN}~${COMPARE_MAX} 个可并排对比`}
                      onClick={() => setCompareOpen(true)}>
                对比
              </Button>
            }
            /* 只全选墙上看得到的：「全部」视图每类只露两行，不能把没见过的 379 条一起选上 */
            onSelectAll={() => pick.selectAll(wallIds)}
            onCancel={pick.exit}
            onConfirm={() => pick.confirm((ids) => {
              const list = ids.map((id) => techniques.find((x) => x.id === id)).filter((x): x is FxTechnique => !!x)
              addFxToPending(list)
            })}
          />
        )}

        {/* 对比台：多选里的 2~4 个并排同步循环（第四轮 §4） */}
        <Dialog open={compareOpen && compareItems.length >= COMPARE_MIN} onOpenChange={(o) => { if (!o) setCompareOpen(false) }}>
          {compareOpen && compareItems.length >= COMPARE_MIN && (
            <FxCompareDialog items={compareItems} originalPosters={originalPosters} previews={previews} onRemove={(id) => pick.toggle(id)} />
          )}
        </Dialog>
      </section>

      {/* ── 详情弹窗：预览 → 用途 → 实现方法 → 参数 → 调用方式 ──
          用项目统一的 Dialog（radix）而不是自绘抽屉：遮罩、焦点陷阱、
          Esc 关闭、滚动锁定都由组件负责，样式与「导入来源」等弹窗一致。 */}
      <Dialog open={drawerOpen && !!current} onOpenChange={(o) => { if (!o) closeDrawer() }}>
        <FxDetailDialog
          addFxToPending={addFxToPending}
          fxInPending={fxInPending}
          wall={detailOrder}
          closeDrawer={closeDrawer}
          closeRef={closeRef}
          copied={copyResult?.status ?? 'idle'}
          copyRecipe={copyRecipe}
          current={current}
          lib={lib}
          modalRef={modalRef}
          openDrawer={openDrawer}
          originalPosters={originalPosters}
          playing={playing}
          previews={previews}
          setPlayingId={setPlayingId}
          setWorkflowFor={setWorkflowFor}
          techniques={techniques}
          toggleFavorite={toggleFavorite}
        />
      </Dialog>

      {/* ── 用于工作流：目标选择（调用链未接入，只记意向） ── */}
      {/* 原先是自绘弹窗，JSX 类名（fx-scrim-center / fx-dialog-item…）在样式表里不存在，
          弹窗成了页面里的普通块，把墙挤窄；列表还读演示常量 PROJECTS。
          现在走共享 Dialog（遮罩、焦点、Esc 与详情一致），项目来自 GET /projects。 */}
      <Dialog open={!!workflowFor} onOpenChange={(o) => { if (!o) setWorkflowFor(null) }}>
        <DialogContent className="fx-wf" showCloseButton={false} aria-describedby="fx-wf-note">
          {workflowFor && (
            <>
              <div className="fx-wf-head">
                <DialogTitle className="fx-wf-title">用于工作流</DialogTitle>
                <p className="fx-wf-sub">把「{workflowFor.name}」记入哪个项目</p>
                <button type="button" className="fx-wf-close" onClick={() => setWorkflowFor(null)} aria-label="关闭" title="关闭（Esc）">
                  <UiIcon icon={SemIcons.close} size="sm" aria-hidden="true" />
                </button>
              </div>
              <p id="fx-wf-note" className="fx-wf-note">
                <UiIcon icon={SemIcons.info} size="xs" aria-hidden="true" />
                调用链未接入，只记入本地意向清单，不会执行。
              </p>
              {projects?.loading ? (
                /* 骨架沿用真实项目行（.fx-wf-item：28px 首字母方块 + 名称），读完不跳 */
                <ul className="fx-wf-list" role="status" aria-label="正在读取项目">
                  {[58, 44, 66].map((w) => (
                    <li key={w} aria-hidden="true">
                      <span className="fx-wf-item fx-wf-skel">
                        <span className="fx-wf-mark" />
                        <span className="fx-wf-name"><span className="fm-skeleton-line" style={{ display: 'inline-block', verticalAlign: 'middle', width: `${w}%`, height: '0.72em' }} />{'​'}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              ) : projects?.error ? (
                <NoticeBanner tone="error" title="项目读取失败" body={projects.error} />
              ) : !projects || projects.list.length === 0 ? (
                <p className="fx-wf-empty">还没有项目，先在首页新建一个。</p>
              ) : (
                <ul className="fx-wf-list">
                  {projects.list.map((p) => (
                    <li key={p.id}>
                      <button type="button" className="fx-wf-item" onClick={() => recordWorkflowIntent(p.id, p.name)}>
                        <span className="fx-wf-mark" aria-hidden="true">{p.name.trim().slice(0, 1).toUpperCase() || '·'}</span>
                        <span className="fx-wf-name">{p.name}</span>
                        <span className="fx-wf-stage">{STAGE_LABEL[p.stage] ?? ''}</span>
                        <UiIcon icon={SemIcons.expand} size="xs" aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>

      {toast && (
        <div className="fx-toast" role="status">
          {toast.message}
        </div>
      )}
    </div>
  )
}
