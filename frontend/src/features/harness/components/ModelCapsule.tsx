import { useSlidingIndicator } from '@/shared/hooks/useSlidingIndicator'
import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import type { ExecutionMode, HarnessModel } from '@/api/harnesses'
import type { HarnessSelection } from '@/features/harness/hooks/useHarnessSelection'
import {
  availabilityOf, AVAILABILITY_LABEL, matchHarness, modelsOf, type useHarnesses,
} from '@/features/harness/hooks/useHarnesses'
import {
  GLOBAL_MODEL_SCOPE, describeHarnessReason, effortForModel, filterHarnessModels, formatEffortLabel, isSameHarnessId, mergeHarnessesForDisplay,
  showModelId, type Harness,
} from '@/features/harness/model/harnesses'
import { formatSelectionSummary, type ResolvedEngineSelection } from '@/features/harness/model/selection'
import { SemIcons, UiIcon, type UiIconProps } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/popover'
import { HintTooltip } from '@/shared/ui/tooltip'
import { SearchField } from '@/shared/components/SearchField'
import { useModelSearch } from '@/features/harness/hooks/useModelSearch'
import { ReasoningSlider } from './ReasoningSlider'
import './model-capsule.css'

const modes = { standard: '标准', fast: '快速', ultracode: 'Ultracode' }

interface Props {
  probe: ReturnType<typeof useHarnesses>
  resolved: ResolvedEngineSelection
  onModeChange?: (mode: ExecutionMode) => void
  onSelect: (selection: HarnessSelection) => void
  onOpenSettings?: () => void
  disabled: boolean
  /** 只有工作台传运行模式，Bot 单独保存成员配置，首页可从失效提示直达模型列表。 */
  bot?: { followsGlobal: boolean; onFollowGlobal: () => void }
  open?: boolean
  onOpenChange?: (open: boolean) => void
  initialHarness?: string | null
}

function BrandMark({ brand }: { brand: Harness }) {
  return <span className="wc-model-logo" aria-hidden="true"
    style={{ backgroundColor: brand.color, maskImage: 'url("' + brand.icon + '")' }} />
}

function IconAction({ label, icon, onClick, busy }: {
  label: string
  icon: UiIconProps['icon']
  onClick: () => void
  busy?: boolean
}) {
  return (
    <HintTooltip label={label} side="top">
      <Button type="button" size="icon-xs" variant="ghost" aria-label={label} disabled={busy} onClick={onClick}>
        <UiIcon icon={icon} size="xs" className={busy ? 'animate-spin' : undefined} />
      </Button>
    </HintTooltip>
  )
}

function ModelControls({ resolved, probe, onModeChange, onSelect, bot }: Props) {
  const mode = onModeChange ? resolved.submission.executionMode : undefined
  const modesRef = useSlidingIndicator({ activeKey: mode, deps: [resolved.matchedModel?.executionModes] })
  const { harnessId, modelId, matchedModel, availableEfforts, optionState, effectiveEffort } = resolved
  if (!matchedModel || resolved.availability.state !== 'available' || resolved.catalog.state !== 'ready') return null
  const options = matchedModel.executionModes ?? []
  const changeEffort = (reasoningEffort?: string) => onSelect({
    harness: harnessId,
    model: bot && !bot.followsGlobal ? resolved.explicitModel : modelId,
    reasoningEffort,
  })
  return (
    <>
      {onModeChange && options.length > 1 && (
        <div className="wc-model-modes" role="group" aria-label="运行模式">
          <span>运行模式<small>仅当前会话</small></span>
          <div ref={modesRef} className="fm-slide fm-slide-track">
            <span className="fm-slide-thumb" aria-hidden="true" />
            {options.map(option => (
              <Button key={option} type="button" variant="ghost" size="xs"
                aria-pressed={mode === option} onClick={() => onModeChange(option)}>
                {modes[option]}
              </Button>
            ))}
          </div>
        </div>
      )}
      {mode === 'fast' && <p className="wc-model-note">快速模式可能额外计费，取决于账号和服务商。</p>}
      {mode === 'ultracode' ? <p className="wc-model-note">自动编排多代理任务并管理思考强度，可能消耗更多额度。</p>
        : resolved.isAcp && optionState === 'loading' ? <p className="wc-model-note">正在读取可用强度…</p>
        : resolved.isAcp && optionState === 'failed' ? (
          <div className="wc-model-note" role="alert">
            {resolved.optionError || '读取思考强度失败'}
            <Button type="button" size="xs" variant="ghost"
              onClick={() => void probe.ensureModelOptions(harnessId, matchedModel.id, { force: true })}>重试</Button>
          </div>
        ) : (
          <>
            {resolved.requestedEffort && !effectiveEffort && (
              <div className="wc-model-note" role="alert">原思考强度不可用
                <Button type="button" size="xs" variant="ghost" onClick={() => changeEffort()}>恢复默认强度</Button>
              </div>
            )}
            {availableEfforts.length > 0 && (
              <ReasoningSlider key={JSON.stringify([harnessId, modelId, availableEfforts])}
                efforts={availableEfforts} value={effectiveEffort} onChange={changeEffort} />
            )}
          </>
        )}
    </>
  )
}

/** 浏览引擎和搜索均为弹层局部状态，只在确认选择时交给调用方保存。 */
function CapsuleMenu(props: Props & { close: () => void }) {
  const { probe, resolved, onSelect, onOpenSettings, bot, close } = props
  const [drawer, setDrawer] = useState<string | null>(props.initialHarness ?? null)
  const search = useModelSearch()
  const query = search.query
  const brands = mergeHarnessesForDisplay(probe.harnesses)
  const current = drawer ? brands.find(brand => isSameHarnessId(brand.id, drawer)) : undefined
  const panel = useRef<HTMLDivElement>(null)
  const openingSettings = useRef(false)
  const previous = useRef<string | null>(null)
  const isSearching = !!query

  useLayoutEffect(() => {
    const root = panel.current
    if (!root) return
    const rows = Array.from(root.querySelectorAll<HTMLButtonElement>('.wc-model-row:enabled'))
    const back = rows.find(row => row.dataset.harness === previous.current)
    previous.current = drawer
    const input = root.querySelector('input')
    if (document.activeElement === input) return
    const target = isSearching ? input : back || rows.find(row => row.ariaSelected === 'true' || row.ariaCurrent === 'true') || rows[0]
    if (target) {
      target.focus({ preventScroll: true })
      target.scrollIntoView({ block: 'nearest' })
    } else root.focus()
  }, [drawer, isSearching])

  const back = () => {
    search.clear()
    setDrawer(null)
  }

  const navigate = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement
    if (search.handleKey(event) || target.closest('[data-slot="slider"]')) return
    const typing = target instanceof HTMLInputElement
    if (event.key === 'ArrowLeft' && !typing && (drawer || isSearching)) {
      event.preventDefault()
      if (isSearching) search.clear()
      else back()
    } else if (event.key === 'ArrowRight' && target.dataset.harness) {
      event.preventDefault()
      target.click()
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp'
      || (!typing && (event.key === 'Home' || event.key === 'End'))) {
      const rows = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('.wc-model-row:enabled'))
      if (!rows.length) return
      event.preventDefault()
      const index = rows.findIndex(row => row === target)
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? rows.length - 1
        : event.key === 'ArrowDown' ? index + 1 : index <= 0 ? rows.length - 1 : index - 1
      rows[next % rows.length].focus()
    }
  }

  const selectModel = (harness: string, model: HarnessModel) => {
    const sameEngine = isSameHarnessId(harness, resolved.harnessId)
    onSelect({
      harness, model: model.id,
      reasoningEffort: sameEngine ? effortForModel(resolved.requestedEffort, model, resolved.isAcp) : undefined,
    })
    close()
  }

  const items = brands.map(brand => {
    const { id, name } = brand
    if (drawer && !isSameHarnessId(drawer, id)) return null
    const active = isSameHarnessId(id, resolved.harnessId)
    const availability = availabilityOf(probe, id)
    const desc = matchHarness(probe.harnesses, id)
    const busy = availability.state === 'checking'
    if (availability.state !== 'available') {
      if (isSearching) return null
      const reason = describeHarnessReason(desc?.reasonCode, desc?.status, desc?.note)
      const status = brand.placeholderNote ? '暂未开放' : busy ? AVAILABILITY_LABEL.checking : reason.badge || AVAILABILITY_LABEL[availability.state]
      return (
        <div className="wc-model-unavailable" key={id}>
          <HintTooltip label={availability.note || reason.guidance} side="left">
            <span className="wc-model-status">
              <Button type="button" variant="ghost" className="wc-model-offline" disabled>
                <BrandMark brand={brand} /><span className="wc-model-name">{name}</span>
                <span>{status}</span>
              </Button>
            </span>
          </HintTooltip>
          {!brand.placeholderNote && <IconAction label={'重新检测 ' + name} icon={SemIcons.refresh} busy={busy}
            onClick={() => void probe.refreshHarness(id)} />}
        </div>
      )
    }
    if (!drawer && !isSearching) return (
      <Button key={id} type="button" variant="ghost" className="wc-model-row" data-harness={id}
        aria-current={active || undefined} onClick={() => setDrawer(id)}>
        <BrandMark brand={brand} /><span className="wc-model-name">{name}</span>
        {active && resolved.modelLabel && <small className="wc-model-id" aria-hidden="true">{resolved.modelLabel}</small>}
        {active && <UiIcon icon={SemIcons.check} size="xs" />}
        <UiIcon icon={SemIcons.chevronRight} size="xs" />
      </Button>
    )

    const catalog = modelsOf(probe, id)
    const { models: hits } = filterHarnessModels(catalog.models, brand, desc?.name, query)
    if (isSearching && !hits.length) return null
    const defaultSelected = bot && !bot.followsGlobal && active && !resolved.explicitModel
    return (
      <div key={id} role="listbox" aria-label={name + ' 模型'}>
        {isSearching && !drawer && <div className="wc-model-group"><BrandMark brand={brand} />{name}</div>}
        {catalog.state !== 'ready' ? (
          <p className="wc-model-note" role="status">{catalog.state === 'loading' ? '正在读取模型目录…'
            : hits.length ? '目录读取失败，上次结果仅供查看。' : '目录读取失败，请重新检测。'}</p>
        ) : !hits.length && <p className="wc-model-note">暂无可选模型</p>}
        {bot && !isSearching && catalog.state === 'ready' && hits.length > 0 && (
          <Button type="button" variant="ghost" role="option" className="wc-model-row"
            aria-selected={defaultSelected} onClick={() => { onSelect({ harness: id }); close() }}>
            <span className="wc-model-name">引擎默认模型</span>
            {defaultSelected && <UiIcon icon={SemIcons.check} size="xs" />}
          </Button>
        )}
        {hits.map(model => {
          const selected = active && (!defaultSelected || isSearching) && resolved.modelId === model.id && !resolved.modelInvalid
          return (
            <HintTooltip key={model.id} label={model.label} meta={model.id !== model.label ? model.id : undefined}
              enabled={model.id !== model.label || model.label.length > 22} side="left">
              <Button type="button" variant="ghost" role="option" className="wc-model-row" data-model-id={model.id}
                disabled={catalog.state !== 'ready'} aria-selected={selected} aria-description={model.id}
                // 自动聚焦不打开悬浮提示，否则提示层会吞掉返回上一级的 Escape。
                onFocus={event => event.preventDefault()} onClick={() => selectModel(id, model)}>
                <span className="wc-model-name">{model.label}</span>
                {showModelId(model) && <small className="wc-model-id" aria-hidden="true">{model.id}</small>}
                {selected && <UiIcon icon={SemIcons.check} size="xs" />}
              </Button>
            </HintTooltip>
          )
        })}
      </div>
    )
  })

  return (
    <PopoverContent ref={panel} className="wc-model-dialog" aria-label="选择执行引擎与模型"
      align="end" side="top" sideOffset={-32} collisionPadding={10}
      onOpenAutoFocus={event => {
        event.preventDefault()
        const root = panel.current
        if (!root) return
        const start = root.querySelector<HTMLElement>('.wc-model-row:is([aria-current="true"], [aria-selected="true"]):enabled')
          ?? root.querySelector<HTMLElement>('.wc-model-row:enabled') ?? root.querySelector('input') ?? root
        start.focus({ preventScroll: true })
        start.scrollIntoView({ block: 'nearest' })
      }}
      onCloseAutoFocus={event => {
        // 进入设置时由新面板接管焦点，避免焦点返回胶囊并重新弹出提示。
        if (openingSettings.current) event.preventDefault()
      }}
      onKeyDown={navigate}
      onEscapeKeyDown={event => {
        if (!search.handleEscape(event) && drawer) { event.preventDefault(); back() }
      }}>
      <div key={drawer ?? 'root'} className="wc-model-page" data-level={drawer ? 'models' : 'engines'}>
        <header>
          {drawer && <IconAction label="返回引擎列表" icon={SemIcons.chevronLeft} onClick={back} />}
          <span className="wc-model-name">{current?.name ?? '执行引擎'}</span>
          {drawer && <IconAction label={'重新检测 ' + (current?.name ?? '引擎')} icon={SemIcons.refresh}
            busy={availabilityOf(probe, drawer).state === 'checking'} onClick={() => void probe.refreshHarness(drawer)} />}
          {!drawer && onOpenSettings && <IconAction label={bot ? '输出方式与 Bot 设置' : '引擎设置'} icon={SemIcons.settings}
            onClick={() => { openingSettings.current = true; close(); onOpenSettings() }} />}
        </header>
        <div className="wc-model-scope">
          <span>{!bot ? GLOBAL_MODEL_SCOPE : bot.followsGlobal
            ? '跟随全局 · 改选后为此 Bot 固定模型' : '仅此 Bot · 跨项目生效'}</span>
          {bot && !bot.followsGlobal && (
            <Button type="button" variant="ghost" size="xs" onClick={() => { bot.onFollowGlobal(); close() }}>
              恢复跟随全局
            </Button>
          )}
        </div>
        {resolved.modelInvalid && !isSearching && (!drawer || isSameHarnessId(drawer, resolved.harnessId)) &&
          <p className="wc-model-note" role="alert">{resolved.modelInvalidReason}</p>}
        <SearchField {...search.field} placeholder={current ? `搜索 ${current.name} 模型` : search.field.placeholder} />
        <div className="wc-model-list">
          {items.some(Boolean) ? items : <p className="wc-model-note" role="status">{isSearching ? '没有匹配的可用模型' : '引擎已断开，请返回重选。'}</p>}
        </div>
      </div>
      {!isSearching && (!drawer || isSameHarnessId(drawer, resolved.harnessId)) && <ModelControls {...props} />}
    </PopoverContent>
  )
}

export function ModelCapsule(props: Props) {
  const { resolved, disabled, bot, onModeChange } = props
  const mode = onModeChange ? resolved.submission.executionMode : undefined
  const [localOpen, setLocalOpen] = useState(false)
  const open = props.open ?? localOpen
  const setOpen = props.onOpenChange ?? setLocalOpen
  const scope = !bot ? '全局' : bot.followsGlobal ? '跟随全局' : '仅此 Bot'
  const detail = bot ? scope : onModeChange ? '全局模型 · 运行模式仅用于当前会话' : GLOBAL_MODEL_SCOPE
  const { brand, availability, modelInvalid, availableEfforts } = resolved
  const unavailable = availability.state !== 'available'
  const empty = !unavailable && !resolved.modelLabel && resolved.catalog.state !== 'loading'
  const warning = unavailable || modelInvalid || empty || (resolved.effortInvalid && mode !== 'ultracode')
  const summary = formatSelectionSummary(mode === 'ultracode' ? { ...resolved, requestedEffort: undefined } : resolved)
  const label = [summary, !warning && mode && modes[mode]].filter(Boolean).join(' · ')
  const name = empty ? (resolved.catalog.state === 'ready' ? '暂无模型' : '读取失败')
    : warning || !resolved.modelLabel ? formatSelectionSummary(resolved, { compact: true }) : resolved.modelLabel
  const ink = isSameHarnessId(resolved.harnessId, 'codex') ? 'var(--brand-blue)' : brand.color
  return (
    <Popover open={open && !disabled} onOpenChange={setOpen}>
      <HintTooltip label={resolved.blockReason || label} meta={detail} side="top">
        <PopoverTrigger asChild>
          <Button className="wc-model-trigger" variant="ghost" type="button" disabled={disabled}
            data-mode={mode} data-warning={warning || undefined} aria-label={'执行引擎与模型（' + scope + '） · ' + label}
            onKeyDown={event => {
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault()
                setOpen(true)
              }
            }}
            style={{ '--model-ink': ink } as CSSProperties}>
            <span className="wc-model-ring" aria-hidden="true" />
            <BrandMark brand={brand} />
            <span className="wc-model-name">{name}</span>
            {!warning && mode !== 'ultracode' && availableEfforts.length > 0 && (
              <span className="wc-model-effort">{formatEffortLabel(resolved.effectiveEffort) || '默认'}</span>
            )}
            {!warning && mode && mode !== 'standard' && <span className="wc-model-special">{modes[mode]}</span>}
            <UiIcon icon={SemIcons.chevronDown} size="xs" />
          </Button>
        </PopoverTrigger>
      </HintTooltip>
      {open && !disabled && <CapsuleMenu {...props} close={() => setOpen(false)} />}
    </Popover>
  )
}
