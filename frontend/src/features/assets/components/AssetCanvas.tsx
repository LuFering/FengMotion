import { memo, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type * as React from 'react'
import { useAssetScroll } from '../hooks/useAssetNavigation'
import type { LibraryPage } from '../model/assetPaging'
import { AssetPagination } from './AssetPagination'
import { Button } from '@/shared/ui/button'
import { LoadingState } from '@/shared/components/fm/LoadingState'
import { ErrorState } from '@/shared/components/fm/ErrorState'
import { EmptyState } from '@/shared/components/fm/EmptyState'
import { AssetName } from '@/features/assets/components/AssetName'
import { SORT_LABEL, assetUseBlock, assetFlag, assetFormatBadge, assetCardSpec, assetCardSpecNarrow, fullMeta, listSpec, licenseTone, mayHaveAlpha, reviewTone, type SortKey } from '@/features/assets/model/assetDisplay'
import {
  setAssetDragData,
  type PendingAsset,
  type AssetPurpose,
  type PendingRefCard,
  type PendingFxCard,
} from '@/features/assets/hooks/usePendingAssets'
import { setDragGhost, clearDragGhost } from '@/shared/pick-mode/dragGhost'
import {
  AssetImageThumb,
  AssetFontCardSurface,
  AssetTypedCardSurface,
  AssetVideoThumb,
} from '@/features/assets/components/AssetPreview'
import { Icon } from '@/features/assets/components/AssetIcon'
import {
  MEDIA_ICON,
  MEDIA_LABEL,
  SOURCE_LABEL,
  LICENSE_LABEL,
  REVIEW_LABEL,
  type MyAsset,
  type MediaType,
} from '@/features/assets/model/myAssets'
import { formatDur, formatBytes } from '@/features/assets/services/assetApiService'
import type { MigrationReport } from '@/features/assets/services/assetMigration'
import type { NodeId } from '@/features/assets/model/assetTree'

export interface AssetCanvasProps {
  addToPending: (ids: string[]) => number
  page?: LibraryPage
  busy: boolean
  storageKey: string
  position: string
  onPage: (value: number) => void
  clearFilter: () => void
  detailId: string | null
  hoveredVideo: string | null
  inputRef: React.RefObject<HTMLInputElement | null>
  legacyPending: boolean
  loadError: boolean
  loading: boolean
  migrating: boolean
  migration: MigrationReport | null
  migrationDone: number
  node: NodeId
  /** 当前分类名，用于项目空态文案 */
  scopeLabel: string
  /** 当前搜索词：筛选无结果时写明是哪几个条件筛空的 */
  search?: string
  /** 切到「全部素材」：项目为空、库里却有素材时给直达，不让人以为素材丢了 */
  onShowAll: () => void
  onGridKeys: (e: React.KeyboardEvent) => void
  openDetail: (a: MyAsset) => void
  pending: {
    items: PendingAsset[]
    add: (assetIds: string[], purpose?: AssetPurpose) => number
    addRef: (cards: PendingRefCard[]) => number
    addFx: (cards: PendingFxCard[]) => number
    remove: (assetId: string) => void
    removeMany: (assetIds: string[]) => void
    clear: () => void
    patch: (assetId: string, next: Partial<Omit<PendingAsset, 'assetId' | 'addedAt'>>) => void
    has: (assetId: string) => boolean
    saveFailed: boolean
    retrySave: () => void
  }
  pickMode: boolean
  runMigration: () => Promise<void>
  selected: Set<string>
  setHoveredVideo: React.Dispatch<React.SetStateAction<string | null>>
  setLoadVersion: React.Dispatch<React.SetStateAction<number>>
  onRetryInitial?: () => void
  sortKey: SortKey
  thumbs: Record<string, string>
  toggleFav: (a: MyAsset) => void
  toggleSelect: (id: string) => void
  typeFilter: 'all' | MediaType
  viewMode: 'grid' | 'list'
  visible: MyAsset[]
}

/** 我的素材的主画布：旧版素材迁移提示，以及加载/出错/空状态与素材的网格或列表账本。 */
function formatAssetDayLabel(ts: number): { key: string; label: string } {
  if (!Number.isFinite(ts) || ts <= 0) return { key: '更早', label: '更早' }
  const d = new Date(ts)
  const now = new Date()
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const startDay = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const diffDays = Math.round((startToday - startDay) / 86_400_000)
  if (diffDays === 0) return { key: '今天', label: '今天' }
  if (diffDays === 1) return { key: '昨天', label: '昨天' }
  const weekdays = ['日', '一', '二', '三', '四', '五', '六']
  if (diffDays > 1 && diffDays < 7) {
    const label = `${d.getMonth() + 1}月${d.getDate()}日 · 星期${weekdays[d.getDay()]}`
    return { key: label, label }
  }
  if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth()) {
    const label = `${d.getMonth() + 1}月${d.getDate()}日`
    return { key: label, label }
  }
  return { key: '更早', label: '更早' }
}

/** 时长时钟（对齐原型 fmtClock）：整秒「0:10」，带小数时保留一位「0:02.4」。 */
function formatDurClock(sec: number): string {
  const tenths = Math.round(Math.max(0, sec) * 10)
  const m = Math.floor(tenths / 600)
  const s = (tenths % 600) / 10
  const ss = Number.isInteger(s) ? String(s).padStart(2, '0') : s.toFixed(1).padStart(4, '0')
  return `${m}:${ss}`
}

function groupAssets(items: MyAsset[], sortKey: SortKey) {
  // 只有最近导入按日成组。按名称、大小、时长和最近使用排序时保留全库顺序。
  if (sortKey !== 'recent') {
    return [{ key: sortKey, label: SORT_LABEL[sortKey], items,
      media: items.filter(item => item.mediaType !== 'audio'),
      audio: items.filter(item => item.mediaType === 'audio'),
    }]
  }
  const groups: Array<{ key: string; label: string; items: MyAsset[]; media: MyAsset[]; audio: MyAsset[] }> = []
  const byKey = new Map<string, { key: string; label: string; items: MyAsset[]; media: MyAsset[]; audio: MyAsset[] }>()
  for (const item of items) {
    const { key, label } = formatAssetDayLabel(item.createdAt)
    let bucket = byKey.get(key)
    if (!bucket) {
      bucket = { key, label, items: [], media: [], audio: [] }
      byKey.set(key, bucket)
      groups.push(bucket)
    }
    bucket.items.push(item)
    if (item.mediaType === 'audio') bucket.audio.push(item)
    else bucket.media.push(item)
  }
  return groups
}

/** 原型 shots/library.png 的整行铺满：按素材比例把一行填满容器宽度，行高在目标高度附近浮动。 */
function rowRatio(a: MyAsset): number {
  if ((a.mediaType === 'image' || a.mediaType === 'video') && a.width && a.height) {
    return Math.max(0.62, Math.min(2.4, a.width / a.height))
  }
  return 1
}

function rowTargetFor(width: number): number {
  return width > 1000 ? 154 : width > 760 ? 139 : width < 360 ? 108 : 126
}

function isCompactAsset(a: MyAsset): boolean {
  return a.mediaType === 'audio' || a.mediaType === 'doc'
}

function layoutMediaRows(items: MyAsset[], width: number, target: number, gap: number) {
  const rows: Array<{ items: MyAsset[]; h: number; fileRow: boolean }> = []
  const filesPerLine = Math.max(1, Math.floor((width + gap) / 348))
  let start = 0
  while (start < items.length) {
    const fileRow = isCompactAsset(items[start])
    let end = start
    let ratio = 0
    while (end < items.length && isCompactAsset(items[end]) === fileRow) {
      const nextRatio = ratio + rowRatio(items[end])
      const height = (width - gap * (end - start)) / nextRatio
      if (fileRow ? end - start >= filesPerLine : end > start && height < target * 0.72) break
      end++
      ratio = nextRatio
      if (!fileRow && height <= target * 1.1) break
    }
    if (!fileRow && end < items.length && items.length - end <= 2) {
      const remaining = items.slice(end)
      const fullRatio = remaining.reduce((sum, a) => sum + rowRatio(a), ratio)
      const fullHeight = (width - gap * (items.length - start - 1)) / fullRatio
      if (!remaining.some(isCompactAsset) && fullHeight >= 82 && items.slice(start).every((a) => rowRatio(a) * fullHeight >= 120)) {
        end = items.length
        ratio = fullRatio
      }
    }
    const height = (width - (end - start - 1) * gap) / ratio
    rows.push({ items: items.slice(start, end), h: fileRow ? 50 : height > target * 1.32 ? target : height, fileRow })
    start = end
  }
  return rows
}

interface AssetCardActions {
  addToPending: (ids: string[]) => number
  dragIdsFor: (id: string) => string[]
  openDetail: (a: MyAsset) => void
  setHoveredVideo: React.Dispatch<React.SetStateAction<string | null>>
  toggleFav: (a: MyAsset) => void
  toggleSelect: (id: string) => void
}

const AssetFileRow = memo(function AssetFileRow({
  asset: a,
  isDetail,
  isSelected,
  inPending,
  pickMode,
  actions,
}: {
  asset: MyAsset
  isDetail: boolean
  isSelected: boolean
  inPending: boolean
  pickMode: boolean
  actions: AssetCardActions
}) {
  const flag = assetFlag(a)
  const blocked = assetUseBlock(a)
  const isFav = a.tags.includes('★')
  const spec = [
    assetCardSpec(a),
    a.duration != null ? formatDurClock(a.duration) : null,
    a.demo ? '示例' : null,
    a.refs.length ? `引用 ${a.refs.length}` : null,
  ].filter(Boolean).join(' · ')
  return (
    <div
      className="mya-file-row"
      data-on={isDetail || undefined}
      data-picked={isSelected || undefined}
      data-pending={inPending || undefined}
      data-pickmode={pickMode || undefined}
      role="group"
      aria-label={`${a.name}${isSelected ? '，已选择' : ''}`}
      tabIndex={0}
      title={fullMeta(a)}
      draggable={!blocked}
      onDragStart={(e) => {
        setAssetDragData(e.dataTransfer, actions.dragIdsFor(a.id))
      }}
      onDragEnd={clearDragGhost}
      onClick={() => (pickMode ? actions.toggleSelect(a.id) : actions.openDetail(a))}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          if (pickMode) actions.toggleSelect(a.id)
          else actions.openDetail(a)
        }
      }}
    >
      {pickMode || isSelected ? (
        <span className="mya-file-icon mya-file-check" aria-hidden="true">
          <Icon name={isSelected ? 'square-check' : 'square'} />
        </span>
      ) : a.mediaType === 'audio' && a.processingStatus !== 'failed' ? (
        <span className="mya-file-play" aria-hidden="true">
          <Icon name="play" />
        </span>
      ) : (
        <span className="mya-file-icon" aria-hidden="true">
          <Icon name={MEDIA_ICON[a.mediaType]} />
        </span>
      )}
      <span className="mya-file-copy">
        <b>{a.name}</b>
        <small className="num">{spec}</small>
      </span>
      {flag && (
        <span className="mya-flag" data-tone={flag.tone} title={flag.label}>
          <i aria-hidden="true" />
          {flag.label}
        </span>
      )}
      <button
        type="button"
        className="mya-file-fav"
        aria-pressed={isFav}
        data-on={isFav || undefined}
        aria-label={isFav ? `取消收藏 ${a.name}` : `收藏 ${a.name}`}
        title={isFav ? '取消收藏' : '收藏'}
        onClick={(e) => {
          e.stopPropagation()
          actions.toggleFav(a)
        }}
      >
        <Icon name={isFav ? 'star-fill' : 'star'} />
      </button>
    </div>
  )
})

const AssetMediaCard = memo(function AssetMediaCard({
  asset: a,
  thumb,
  isDetail,
  isSelected,
  inPending,
  videoActive,
  pickMode,
  width,
  rowHeight,
  actions,
}: {
  asset: MyAsset
  thumb?: string
  isDetail: boolean
  isSelected: boolean
  inPending: boolean
  videoActive: boolean
  pickMode: boolean
  width?: number
  rowHeight?: number
  actions: AssetCardActions
}) {
  const flag = assetFlag(a)
  const blocked = assetUseBlock(a)
  const isFav = a.tags.includes('★')
  const style: CSSProperties | undefined =
    width != null && rowHeight != null
      ? { width: `${width}px`, flex: '0 0 auto', ['--mya-row-h' as string]: `${rowHeight}px` }
      : undefined
  return (
    <div
      className="mya-card"
      style={style}
      data-media={a.mediaType}
      data-alpha={mayHaveAlpha(a) || undefined}
      onMouseEnter={() => {
        if (a.mediaType === 'video') actions.setHoveredVideo(a.id)
      }}
      onMouseLeave={() => actions.setHoveredVideo((id) => (id === a.id ? null : id))}
      onFocus={() => {
        if (a.mediaType === 'video') actions.setHoveredVideo(a.id)
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) {
          actions.setHoveredVideo((id) => (id === a.id ? null : id))
        }
      }}
      data-on={isDetail || undefined}
      data-picked={isSelected || undefined}
      data-pending={inPending || undefined}
      role="group"
      aria-label={`${a.name}${isSelected ? '，已选择' : ''}`}
      tabIndex={0}
      title={fullMeta(a)}
      draggable={!blocked}
      onDragStart={(e) => {
        const ids = actions.dragIdsFor(a.id)
        setAssetDragData(e.dataTransfer, ids)
        const ghostEl = setDragGhost({
          thumb,
          label: a.name,
          count: ids.length,
        })
        e.dataTransfer.setDragImage(ghostEl, 28, 28)
      }}
      onDragEnd={clearDragGhost}
      data-pickmode={pickMode || undefined}
      onClick={() => (pickMode ? actions.toggleSelect(a.id) : actions.openDetail(a))}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          if (pickMode) actions.toggleSelect(a.id)
          else actions.openDetail(a)
        }
      }}
    >
      <div className="mya-thumb">
        {a.mediaType === 'video' ? (
          <AssetVideoThumb
            assetId={a.id}
            poster={thumb}
            active={videoActive}
          />
        ) : a.mediaType === 'font' ? (
          <AssetFontCardSurface asset={a} />
        ) : thumb ? (
          <AssetImageThumb key={thumb} src={thumb} />
        ) : a.mediaType === 'doc' ? (
          <AssetTypedCardSurface asset={a} />
        ) : (
          <span className="mya-thumb-ph">
            <Icon name={MEDIA_ICON[a.mediaType]} />
          </span>
        )}

        <label
          className="mya-check"
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
        >
          <input
            type="checkbox"
            checked={isSelected}
            onChange={() => actions.toggleSelect(a.id)}
            aria-label={`选择 ${a.name}`}
          />
        </label>
        <button
          type="button"
          className="mya-star"
          data-on={isFav || undefined}
          aria-pressed={isFav}
          aria-label={isFav ? `取消收藏 ${a.name}` : `收藏 ${a.name}`}
          title={isFav ? '取消收藏' : '收藏'}
          onClick={(e) => {
            e.stopPropagation()
            actions.toggleFav(a)
          }}
        >
          <Icon name={isFav ? 'star-fill' : 'star'} />
        </button>
        <button
          type="button"
          className="mya-pending-btn"
          data-added={inPending || undefined}
          aria-label={inPending ? `${a.name} 已在待发送` : `把 ${a.name} 加入待发送`}
          title={blocked || (inPending ? '已在待发送' : '加入待发送')}
          disabled={!!blocked || inPending}
          onClick={(e) => {
            e.stopPropagation()
            actions.addToPending([a.id])
          }}
        >
          {inPending ? <Icon name="square-check" /> : <Icon name="plus" />}
        </button>
        {flag && (
          <span className="mya-flag mya-flag-onmedia" data-tone={flag.tone} title={flag.label}>
            <i aria-hidden="true" />
            {flag.label}
          </span>
        )}
        {a.demo && <span className="mya-demo">演示</span>}
        {a.mediaType === 'video' && (
          <span className="mya-dur num">
            <Icon name="play" />
            {a.duration != null && Number.isFinite(a.duration) && a.duration > 0 ? formatDurClock(a.duration) : '视频'}
          </span>
        )}
      </div>
      {/* 原型「图在框内、字在图外」：无边框圆角画面 + 下方两行干净信息 */}
      <div className="mya-card-body">
        <div className="mya-card-name" title={a.name}><AssetName name={a.name} /></div>
        <div className="mya-card-meta">
          <span className="mya-card-spec" title={assetCardSpec(a)}>
            {width != null && width < 205 ? assetCardSpecNarrow(a) : assetCardSpec(a)}
          </span>
          {a.refs.length > 0 && (
            <span
              className="mya-refs-badge"
              title={`被引用 ${a.refs.length} 处：${a.refs.map((r) => r.label).join('、')}`}
              aria-label={`被引用 ${a.refs.length} 处`}
            >
              引用 {a.refs.length}
            </span>
          )}
        </div>
      </div>
    </div>
  )
})

export function AssetCanvas({
  addToPending,
  page, busy, storageKey, position, onPage,
  clearFilter,
  detailId,
  hoveredVideo,
  inputRef,
  legacyPending,
  loadError,
  loading,
  migrating,
  migration,
  migrationDone,
  node,
  scopeLabel,
  search = '',
  onShowAll,
  onGridKeys,
  openDetail,
  pending,
  pickMode,
  runMigration,
  selected,
  setHoveredVideo,
  setLoadVersion,
  onRetryInitial,
  sortKey,
  thumbs,
  toggleFav,
  toggleSelect,
  typeFilter,
  viewMode,
  visible,
}: AssetCanvasProps) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const daysRef = useRef<HTMLDivElement | null>(null)
  const [gridW, setGridW] = useState(0)
  useLayoutEffect(() => {
    const el = daysRef.current
    if (!el) return
    const measure = () => setGridW(el.clientWidth)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [node, typeFilter, sortKey, viewMode, visible.length])

  useAssetScroll(scrollRef, storageKey, position, !!page && (viewMode === 'list' || gridW > 0 || visible.length === 0))
  const groups = useMemo(() => viewMode === 'grid' ? groupAssets(visible, sortKey) : [], [visible, sortKey, viewMode])
  const latestRef = useRef({ addToPending, openDetail, selected, setHoveredVideo, toggleFav, toggleSelect })
  useLayoutEffect(() => {
    latestRef.current = { addToPending, openDetail, selected, setHoveredVideo, toggleFav, toggleSelect }
  })
  const cardActions = useMemo<AssetCardActions>(() => ({
    addToPending: (ids) => latestRef.current.addToPending(ids),
    dragIdsFor: (id) => {
      const sel = latestRef.current.selected
      return sel.has(id) && sel.size > 1 ? [...sel] : [id]
    },
    openDetail: (a) => latestRef.current.openDetail(a),
    setHoveredVideo: (updater) => latestRef.current.setHoveredVideo(updater),
    toggleFav: (a) => latestRef.current.toggleFav(a),
    toggleSelect: (id) => latestRef.current.toggleSelect(id),
  }), [])

  const renderFileRow = (a: MyAsset) => (
    <AssetFileRow
      key={a.id}
      asset={a}
      isDetail={detailId === a.id}
      isSelected={selected.has(a.id)}
      inPending={pending.has(a.id)}
      pickMode={pickMode}
      actions={cardActions}
    />
  )

  const renderMediaCard = (a: MyAsset, width?: number, rowHeight?: number) => (
    <AssetMediaCard
      key={a.id}
      asset={a}
      thumb={thumbs[a.id]}
      isDetail={detailId === a.id}
      isSelected={selected.has(a.id)}
      inPending={pending.has(a.id)}
      videoActive={hoveredVideo === a.id && !pickMode && !detailId}
      pickMode={pickMode}
      width={width}
      rowHeight={rowHeight}
      actions={cardActions}
    />
  )

  return (
    <main className="mya-canvas">
      {legacyPending && (
        <div className="mya-migrate" role="status">
          <div className="mya-migrate-text">
            {migration?.phase === 'failed' ? (
              <>
                <strong>上次迁移未完成</strong>
                <span>
                  已有 {migration.migrated} 个迁移成功、{migration.failed} 个失败。
                  失败项仍保留在浏览器里，可以重试。
                </span>
              </>
            ) : (
              <>
                <strong>发现旧版素材</strong>
                <span>
                  旧版把素材存在浏览器里，新版存在素材库。迁移会把文件复制到素材库并保留名称、标签与授权；
                  原来的浏览器数据不会删除。
                </span>
              </>
            )}
          </div>
          <button
            type="button"
            className="mya-migrate-btn"
            onClick={() => void runMigration()}
            disabled={migrating}
          >
            {migrating ? `迁移中 ${migrationDone} / ${migration?.total ?? 0}` : '迁移到素材库'}
          </button>
        </div>
      )}
      {loadError && page && visible.length > 0 && <div role="alert" className="mya-page-warning">
        <Icon name="circle-alert" />未能更新，仍显示上次的结果
        <Button type="button" size="sm" variant="ghost" onClick={() => setLoadVersion(v => v + 1)}>重试</Button>
      </div>}
      <div className="mya-scroll" ref={scrollRef} aria-busy={busy} data-refreshing={busy && !!page || undefined}>
        {loading || (busy && visible.length === 0) ? (
          <LoadingState variant={viewMode === 'list' ? 'list' : 'grid'} rows={8}
            label={search.trim() ? `正在搜索「${search.trim()}」` : node === 'all' ? '正在读取素材' : `正在读取「${scopeLabel}」的素材`} />
        ) : loadError && !visible.length ? (
          <ErrorState title="素材库读取失败"
            body="暂时无法读取素材库，请检查本地服务后重试。"
            onRetry={onRetryInitial ?? (() => setLoadVersion((v) => v + 1))}
          />
        ) : visible.length === 0 ? (
          page?.libraryTotal === 0 ? (
            <EmptyState
              icon="image"
              title={node.startsWith('proj:') ? '素材库中暂无此项目的素材' : '还没有入库的素材'}
              body={node.startsWith('proj:') ? '对话中上传的附件仍在原对话中。需要跨项目复用的文件，可以在这里导入素材库。' : '导入图片、视频、音频、字体或文档，供不同项目选用。也可以直接拖入文件。'}
              action={{ label: '导入素材', onClick: () => inputRef.current?.click() }}
            />
          ) : node.startsWith('proj:') && typeFilter === 'all' && !search.trim() ? (
            // 项目本身还没有素材：不是「筛选条件不对」，要告诉用户怎么把素材放进来。
            // 有搜索词时项目里可能有素材、只是没搜到，走下面的「筛选无结果」，不能说成「还没有素材」
            <EmptyState
              icon="clapperboard"
              title={`素材库中暂无「${scopeLabel}」的素材`}
              body="在这里导入的素材会归属到这个项目；也可以在全部素材里选中后「移至项目」。"
              action={{ label: '导入素材', onClick: () => inputRef.current?.click() }}
              secondary={{ label: `查看全部素材（${page?.libraryTotal}）`, onClick: onShowAll }}
            />
          ) : (
            <EmptyState
              icon="image"
              title="没有符合当前筛选的素材"
              body={filterSummary(scopeLabel, node, typeFilter, search)}
              action={{ label: search.trim() ? '清空搜索' : '重置筛选', onClick: clearFilter }}
            />
          )
        ) : viewMode === 'grid' ? (
          <div className="mya-days" ref={daysRef} onKeyDown={onGridKeys}>
            {groups.map((group) => (
              <section key={group.key} className="mya-day-group" aria-label={group.label}>
                <header className="mya-day-head">
                  <h3>{group.label}</h3>
                  {groups.length > 1 && <em className="num">{group.items.length}</em>}
                  {sortKey === 'recent' && (group.key === '今天' || group.key === '昨天') && (
                    <span className="mya-day-date">
                      {new Date(group.items[0].createdAt).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'short' })}
                    </span>
                  )}
                </header>
                {group.items.length > 0 && (
                  gridW > 0 ? (
                    <div className="mya-jrows">
                      {layoutMediaRows(group.items, gridW, rowTargetFor(gridW), 10).map((row, ri) => (
                        <div className="mya-jrow" key={ri}>
                          {row.fileRow
                            ? row.items.map((a) => renderFileRow(a))
                            : row.items.map((a) => {
                                const w = Math.floor(rowRatio(a) * row.h * 64) / 64
                                return renderMediaCard(a, w, row.h)
                              })}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="mya-grid">
                      {group.media.map((a) => renderMediaCard(a))}
                    </div>
                  )
                )}
                {group.audio.length > 0 && gridW === 0 && (
                  <div className="mya-audio-list">
                    {group.audio.map((a) => {
                      const inPending = pending.has(a.id)
                      const blocked = assetUseBlock(a)
                      const isFav = a.tags.includes('★')
                      return (
                        <div
                          key={a.id}
                          className="mya-audio-strip"
                          data-on={detailId === a.id || undefined}
                          data-picked={selected.has(a.id) || undefined}
                          data-pending={inPending || undefined}
                          data-pickmode={pickMode || undefined}
                          role="group"
                          aria-label={`${a.name}${selected.has(a.id) ? '，已选择' : ''}`}
                          tabIndex={0}
                          title={fullMeta(a)}
                          draggable={!blocked}
                          onDragStart={(e) => {
                            const ids = selected.has(a.id) && selected.size > 1 ? [...selected] : [a.id]
                            setAssetDragData(e.dataTransfer, ids)
                            const ghostEl = setDragGhost({ thumb: thumbs[a.id], label: a.name, count: ids.length })
                            e.dataTransfer.setDragImage(ghostEl, 28, 28)
                          }}
                          onDragEnd={clearDragGhost}
                          onClick={() => (pickMode ? toggleSelect(a.id) : openDetail(a))}
                          onKeyDown={(e) => {
                            if (e.target !== e.currentTarget) return
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault()
                              if (pickMode) toggleSelect(a.id)
                              else openDetail(a)
                            }
                          }}
                        >
                          <label
                            className="mya-audio-check"
                            onClick={(e) => e.stopPropagation()}
                            onKeyDown={(e) => e.stopPropagation()}
                          >
                            <input
                              type="checkbox"
                              checked={selected.has(a.id)}
                              onChange={() => toggleSelect(a.id)}
                              aria-label={`选择 ${a.name}`}
                            />
                          </label>
                          <span className="mya-audio-badge" aria-hidden="true">
                            <Icon name={MEDIA_ICON[a.mediaType]} />
                          </span>
                          <div className="mya-audio-info">
                            <div className="mya-audio-name"><AssetName name={a.name} /></div>
                            <div className="mya-audio-meta">
                              <span className="mya-fmt">{assetFormatBadge(a)}</span>
                              <span className="num">
                                {[a.duration != null ? formatDur(a.duration) : null, formatBytes(a.sizeBytes)].filter(Boolean).join(' · ')}
                              </span>
                            </div>
                          </div>
                          <div className="mya-audio-acts" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              className="mya-row-actbtn"
                              data-on={isFav || undefined}
                              aria-pressed={isFav}
          aria-label={isFav ? `取消收藏 ${a.name}` : `收藏 ${a.name}`}
                              title={isFav ? '取消收藏' : '收藏'}
                              onClick={() => toggleFav(a)}
                            >
                              <Icon name="star" />
                            </button>
                            <button
                              type="button"
                              className="mya-row-actbtn"
                              data-added={inPending || undefined}
                              aria-label={inPending ? `${a.name} 已在待发送` : `把 ${a.name} 加入待发送`}
                              title={blocked || (inPending ? '已在待发送' : '加入待发送')}
                              disabled={!!blocked || inPending}
                              onClick={() => addToPending([a.id])}
                            >
                              {inPending ? <Icon name="square-check" /> : <Icon name="plus" />}
                            </button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </section>
            ))}
          </div>
        ) : (
          <div className="mya-list" onKeyDown={onGridKeys}>
            <div className="mya-list-head">
              <span className="mya-col-check" />
              <span className="mya-col-name">名称</span>
              <span className="mya-col-dim">时长 / 尺寸</span>
              <span className="mya-col-size">大小</span>
              <span className="mya-col-src">来源</span>
              <span className="mya-col-lic">授权</span>
              <span className="mya-col-rev">审核</span>
              <span className="mya-col-refs">引用</span>
              <span className="mya-col-acts"><span className="mya-sr">操作</span></span>
            </div>
            {visible.map((a) => {
              const inPending = pending.has(a.id)
              const blocked = assetUseBlock(a)
              const isFav = a.tags.includes('★')
              return (
                <div
                  key={a.id}
                  className="mya-row"
                  data-on={detailId === a.id || undefined}
                  data-picked={selected.has(a.id) || undefined}
                  data-pending={inPending || undefined}
                  role="group"
                  aria-label={`${a.name}${selected.has(a.id) ? '，已选择' : ''}`}
                  tabIndex={0}
                  draggable={!blocked}
                  onDragStart={(e) => {
                    const ids = selected.has(a.id) && selected.size > 1 ? [...selected] : [a.id]
                    setAssetDragData(e.dataTransfer, ids)
                    const ghostEl = setDragGhost({
                      thumb: thumbs[a.id],
                      label: a.name,
                      count: ids.length,
                    })
                    e.dataTransfer.setDragImage(ghostEl, 28, 28)
                  }}
                  onDragEnd={clearDragGhost}
                  data-pickmode={pickMode || undefined}
                  onClick={() => (pickMode ? toggleSelect(a.id) : openDetail(a))}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      if (pickMode) toggleSelect(a.id)
                      else openDetail(a)
                    }
                  }}
                >
                  <span
                    className="mya-col-check"
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => e.stopPropagation()}
                  >
                    <input
                      type="checkbox"
                      checked={selected.has(a.id)}
                      onChange={() => toggleSelect(a.id)}
                      aria-label={`选择 ${a.name}`}
                    />
                  </span>
                  <span className="mya-col-name">
                    <span className="mya-row-thumb" data-media={a.mediaType} data-alpha={mayHaveAlpha(a) || undefined}>
                      {thumbs[a.id] ? (
                        <AssetImageThumb key={thumbs[a.id]} src={thumbs[a.id]} />
                      ) : (
                        <Icon name={MEDIA_ICON[a.mediaType]} />
                      )}
                    </span>
                    <span className="mya-row-text">
                      <span className="mya-row-name" title={a.name}><AssetName name={a.name} /></span>
                      <span className="mya-row-sub">
                        <span>{assetFormatBadge(a)}</span>
                        <span className="mya-compact-size">{formatBytes(a.sizeBytes)}</span>
                        {a.demo && <span className="mya-demo">演示</span>}
                        {blocked && <span className="mya-row-note">{blocked}</span>}
                      </span>
                    </span>
                    {isFav && <Icon name="star-fill" className="mya-row-star" />}
                  </span>
                  <span className="mya-col-dim num">{listSpec(a)}</span>
                  <span className="mya-col-size num">{formatBytes(a.sizeBytes)}</span>
                  <span className="mya-col-src">{SOURCE_LABEL[a.sourceType]}</span>
                  <span className="mya-col-lic">
                    <span className="mya-cell-state" data-tone={licenseTone(a.licenseStatus) ?? undefined}>
                      {LICENSE_LABEL[a.licenseStatus]}
                    </span>
                  </span>
                  <span className="mya-col-rev">
                    <span className="mya-cell-state" data-tone={reviewTone(a.reviewStatus) ?? undefined}>
                      {REVIEW_LABEL[a.reviewStatus]}
                    </span>
                  </span>
                  <span
                    className="mya-col-refs num"
                    title={a.refs.length > 0 ? a.refs.map((r) => r.label).join('、') : undefined}
                  >
                    {a.refs.length > 0 ? a.refs.length : '—'}
                  </span>
                  <span className="mya-col-acts" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      className="mya-row-actbtn"
                      data-added={inPending || undefined}
                      title={blocked || (inPending ? '已在待发送' : '加入待发送')}
                      disabled={!!blocked || inPending}
                      aria-label={inPending ? `${a.name} 已在待发送` : `把 ${a.name} 加入待发送`}
                      onClick={() => addToPending([a.id])}
                    >
                      <Icon name={inPending ? 'square-check' : 'plus'} />
                    </button>
                    <button
                      type="button"
                      className="mya-row-actbtn"
                      data-on={isFav || undefined}
                      title={isFav ? '取消收藏' : '收藏'}
                      aria-pressed={isFav}
          aria-label={isFav ? `取消收藏 ${a.name}` : `收藏 ${a.name}`}
                      onClick={() => toggleFav(a)}
                    >
                      <Icon name="star" />
                    </button>
                  </span>
                </div>
              )
            })}
          </div>
        )}
      </div>
      {page && <AssetPagination page={page.page} total={page.total} busy={busy} onPage={onPage} />}
    </main>
  )
}

/** 筛选无结果时的说明：把生效的条件逐个写出来（分类 · 类型 · 搜索词），用户才知道该放宽哪一个 */
function filterSummary(scopeLabel: string, node: NodeId, typeFilter: 'all' | MediaType, search: string): string {
  const parts: string[] = []
  if (node !== 'all') parts.push(`分类「${scopeLabel}」`)
  if (typeFilter !== 'all') parts.push(`类型「${MEDIA_LABEL[typeFilter]}」`)
  const q = search.trim()
  if (q) parts.push(`搜索「${q.length > 24 ? `${q.slice(0, 24)}…` : q}」`)
  return parts.length ? `当前条件：${parts.join(' · ')}。放宽其中一项，或清除全部筛选。` : '换个分类，或清除搜索条件。'
}
