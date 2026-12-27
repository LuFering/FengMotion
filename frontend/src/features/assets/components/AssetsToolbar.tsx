import type * as React from 'react'
import { Icon } from './AssetIcon'
import { MEDIA_LABEL, type MediaType } from '../model/myAssets'
import { TYPE_IDS, SORT_LABEL, type SortKey } from '../model/assetDisplay'
import { MenuSelect } from '@/shared/components/MenuSelect'
import { LibraryChoices, LibraryToolbar } from '@/features/library/LibraryToolbar'
import { Button } from '@/shared/ui/button'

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

export function AssetsToolbar(p: Props) {
  const countUnknown = p.countsState === 'loading' || p.countsState === 'unknown'
  const types = TYPE_IDS.filter(t => countUnknown || p.typeCounts[t] > 0 || p.typeFilter === t)
  return (
    <LibraryToolbar
      scope={
        <div className="mya-scope-wrap">
          <Button type="button" variant="ghost" className="mya-scope-btn" aria-expanded={p.orgOpen}
            onClick={p.toggleOrg} title={p.scopeHint ? `${p.activeLabel} · ${p.scopeHint}` : p.activeLabel}>
            <span>{p.activeLabel}</span>
            <em className="num">{countUnknown ? '—' : p.visibleCount.toLocaleString()}</em>
            <Icon name="chevron-down" />
          </Button>
          {p.orgSlot}
        </div>
      }
      query={p.search}
      setQuery={p.setSearch}
      shortcutDisabled={p.orgOpen}
      placeholder="搜索名称、标签、授权"
      searchLabel="搜索素材"
      resultSelector=".mya-scroll[aria-busy=false] :is(.mya-card, .mya-row, .mya-file-row, .mya-audio-strip)"
      filters={
        <>
          {(types.length > 1 || p.typeFilter !== 'all') && (
            <LibraryChoices<MediaType | 'all'> label="按素材类型筛选" value={p.typeFilter} onChange={p.setTypeFilter}
              options={[{ id: 'all', label: '全部' }, ...types.map(id => ({
                id, label: MEDIA_LABEL[id], count: countUnknown ? '—' : p.typeCounts[id],
              }))]} />
          )}
          {p.hasFilter && (
            <Button type="button" size="icon" variant="ghost" aria-label="重置筛选" title="重置范围与类型"
              onClick={p.clearFilter}><Icon name="x" /></Button>
          )}
        </>
      }
      actions={
        <>
          <MenuSelect className="mya-sort" label="" icon={<Icon name="sort" />} iconOnly quiet align="end"
            title={`排序：${SORT_LABEL[p.sortKey]}`} ariaLabel="素材排序" value={p.sortKey}
            onChange={v => p.setSortKey(v as SortKey)}
            options={(Object.keys(SORT_LABEL) as SortKey[]).map(value => ({ value, label: SORT_LABEL[value] }))} />
          <div className="lib-choices lib-views" role="group" aria-label="素材视图">
            {(['grid', 'list'] as const).map(mode => (
              <Button type="button" key={mode} variant="ghost" size="icon"
                aria-label={mode === 'grid' ? '网格视图' : '列表视图'}
                title={mode === 'grid' ? '网格视图' : '列表视图'}
                aria-pressed={p.viewMode === mode} onClick={() => p.setViewMode(mode)}>
                <Icon name={mode === 'grid' ? 'layout-grid' : 'list'} />
              </Button>
            ))}
          </div>
          <Button type="button" className="lib-pick" variant="outline" disabled={countUnknown}
            aria-pressed={p.pickMode} onClick={p.togglePick}>
            <Icon name={p.pickMode ? 'x' : 'circle-check'} />
            {p.pickMode ? '退出选择' : '选择'}
          </Button>
        </>
      }
    />
  )
}
