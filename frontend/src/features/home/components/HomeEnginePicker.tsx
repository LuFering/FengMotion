import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { AVAILABILITY_LABEL, availabilityOf, matchHarness, modelsOf } from '@/features/harness/hooks/useHarnesses'
import {
  GLOBAL_MODEL_SCOPE, describeHarnessReason, filterHarnessModels, formatEffortLabel, isSameHarnessId, mergeHarnessesForDisplay,
  resolveHarnessBrand, showModelId, type Harness,
} from '@/features/harness/model/harnesses'
import { HarnessEffort } from '@/features/harness/components/HarnessEffort'
import { formatSelectionSummary, type useResolvedEngineSelection } from '@/features/harness/model/selection'
import { useHomeMorphMenu } from '@/features/home/hooks/useHomeMorphMenu'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { statusOf } from '@/shared/lib/status'
import { Button } from '@/shared/ui/button'
import { SearchField } from '@/shared/components/SearchField'
import { useModelSearch } from '@/features/harness/hooks/useModelSearch'
import { HintTooltip } from '@/shared/ui/tooltip'

type Search = ReturnType<typeof useModelSearch>
type EngineState = ReturnType<typeof useResolvedEngineSelection>

interface PickerProps extends EngineState {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** null 是引擎列表，ID 是正在浏览的目录，不代表已选用。 */
  paneId: string | null
  onPaneChange: (id: string | null) => void
  onModelChange: (id: string, model: string) => void
  onEffortChange: (effort: string) => void
}

function BrandMark({ brand }: { brand: Harness }) {
  return <span className="hf-hp-logo" aria-hidden="true"
    style={{ '--brand': brand.color, maskImage: `url(${brand.icon})` } as CSSProperties} />
}

/** 只滚动目录，不移动输入卡。展开时尽量让模型和强度同时可见。 */
function revealItem(element: HTMLElement) {
  const scroll = element.closest<HTMLElement>('.hf-hp-scroll')
  if (!scroll) return
  const item = element.closest<HTMLElement>('.hf-hp-modelwrap') ?? element
  const top = item.offsetTop
  const bottom = top + item.offsetHeight - scroll.clientHeight
  if (scroll.scrollTop > top) scroll.scrollTop = top
  else if (scroll.scrollTop < bottom) scroll.scrollTop = Math.min(top, bottom)
}

function navigate(event: KeyboardEvent<HTMLDivElement>) {
  const target = event.target as HTMLElement
  const { key, currentTarget: pane } = event
  if (target instanceof HTMLInputElement && key !== 'ArrowUp' && key !== 'ArrowDown') return
  const group = target.closest('[role="radiogroup"]')
  const back = pane.querySelector<HTMLButtonElement>('.hf-hp-back')
  if (!group && key === 'ArrowLeft' && back) {
    event.preventDefault()
    back.click()
    return
  }
  if (!group && key === 'ArrowRight' && !back && target.matches('.hf-hp-engine')) {
    event.preventDefault()
    target.click()
    return
  }
  const items = Array.from((group ?? pane).querySelectorAll<HTMLButtonElement>(
    group ? '[role="radio"]' : '[role="option"]:not(:disabled)',
  ))
  if (!items.length) return
  const current = items.indexOf(target as HTMLButtonElement)
  let next: number
  if (key === 'Home') next = 0
  else if (key === 'End') next = items.length - 1
  else if (key === 'ArrowDown' || (group && key === 'ArrowRight')) next = (current + 1) % items.length
  else if (key === 'ArrowUp' || (group && key === 'ArrowLeft')) next = current <= 0 ? items.length - 1 : current - 1
  else return
  event.preventDefault()
  items[next].focus({ preventScroll: true })
  if (group) items[next].click()
  else revealItem(items[next])
}

export function HomeEnginePicker(props: PickerProps) {
  const { open, onOpenChange, paneId, resolved } = props
  const trigger = useRef<HTMLButtonElement>(null)
  const popup = useRef<HTMLDivElement>(null)
  const popupId = useId()
  const search = useModelSearch(open)
  const changePane = (id: string | null) => {
    search.clear()
    props.onPaneChange(id)
  }
  const escape = useEffectEvent((event: globalThis.KeyboardEvent) => {
    if (event.key !== 'Escape' || search.handleEscape(event)) return
    trigger.current?.focus({ preventScroll: true })
    onOpenChange(false)
  })
  useEffect(() => {
    if (!open) return
    const onKey = (event: globalThis.KeyboardEvent) => escape(event)
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [open])
  const { mounted } = useHomeMorphMenu(open, trigger, popup, 'right')
  const { brand, availability, modelInvalid, effortInvalid, requestedEffort, effectiveEffort } = resolved
  const available = availability.state === 'available'
  const checking = availability.state === 'checking'
  const emptyCatalog = available && !resolved.modelLabel && resolved.catalog.state !== 'loading'
  const warning = modelInvalid || effortInvalid || emptyCatalog || (!available && !checking)
  const status = warning ? (availability.state === 'misconfigured' ? 'failed' : 'waiting') : checking ? 'running' : 'done'
  const modelName = !available ? AVAILABILITY_LABEL[availability.state]
    : resolved.modelLabel || (!emptyCatalog ? '读取模型…' : resolved.catalog.state === 'ready' ? '暂无模型' : '读取失败')
  const summary = emptyCatalog ? `${brand.short} · ${modelName}` : formatSelectionSummary(resolved)
  const hint = resolved.modelInvalidReason || (effortInvalid ? `当前模型无法使用强度「${resolved.requestedEffort}」` : '') || (!available && availability.note) || `切换模型 · ${summary} · 全局生效`

  useLayoutEffect(() => {
    if (!open) return
    const pane = popup.current
    const item = pane?.querySelector<HTMLElement>('[role="option"][aria-selected="true"]:not(:disabled)')
      ?? pane?.querySelector<HTMLElement>('[role="option"]:not(:disabled), .hf-hp-empty button:not(:disabled)')
      ?? pane?.querySelector<HTMLElement>('.hf-hp-back')
    item?.focus({ preventScroll: true })
    if (item) revealItem(item)
  }, [open, paneId])

  return (
    <div className="hf-btnwrap hf-harnesswrap">
      <HintTooltip label={<span className="hf-action-hint">{hint}</span>} side="top">
        <Button ref={trigger} variant="ghost" className="hf-harness" type="button"
          aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? popupId : undefined}
          aria-label={`切换执行引擎与模型（全局） ${summary}`} data-off={warning || undefined}
          onKeyDown={event => {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault()
              onOpenChange(true)
            }
          }}
          onClick={() => onOpenChange(!open)}>
          <span className="hf-harness-mark">
            <BrandMark brand={brand} />
            <span className="fm-dot" data-s={statusOf(status).s} aria-hidden="true" />
          </span>
          <span className="hf-harness-engine-short">{brand.short}</span>
          <span className="hf-harness-model">{modelName}</span>
          {available && (modelInvalid || effortInvalid || requestedEffort) && (
            <span className="hf-harness-effort">
              {modelInvalid ? '需重选' : effortInvalid ? '强度失效' : effectiveEffort ? formatEffortLabel(effectiveEffort) : '待确认'}
            </span>
          )}
          <UiIcon icon={SemIcons.chevronDown} size="xs" className="hf-chev" />
        </Button>
      </HintTooltip>
      {mounted && (
        <div ref={popup} id={popupId} className="hf-harness-pop" role="dialog" aria-label="执行引擎"
          inert={!open} onKeyDown={event => {
            if (!search.handleKey(event)) navigate(event)
          }}>
          {paneId === null
            ? <EngineList {...props} search={search} onPaneChange={changePane} />
            : <ModelList {...props} search={search} onPaneChange={changePane} paneId={paneId} />}
        </div>
      )}
    </div>
  )
}

function EngineList({ probe, resolved, onPaneChange, onModelChange, search }: PickerProps & { search: Search }) {
  const engines = mergeHarnessesForDisplay(probe.harnesses).map(brand => ({
    brand,
    state: availabilityOf(probe, brand.id).state,
    selected: isSameHarnessId(brand.id, resolved.harnessId),
  }))
  const connected = engines.filter(e => e.state === 'available')
  const others = engines.filter(e => e.state !== 'available')
  const results = search.query ? connected.flatMap(({ brand, selected }) => {
    const catalog = modelsOf(probe, brand.id)
    const name = matchHarness(probe.harnesses, brand.id)?.name
    const { models } = filterHarnessModels(catalog.models, brand, name, search.query)
    return models.map(model => ({
      brand, model, ready: catalog.state === 'ready',
      active: selected && !resolved.modelInvalid && resolved.modelId === model.id,
    }))
  }) : []
  const first = results.find(result => result.ready)
  const current = engines.find(e => e.selected && !e.brand.placeholderNote) ?? connected[0] ?? others[0]

  return (
    <div className="hf-hp-pane" data-active>
      <header className="hf-hp-head">
        <b>执行引擎</b>
        <span className="hf-hp-summary" role="status">
          {probe.listState === 'loading' ? '正在检测…' : probe.stale ? '上次检测结果'
            : probe.listState !== 'ready' ? '暂时无法检测' : `${connected.length} 个已接入`}
        </span>
      </header>
      <div className="hf-hp-scope">{GLOBAL_MODEL_SCOPE}</div>
      <SearchField className="hf-hp-search" {...search.field} />
      {search.query ? (
        <div className="hf-hp-scroll hf-hp-list" role="listbox" aria-label="跨引擎搜索结果">
          {!results.length && <div className="hf-hp-empty" role="status">没有匹配的可用模型</div>}
          {results.map(result => {
            const { brand, model, ready, active } = result
            return (
              <Button key={JSON.stringify([brand.id, model.id])} variant="ghost" type="button" role="option"
                className="hf-hp-item hf-hp-model" aria-selected={active} disabled={!ready}
                tabIndex={first === result ? 0 : -1}
                onClick={() => {
                  onModelChange(brand.id, model.id)
                  onPaneChange(brand.id)
                }}>
                <BrandMark brand={brand} />
                <span className="hf-hp-txt">
                  <b>{model.label}</b>
                  {showModelId(model) && <small>{model.id}</small>}
                </span>
                <span className="hf-hp-detail">{brand.short}{!ready && ' · 仅供查看'}</span>
                {active && <UiIcon icon={SemIcons.check} size="sm" className="hf-hp-ck" />}
              </Button>
            )
          })}
        </div>
      ) : (
        <div className="hf-hp-scroll hf-hp-list" role="listbox" aria-label="引擎">
          {[...connected, ...others].map(entry => {
            const { brand, state, selected } = entry
            const desc = matchHarness(probe.harnesses, brand.id)
            const reason = describeHarnessReason(desc?.reasonCode, desc?.status, desc?.note)
            const catalog = modelsOf(probe, brand.id)
            const detail = brand.placeholderNote ? '暂未开放' : state !== 'available'
              ? (state === 'checking' || state === 'unknown' ? AVAILABILITY_LABEL[state] : reason.badge ?? AVAILABILITY_LABEL[state])
              : catalog.state === 'loading' ? '读取中…' : catalog.state !== 'ready' ? '读取失败'
              : selected && resolved.modelInvalid ? '需重选'
              : selected && resolved.effortInvalid ? '强度失效'
              : selected && resolved.modelLabel ? resolved.modelLabel : `${catalog.models.length} 个模型`
            return (
              <Button key={brand.id} variant="ghost" type="button" role="option" disabled={!!brand.placeholderNote}
                className="hf-hp-item hf-hp-engine" aria-selected={selected} tabIndex={entry === current ? 0 : -1}
                data-off={state !== 'available' || undefined}
                data-divider={entry === others[0] && connected.length > 0 || undefined}
                onClick={() => onPaneChange(brand.id)}>
                <BrandMark brand={brand} />
                <b>{brand.name}</b>
                {selected && <UiIcon icon={SemIcons.check} size="sm" strokeWidth={2.4} className="hf-hp-ck" />}
                <span className="hf-hp-detail">{detail}</span>
                {!brand.placeholderNote && <UiIcon icon={SemIcons.chevronRight} size="xs" className="hf-hp-go" />}
              </Button>
            )
          })}
        </div>
      )}
    </div>
  )
}

function ModelList({ paneId, search, probe, resolved, onPaneChange, onModelChange, onEffortChange }: PickerProps & { paneId: string; search: Search }) {
  const [collapsed, setCollapsed] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const desc = matchHarness(probe.harnesses, paneId)
  const brand = resolveHarnessBrand(paneId, desc?.name)
  const catalog = modelsOf(probe, paneId)
  const availability = availabilityOf(probe, paneId)
  const current = isSameHarnessId(paneId, resolved.harnessId)
  const selectedId = current && !resolved.modelInvalid ? resolved.modelId : undefined
  const loading = availability.state === 'checking' || (availability.state === 'available' && catalog.state === 'loading')
  const ready = availability.state === 'available' && catalog.state === 'ready'
  const canExpand = ready && (resolved.availableEfforts.length > 0
    || resolved.effortInvalid
    || (resolved.isAcp && (resolved.optionState === 'loading' || resolved.optionState === 'failed')))
  const { models } = filterHarnessModels(catalog.models, brand, desc?.name, search.query)
  const tabStop = models.find(m => m.id === selectedId) ?? models[0]
  const refresh = () => void probe.refreshHarness(paneId)
  const message = availability.state !== 'available' ? availability.note || AVAILABILITY_LABEL[availability.state]
    : loading ? '正在读取模型目录…' : !ready ? '暂时读不到模型目录'
    : catalog.source === 'none' ? '引擎没有提供可选模型' : '暂未获取到模型目录'

  useLayoutEffect(() => {
    // 异步返回的强度可能撑高末行，不能抢走正在搜索或浏览其他行的焦点。
    const item = list.current?.querySelector<HTMLElement>('[aria-selected="true"]')
    if (item && item === document.activeElement) revealItem(item)
  }, [selectedId, collapsed, canExpand, resolved.optionState])

  return (
    <div className="hf-hp-pane hf-hp-models" data-active>
      <header className="hf-hp-head">
        <HintTooltip label="返回引擎列表" side="top">
          <Button type="button" variant="ghost" size="icon-sm" className="hf-hp-back"
            onClick={() => onPaneChange(null)} aria-label="返回引擎列表">
            <UiIcon icon={SemIcons.chevronLeft} size="sm" />
          </Button>
        </HintTooltip>
        <BrandMark brand={brand} />
        <b>{brand.name}</b>
        {desc?.version && <span className="hf-hp-version">{desc.version}</span>}
        <HintTooltip label={<span className="hf-action-hint">重新检测 {brand.name}</span>} side="top">
          <Button type="button" variant="ghost" size="icon-sm" className="hf-hp-refresh"
            aria-label={`重新检测 ${brand.name}`} disabled={loading} onClick={refresh}>
            <UiIcon icon={SemIcons.refresh} size="sm" className={loading ? 'animate-spin' : undefined} />
          </Button>
        </HintTooltip>
      </header>
      <div className="hf-hp-scope">{GLOBAL_MODEL_SCOPE}</div>
      <SearchField className="hf-hp-search" {...search.field} placeholder={`搜索 ${brand.name} 模型`}
        onChange={value => { search.field.onChange(value); list.current?.scrollTo(0, 0) }} />
      <div ref={list} className="hf-hp-scroll">
        {current && resolved.modelInvalid && <div className="hf-hp-alert" role="alert">{resolved.modelInvalidReason}</div>}
        {!catalog.models.length ? (
          <div className="hf-hp-empty">
            <span role="status">{message}</span>
            <Button type="button" size="sm" variant="outline" disabled={loading} onClick={refresh}>
              <UiIcon icon={SemIcons.refresh} size="xs" />重新检测
            </Button>
          </div>
        ) : (
          <>
            {!ready && <div className="hf-hp-alert" role="status">{message}，以下模型仅供查看</div>}
            {!models.length && <div className="hf-hp-empty" role="status">没有匹配的模型</div>}
            <div className="hf-hp-list" role="listbox" aria-label="模型">
              {models.map(model => {
                const selected = model.id === selectedId
                const expanded = selected && canExpand && !collapsed
                const showId = showModelId(model)
                return (
                  <div key={model.id} className="hf-hp-modelwrap" data-open={expanded || undefined}>
                    <Button type="button" variant="ghost" role="option" className="hf-hp-item hf-hp-model"
                      aria-selected={selected} aria-expanded={selected && canExpand ? expanded : undefined}
                      disabled={!ready} tabIndex={tabStop === model ? 0 : -1}
                      onClick={() => {
                        setCollapsed(expanded)
                        onModelChange(paneId, model.id)
                      }}>
                      <span className="hf-hp-txt">
                        <b>{model.label}</b>
                        {showId && <small>{model.id}</small>}
                      </span>
                      {model.default && !selected && <small>默认</small>}
                      {selected && <UiIcon icon={SemIcons.check} size="sm" strokeWidth={2.4} className="hf-hp-ck" />}
                      {selected && canExpand && <UiIcon icon={SemIcons.chevronDown} size="xs" className="hf-hp-go" />}
                    </Button>
                    {expanded && (
                      <EffortPicker resolved={resolved} onEffortChange={onEffortChange}
                        retry={() => void probe.ensureModelOptions(paneId, model.id, { force: true })} />
                    )}
                  </div>
                )
              })}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

function EffortPicker({ resolved, onEffortChange, retry }: Pick<PickerProps, 'resolved' | 'onEffortChange'> & { retry: () => void }) {
  return (
    <div className="hf-hp-drawer">
      <div className="hf-hp-row">
        <span className="hf-hp-label">思考强度</span>
        {resolved.isAcp && resolved.optionState === 'loading' ? (
          <span role="status">正在读取可用强度…</span>
        ) : resolved.isAcp && resolved.optionState === 'failed' ? (
          <>
            <span role="alert">{resolved.optionError || '读取强度失败'}</span>
            <Button type="button" size="xs" variant="outline" onClick={retry}>重试</Button>
          </>
        ) : (
          <HarnessEffort
            efforts={resolved.availableEfforts}
            value={resolved.requestedEffort}
            onChange={onEffortChange}
          />
        )}
      </div>
    </div>
  )
}
