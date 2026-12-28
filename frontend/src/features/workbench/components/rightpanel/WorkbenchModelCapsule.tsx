import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import type { ExecutionMode, HarnessModel } from '@/api/harnesses'
import type { HarnessSelection } from '@/features/harness/hooks/useHarnessSelection'
import {
  availabilityOf, AVAILABILITY_LABEL, matchHarness, modelsOf, type useHarnesses,
} from '@/features/harness/hooks/useHarnesses'
import {
  describeHarnessReason, formatEffortLabel, isSameHarnessId, mergeHarnessesForDisplay, type Harness,
} from '@/features/harness/model/harnesses'
import { formatSelectionSummary, type ResolvedEngineSelection } from '@/features/harness/model/selection'
import { SemIcons, UiIcon, type UiIconProps } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/popover'
import { HintTooltip } from '@/shared/ui/tooltip'
import { ReasoningSlider } from './ReasoningSlider'
import './model-capsule.css'

const modes = { standard: '标准', fast: '快速', ultracode: 'Ultracode' }

interface Props {
  probe: ReturnType<typeof useHarnesses>
  resolved: ResolvedEngineSelection
  bot?: { followsGlobal: boolean; onFollowGlobal: () => void }
  onModeChange?: (mode: ExecutionMode) => void
  onSelect: (selection: HarnessSelection) => void
  onOpenSettings?: () => void
  disabled: boolean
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
  const { harnessId, modelId, matchedModel, availableEfforts, optionState, effectiveEffort } = resolved
  if (!matchedModel || resolved.availability.state !== 'available' || resolved.catalog.state !== 'ready') return null
  const options = matchedModel.executionModes ?? []
  const changeEffort = (reasoningEffort?: string) => onSelect({ harness: harnessId, model: bot && !bot.followsGlobal ? resolved.explicitModel : modelId, reasoningEffort })
  return (
    <>
      {onModeChange && options.length > 1 && (
        <div className="wc-model-modes" role="group" aria-label="运行模式">
          <span>运行模式</span>
          <div>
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
      {mode === 'ultracode' ? <p className="wc-model-note">自动编排多代理任务并管理推理强度，可能消耗更多额度。</p>
        : resolved.isAcp && optionState === 'loading' ? <p className="wc-model-note">正在读取可用强度…</p>
        : resolved.isAcp && optionState === 'failed' ? (
          <div className="wc-model-note" role="alert">
            {resolved.optionError || '读取推理强度失败'}
            <Button type="button" size="xs" variant="ghost"
              onClick={() => void probe.ensureModelOptions(harnessId, matchedModel.id, { force: true })}>重试</Button>
          </div>
        ) : (
          <>
            {resolved.requestedEffort && !effectiveEffort && (
              <div className="wc-model-note" role="alert">原推理强度不可用
                <Button type="button" size="xs" variant="ghost" onClick={() => changeEffort()}>恢复默认</Button>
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

/** 浏览引擎和搜索均为弹层局部状态，仅点选模型时更新全局选择。 */
function CapsuleMenu(props: Props & { close: () => void }) {
  const { probe, resolved, onSelect, onOpenSettings, close } = props
  const [drawer, setDrawer] = useState<string | null>(null)
  const [search, setSearch] = useState<string | null>(null)
  const query = search?.trim().toLowerCase()
  const brands = mergeHarnessesForDisplay(probe.harnesses)
  const current = brands.find(brand => brand.id === drawer)
  const panel = useRef<HTMLDivElement>(null)
  const previous = useRef<string | null>(null)
  const isSearching = search !== null

  useLayoutEffect(() => {
    const root = panel.current
    if (!root) return
    const rows = Array.from(root.querySelectorAll<HTMLButtonElement>('.wc-model-row:enabled'))
    const back = rows.find(row => row.dataset.harness === previous.current)
    previous.current = drawer
    const target = isSearching ? root.querySelector('input') : back || rows.find(row => row.ariaSelected === 'true') || rows[0]
    if (target) {
      target.focus({ preventScroll: true })
      target.scrollIntoView({ block: 'nearest' })
    } else root.focus()
  }, [drawer, isSearching])

  const back = () => {
    if (isSearching) setSearch(null)
    else setDrawer(null)
  }

  const navigate = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement
    if (event.nativeEvent.isComposing || target.closest('[data-slot="slider"]')) return
    const typing = target instanceof HTMLInputElement
    if (event.key === 'ArrowLeft' && !typing && (drawer || isSearching)) {
      event.preventDefault()
      back()
    } else if (event.key === 'ArrowRight' && target.dataset.harness) {
      event.preventDefault()
      target.click()
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const rows = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('.wc-model-row:enabled'))
      if (!rows.length) return
      event.preventDefault()
      const index = rows.findIndex(row => row === target)
      const next = event.key === 'ArrowDown' ? index + 1 : (index <= 0 ? rows.length : index) - 1
      rows[next % rows.length].focus()
    }
  }

  const selectModel = (harness: string, model: HarnessModel) => {
    const effort = resolved.requestedEffort
    onSelect({ harness, model: model.id, reasoningEffort: effort && model.reasoningEfforts?.includes(effort) ? effort : undefined })
    close()
  }

  const items = brands.map(brand => {
    const { id, name } = brand
    if (drawer && drawer !== id) return null
    const active = isSameHarnessId(id, resolved.harnessId)
    const availability = availabilityOf(probe, id)
    const desc = matchHarness(probe.harnesses, id)
    const busy = availability.state === 'checking'
    if (availability.state !== 'available') {
      if (isSearching) return null
      const reason = describeHarnessReason(desc?.reasonCode, desc?.status, desc?.note)
      const status = busy ? AVAILABILITY_LABEL.checking : reason.badge || AVAILABILITY_LABEL[availability.state]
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
          <IconAction label={'重新检测 ' + name} icon={SemIcons.refresh} busy={busy} onClick={() => void probe.refreshHarness(id)} />
        </div>
      )
    }
    if (!drawer && !isSearching) return (
      <Button key={id} type="button" variant="ghost" className="wc-model-row" data-harness={id}
        aria-current={active || undefined} onClick={() => setDrawer(id)}>
        <BrandMark brand={brand} /><span className="wc-model-name">{name}</span>
        <UiIcon icon={SemIcons.chevronRight} size="xs" />
      </Button>
    )

    const catalog = modelsOf(probe, id)
    const hits = catalog.models.filter(model => !query ||
      [id, name, brand.short, desc?.name, model.id, model.label].some(str => str?.toLowerCase().includes(query)))
    if (isSearching && !hits.length) return null
    return (
      <div key={id} role="listbox" aria-label={name + ' 模型'}>
        {isSearching && !drawer && <div className="wc-model-group"><BrandMark brand={brand} />{name}</div>}
        {catalog.state !== 'ready' ? (
          <p className="wc-model-note">{catalog.state === 'loading' ? '正在读取模型目录…' : '目录读取失败，请重新检测。'}</p>
        ) : !hits.length && <p className="wc-model-note">暂无可选模型</p>}
        {hits.map(model => {
          const selected = active && resolved.modelId === model.id && !resolved.modelInvalid
          return (
            <HintTooltip key={model.id} label={model.label} meta={model.id !== model.label ? model.id : undefined}
              enabled={model.id !== model.label || model.label.length > 22} side="left">
              <Button type="button" variant="ghost" role="option" className="wc-model-row"
                disabled={catalog.state !== 'ready'} aria-selected={selected} aria-description={model.id}
                // 自动聚焦不打开悬浮提示，否则提示层会吞掉返回上一级的 Escape。
                onFocus={event => event.preventDefault()} onClick={() => selectModel(id, model)}>
                <span className="wc-model-name">{model.label}</span>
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
        const start = root.querySelector<HTMLElement>('.wc-model-row[aria-current="true"]')
          ?? root.querySelector<HTMLElement>('.wc-model-row') ?? root
        start.focus({ preventScroll: true })
        start.scrollIntoView({ block: 'nearest' })
      }}
      onKeyDown={navigate}
      onEscapeKeyDown={event => {
        if (drawer || isSearching) { event.preventDefault(); back() }
      }}>
      <div key={drawer ?? 'root'} className="wc-model-page" data-level={drawer ? 'models' : 'engines'}>
        <header>
          {(drawer || isSearching) && (
            <IconAction label={isSearching ? '退出搜索' : '返回 Harness 列表'} icon={SemIcons.chevronLeft} onClick={back} />
          )}
          {isSearching ? (
            <input aria-label="搜索引擎、模型或服务商" placeholder={drawer ? '搜索模型' : '搜索引擎、模型或服务商'}
              value={search} onChange={event => setSearch(event.target.value)} />
          ) : (
            <>
              <span className="wc-model-name">{current?.name ?? 'Harness'}</span>
              {drawer && <IconAction label="重新检测引擎" icon={SemIcons.refresh}
                busy={availabilityOf(probe, drawer).state === 'checking'} onClick={() => void probe.refreshHarness(drawer)} />}
              <IconAction label="搜索模型" icon={SemIcons.search} onClick={() => setSearch('')} />
              {!drawer && onOpenSettings && <IconAction label="引擎设置" icon={SemIcons.settings}
                onClick={() => { close(); onOpenSettings() }} />}
            </>
          )}
        </header>
        {props.bot && <div className="wc-model-scope">
          <span>{props.bot.followsGlobal ? '跟随全局选择' : '仅此 Bot'}</span>
          {!props.bot.followsGlobal && <Button variant="ghost" type="button" size="xs"
            onClick={() => { props.bot?.onFollowGlobal(); close() }}>跟随全局</Button>}
        </div>}
        <div className="wc-model-list">
          {items.some(Boolean) ? items : <p className="wc-model-note">{isSearching ? '没有匹配的可用模型' : '引擎已断开，请返回重选。'}</p>}
        </div>
      </div>
      {!isSearching && (!drawer || isSameHarnessId(drawer, resolved.harnessId)) && <ModelControls {...props} />}
    </PopoverContent>
  )
}

export function WorkbenchModelCapsule(props: Props) {
  const { resolved, disabled } = props
  const mode = props.onModeChange ? resolved.submission.executionMode : undefined
  const [open, setOpen] = useState(false)
  const { brand, availability, modelInvalid, availableEfforts } = resolved
  const warning = availability.state !== 'available' || modelInvalid
  const summary = formatSelectionSummary(mode === 'ultracode' ? { ...resolved, requestedEffort: undefined } : resolved)
  const label = [summary, !warning && mode && modes[mode]].filter(Boolean).join(' · ')
  const name = warning || !resolved.modelLabel ? formatSelectionSummary(resolved, { compact: true }) : resolved.modelLabel
  const ink = isSameHarnessId(resolved.harnessId, 'codex') ? 'var(--brand-blue)' : brand.color
  return (
    <Popover open={open && !disabled} onOpenChange={setOpen}>
      <HintTooltip label={resolved.blockReason || label} side="top">
        <PopoverTrigger asChild>
          <Button className="wc-model-trigger" variant="ghost" type="button" disabled={disabled}
            aria-busy={availability.state === 'checking'}
            data-mode={mode} data-warning={warning || undefined} aria-label={'执行引擎与模型 · ' + label}
            style={{ '--model-ink': ink } as CSSProperties}>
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
