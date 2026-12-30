import { useSlidingIndicator } from '@/shared/hooks/useSlidingIndicator'
import type * as React from 'react'
import { Icon } from './AssetIcon'
import { MEDIA_LABEL, type MediaType } from '../model/myAssets'
import { TYPE_IDS, SORT_LABEL, type SortKey } from '../model/assetDisplay'
import { MenuSelect } from '@/shared/components/MenuSelect'
import { SearchField } from '@/shared/components/SearchField'

interface Props {
  activeLabel: string
  scopeHint?: string
  visibleCount: number
  typeCounts: Record<MediaType | 'all', number>
  typeFilter: MediaType | 'all'
  setTypeFilter: (value: MediaType | 'all') => void
  sortKey: SortKey
  setSortKey: (value: SortKey) => void
  viewMode: 'grid' | 'list'
  setViewMode: (value: 'grid' | 'list') => void
  orgOpen: boolean
  toggleOrg: () => void
  pickMode: boolean
  togglePick: () => void
  hasFilter: boolean
  clearFilter: () => void
  countsState: 'loading' | 'unknown' | 'stale' | 'ready'
  search: string
  setSearch: (value: string) => void
  orgSlot?: React.ReactNode
}

/** 资源库「我的素材」单行工具栏（对齐原型 shots/library.png）：范围下拉 + 搜索 + 类型筛选 + 排序/视图/选择 + 导入。 */
export function AssetsToolbar(p: Props) {
  const countUnknown = p.countsState === 'loading' || p.countsState === 'unknown'
  const types = TYPE_IDS.filter((t) => countUnknown || p.typeCounts[t] > 0 || p.typeFilter === t)
  const typesRef = useSlidingIndicator({ activeKey: p.typeFilter, deps: [types.length, p.typeCounts] })
  const viewRef = useSlidingIndicator({ activeKey: p.viewMode })
  return (
    <div className="mya-browser-tools mya-v2-tools">
      <div className="mya-scope-wrap">
        <button
          type="button"
          className="mya-scope-btn"
          aria-expanded={p.orgOpen}
          onClick={p.toggleOrg}
          title={p.scopeHint ? `${p.activeLabel} · ${p.scopeHint}` : p.activeLabel}
        >
          <span>{p.activeLabel}</span>
          <em className="num">{countUnknown ? '—' : p.visibleCount.toLocaleString()}</em>
          <Icon name="chevron-down" />
        </button>
        {p.orgSlot}
      </div>

      <div className="mya-v2-search">
        <SearchField
          value={p.search}
          onChange={p.setSearch}
          placeholder="搜索名称、标签、授权"
          ariaLabel="搜索素材"
          onClear={() => p.setSearch('')}
          onKeyDown={event => {
            if (event.key !== 'Enter') return
            const first = event.currentTarget.closest('.mya-main')?.querySelector<HTMLElement>(
              '.mya-scroll[aria-busy="false"] :is(.mya-card, .mya-row, .mya-file-row)')
            if (first) { event.preventDefault(); first.focus() }
          }}
        />
      </div>

      {types.length > 1 || p.typeFilter !== 'all' ? (
        <div ref={typesRef} className="mya-types fm-slide fm-slide-track" role="group" aria-label="按素材类型筛选">
          <span className="fm-slide-thumb" aria-hidden="true" />
          <button type="button" aria-pressed={p.typeFilter === 'all'} onClick={() => p.setTypeFilter('all')}>
            全部
          </button>
          {types.map((type) => (
            <button key={type} type="button" aria-pressed={p.typeFilter === type} onClick={() => p.setTypeFilter(type)}>
              {MEDIA_LABEL[type]}
              <span>{countUnknown ? '—' : p.typeCounts[type]}</span>
            </button>
          ))}
        </div>
      ) : (
        <span className="mya-types-gap" />
      )}

      {p.hasFilter && (
        <button type="button" className="mya-reset" aria-label="清除筛选" onClick={p.clearFilter}>
          清除
        </button>
      )}

      <div className="mya-browser-views">
        <MenuSelect
          className="mya-sort"
          label=""
          icon={<Icon name="sort" />}
          iconOnly
          quiet
          align="end"
          title={`排序：${SORT_LABEL[p.sortKey]}`}
          ariaLabel="素材排序"
          value={p.sortKey}
          onChange={(v) => p.setSortKey(v as SortKey)}
          options={(Object.keys(SORT_LABEL) as SortKey[]).map((key) => ({ value: key, label: SORT_LABEL[key] }))}
        />
        <div ref={viewRef} className="mya-seg fm-slide fm-slide-track" role="group" aria-label="素材视图">
          <span className="fm-slide-thumb" aria-hidden="true" />
          {(['grid', 'list'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              aria-label={mode === 'grid' ? '网格视图' : '列表视图'}
              title={mode === 'grid' ? '网格视图' : '列表视图'}
              aria-pressed={p.viewMode === mode}
              className={p.viewMode === mode ? 'on' : ''}
              onClick={() => p.setViewMode(mode)}
            >
              <Icon name={mode === 'grid' ? 'layout-grid' : 'list'} />
            </button>
          ))}
        </div>
        <button
          type="button"
          className="mya-pickbtn"
          disabled={countUnknown}
          aria-pressed={p.pickMode}
          data-on={p.pickMode || undefined}
          onClick={p.togglePick}
        >
          <Icon name={p.pickMode ? 'x' : 'circle-check'} />
          <span>{p.pickMode ? '完成' : '选择'}</span>
        </button>
      </div>
    </div>
  )
}
