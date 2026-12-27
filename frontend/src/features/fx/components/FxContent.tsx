import type * as React from 'react'
import { EmptyState } from '@/shared/components/fm/EmptyState'
import { ErrorState } from '@/shared/components/fm/ErrorState'
import { LoadingState } from '@/shared/components/fm/LoadingState'
import { originalSceneLoader } from '@/features/fx/components/fxOriginalRegistry'
import { setAssetDragData } from '@/features/assets/hooks/usePendingAssets'
import { setDragGhost, clearDragGhost } from '@/shared/pick-mode/dragGhost'
import { SilentVideoPreview } from '@/shared/components/SilentVideoPreview'
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/shared/ui/button'
import { PickCheck } from '@/shared/pick-mode/PickModeUI'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { categoryLabel } from '@/features/fx/model/fxFilters'
import { cardTitle, sectionLayout, shortIntent, sourceCategory, subcategoryOf } from '@/features/fx/model/fxDisplay'
import { FX_KINDS, type FxKind } from '@/features/fx/model/fxTechniques'
import { resolvePoster } from '@/features/fx/components/fxPoster'
import { sectionAnchorId } from '../model/fxDisplay'
import { FxSectionNav } from '@/features/fx/components/FxSectionNav'
import { FxRenderStatus } from '@/features/fx/components/FxRenderStatus'
import { previewFileUrl } from '@/features/fx/services/fxPreviewService'
import type { FxPreviews } from '@/features/fx/hooks/useFxPreviews'
import type { FxGroup } from '@/features/fx/model/fxDisplay'
import type { FxTechnique } from '@/features/fx/model/fxTechniques'
import type { FxLibState, Scope } from '@/features/fx/model/fxLibraryStore'
import type { PickMode } from '@/shared/pick-mode/usePickMode'

export interface FxContentProps {
  activeCount: number
  addFxToPending: (list: FxTechnique[]) => void
  catalogError: string | null
  onRetryCatalog?: () => void
  catalogEmpty: boolean
  onImport: () => void
  catalogLoading: boolean
  drawerOpen: boolean
  focusedPreviewId: string | null
  /** 范围、分类、来源、排序、搜索任一变化时换值：列表回到顶部，不停在上一份结果的中段 */
  scrollKey: string
  /** 「按分类」时的分段；null 表示不分组，直接用 sorted */
  groups: FxGroup[] | null
  fxInPending: (id: string) => boolean
  hoveredPreviewId: string | null
  lib: FxLibState
  openDrawer: (id: string) => void
  /** 「全部」视图段标题旁的「查看全部」：切到该类型页签 */
  onShowKind?: (kind: FxKind) => void
  originalPosters: Record<string, { file: string; frame: number; frameSource: string; checksum: string }>
  pick: PickMode
  /** 后台渲染的预览视频状态（见 useFxPreviews） */
  previews: FxPreviews
  query: string
  resetAll: () => void
  scope: Scope
  setFocusedPreviewId: React.Dispatch<React.SetStateAction<string | null>>
  setHoveredPreviewId: React.Dispatch<React.SetStateAction<string | null>>
  setScope: React.Dispatch<React.SetStateAction<Scope>>
  sorted: FxTechnique[]
  stashFxCard: (t: FxTechnique) => void
  toggleFavorite: (id: string) => void
  uniformExec: boolean
  visible: FxTechnique[]
  /** 墙面实际顺序（含段内小组、概览只露的前几张），Shift 连选按它取区间 */
  wallIds: string[]
  workflowFor: FxTechnique | null
}

interface FxCardActions {
  addFxToPending: (list: FxTechnique[]) => void
  onPointerEnter: (t: FxTechnique, hasOriginal: boolean, pointerType: string) => void
  onPointerLeave: (id: string) => void
  onFocusCard: (id: string) => void
  onBlurCard: (id: string) => void
  openDrawer: (id: string) => void
  selectRange: (id: string) => void
  stashFxCard: (t: FxTechnique) => void
  toggleFavorite: (id: string) => void
  togglePick: (id: string) => void
}

const FxCard = memo(function FxCard({
  technique: t,
  fav,
  hasOriginal,
  previewActive,
  poster,
  previewItem,
  inPending,
  pickActive,
  picked,
  grouped,
  actions,
}: {
  technique: FxTechnique
  fav: boolean
  hasOriginal: boolean
  previewActive: boolean
  poster?: string
  previewItem: ReturnType<FxPreviews['itemFor']>
  inPending: boolean
  pickActive: boolean
  picked: boolean
  grouped: boolean
  actions: FxCardActions
}) {
  const renderedSrc = previewFileUrl(previewItem?.file)
  const subCategory = sourceCategory(t)
  const intent = t.intent?.trim()
  /* 与原型 fxTitle 一致：卡片标题不按分类去前缀（原型在全部 / 分类页签都保留原名） */
  const heading = cardTitle(t, false)
  return (
    <article
      className="fxc fxc-poster"
      data-fx-id={t.id}
      data-original={hasOriginal || undefined}
      data-preview-active={(previewActive && (hasOriginal || Boolean(t.previewVideo))) || undefined}
      data-added={inPending || undefined}
      data-pickmode={pickActive || undefined}
      data-picked={picked || undefined}
      onPointerEnter={(event) => actions.onPointerEnter(t, hasOriginal, event.pointerType)}
      onPointerLeave={() => actions.onPointerLeave(t.id)}
      onFocusCapture={() => actions.onFocusCard(t.id)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) actions.onBlurCard(t.id)
      }}
      draggable={!pickActive}
      onDragStart={(e) => {
        /* 与素材库/参考片库同一套：同一个 DataTransfer 类型，
           待发送那边不用改就能接住；拖动时把整卡快照换成 56px 小块，
           否则卡片举在鼠标边会盖住落点。 */
        actions.stashFxCard(t)
        setAssetDragData(e.dataTransfer, [t.id])
        const ghostEl = setDragGhost({
          thumb: poster,
          label: t.name,
          count: 1,
        })
        e.dataTransfer.setDragImage(ghostEl, 28, 28)
      }}
      onDragEnd={clearDragGhost}
    >
      <div className="fxc-media" data-original-preview={hasOriginal || undefined}>
        <SilentVideoPreview src={t.previewVideo ?? renderedSrc} poster={poster}
          active={previewActive}
          mountOnlyWhenActive showFailure label={`${t.name} 动态预览`} />
        {/* 还没有视频：已插到渲染队列最前，左上角胶囊显示排队位置 / 渲染进度；视频落盘后自动开始播放 */}
        {hasOriginal && previewActive && !t.previewVideo && !renderedSrc && <FxRenderStatus item={previewItem} compact />}
        {/* 没封面时未悬停的卡面原本整块空白（有视频但还没播的也一样）：
           没有视频写「暂无预览」，有视频写「悬停播放」，告诉人悬停会发生什么 */}
        {!poster && !previewActive && (
          <span className="fxc-media-empty" title={!t.previewVideo && !renderedSrc && t.previewNote ? t.previewNote : undefined}>
            <span>{t.previewVideo || renderedSrc ? '悬停播放' : '暂无预览'}</span>
            {/* 没出成预览的原因（缺依赖、出静帧失败）如实写出来，不只说「暂无」（第九轮 N-FE-C） */}
            {!t.previewVideo && !renderedSrc && t.previewNote && <span className="fxc-media-note">{t.previewNote}</span>}
          </span>
        )}
        {pickActive && <PickCheck checked={picked} />}
        {/* 多选里标出已在待发送的：再选上也只是去重，不会重复加入 */}
        {pickActive && inPending && <span className="fxc-pending-tag">已在待发送</span>}
        {!pickActive && (t.previewVideo || renderedSrc) && (
          <span className="fxc-motion" aria-hidden="true"><UiIcon icon={SemIcons.play} size="xs" />动态</span>
        )}
        {/* 加入待发送：与素材库/参考片库同一位置、同一规格 */}
        {!pickActive && <Button variant="ghost" size="icon-sm"
          type="button"
          className="fxc-add"
          data-added={inPending || undefined}
          aria-label={inPending ? `${t.name} 已在待发送` : `把 ${t.name} 加入待发送`}
          title={inPending ? '已在待发送' : '加入待发送'}
          onClick={(e) => { e.stopPropagation(); actions.addFxToPending([t]) }}
        >
          {/* 已加入写成「✓ 已加入」小胶囊：只放一个勾会和多选的选中框长得一样，退出多选后卡片像还选着 */}
          {inPending ? <><UiIcon icon={SemIcons.check} size="sm" /><span className="fxc-add-text">已加入</span></> : <UiIcon icon={SemIcons.plus} size="sm" />}
        </Button>}
        {/* 多选里收藏星标让位给选中框（两者原先同在右上角，星标压在框底下） */}
        {!pickActive && <Button variant="ghost" size="icon-sm"
          type="button"
          className="fxc-fav"
          data-on={fav ? '' : undefined}
          aria-pressed={fav}
          aria-label={fav ? `取消收藏 ${t.name}` : `收藏 ${t.name}`}
          onClick={() => actions.toggleFavorite(t.id)}
        >
          <UiIcon icon={SemIcons.star} size="sm" fill={fav ? 'currentColor' : 'none'} />
        </Button>}
      </div>
      {/* 覆盖层只负责"点开详情"。它是 <button> 且铺满整卡，
          从它上面起手拖拽时，浏览器会把"这个按钮"当成拖拽源，
          卡片上的 onDragStart 永远不触发 —— 拖拽因而失效。
          关掉它自身的可拖性，让拖拽落到父级 article 上。 */}
      <Button type="button" variant="ghost" className="fxc-hit" draggable={false}
              title={[t.name, t.intent, t.complexity > 0 && '复杂度 ' + t.complexity + '/5'].filter(Boolean).join(' · ')}
              aria-label={pickActive ? `${picked ? '取消选择' : '选择'} ${t.name}` : `查看技法：${t.name}`}
              aria-pressed={pickActive ? picked : undefined}
              aria-description={t.previewVideo || renderedSrc ? '可播放动态预览' : !hasOriginal && poster ? '仅有静态封面' : undefined}
              onClick={(e) => {
                if (!pickActive) { actions.openDrawer(t.id); return }
                if (e.shiftKey) actions.selectRange(t.id)
                else actions.togglePick(t.id)
              }} />
      <div className="fxc-body">
        {/* 首行统一「类型 · 细分类」：组件特效写中文分类，镜头 / 风格写来源子类的中文名。
            分组模式下段标题已写了同样的信息，不再重复 */}
        {grouped ? null : (
          <span className="fxc-category" data-kind={t.kind ?? 'component'}>
            {FX_KINDS.find((k) => k.id === (t.kind ?? 'component'))?.label}
            <span className="fxc-subcat">· {t.kind === 'shot' || t.kind === 'style' ? subcategoryOf(t) : (subCategory ? `${categoryLabel(t.category)} · ${subCategory}` : categoryLabel(t.category))}</span>
          </span>
        )}
        <div className="fxc-title-line">
          <h3 className="fxc-title" title={t.name}>{heading.title}</h3>
          {t.complexity >= 1 && t.complexity <= 5 && (
            <span className="fxc-difficulty" role="img" aria-label={'复杂度 ' + t.complexity + ' / 5'}>
              {[1, 2, 3, 4, 5].map(level => <i key={level} data-filled={level <= t.complexity || undefined} />)}
            </span>
          )}
        </div>
        {/* 第二行只放一样东西：有中文短名时写原名，否则写一句短用途（完整描述在悬停提示和详情里）。
            来源没给用途就不显示这一行，不补默认文案 */}
        {heading.original
          ? <span className="fxc-orig" title="中文名来自前端对照表，原名以来源为准">{heading.original}</span>
          : intent && <p className="fxc-intent" title={intent}>{shortIntent(intent)}</p>}
      </div>
    </article>
  )
})

/** 技法库的主内容区：读取中/失败/空状态，以及技法卡片网格（悬停预览、收藏、加入待发送、拖拽与多选）。 */
export function FxContent({ activeCount, addFxToPending, catalogError, onRetryCatalog, catalogEmpty, onImport, catalogLoading, drawerOpen, focusedPreviewId, groups, scrollKey, fxInPending, hoveredPreviewId, lib, openDrawer, onShowKind, originalPosters, pick, previews, query, resetAll, scope, setFocusedPreviewId, setHoveredPreviewId, setScope, sorted, stashFxCard, toggleFavorite, visible, wallIds, workflowFor }: FxContentProps) {
  /* 悬停停留计时：停满 120ms 才把未生成的预览排进渲染队列，鼠标扫过一排卡片时不会每张都排 */
  const dwell = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (dwell.current) clearTimeout(dwell.current) }, [])
  const scrollRef = useRef<HTMLDivElement>(null)
  useEffect(() => { scrollRef.current?.scrollTo({ top: 0 }) }, [scrollKey])
  const latestRef = useRef({
    addFxToPending, openDrawer, pick, previews, setFocusedPreviewId,
    setHoveredPreviewId, stashFxCard, toggleFavorite, wallIds,
  })
  useLayoutEffect(() => {
    latestRef.current = {
      addFxToPending, openDrawer, pick, previews, setFocusedPreviewId,
      setHoveredPreviewId, stashFxCard, toggleFavorite, wallIds,
    }
  })
  const cardActions = useMemo<FxCardActions>(() => ({
    addFxToPending: (list) => latestRef.current.addFxToPending(list),
    onPointerEnter: (t, hasOriginal, pointerType) => {
      if (pointerType !== 'mouse') return
      latestRef.current.setHoveredPreviewId(t.id)
      if (dwell.current) clearTimeout(dwell.current)
      if (hasOriginal && t.sourceProject && t.sourcePath) {
        const ref = { project: t.sourceProject, path: t.sourcePath }
        dwell.current = setTimeout(() => { void latestRef.current.previews.request(ref) }, 120)
      }
    },
    onPointerLeave: (id) => {
      if (dwell.current) clearTimeout(dwell.current)
      latestRef.current.setHoveredPreviewId((cur) => (cur === id ? null : cur))
    },
    onFocusCard: (id) => latestRef.current.setFocusedPreviewId(id),
    onBlurCard: (id) => latestRef.current.setFocusedPreviewId((cur) => (cur === id ? null : cur)),
    openDrawer: (id) => latestRef.current.openDrawer(id),
    selectRange: (id) => latestRef.current.pick.selectRange(latestRef.current.wallIds, id),
    stashFxCard: (t) => latestRef.current.stashFxCard(t),
    toggleFavorite: (id) => latestRef.current.toggleFavorite(id),
    togglePick: (id) => latestRef.current.pick.toggle(id),
  }), [])
  /* 卡片墙不再实时播源码（改播后台渲染的视频），所以不再空闲预拉播放器模块 */
  /* 合成横排里展开成网格的行；可同时展开多行 */
  const [expandedRows, setExpandedRows] = useState<Set<string>>(() => new Set())
  const toggleRow = (id: string) => setExpandedRows((prev) => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })
  /* 「全部」视图按类型分段时不出分区导航：类型页签就在标题行，再列一遍是重复 */
  const showNav = Boolean(groups && groups.length > 1 && !groups.some((g) => g.kind) && !catalogLoading && !catalogError && visible.length > 0)
  return (
    <>
    <div className="fx-content" ref={scrollRef} data-secnav={showNav || undefined}>
      {/* 分区导航放进内容面板、吸在面板顶端：和墙面是一体的，不再在面板外多占一行 */}
      {showNav && groups && <FxSectionNav groups={groups} scrollRef={scrollRef} />}
      {catalogLoading ? (
        /* 加载中与「没有技法」必须分开：技法目录来自服务端，
           还没读到时显示「空的」会让用户以为库是空的。 */
        <div className="fx-loading"><LoadingState rows={10} /></div>
      ) : catalogError ? (
        <ErrorState title="特效库暂时无法读取" body={catalogError}
          retryLabel="重新读取" onRetry={onRetryCatalog} />
      ) : catalogEmpty ? (
        <EmptyState icon="sparkles" title="导入第一组特效"
          body="从 GitHub 导入来源，浏览特效、镜头和创作风格。"
          action={{ label: '导入来源', onClick: onImport }} />
      ) : visible.length === 0 ? (
        scope === 'favorites' && !query && activeCount === 0 ? (
          <EmptyState
            icon="star"
            title="还没有收藏的技法"
            body="在卡片或详情里点星标，常用的技法会收进这里。"
            action={{ label: '去看全部技法', onClick: () => setScope('all') }}
          />
        ) : scope === 'recent' && !query && activeCount === 0 ? (
          <EmptyState
            icon="film"
            title="还没有最近使用"
            body="打开任意技法的详情，它就会出现在这里。"
            action={{ label: '去看全部技法', onClick: () => setScope('all') }}
          />
        ) : (
          <EmptyState
            icon="search"
            title="没有匹配的技法"
            body="换个关键词，或清除筛选条件。"
            action={{ label: query.trim() ? '清空搜索' : '重置筛选', onClick: resetAll }}
          />
        )
      ) : (
        groups ? (
          /* 按分类分段：段标题吸顶，滚到哪一段一眼可见（契约 §6） */
          <div className="fx-groups">
            {groups.map((g) => {
              /* 转场 / 粒子：段内小组（前端按名称归类，标题旁注明）；
                 合成：没有搜索词时按来源子类横排，每行可「查看全部」展开成网格 */
              const layout = sectionLayout(g.items, g.category, Boolean(query.trim()))
              /* 概览段（「全部」视图）：只露前几张，标题旁「查看全部」切到该类型 */
              const overview = Boolean(g.preview && !query.trim() && g.items.length > g.preview)
              /* 「全部」里只有一个类型段：段名与数量已在范围行，不再重复一层标题 */
              const soloKind = groups.length === 1 && Boolean(g.kind)
              return (
                <section key={g.id} id={sectionAnchorId(g.id)} className="fx-group" data-cat={g.category ?? 'sub'} data-kind={g.kind} data-layout={layout.mode} aria-label={`${g.label}，${g.items.length} 项`}>
                  {/* 段标题只写「名称 + 数量」；小组怎么归的不再在墙上解释 */}
                  {!soloKind && <h2 className="fx-group-head">
                    {g.label}<em>{g.items.length}</em>
                    {overview && g.kind && onShowKind && (
                      <Button type="button" variant="ghost" size="xs" className="fx-group-more" onClick={() => onShowKind(g.kind!)}>
                        查看全部{g.label}
                        <UiIcon icon={SemIcons.chevronRight} size="xs" className="ui-icon" />
                      </Button>
                    )}
                  </h2>}
                  {layout.mode === 'sub' && layout.parts.map((s) => (
                    <div key={s.id} className="fx-sub" data-sub={s.id} role="group" aria-label={`${s.label}，${s.items.length} 项`}>
                      <h3 className="fx-sub-head">{s.label}<em>{s.items.length}</em></h3>
                      <div className="fx-grid">{s.items.map(renderCard)}</div>
                    </div>
                  ))}
                  {layout.mode === 'rows' && layout.parts.map((r) => {
                    const open = expandedRows.has(r.id)
                    return (
                      <div key={r.id} className="fx-sub fx-row" data-open={open || undefined} role="group" aria-label={`${r.label}，${r.items.length} 项`}>
                        <h3 className="fx-sub-head">
                          {r.label}<em>{r.items.length}</em>
                          <span className="fx-row-src">{r.source}</span>
                          <Button type="button" variant="ghost" size="xs" className="fx-row-more" aria-expanded={open} onClick={() => toggleRow(r.id)}>
                            {open ? '收起' : '查看全部'}
                          </Button>
                        </h3>
                        <div className={open ? 'fx-grid' : 'fx-grid fx-row-track'}>{r.items.map(renderCard)}</div>
                      </div>
                    )
                  })}
                  {layout.mode === 'flat' && <div className="fx-grid">{(overview ? g.items.slice(0, g.preview) : g.items).map(renderCard)}</div>}
                </section>
              )
            })}
          </div>
        ) : (
          <div className="fx-grid">{sorted.map(renderCard)}</div>
        )
      )}
    </div>
    </>
  )

  /* 函数声明会提升，放在 return 之后只是为了让上面的结构先读到 */
  function renderCard(t: FxTechnique) {
    const hasOriginal = Boolean(originalSceneLoader(t.sourceProject, t.sourcePath))
    const previewActive = !drawerOpen && !workflowFor && (focusedPreviewId ?? hoveredPreviewId) === t.id
    return (
      <FxCard
        key={t.id}
        technique={t}
        fav={lib.favorites.includes(t.id)}
        hasOriginal={hasOriginal}
        previewActive={previewActive}
        poster={resolvePoster(t, originalPosters)}
        previewItem={hasOriginal ? previews.itemFor(t.sourceProject, t.sourcePath) : null}
        inPending={fxInPending(t.id)}
        pickActive={pick.active}
        picked={pick.active && pick.has(t.id)}
        grouped={Boolean(groups)}
        actions={cardActions}
      />
    )
  }
}
