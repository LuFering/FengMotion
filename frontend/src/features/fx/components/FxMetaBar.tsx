import { Button } from '@/shared/ui/button'
import type * as React from 'react'
import { LibraryChoices, LibraryToolbar } from '@/features/library/LibraryToolbar'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/popover'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { CATEGORY_IDS, categoryLabel, EXEC_IDS, execLabel, IMPL_IDS, implLabel, INPUT_IDS, inputLabel, COMPLEXITY_STEPS } from '@/features/fx/model/fxFilters'
import { MenuSelect } from '@/shared/components/MenuSelect'
import type { Scope, SortKey } from '@/features/fx/model/fxLibraryStore'
import type { FxCategory, FxTechnique, FxExecType, FxImpl, FxInputKind } from '@/features/fx/model/fxTechniques'

export interface FxMetaBarProps {
  scopeControl: React.ReactNode
  actions: React.ReactNode
  disabledSearch: boolean
  countsUnknown: boolean
  SCOPES: { id: Scope; label: string; count: number }[]
  activeCount: number
  cat: 'all' | FxCategory
  clearFilters: () => void
  counts: { category: Map<FxCategory, number>; featured: number; favorites: number; recent: number }
  exec: 'all' | FxExecType
  impl: 'all' | FxImpl
  inputKind: 'all' | FxInputKind
  maxComplexity: number
  previewKind: 'all' | 'motion' | 'still'
  query: string
  scope: Scope
  searched: FxTechnique[]
  semanticNote: { degraded: boolean; reason?: string } | null
  setCat: React.Dispatch<React.SetStateAction<'all' | FxCategory>>
  setExec: React.Dispatch<React.SetStateAction<'all' | FxExecType>>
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
export function FxMetaBar({ SCOPES, activeCount, cat, clearFilters, counts, exec, impl, inputKind, maxComplexity, previewKind, query, scope, searched, semanticNote, setCat, setExec, setImpl, setInputKind, setMaxComplexity, setPreviewKind, setQuery, setScope, setSort, setSourceFilter, sort, sourceFilter, sources, visible, countsUnknown, scopeControl, actions, disabledSearch }: FxMetaBarProps) {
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
     与类型、内容区的分区导航重复。
     一组都分不出结果时按钮不出现 */
  const catIds = CATEGORY_IDS.filter((id) => (counts.category.get(id) ?? 0) > 0 || cat === id)
  const showCat = cat !== 'all' || catIds.length > 1
  const showSource = Boolean(sourceFilter) || sources.length > 1
  const showFilters = showCat || showSource || showExec || showPreview || showImpl || showInput || showComplexity
  const techCount = activeCount

  const sortOptions = [
    { value: 'cat', label: '按分类' },
    { value: 'name', label: '名称' },
    ...(showComplexity || sort === 'complexity' ? [{ value: 'complexity', label: '复杂度' }] : []),
    { value: 'updated', label: '最近更新' },
  ]

  return (
    <LibraryToolbar
      scope={<div className="fx-scope">
        {scopeControl}
        <span className="fx-cap" title="可预览并添加到待发送，当前未接入执行适配器">仅供参考</span>
      </div>}
      query={query} setQuery={setQuery}
      searchLabel="搜索技法" placeholder="搜索名称、用途、风格" resultSelector=".fxc-hit"
      shortcutDisabled={disabledSearch}
      filters={<>
        <LibraryChoices label="范围" value={scope} onChange={setScope}
          options={SCOPES.map(s => ({ ...s, count: countsUnknown ? '—' : s.count }))} />
        {showFilters && (
          <Popover modal>
            <PopoverTrigger asChild>
              <Button type="button" variant="ghost" size="sm" className="lib-filter-btn" data-on={techCount > 0 || undefined}>
                <UiIcon icon={SemIcons.filter} size="sm" />筛选
                {techCount > 0 && <b className="num">{techCount}</b>}
              </Button>
            </PopoverTrigger>
            <PopoverContent className="lib-popover fx-pop" align="end" sideOffset={8} collisionPadding={12} aria-label="筛选条件"
              onEscapeKeyDown={e => { if (e.isComposing || e.keyCode === 229) e.preventDefault() }}>
              {showCat && <div className="fx-filtergroup">
                <span className="fx-filterlabel" id="fx-fg-cat">分类</span>
                <div className="fx-chips" role="group" aria-labelledby="fx-fg-cat">
                  <Button variant="ghost" size="sm" type="button" className="fx-chip" aria-pressed={cat === 'all'} data-on={cat === 'all' ? '' : undefined} onClick={() => setCat('all')}>全部<em className="num">{total}</em></Button>
                  {catIds.map((id) => (
                    <Button variant="ghost" size="sm" key={id} type="button" className="fx-chip" aria-pressed={cat === id} data-on={cat === id ? '' : undefined} onClick={() => setCat(cat === id ? 'all' : id)}>
                      {categoryLabel(id)}<em className="num">{counts.category.get(id) ?? 0}</em>
                    </Button>
                  ))}
                </div>
              </div>}
              {showSource && <div className="fx-filtergroup">
                <span className="fx-filterlabel" id="fx-fg-src">来源</span>
                <div className="fx-chips" role="group" aria-labelledby="fx-fg-src">
                  <Button variant="ghost" size="sm" type="button" className="fx-chip" aria-pressed={!sourceFilter} data-on={!sourceFilter ? '' : undefined} onClick={() => setSourceFilter('')}>全部</Button>
                  {sources.map(([name, count]) => (
                    <Button variant="ghost" size="sm" key={name} type="button" className="fx-chip" aria-pressed={sourceFilter === name} data-on={sourceFilter === name ? '' : undefined} onClick={() => setSourceFilter(sourceFilter === name ? '' : name)}>
                      {name}<em className="num">{count}</em>
                    </Button>
                  ))}
                </div>
              </div>}
              {showExec &&<div className="fx-filtergroup">
                <span className="fx-filterlabel" id="fx-fg-exec">源库能力</span>
                <div className="fx-chips" role="group" aria-labelledby="fx-fg-exec">
                  <Button variant="ghost" size="sm" type="button" className="fx-chip" aria-pressed={exec === 'all'} data-on={exec === 'all' ? '' : undefined} onClick={() => setExec('all')}>全部</Button>
                  {EXEC_IDS.filter((id) => exec === id || has((t) => t.execType === id)).map((id) => (
                    <Button variant="ghost" size="sm" key={id} type="button" className="fx-chip" aria-pressed={exec === id} data-on={exec === id ? '' : undefined} onClick={() => setExec(exec === id ? 'all' : id)}>
                      <i className="fx-dot" data-cap={id} aria-hidden="true" />{execLabel(id)}
                    </Button>
                  ))}
                </div>
              </div>}
              {showPreview && <div className="fx-filtergroup">
                <span className="fx-filterlabel" id="fx-fg-preview">预览类型</span>
                <div className="fx-chips" role="group" aria-labelledby="fx-fg-preview">
                  {([['all', '全部'], ['motion', '有动态预览'], ['still', '静态海报']] as const).map(([id, label]) => (
                    <Button variant="ghost" size="sm" key={id} type="button" className="fx-chip" aria-pressed={previewKind === id} data-on={previewKind === id ? '' : undefined} onClick={() => setPreviewKind(id)}>
                      {label}
                    </Button>
                  ))}
                </div>
              </div>}
              {showImpl && <div className="fx-filtergroup">
                <span className="fx-filterlabel" id="fx-fg-impl">实现方式</span>
                <div className="fx-chips" role="group" aria-labelledby="fx-fg-impl">
                  <Button variant="ghost" size="sm" type="button" className="fx-chip" aria-pressed={impl === 'all'} data-on={impl === 'all' ? '' : undefined} onClick={() => setImpl('all')}>全部</Button>
                  {IMPL_IDS.filter((id) => impl === id || has((t) => t.impl === id)).map((id) => (
                    <Button variant="ghost" size="sm" key={id} type="button" className="fx-chip" aria-pressed={impl === id} data-on={impl === id ? '' : undefined} onClick={() => setImpl(impl === id ? 'all' : id)}>
                      {implLabel(id)}
                    </Button>
                  ))}
                </div>
              </div>}
              {showInput && <div className="fx-filtergroup">
                <span className="fx-filterlabel" id="fx-fg-input">输入素材</span>
                <div className="fx-chips" role="group" aria-labelledby="fx-fg-input">
                  <Button variant="ghost" size="sm" type="button" className="fx-chip" aria-pressed={inputKind === 'all'} data-on={inputKind === 'all' ? '' : undefined} onClick={() => setInputKind('all')}>全部</Button>
                  {INPUT_IDS.filter((id) => inputKind === id || has((t) => t.inputKinds.includes(id))).map((id) => (
                    <Button variant="ghost" size="sm" key={id} type="button" className="fx-chip" aria-pressed={inputKind === id} data-on={inputKind === id ? '' : undefined} onClick={() => setInputKind(inputKind === id ? 'all' : id)}>
                      {inputLabel(id)}
                    </Button>
                  ))}
                </div>
              </div>}
              {showComplexity && <div className="fx-filtergroup">
                <span className="fx-filterlabel" id="fx-fg-cx">实现复杂度 ≤</span>
                <div className="fx-chips" role="group" aria-labelledby="fx-fg-cx">
                  {COMPLEXITY_STEPS.map((n) => (
                    <Button variant="ghost" size="sm" key={n} type="button" className="fx-chip num" aria-pressed={maxComplexity === n} data-on={maxComplexity === n ? '' : undefined} onClick={() => setMaxComplexity(n)}>
                      {n}
                    </Button>
                  ))}
                </div>
              </div>}
              <div className="fx-pop-foot">
                <span>选择即生效</span>
                <Button variant="ghost" size="sm" type="button" className="fx-textbtn" onClick={clearFilters} disabled={techCount === 0}>
                  重置筛选
                </Button>
              </div>
            </PopoverContent>
          </Popover>
        )}
      </>}
      actions={<>
        <MenuSelect
          label=""
          quiet iconOnly
          align="end"
          ariaLabel="排序方式" title={`排序：${sortOptions.find(o => o.value === sort)?.label}`}
          icon={<UiIcon icon={SemIcons.sort} size="sm" className="ui-icon" />}
          value={sort}
          options={sortOptions}
          onChange={(v) => setSort(v as SortKey)}
        />
        {actions}
      </>}
      summary={query.trim() || activeCount > 0 ? <>
        {cat !== 'all' && (
          <span className="fx-activechip">
            分类 · {categoryLabel(cat)}
            <Button variant="ghost" size="icon-xs" type="button" aria-label="移除分类筛选" onClick={() => setCat('all')}><UiIcon icon={SemIcons.close} size="xs" /></Button>
          </span>
        )}
        {sourceFilter && (
          <span className="fx-activechip">
            来源 · {sourceFilter}
            <Button variant="ghost" size="icon-xs" type="button" aria-label="移除来源筛选" onClick={() => setSourceFilter('')}><UiIcon icon={SemIcons.close} size="xs" /></Button>
          </span>
        )}
        {exec !== 'all' && (
          <span className="fx-activechip">
            能力 · {execLabel(exec)}
            <Button variant="ghost" size="icon-xs" type="button" aria-label="移除能力筛选" onClick={() => setExec('all')}><UiIcon icon={SemIcons.close} size="xs" /></Button>
          </span>
        )}
        {previewKind !== 'all' && (
          <span className="fx-activechip">
            预览 · {previewKind === 'motion' ? '有动态预览' : '静态海报'}
            <Button variant="ghost" size="icon-xs" type="button" aria-label="移除预览类型筛选" onClick={() => setPreviewKind('all')}><UiIcon icon={SemIcons.close} size="xs" /></Button>
          </span>
        )}
        {impl !== 'all' && (
          <span className="fx-activechip">
            实现 · {implLabel(impl)}
            <Button variant="ghost" size="icon-xs" type="button" aria-label="移除实现方式筛选" onClick={() => setImpl('all')}><UiIcon icon={SemIcons.close} size="xs" /></Button>
          </span>
        )}
        {inputKind !== 'all' && (
          <span className="fx-activechip">
            输入 · {inputLabel(inputKind)}
            <Button variant="ghost" size="icon-xs" type="button" aria-label="移除输入素材筛选" onClick={() => setInputKind('all')}><UiIcon icon={SemIcons.close} size="xs" /></Button>
          </span>
        )}
        {maxComplexity < 5 && (
          <span className="fx-activechip">
            复杂度 ≤ {maxComplexity}
            <Button variant="ghost" size="icon-xs" type="button" aria-label="移除复杂度筛选" onClick={() => setMaxComplexity(5)}><UiIcon icon={SemIcons.close} size="xs" /></Button>
          </span>
        )}
        <span role="status">找到 {visible.length} 项技法</span>
        {query.trim() && semanticNote?.degraded && <span role="status">语义检索未接入，以下按关键词字面匹配</span>}
      </> : undefined}
    />
  )
}
