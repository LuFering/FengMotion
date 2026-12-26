import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/popover'
import { Button } from '@/shared/ui/button'
import { HintTooltip } from '@/shared/ui/tooltip'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import {
  describeHarnessReason,
  showModelId,
  isSameHarnessId,
  mergeHarnessesForDisplay,
} from '@/features/harness/model/harnesses'
import {
  AVAILABILITY_LABEL,
  availabilityOf,
  matchHarness,
  modelsOf,
  type HarnessAvailability,
} from '@/features/harness/hooks/useHarnesses'
import type { HarnessSelection } from '@/features/harness/hooks/useHarnessSelection'
import {
  formatSelectionSummary,
  useResolvedEngineSelection,
} from '@/features/harness/model/selection'
import type { StatusKey } from '@/shared/lib/status'
import { HarnessEffort } from './HarnessEffort'
import './harness-picker.css'

const STATE_DOT: Record<HarnessAvailability, StatusKey> = {
  available: 'done',
  checking: 'running',
  misconfigured: 'failed',
  unknown: 'waiting',
  not_connected: 'idle',
}

function navigateModels(event: KeyboardEvent<HTMLDivElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
  const target = event.target as HTMLElement
  if (target.matches('input') && ['Home', 'End'].includes(event.key)) return
  if (!target.matches('input, [role="option"]')) return
  const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="option"]:enabled'))
  if (!items.length) return
  const index = items.indexOf(target as HTMLButtonElement)
  const next = event.key === 'Home' || (event.key === 'ArrowDown' && index === -1) ? 0
    : event.key === 'End' || index === -1 ? items.length - 1
    : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
  event.preventDefault()
  items[next].focus({ preventScroll: true })
  items[next].scrollIntoView({ block: 'nearest' })
}

export interface HarnessModelPickerProps {
  selection: HarnessSelection
  onSelect: (next: HarnessSelection) => void
  /** 可选：Bot 场景支持「跟随全局 / 固定模型」切换 */
  followsGlobal?: boolean
  onFollowGlobal?: () => void
  /** 触发按钮形态：pill（完整胶囊）/ square（工作台窄栏方形）/ compact（工作流紧凑） */
  variant?: 'pill' | 'square' | 'compact'
  disabled?: boolean
  align?: 'start' | 'center' | 'end'
  side?: 'top' | 'bottom'
  onOpenSettings?: () => void
  className?: string
}

/**
 * 共享引擎与模型选择器（工作台、Bot、工作流共用）：
 * - 按后端目录动态分组（支持 dsh-sdk / codex / claude / opencode 及任意未知品牌）；
 * - 支持按模型名 / id / provider / 引擎名搜索；
 * - 显式模型失效时保留原值并要求重选，不静默换首项；
 * - 选中 ACP 模型后懒加载真实思考强度，失败不伪造选项；
 * - 支持单项重新检测。
 */
export function HarnessModelPicker({
  selection,
  onSelect,
  followsGlobal,
  onFollowGlobal,
  variant = 'pill',
  disabled = false,
  align = 'end',
  side = 'top',
  onOpenSettings,
  className,
}: HarnessModelPickerProps) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState<string | null>(null)
  const [showUnavailable, setShowUnavailable] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const { probe, resolved } = useResolvedEngineSelection(selection)

  const displayHarnesses = useMemo(
    () => mergeHarnessesForDisplay(probe.harnesses),
    [probe.harnesses],
  )

  const q = query.trim().toLowerCase()
  const filteredGroups = useMemo(() => {
    return displayHarnesses
      .map((brand) => {
        const desc = matchHarness(probe.harnesses, brand.id) ?? null
        const targetId = desc?.id ?? brand.id
        const avail = availabilityOf(probe, targetId)
        const catalog = modelsOf(probe, targetId)
        const harnessHit = !q
          || brand.name.toLowerCase().includes(q)
          || brand.short.toLowerCase().includes(q)
          || targetId.toLowerCase().includes(q)
          || (desc?.name ?? '').toLowerCase().includes(q)
        const models = !q || harnessHit
          ? catalog.models
          : catalog.models.filter((m) =>
              m.id.toLowerCase().includes(q)
              || (m.label ?? '').toLowerCase().includes(q),
            )
        return { brand, desc, targetId, avail, catalog, models, harnessHit }
      })
      .filter((group) => !q || group.harnessHit || group.models.length > 0)
  }, [displayHarnesses, probe, q])

  const hasWarning = resolved.effortInvalid
    || (resolved.availability.state !== 'available' && resolved.availability.state !== 'checking')
  const dotStatus: StatusKey = resolved.modelInvalid || resolved.effortInvalid
    ? 'waiting'
    : STATE_DOT[resolved.availability.state]
  const fullSummary = formatSelectionSummary(resolved)
  const compactSummary = formatSelectionSummary(resolved, { compact: true })
  const tooltipText = resolved.effortInvalid ? fullSummary : resolved.modelInvalidReason
    ?? (hasWarning ? (resolved.availability.note || fullSummary) : fullSummary)

  const efforts = resolved.availableEfforts
  const ready = filteredGroups.filter(g => ['available', 'checking'].includes(g.avail.state))
  const unavailable = filteredGroups.filter(g => !ready.includes(g))
  const showDetails = !!q || !ready.length || showUnavailable
  const visibleId = expanded ?? (ready.find(g => isSameHarnessId(g.targetId, resolved.harnessId)) ?? ready[0])?.targetId

  useLayoutEffect(() => {
    const root = list.current
    if (!open || !root) return
    root.scrollTop = 0
    if (q) return
    const selected = root.querySelector<HTMLElement>('[aria-selected="true"]')
    const models = selected?.closest('.fm-hp-models')
    if (models) models.scrollTop = 0
    selected?.scrollIntoView({ block: 'nearest' })
  }, [open, q, visibleId, resolved.modelId, resolved.catalog.state])

  const triggerBtn = (
    <Button variant="ghost"
      type="button"
      disabled={disabled}
      className={`fm-hp-trigger fm-hp-trigger--${variant}${className ? ` ${className}` : ''}`}
      data-off={hasWarning || undefined}
      data-invalid={resolved.modelInvalid || undefined}
      data-checking={resolved.availability.state === 'checking' || undefined}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-label={`执行引擎与模型：${fullSummary}`}
      style={{ '--h-color': resolved.brand.color } as CSSProperties}
    >
      <span className="fm-hp-dot fm-dot" data-s={dotStatus} aria-hidden="true" />
      <span
        className="fm-hp-ic"
        aria-hidden="true"
        style={{ maskImage: `url(${resolved.brand.icon})`, WebkitMaskImage: `url(${resolved.brand.icon})` }}
      />
      {variant !== 'square' && (
        <span className="fm-hp-text">
          <span className="fm-hp-engine">{resolved.brand.short}</span>
          <span className="fm-hp-sep" aria-hidden="true">·</span>
          <span className="fm-hp-model">{compactSummary}</span>
        </span>
      )}
      {variant !== 'square' && <UiIcon icon={SemIcons.chevronDown} size="xs" className="fm-hp-chev" />}
    </Button>
  )

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) {
          setQuery('')
          setExpanded(null)
          setShowUnavailable(false)
        }
      }}
    >
      <HintTooltip enabled={variant === 'square' && !open} label={tooltipText} side="top">
        <PopoverTrigger asChild>{triggerBtn}</PopoverTrigger>
      </HintTooltip>
      <PopoverContent
        align={align}
        side={side}
        sideOffset={8}
        collisionPadding={12}
        className="fm-hp-pop"
        onKeyDown={navigateModels}
        aria-label="选择执行引擎与模型"
      >
        <div className="fm-hp-top">
          <div className="fm-hp-search">
            <UiIcon icon={SemIcons.search} size="xs" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索引擎、模型或提供商"
              aria-label="搜索引擎、模型或 provider"
            />
            {query && (
              <Button variant="ghost" type="button" className="fm-hp-search-clear" aria-label="清除搜索" onClick={() => setQuery('')}>
                <UiIcon icon={SemIcons.close} size="xs" />
              </Button>
            )}
          </div>
          {onOpenSettings && (
            <HintTooltip label="在设置中管理引擎" side="top">
              <Button type="button" variant="ghost" size="icon-xs" aria-label="引擎设置" onClick={() => { setOpen(false); onOpenSettings() }}>
                <UiIcon icon={SemIcons.settings} size="xs" />
              </Button>
            </HintTooltip>
          )}
        </div>

        {onFollowGlobal && (
          <div className="fm-hp-follow">
            <span>{followsGlobal ? '跟随全局，改选后固定到此 Bot' : '当前：已固定模型'}</span>
            {!followsGlobal && (
              <Button type="button" variant="ghost" size="xs" onClick={() => { onFollowGlobal(); setOpen(false) }}>
                改回跟随全局
              </Button>
            )}
          </div>
        )}

        {resolved.modelInvalid && (
          <div className="fm-hp-alert" role="alert">
            <UiIcon icon={SemIcons.warning} size="xs" />
            <span>已选模型 <b>{resolved.explicitModel}</b> 不在当前目录中，请重新选择</span>
          </div>
        )}

        {!resolved.readOnlyPlan && (
          <div className="fm-hp-note-bar" role="status">
            <UiIcon icon={SemIcons.info} size="xs" />
            <span>{resolved.brand.name} 暂不支持「只讨论」</span>
          </div>
        )}

        <div className="fm-hp-groups" ref={list}>
          {!filteredGroups.length && <p className="fm-hp-empty">没有匹配的引擎或模型</p>}
          {ready.map(({ brand, desc, targetId, avail, catalog, models }) => {
            const current = isSameHarnessId(targetId, resolved.harnessId)
            const expandedGroup = !!q || visibleId === targetId
            const busy = avail.state === 'checking' || catalog.state === 'loading'
            const status = busy ? '检测中…' : catalog.state !== 'ready' ? '目录过期'
              : models.length + ' 个模型' + (expandedGroup && models.length > 5 ? ' · 可滚动' : '')
            const focusModel = current ? models.find(m => m.id === resolved.modelId) ?? models[0] : models[0]
            return (
              <section key={targetId} className="fm-hp-group">
                <header className="fm-hp-group-head">
                  <Button variant="ghost" type="button" className="fm-hp-expand"
                          aria-expanded={expandedGroup} disabled={!!q}
                          onClick={() => setExpanded(expandedGroup ? '' : targetId)}>
                    <span className="fm-hp-group-ic" aria-hidden="true"
                          style={{ backgroundColor: brand.color, maskImage: `url(${brand.icon})` }} />
                    <b>{brand.name}</b>
                    <span className="fm-hp-count num">{status}</span>
                    {!q && <UiIcon icon={SemIcons.chevronDown} size="xs" className="fm-hp-arrow" />}
                  </Button>
                  <HintTooltip label={`重新检测 ${brand.name}`} side="top">
                    <Button variant="ghost" type="button" size="icon-xs" className="fm-hp-recheck"
                            disabled={busy} aria-label={`重新检测 ${brand.name}`} onClick={() => void probe.refreshHarness(targetId)}>
                      <UiIcon icon={SemIcons.refresh} size="xs" className={busy ? 'animate-spin' : undefined} />
                    </Button>
                  </HintTooltip>
                </header>
                {expandedGroup && (!models.length ? (
                  <p className="fm-hp-group-msg">{busy ? '正在读取模型目录…' : catalog.state === 'failed' ? '读取失败，请重新检测' : '暂无可选模型'}</p>
                ) : (
                  <div className="fm-hp-models" role="listbox" aria-label={`${brand.name} 模型`}>
                    {!busy && catalog.state !== 'ready' && <p className="fm-hp-group-msg">更新失败，以下模型仅供查看</p>}
                    {models.map(m => {
                      const active = current && resolved.modelId === m.id && !resolved.modelInvalid
                      return (
                        <Button variant="ghost" key={m.id} type="button" role="option" aria-selected={active}
                                tabIndex={m === focusModel ? 0 : -1} disabled={busy || catalog.state !== 'ready'}
                                className="fm-hp-model-row" data-model-id={m.id}
                                onClick={() => {
                                  const nextEffort = m.reasoningEfforts?.includes(selection.reasoningEffort ?? '')
                                    ? selection.reasoningEffort : undefined
                                  setExpanded(targetId)
                                  setQuery('')
                                  onSelect({ harness: targetId, model: m.id, reasoningEffort: nextEffort })
                                  if (desc?.kind === 'acp') void probe.ensureModelOptions(targetId, m.id)
                                }}>
                          <span className="fm-hp-model-copy">
                            <b>{m.label || m.id}</b>
                            {showModelId(m) && <small>{m.id}</small>}
                          </span>
                          {m.default && !active && <span className="fm-hp-default-tag">默认</span>}
                          {active && <UiIcon icon={SemIcons.check} size="sm" className="fm-hp-ck" />}
                        </Button>
                      )
                    })}
                  </div>
                ))}
              </section>
            )
          })}
          {!!unavailable.length && !q && !!ready.length && (
            <Button type="button" variant="ghost" className="fm-hp-expand fm-hp-unavailable" aria-expanded={showDetails}
                    onClick={() => setShowUnavailable(!showDetails)}>
              暂不可用的引擎 <span className="num">{unavailable.length}</span>
              <UiIcon icon={SemIcons.chevronDown} size="xs" className="fm-hp-arrow" />
            </Button>
          )}
          {showDetails && unavailable.map(({ brand, desc, targetId, avail }) => {
            const reason = describeHarnessReason(desc?.reasonCode, desc?.status, desc?.note)
            return (
              <section className="fm-hp-group" data-off key={targetId}>
                <header className="fm-hp-group-head">
                  <b>{brand.name}</b>
                  <span className="fm-hp-count">{brand.placeholderNote ? '暂未开放' : desc?.stale ? '目录过期' : reason.badge ?? AVAILABILITY_LABEL[avail.state]}</span>
                  {!brand.placeholderNote && (
                    <Button type="button" variant="ghost" size="xs" onClick={() => void probe.refreshHarness(targetId)}
                            aria-label={`重新检测 ${brand.name}`}>重测</Button>
                  )}
                </header>
                {!brand.placeholderNote && <p className="fm-hp-group-msg">{desc?.note || avail.note || reason.guidance}</p>}
              </section>
            )
          })}
        </div>

        {resolved.availability.state === 'available' && resolved.catalog.state === 'ready' && !resolved.modelInvalid && resolved.matchedModel && (
          resolved.isAcp && resolved.optionState === 'loading' ? (
            <div className="fm-hp-effort">
              <span className="fm-hp-effort-label">思考强度</span>
              <span className="fm-hp-effort-status">正在读取可用强度…</span>
            </div>
          ) : resolved.isAcp && resolved.optionState === 'failed' ? (
            <div className="fm-hp-effort">
              <span className="fm-hp-effort-label">思考强度</span>
              <span className="fm-hp-effort-err">
                <span>{resolved.optionError || '读取失败'}</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() => resolved.modelId && void probe.ensureModelOptions(resolved.harnessId, resolved.modelId, { force: true })}
                >
                  重试
                </Button>
              </span>
            </div>
          ) : efforts.length > 0 || resolved.requestedEffort ? (
            <div className="fm-hp-effort">
              <div className="fm-hp-effort-head">
                <span className="fm-hp-effort-label">思考强度</span>
                <span className="fm-hp-effort-model">{resolved.brand.short} · {resolved.modelLabel}</span>
              </div>
              <HarnessEffort efforts={efforts} value={resolved.requestedEffort}
                             onChange={reasoningEffort => onSelect({
                               harness: resolved.harnessId, model: resolved.modelId, reasoningEffort: reasoningEffort || undefined,
                             })} />
            </div>
          ) : null
        )}
      </PopoverContent>
    </Popover>
  )
}
