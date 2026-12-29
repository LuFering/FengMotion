import { useSlidingIndicator } from '@/shared/hooks/useSlidingIndicator'
import { Button } from '@/shared/ui/button'
import type * as React from 'react'
import { SearchField } from '@/shared/components/SearchField'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { CATEGORY_IDS, categoryLabel, EXEC_IDS, execLabel, IMPL_IDS, implLabel, INPUT_IDS, inputLabel, COMPLEXITY_STEPS } from '@/features/fx/model/fxFilters'
import { MenuSelect } from '@/shared/components/MenuSelect'
import type { Scope, SortKey } from '@/features/fx/model/fxLibraryStore'
import type { FxCategory, FxTechnique, FxExecType, FxImpl, FxInputKind } from '@/features/fx/model/fxTechniques'

export interface FxMetaBarProps {
  /** 类型页签不显示时（只有一类），总数写在「全部」上 */
  countsUnknown: boolean
  showAllCount?: boolean
  SCOPES: { id: Scope; label: string; count: number; icon: React.ReactNode }[]
  activeCount: number
  cat: 'all' | FxCategory
  clearFilters: () => void
  counts: { category: Map<FxCategory, number>; featured: number; favorites: number; recent: number }
  exec: 'all' | FxExecType
  filtersOpen: boolean
  impl: 'all' | FxImpl
  inputKind: 'all' | FxInputKind
  maxComplexity: number
  previewKind: 'all' | 'motion' | 'still'
  query: string
  scope: Scope
  searchRef: React.RefObject<HTMLInputElement | null>
  searched: FxTechnique[]
  semanticNote: { degraded: boolean; reason?: string } | null
  setCat: React.Dispatch<React.SetStateAction<'all' | FxCategory>>
  setExec: React.Dispatch<React.SetStateAction<'all' | FxExecType>>
  setFiltersOpen: React.Dispatch<React.SetStateAction<boolean>>
  setImpl: React.Dispatch<React.SetStateAction<'all' | FxImpl>>
  setInputKind: React.Dispatch<React.SetStateAction<'all' | FxInputKind>>
  setMaxComplexity: React.Dispatch<React.SetStateAction<number>>
  setPreviewKind: React.Dispatch<React.SetStateAction<'all' | 'motion' | 'still'>>
  setQuery: React.Dispatch<React.SetStateAction<string>>
  setScope: React.Dispatch<React.SetStateAction<Scope>>
  setSort: React.Dispatch<React.SetStateAction<SortKey>>
  setSourceFilter: React.Dispatch<React.SetStateAction<string>>
  sort: SortKey
  sourceFilter: string
  sources: [string, number][]
  visible: FxTechnique[]
}

/** 技法库列表上方的工具栏：浏览范围、来源、搜索、筛选浮层与已生效的筛选标签、结果数和排序。 */
export function FxMetaBar({ SCOPES, activeCount, cat, clearFilters, counts, exec, filtersOpen, impl, inputKind, maxComplexity, previewKind, query, scope, searchRef, searched, semanticNote, setCat, setExec, setFiltersOpen, setImpl, setInputKind, setMaxComplexity, setPreviewKind, setQuery, setScope, setSort, setSourceFilter, sort, sourceFilter, sources, visible, countsUnknown, showAllCount }: FxMetaBarProps) {
  /* 筛选组只在能分出不同结果时出现：真实数据里能力、实现、复杂度、输入、预览全部相同，
     列出来只会让人点了也筛不出东西。当前已选的值始终保留，方便取消。
     见 docs/contracts/fx-library-ui.md §3。 */
  const total = searched.length
  const has = (pred: (t: FxTechnique) => boolean) => searched.some(pred)
  const splits = (pred: (t: FxTechnique) => boolean) => {
    const n = searched.filter(pred).length
    return n > 0 && n < total
  }
  const showExec = exec !== 'all' || EXEC_IDS.some((id) => splits((t) => t.execType === id))
  const showPreview = previewKind !== 'all' || splits((t) => !!t.previewVideo)
  const showImpl = impl !== 'all' || IMPL_IDS.some((id) => splits((t) => t.impl === id))
  const showInput = inputKind !== 'all' || INPUT_IDS.some((id) => splits((t) => t.inputKinds.includes(id)))
  const showComplexity = maxComplexity < 5 || new Set(searched.map((t) => t.complexity)).size > 1
  /* 分类与来源也收进「筛选」（2026-11-25 界面打磨）：工具条上原有分类 / 来源两个下拉，
     和标题行的类型页签、内容区的分区导航叠成三套「按类别切」，看不出谁管谁。
     一组都分不出结果时按钮不出现 */
  const catIds = CATEGORY_IDS.filter((id) => (counts.category.get(id) ?? 0) > 0 || cat === id)
  const showCat = cat !== 'all' || catIds.length > 1
  const showSource = Boolean(sourceFilter) || sources.length > 1
  const showFilters = showCat || showSource || showExec || showPreview || showImpl || showInput || showComplexity
  const techCount = activeCount
  const scopeRef = useSlidingIndicator({ activeKey: scope, deps: [SCOPES, showAllCount] })

  const sortOptions = [
    { value: 'cat', label: '按分类' },
    { value: 'name', label: '名称' },
    ...(showComplexity || sort === 'complexity' ? [{ value: 'complexity', label: '复杂度' }] : []),
    { value: 'updated', label: '最近更新' },
  ]

  return (
    <div className="fx-meta">
      <nav ref={scopeRef} className="fx-meta-scope fm-slide fm-slide-track" aria-label="范围">
        <span className="fm-slide-thumb" aria-hidden="true" />
        {SCOPES.map((s) => (
          <Button key={s.id} variant="ghost" size="sm" type="button" data-on={scope === s.id ? '' : undefined} aria-pressed={scope === s.id} onClick={() => setScope(s.id)}>
            {/* 「全部」的数字和类型页签的「全部」是同一个数：页签在时不重复写，页签收起时写在这里 */}
            {s.label}{(s.id !== 'all' || showAllCount) && <em className="num">{countsUnknown ? '—' : s.count}</em>}
          </Button>
        ))}
      </nav>
      <div className="fx-cmd-search">
        <SearchField
          inputRef={searchRef}
          value={query}
          onChange={setQuery}
          placeholder="搜索名称、用途、风格"
          ariaLabel="搜索技法"
        />
        {/* 检索降级时必须明说：不标注的话，用户会把字面匹配当成语义命中，
            据此判断「库里只有这些」。这是库内最容易误导人的一处。 */}
        {query.trim() && semanticNote?.degraded && (
          <p className="fx-search-note" role="status">
            语义检索未接入，以下按关键词字面匹配
          </p>
        )}
      </div>
      {showFilters && <div className="fx-filterwrap">
        <button
          type="button"
          className="fx-toolbtn"
          aria-expanded={filtersOpen}
          data-on={filtersOpen || techCount > 0 ? '' : undefined}
          onClick={() => setFiltersOpen((v) => !v)}
        >
          <UiIcon icon={SemIcons.filter} size="sm" className="ui-icon" />
          筛选
          {techCount > 0 && <b className="fx-badge num">{techCount}</b>}
          <UiIcon icon={SemIcons.collapse} size="xs" className={filtersOpen ? 'fx-chev is-open' : 'fx-chev'} />
        </button>
        {filtersOpen && (
          <>
            <div className="fx-pop-backdrop" onClick={() => setFiltersOpen(false)} />
            <div className="fx-pop" role="dialog" aria-label="筛选条件">
              {showCat && <div className="fx-filtergroup">
                <span className="fx-filterlabel" id="fx-fg-cat">分类</span>
                <div className="fx-chips" role="group" aria-labelledby="fx-fg-cat">
                  <button type="button" className="fx-chip" aria-pressed={cat === 'all'} data-on={cat === 'all' ? '' : undefined} onClick={() => setCat('all')}>全部<em className="num">{total}</em></button>
                  {catIds.map((id) => (
                    <button key={id} type="button" className="fx-chip" aria-pressed={cat === id} data-on={cat === id ? '' : undefined} onClick={() => setCat(cat === id ? 'all' : id)}>
                      {categoryLabel(id)}<em className="num">{counts.category.get(id) ?? 0}</em>
                    </button>
                  ))}
                </div>
              </div>}
              {showSource && <div className="fx-filtergroup">
                <span className="fx-filterlabel" id="fx-fg-src">来源</span>
                <div className="fx-chips" role="group" aria-labelledby="fx-fg-src">
                  <button type="button" className="fx-chip" aria-pressed={!sourceFilter} data-on={!sourceFilter ? '' : undefined} onClick={() => setSourceFilter('')}>全部</button>
                  {sources.map(([name, count]) => (
                    <button key={name} type="button" className="fx-chip" aria-pressed={sourceFilter === name} data-on={sourceFilter === name ? '' : undefined} onClick={() => setSourceFilter(sourceFilter === name ? '' : name)}>
                      {name}<em className="num">{count}</em>
                    </button>
                  ))}
                </div>
              </div>}
              {showExec &&<div className="fx-filtergroup">
                <span className="fx-filterlabel" id="fx-fg-exec">源库能力</span>
                <div className="fx-chips" role="group" aria-labelledby="fx-fg-exec">
                  <button type="button" className="fx-chip" aria-pressed={exec === 'all'} data-on={exec === 'all' ? '' : undefined} onClick={() => setExec('all')}>全部</button>
                  {EXEC_IDS.filter((id) => exec === id || has((t) => t.execType === id)).map((id) => (
                    <button key={id} type="button" className="fx-chip" aria-pressed={exec === id} data-on={exec === id ? '' : undefined} onClick={() => setExec(exec === id ? 'all' : id)}>
                      <i className="fx-dot" data-cap={id} aria-hidden="true" />{execLabel(id)}
                    </button>
                  ))}
                </div>
              </div>}
              {showPreview && <div className="fx-filtergroup">
                <span className="fx-filterlabel" id="fx-fg-preview">预览类型</span>
                <div className="fx-chips" role="group" aria-labelledby="fx-fg-preview">
                  {([['all', '全部'], ['motion', '有动态预览'], ['still', '静态海报']] as const).map(([id, label]) => (
                    <button key={id} type="button" className="fx-chip" aria-pressed={previewKind === id} data-on={previewKind === id ? '' : undefined} onClick={() => setPreviewKind(id)}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>}
              {showImpl && <div className="fx-filtergroup">
                <span className="fx-filterlabel" id="fx-fg-impl">实现方式</span>
                <div className="fx-chips" role="group" aria-labelledby="fx-fg-impl">
                  <button type="button" className="fx-chip" aria-pressed={impl === 'all'} data-on={impl === 'all' ? '' : undefined} onClick={() => setImpl('all')}>全部</button>
                  {IMPL_IDS.filter((id) => impl === id || has((t) => t.impl === id)).map((id) => (
                    <button key={id} type="button" className="fx-chip" aria-pressed={impl === id} data-on={impl === id ? '' : undefined} onClick={() => setImpl(impl === id ? 'all' : id)}>
                      {implLabel(id)}
                    </button>
                  ))}
                </div>
              </div>}
              {showInput && <div className="fx-filtergroup">
                <span className="fx-filterlabel" id="fx-fg-input">输入素材</span>
                <div className="fx-chips" role="group" aria-labelledby="fx-fg-input">
                  <button type="button" className="fx-chip" aria-pressed={inputKind === 'all'} data-on={inputKind === 'all' ? '' : undefined} onClick={() => setInputKind('all')}>全部</button>
                  {INPUT_IDS.filter((id) => inputKind === id || has((t) => t.inputKinds.includes(id))).map((id) => (
                    <button key={id} type="button" className="fx-chip" aria-pressed={inputKind === id} data-on={inputKind === id ? '' : undefined} onClick={() => setInputKind(inputKind === id ? 'all' : id)}>
                      {inputLabel(id)}
                    </button>
                  ))}
                </div>
              </div>}
              {showComplexity && <div className="fx-filtergroup">
                <span className="fx-filterlabel" id="fx-fg-cx">实现复杂度 ≤</span>
                <div className="fx-chips" role="group" aria-labelledby="fx-fg-cx">
                  {COMPLEXITY_STEPS.map((n) => (
                    <button key={n} type="button" className="fx-chip num" aria-pressed={maxComplexity === n} data-on={maxComplexity === n ? '' : undefined} onClick={() => setMaxComplexity(n)}>
                      {n}
                    </button>
                  ))}
                </div>
              </div>}
              <div className="fx-pop-foot">
                <span>选择即生效</span>
                <button type="button" className="fx-textbtn" onClick={clearFilters} disabled={techCount === 0}>
                  清空筛选
                </button>
              </div>
            </div>
          </>
        )}
      </div>}
      {cat !== 'all' && (
        <span className="fx-activechip">
          分类 · {categoryLabel(cat)}
          <button type="button" aria-label="移除分类筛选" onClick={() => setCat('all')}><UiIcon icon={SemIcons.close} size="xs" /></button>
        </span>
      )}
      {sourceFilter && (
        <span className="fx-activechip">
          来源 · {sourceFilter}
          <button type="button" aria-label="移除来源筛选" onClick={() => setSourceFilter('')}><UiIcon icon={SemIcons.close} size="xs" /></button>
        </span>
      )}
      {exec !== 'all' && (
        <span className="fx-activechip">
          能力 · {execLabel(exec)}
          <button type="button" aria-label="移除能力筛选" onClick={() => setExec('all')}><UiIcon icon={SemIcons.close} size="xs" /></button>
        </span>
      )}
      {previewKind !== 'all' && (
        <span className="fx-activechip">
          预览 · {previewKind === 'motion' ? '有动态预览' : '静态海报'}
          <button type="button" aria-label="移除预览类型筛选" onClick={() => setPreviewKind('all')}><UiIcon icon={SemIcons.close} size="xs" /></button>
        </span>
      )}
      {impl !== 'all' && (
        <span className="fx-activechip">
          实现 · {implLabel(impl)}
          <button type="button" aria-label="移除实现方式筛选" onClick={() => setImpl('all')}><UiIcon icon={SemIcons.close} size="xs" /></button>
        </span>
      )}
      {inputKind !== 'all' && (
        <span className="fx-activechip">
          输入 · {inputLabel(inputKind)}
          <button type="button" aria-label="移除输入素材筛选" onClick={() => setInputKind('all')}><UiIcon icon={SemIcons.close} size="xs" /></button>
        </span>
      )}
      {maxComplexity < 5 && (
        <span className="fx-activechip">
          复杂度 ≤ {maxComplexity}
          <button type="button" aria-label="移除复杂度筛选" onClick={() => setMaxComplexity(5)}><UiIcon icon={SemIcons.close} size="xs" /></button>
        </span>
      )}
      <span className="fx-spacer" />
      {(query.trim() || activeCount > 0) && <span className="fx-result-summary" role="status">找到 {visible.length} 项技法</span>}

      <span className="fx-cap" title="可预览并添加到待发送，当前未接入执行适配器"><span className="dot" aria-hidden="true" />仅供参考</span>
      <MenuSelect
        label=""
        quiet
        align="end"
        ariaLabel="排序方式"
        icon={<UiIcon icon={SemIcons.sort} size="sm" className="ui-icon" />}
        value={sort}
        options={sortOptions}
        onChange={(v) => setSort(v as SortKey)}
      />
    </div>
  )
}
