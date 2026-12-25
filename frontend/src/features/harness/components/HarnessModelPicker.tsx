import { useMemo, useState, type CSSProperties } from 'react'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/popover'
import { Button } from '@/shared/ui/button'
import { HintTooltip } from '@/shared/ui/tooltip'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import {
  describeHarnessReason,
  formatEffortLabel,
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
import './harness-picker.css'

const STATE_DOT: Record<HarnessAvailability, StatusKey> = {
  available: 'done',
  checking: 'running',
  misconfigured: 'failed',
  unknown: 'waiting',
  not_connected: 'idle',
}

function fmtCheckedAt(iso: string | null | undefined): string | null {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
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

  const hasWarning = resolved.availability.state !== 'available' && resolved.availability.state !== 'checking'
  const dotStatus: StatusKey = resolved.modelInvalid
    ? 'waiting'
    : STATE_DOT[resolved.availability.state]
  const fullSummary = formatSelectionSummary(resolved)
  const compactSummary = formatSelectionSummary(resolved, { compact: true })
  const tooltipText = resolved.modelInvalidReason
    ?? (hasWarning ? (resolved.availability.note || fullSummary) : fullSummary)

  const efforts = resolved.availableEfforts
  const hasDefaultOption = efforts.some((item) => item.toLowerCase() === 'default')
  const effortOptions = efforts.length > 0
    ? [
        ...(hasDefaultOption ? [] : [{ value: '', label: '默认' }]),
        ...efforts.map((value) => ({ value, label: formatEffortLabel(value) })),
      ]
    : []

  const activeEffortValue = resolved.effectiveEffort ?? (hasDefaultOption ? 'default' : '')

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
        if (!next) setQuery('')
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
        aria-label="选择执行引擎与模型"
      >
        <div className="fm-hp-top">
          <div className="fm-hp-search">
            <UiIcon icon={SemIcons.search} size="xs" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索引擎、模型或 provider…"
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
            <span>{resolved.brand.name} 暂不支持只读模式（只讨论 / ask）</span>
          </div>
        )}

        <div className="fm-hp-groups">
          {filteredGroups.length === 0 && (
            <p className="fm-hp-empty">没有匹配的引擎或模型</p>
          )}
          {filteredGroups.map(({ brand, desc, targetId, avail, catalog, models }) => {
            const isSelectedHarness = isSameHarnessId(targetId, resolved.harnessId)
            const reason = describeHarnessReason(desc?.reasonCode, desc?.status, desc?.note)
            const checkedLabel = fmtCheckedAt(desc?.checkedAt ?? probe.cachedAt)
            const isProbing = Boolean(probe.probingHarnesses?.[targetId]) || avail.state === 'checking'
            const statusText = brand.placeholderNote ? '暂未开放' : desc?.stale
              ? '目录过期'
              : (avail.state !== 'available' && reason.badge) ? reason.badge : AVAILABILITY_LABEL[avail.state]

            return (
              <section key={targetId} className="fm-hp-group" data-off={avail.state !== 'available' || undefined}>
                <header className="fm-hp-group-head">
                  <span
                    className="fm-hp-group-ic"
                    style={{ '--h-color': brand.color, maskImage: `url(${brand.icon})`, WebkitMaskImage: `url(${brand.icon})` } as CSSProperties}
                    aria-hidden="true"
                  />
                  <span className="fm-hp-group-name">
                    <b>{brand.name}</b>
                    {desc?.version && <small className="num">{desc.version}</small>}
                  </span>
                  <span className="fm-hp-group-status" data-s={STATE_DOT[avail.state]}>
                    {statusText}
                  </span>
                  {!brand.placeholderNote && (
                    <HintTooltip label={`重新检测 ${brand.name}`} side="top">
                      <Button variant="ghost"
                        type="button"
                        className="fm-hp-recheck"
                        disabled={isProbing}
                        aria-label={`重新检测 ${brand.name}`}
                        onClick={() => void probe.refreshHarness(targetId)}
                      >
                        <UiIcon icon={SemIcons.refresh} size="xs" className={isProbing ? 'animate-spin' : undefined} />
                      </Button>
                    </HintTooltip>
                  )}
                </header>

                {avail.state !== 'available' ? (
                  <div className="fm-hp-group-msg">
                    <span>{desc?.note || avail.note || reason.guidance}</span>
                    {!brand.placeholderNote && checkedLabel && <small className="num">检测于 {checkedLabel}</small>}
                  </div>
                ) : catalog.state === 'loading' && models.length === 0 ? (
                  <p className="fm-hp-group-msg">正在读取模型目录…</p>
                ) : models.length === 0 ? (
                  <div className="fm-hp-group-msg">
                    <span>{catalog.state === 'failed' ? '模型目录读取失败' : '暂无可选模型'}</span>
                    <Button type="button" variant="ghost" size="xs" onClick={() => void probe.refreshHarness(targetId)}>
                      重新检测
                    </Button>
                  </div>
                ) : (
                  <div className="fm-hp-models" role="listbox" aria-label={`${brand.name} 模型`}>
                    {catalog.state !== 'ready' && (
                      <p className="fm-hp-stale-note">{catalog.state === 'loading' ? '正在更新模型目录…' : '目录刷新失败，以下模型仅供查看，请重新检测。'}</p>
                    )}
                    {models.map((m) => {
                      const active = isSelectedHarness && resolved.modelId === m.id && !resolved.modelInvalid
                      return (
                        <Button variant="ghost"
                          key={m.id}
                          disabled={catalog.state !== 'ready'}
                          type="button"
                          role="option"
                          aria-selected={active}
                          className="fm-hp-model-row"
                          data-on={active || undefined}
                          onClick={() => {
                            const nextEffort = m.reasoningEfforts?.includes(selection.reasoningEffort ?? '')
                              ? selection.reasoningEffort
                              : undefined
                            onSelect({ harness: targetId, model: m.id, reasoningEffort: nextEffort })
                            if (desc?.kind === 'acp') {
                              void probe.ensureModelOptions(targetId, m.id)
                            }
                          }}
                        >
                          <span className="fm-hp-model-copy">
                            <b>{m.label || m.id}</b>
                            {m.label && m.id !== m.label && <small>{m.id}</small>}
                          </span>
                          {m.default && !active && <span className="fm-hp-default-tag">默认</span>}
                          {active && <UiIcon icon={SemIcons.check} size="xs" className="fm-hp-ck" />}
                        </Button>
                      )
                    })}
                  </div>
                )}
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
          ) : effortOptions.length > 0 ? (
            <div className="fm-hp-effort">
              <span className="fm-hp-effort-label">思考强度</span>
              <div className="fm-hp-effort-seg" role="radiogroup" aria-label="思考强度">
                {effortOptions.map((opt) => {
                  const checked = activeEffortValue === opt.value
                  return (
                    <Button variant="ghost"
                      key={opt.value || '__default__'}
                      type="button"
                      role="radio"
                      aria-checked={checked}
                      data-on={checked || undefined}
                      onClick={() => onSelect({
                        harness: resolved.harnessId,
                        model: resolved.modelId,
                        reasoningEffort: opt.value || undefined,
                      })}
                    >
                      {opt.label}
                    </Button>
                  )
                })}
              </div>
            </div>
          ) : null
        )}
      </PopoverContent>
    </Popover>
  )
}
