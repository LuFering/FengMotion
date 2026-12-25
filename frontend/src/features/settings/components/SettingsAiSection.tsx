import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import type * as React from 'react'
import { useEffect, useRef, useState } from 'react'
import { Popover, PopoverTrigger, PopoverContent } from '@/shared/ui/popover'
import { Row, SettingsGroup } from '@/features/settings/components/SettingsParts'
import { setHarnessSelection } from '@/features/harness/hooks/useHarnessSelection'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { HarnessEffort } from '@/features/harness/components/HarnessEffort'
import { HintTooltip } from '@/shared/ui/tooltip'
import { Button } from '@/shared/ui/button'
import { Checkbox } from '@/shared/ui/checkbox'
import {
  describeHarnessReason,
  showModelId,
  isSameHarnessId,
  normalizeHarnessId,
  type Harness,
} from '@/features/harness/model/harnesses'
import type { Settings } from '@/features/settings/model/settings-model'
import { DIRECTOR_STYLE_PRESETS } from '@/features/settings/model/settingsOptions'
import {
  AVAILABILITY_LABEL,
  matchHarness,
  type HarnessAvailability,
  type HarnessProbe,
  type modelsOf,
} from '@/features/harness/hooks/useHarnesses'
import { resolveEngineSelection } from '@/features/harness/model/selection'
import type { StatusKey } from '@/shared/lib/status'
import { toast } from '@/shared/lib/toast'

const STATE_KEY: Record<HarnessAvailability, StatusKey> = {
  available: 'done',
  checking: 'running',
  misconfigured: 'failed',
  unknown: 'waiting',
  not_connected: 'idle',
}

const KIND_LABELS: Record<string, string> = {
  sdk: 'SDK 通道',
  acp: 'ACP 协议',
  headless: 'CLI 无头通道',
  cli: 'CLI 通道',
  api: 'API 通道',
}

const sentence = (s: string) => (/[。.！!？?]$/.test(s) ? s : `${s}。`)

function formatTime(iso: string | null | undefined): string | null {
  if (!iso) return null
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return null
  return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
}

export interface SettingsAiSectionProps {
  connectedHarnesses: Harness[]
  modelsFor: (harnessId: string) => ReturnType<typeof modelsOf>
  onChange: (next: Settings) => void
  pendingHarnesses: Harness[]
  pickHarness: (id: string) => void
  pickOpen: string | null
  probe: HarnessProbe & {
    refresh: (force?: boolean) => Promise<void>
    refreshHarness: (harnessId: string) => Promise<void>
    ensureModelOptions: (harnessId: string, modelId: string, options?: { force?: boolean }) => Promise<void>
  }
  setPickOpen: React.Dispatch<React.SetStateAction<string | null>>
  setShowInstall: React.Dispatch<React.SetStateAction<boolean>>
  settings: Settings
  showInstall: boolean
  stateOf: (id: string) => { state: HarnessAvailability; note: string | null }
}

function EngineIcon({ harness }: { harness: Harness }) {
  const mask = `url(${harness.icon})`
  return <span aria-hidden="true" className="set-hcard-side" style={{ backgroundColor: harness.color, maskImage: mask, WebkitMaskImage: mask }} />
}

type Catalog = ReturnType<typeof modelsOf>
type EngineModel = Catalog['models'][number]

/** 搜索框和选项共用方向键。筛选结果不含当前模型时保留一个可 Tab 到达的选项。 */
function moveModelFocus(event: React.KeyboardEvent<HTMLDivElement>) {
  if (event.nativeEvent.isComposing || event.altKey || event.metaKey || event.ctrlKey) return
  const target = event.target as HTMLElement
  const search = target.matches('input')
  if (!['ArrowDown', 'ArrowUp'].includes(event.key) && (search || !['Home', 'End'].includes(event.key))) return
  const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="option"]:enabled'))
  if (!items.length) return
  event.preventDefault()
  const pos = items.indexOf(target as HTMLButtonElement)
  const next = event.key === 'Home' || (search && event.key === 'ArrowDown') ? 0
    : event.key === 'End' || search ? items.length - 1
    : (pos + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
  items[next].focus({ preventScroll: true })
  items[next].scrollIntoView({ block: 'nearest' })
}

function ModelPicker({ harness, catalog, active, savedModel, open, onOpen, onPick }: {
  harness: Harness
  catalog: Catalog
  active: boolean
  savedModel: string
  open: boolean
  onOpen: (open: boolean) => void
  onPick: (model: EngineModel) => void
}) {
  const [query, setQuery] = useState('')
  const { models, state } = catalog
  const model = active && savedModel ? models.find(m => m.id === savedModel) : models.find(m => m.default) ?? models[0]
  const stale = active && !!savedModel && !model && state === 'ready'
  const label = model?.label || model?.id || (stale ? `${savedModel}（需重选）`
    : state === 'loading' ? '正在读取模型…' : state === 'ready' ? '暂无可选模型' : '模型目录不可用')
  const needle = query.trim().toLowerCase()
  const filtered = needle ? models.filter(m => m.id.toLowerCase().includes(needle) || m.label?.toLowerCase().includes(needle)) : models
  const focusModel = (active && model && filtered.includes(model)) ? model : filtered[0]
  const canPick = state === 'ready' && !!models.length
  const menuLabel = `${harness.name} 的模型`

  return (
    <Popover modal open={open && canPick} onOpenChange={(next) => { setQuery(''); onOpen(next) }}>
      <PopoverTrigger asChild>
        <Button variant="ghost" type="button" className="set-agent-pick" disabled={!canPick}
                title={label} data-stale={stale || undefined} aria-label={`${menuLabel}：${label}`}
                aria-describedby={stale ? `set-stale-${harness.id}` : undefined}>
          <span className="v">{label}</span>
          <UiIcon icon={SemIcons.chevronDown} className="set-agent-pick-chev" size="xs" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="set-pick" align="start" sideOffset={6} collisionPadding={12}
                      aria-label={menuLabel} onKeyDown={moveModelFocus}
                      onOpenAutoFocus={(event) => {
                        const el = event.target as HTMLElement
                        const focus = el.querySelector<HTMLElement>('.set-pick-search input, [role="option"][tabindex="0"]')
                        if (focus) { event.preventDefault(); focus.focus() }
                      }}>
        <div className="set-pick-head">
          <EngineIcon harness={harness} />
          <span>{harness.name}</span>
          <span className="num">{needle ? `${filtered.length} / ` : ''}{models.length} 个模型</span>
        </div>
        {models.length > 5 && (
          <div className="set-pick-search">
            <UiIcon icon={SemIcons.search} size="xs" />
            <input type="text" value={query} onChange={event => setQuery(event.target.value)}
                   placeholder="搜索模型名称或提供商" aria-label={`搜索 ${harness.name} 模型`} />
          </div>
        )}
        {stale && <p className="set-pick-note">已保存的 {savedModel} 不在当前目录中，请重新选择。</p>}
        {!active && <p className="set-pick-note">选择后，{harness.name} 将成为默认引擎。</p>}
        <div className="set-pick-list" role="listbox" aria-label={menuLabel}>
          {filtered.map((m) => {
            const selected = active && model === m
            return (
              <Button key={m.id} type="button" variant="ghost" role="option" aria-selected={selected}
                      tabIndex={m === focusModel ? 0 : -1} className="set-pick-item" data-on={selected || undefined}
                      onClick={() => { onPick(m); onOpen(false); setQuery('') }}>
                <span className="set-pick-item-v">{m.label || m.id}{showModelId(m) && <small>{m.id}</small>}</span>
                {selected && <UiIcon icon={SemIcons.check} size="sm" className="set-pick-item-ck" />}
              </Button>
            )
          })}
          {!filtered.length && <p className="set-pick-note">没有匹配的模型</p>}
        </div>
      </PopoverContent>
    </Popover>
  )
}

/** AI 与模型分区：本机执行引擎清单（支持单项重测与展开详情）、默认模型、按模型真实思考强度与全局导演风格预设。 */
export function SettingsAiSection({
  connectedHarnesses,
  modelsFor,
  onChange,
  pendingHarnesses,
  pickHarness,
  pickOpen,
  probe,
  setPickOpen,
  setShowInstall,
  settings,
  showInstall,
  stateOf,
}: SettingsAiSectionProps) {
  const [rechecking, setRechecking] = useState(false)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const activeRow = useRef<HTMLDivElement>(null)

  const recheckAll = () => {
    if (rechecking) return
    setRechecking(true)
    void probe.refresh(true)
      .catch(() => toast('重新检测失败，请稍后再试'))
      .finally(() => setRechecking(false))
  }

  const recheckOne = (harnessId: string) => {
    void probe.refreshHarness(harnessId).catch(() => toast('重新检测该引擎失败，请稍后再试'))
  }

  const activeResolved = resolveEngineSelection(probe, {
    harness: settings.harness,
    model: settings.model || undefined,
    reasoningEffort: settings.reasoningEffort || undefined,
  })

  // 当前默认引擎为 ACP 且选中有效模型时，懒加载该模型的真实思考强度选项
  useEffect(() => {
    if (
      activeResolved.isAcp
      && activeResolved.availability.state === 'available'
      && activeResolved.matchedModel
      && activeResolved.optionState === 'idle'
    ) {
      void probe.ensureModelOptions(activeResolved.harnessId, activeResolved.matchedModel.id)
    }
  }, [
    probe,
    activeResolved.isAcp,
    activeResolved.availability.state,
    activeResolved.harnessId,
    activeResolved.matchedModel,
    activeResolved.optionState,
  ])

  const listChecking = probe.listState === 'loading'
  const listBroken = probe.listState === 'failed' || probe.listState === 'not_implemented'
  const checking = pendingHarnesses.filter(h => probe.probingHarnesses?.[normalizeHarnessId(h.id)])
  const noneReady = connectedHarnesses.length === 0
  const globalChecked = formatTime(probe.cachedAt)
  const checkedLabel = globalChecked ? `上次检测 ${globalChecked}` : undefined
  const current = connectedHarnesses.find(h => isSameHarnessId(h.id, settings.harness))
  const ordered = current ? [current, ...connectedHarnesses.filter(h => h !== current)] : connectedHarnesses

  // 在窄窗内从列表下方切换默认引擎时，新默认项和它的强度一起回到视野中。
  useEffect(() => {
    activeRow.current?.scrollIntoView({ block: 'nearest' })
  }, [settings.harness])

  const probeNotice = (listBroken || probe.stale) && (
    <NoticeBanner
      tone="warn"
      className="set-probe-error"
      title={probe.stale ? '正在显示上次检测结果' : probe.timedOut ? '引擎检测超时' : '暂时无法检测本机引擎'}
      meta={checkedLabel}
      body={probe.stale ? '本次检测没有完成，已保留之前的引擎与模型。' : '确认本地服务已启动后，点「重新检测」。'}
      action={{ label: rechecking ? AVAILABILITY_LABEL.checking : '重新检测', disabled: rechecking, onClick: recheckAll }}
    />
  )

  const setEffort = (reasoningEffort: string) => {
    setHarnessSelection({ harness: activeResolved.harnessId, model: activeResolved.requestModel, reasoningEffort: reasoningEffort || undefined })
    onChange({ ...settings, reasoningEffort })
  }
  const effort = activeResolved.availability.state === 'available' && activeResolved.catalog.state === 'ready'
    && activeResolved.matchedModel && (
      activeResolved.isAcp && activeResolved.optionState === 'loading' ? (
        <span className="set-hcard-stale" role="status">正在读取思考强度…</span>
      ) : activeResolved.isAcp && activeResolved.optionState === 'failed' ? (
        <div className="set-hcard-stale" role="status">
          {activeResolved.optionError || '暂时无法读取思考强度。'}
          <Button variant="outline" size="xs" onClick={() => {
            if (activeResolved.modelId) void probe.ensureModelOptions(activeResolved.harnessId, activeResolved.modelId, { force: true })
          }}>重试读取</Button>
        </div>
      ) : (
        (activeResolved.availableEfforts.length > 0 || activeResolved.requestedEffort) && (
          <div className="set-hcard-effort">
            <span>思考强度</span>
            <HarnessEffort efforts={activeResolved.availableEfforts} value={activeResolved.requestedEffort}
                           label="默认思考强度" onChange={setEffort} />
          </div>
        )
      )
    )

  return (
    <section className="set-sec set-ai">
      {probeNotice}
      {!(listBroken && noneReady) && (
        <SettingsGroup className="set-engine-group" title="本机执行引擎" badge={!probe.stale && (
          <>
            {checkedLabel && <span className="set-agent-checked num">{checkedLabel}</span>}
            <Button variant="ghost" size="xs" disabled={rechecking || listChecking} onClick={recheckAll}>
              <UiIcon icon={SemIcons.refresh} size="xs" className={rechecking ? 'animate-spin' : undefined} />
              {rechecking || listChecking ? AVAILABILITY_LABEL.checking : '重新检测全部'}
            </Button>
          </>
        )}>
          {listChecking && (
            <p className="set-probe" role="status">
              <span className="fm-dot" data-s="running" />正在读取本机引擎与模型…
            </p>
          )}
          {!listChecking && checking.length > 0 && (
            <p className="set-probe" role="status">
              <span className="fm-dot" data-s="running" />正在检测 {checking.map(h => h.name).join('、')}…
            </p>
          )}
          {!listChecking && !noneReady && !current && activeResolved.availability.state !== 'checking' && (
            <p className="set-probe" role="status">
              <span className="fm-dot" data-s="waiting" />默认引擎 {activeResolved.brand.name} 暂不可用，请重新选择。
            </p>
          )}
          {!noneReady && (
            <div className="set-hcards">
              {ordered.map(h => {
                const on = h === current
                const desc = matchHarness(probe.harnesses, h.id)
                const targetId = desc?.id ?? h.id
                const catalog = modelsFor(targetId)
                const { models, state } = catalog
                const defaultModel = models.find(m => m.default) ?? models[0]
                const caps = desc?.capabilities
                const expanded = expandedId === targetId
                const cardChecked = formatTime(desc?.checkedAt ?? probe.cachedAt)
                const recheckLabel = `重新检测 ${h.name}`
                const detailLabel = `${expanded ? '收起' : '查看'} ${h.name} 详情`
                return (
                  <div key={targetId} ref={on ? activeRow : undefined} className="set-hcard" data-on={on || undefined}>
                    <EngineIcon harness={h} />
                    <div className="set-agent-who">
                      <b>{h.name}</b>
                      <small><span className="fm-dot" data-s={STATE_KEY.available} />{AVAILABILITY_LABEL.available}</small>
                    </div>
                    <ModelPicker harness={h} catalog={catalog} active={on} savedModel={settings.model}
                                 open={pickOpen === targetId} onOpen={open => setPickOpen(open ? targetId : null)}
                                 onPick={m => {
                                   const nextEffort = m.reasoningEfforts?.includes(settings.reasoningEffort) ? settings.reasoningEffort : ''
                                   setHarnessSelection({ harness: targetId, model: m.id, reasoningEffort: nextEffort || undefined })
                                   onChange({ ...settings, harness: targetId, model: m.id, reasoningEffort: nextEffort })
                                   if (desc?.kind === 'acp') void probe.ensureModelOptions(targetId, m.id)
                                 }} />
                    {on
                      ? <span className="set-default-engine" data-current><UiIcon icon={SemIcons.check} size="xs" />默认</span>
                      : <Button variant="ghost" type="button" size="xs" className="set-default-engine"
                                disabled={state !== 'ready' || !models.length} aria-label={`将 ${h.name} 设为默认引擎`}
                                onClick={() => pickHarness(targetId)}>设为默认</Button>}
                    <div className="set-hcard-tools">
                      <HintTooltip label={recheckLabel} side="top">
                        <Button type="button" variant="ghost" size="icon-sm" disabled={rechecking}
                                aria-label={recheckLabel} onClick={() => recheckOne(targetId)}>
                          <UiIcon icon={SemIcons.refresh} size="sm" />
                        </Button>
                      </HintTooltip>
                      <HintTooltip label={detailLabel} side="top">
                        <Button type="button" variant="ghost" size="icon-sm" aria-expanded={expanded}
                                aria-label={detailLabel} onClick={() => setExpandedId(expanded ? null : targetId)}>
                          <UiIcon icon={SemIcons.info} size="sm" />
                        </Button>
                      </HintTooltip>
                    </div>
                    {on && effort}
                    {state === 'failed' && (
                      <p role="status" className="set-hcard-stale">
                        {models.length ? '目录更新失败，显示上次结果。' : '模型目录读取失败，请检查本地服务。'}
                        <Button variant="outline" size="xs" onClick={() => recheckOne(targetId)}>重试</Button>
                      </p>
                    )}
                    {on && activeResolved.modelInvalid && (
                      <p id={`set-stale-${h.id}`} className="set-hcard-stale" role="status">{activeResolved.modelInvalidReason}</p>
                    )}
                    {expanded && (
                      <dl className="set-hcard-detail">
                        <div><dt>引擎标识</dt><dd>{targetId}</dd></div>
                        {desc?.version && <div><dt>版本</dt><dd>{desc.version}</dd></div>}
                        {desc?.kind && <div><dt>接入协议</dt><dd>{KIND_LABELS[desc.kind] ?? desc.kind}</dd></div>}
                        {defaultModel && <div><dt>目录默认</dt><dd>{defaultModel.label || defaultModel.id}</dd></div>}
                        {caps && (
                          <div><dt>引擎能力</dt><dd>
                            {[caps.streaming === 'token' && '流式', caps.reasoning && '思考', caps.tools && '工具',
                              caps.resume && '续接', caps.readOnlyPlan === false ? '不支持只读' : '支持只读'].filter(Boolean).join(' · ')}
                          </dd></div>
                        )}
                        {cardChecked && <div><dt>最近检测</dt><dd>{cardChecked}</dd></div>}
                        {desc?.note && <div><dt>说明</dt><dd>{desc.note}</dd></div>}
                      </dl>
                    )}
                  </div>
                )
              })}
            </div>
          )}

          {!listChecking && !listBroken && pendingHarnesses.length > 0 && (
            <div className="set-agent-more">
              {!noneReady && (
                <Button type="button" variant="ghost" size="sm" className="set-agent-more-head"
                        aria-expanded={showInstall} onClick={() => setShowInstall(v => !v)}>
                  <UiIcon icon={SemIcons.chevronRight} size="xs" className="set-agent-more-chev" />
                  <span>暂不可用的引擎</span>
                  <small className="num">{pendingHarnesses.length}</small>
                </Button>
              )}
              {(showInstall || noneReady) && (
                <div className="set-hcards set-pending-hcards">
                  {noneReady && !checking.length && !probe.stale && <p className="set-hint">本机暂无可用引擎，暂不能发送任务。</p>}
                  {pendingHarnesses.map(h => {
                    const desc = matchHarness(probe.harnesses, h.id)
                    const targetId = desc?.id ?? h.id
                    const st = stateOf(targetId)
                    const reasonInfo = describeHarnessReason(desc?.reasonCode, desc?.status, st.note)
                    const isProbingOne = Boolean(probe.probingHarnesses?.[normalizeHarnessId(targetId)])
                    const cardChecked = formatTime(desc?.checkedAt ?? probe.cachedAt)
                    const stale = desc && (desc.stale || probe.stale)
                    const tagLabel = h.placeholderNote ? '暂未开放' : isProbingOne ? AVAILABILITY_LABEL.checking
                      : stale ? '目录过期' : reasonInfo.badge ?? AVAILABILITY_LABEL[st.state]
                    const reason = h.placeholderNote ?? (probe.access === 'demo'
                      ? '当前仅供演示，无法发送真实任务。'
                      : sentence(st.note?.trim() || '本机未接入这个引擎') + (st.note?.includes('重新检测') ? '' : reasonInfo.guidance))
                    return (
                      <div key={targetId} className="set-hcard" data-pending>
                        <EngineIcon harness={h} />
                        <b>{h.name}</b>
                        <span className="set-agent-tag"><span className="fm-dot" data-s={STATE_KEY[st.state]} />{tagLabel}</span>
                        {!h.placeholderNote && (
                          <>
                            {!isProbingOne && <small>{reason}</small>}
                            {stale && probe.modelsByHarness[targetId]?.length > 0 && (
                              <details>
                                <summary>上次检测的模型（仅供查看）</summary>
                                <small>{probe.modelsByHarness[targetId].map(m => m.label || m.id).join('、')}</small>
                              </details>
                            )}
                            {!probe.stale && <div className="set-hcard-tools">
                              {desc?.version && <span className="num">{desc.version}</span>}
                              {cardChecked && <span className="num">检测于 {cardChecked}</span>}
                              <Button type="button" variant="ghost" size="xs" disabled={isProbingOne || rechecking}
                                      aria-label={`重新检测 ${h.name}`} onClick={() => recheckOne(targetId)}>
                                <UiIcon icon={SemIcons.refresh} size="xs" className={isProbingOne ? 'animate-spin' : undefined} />
                                {isProbingOne ? '检测中…' : reasonInfo.action === 'login' ? '登录后重测' : '重新检测'}
                              </Button>
                            </div>}
                          </>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )}
        </SettingsGroup>
      )}

      <SettingsGroup title="全局导演风格与过程预设">
        <div className="set-director-block">
          <div className="set-director-head">
            <div className="set-row-label">
              <b>全局创作风格说明</b>
              <em>统一设置视频节奏、字幕、配音与视觉偏好。</em>
            </div>
            {settings.directorPrompt.trim() && (
              <Button variant="ghost" size="sm" onClick={() => onChange({ ...settings, directorPrompt: '' })}>
                清空
              </Button>
            )}
          </div>
          <div className="set-director-chips" role="group" aria-label="快捷风格预设">
            {DIRECTOR_STYLE_PRESETS.map((p) => {
              const active = settings.directorPrompt.trim() === p.prompt
              return (
                <Button
                  key={p.id}
                  type="button"
                  variant="ghost"
                  size="xs"
                  aria-pressed={active}
                  className="set-director-chip"
                  data-on={active || undefined}
                  onClick={() => onChange({ ...settings, directorPrompt: p.prompt })}
                >
                  {p.label}
                </Button>
              )
            })}
          </div>
          <textarea
            className="set-director-input"
            rows={3}
            maxLength={600}
            aria-label="全局创作风格说明"
            placeholder="例如：默认使用简洁中文旁白、高对比大号字幕，节奏明快，避免高频闪烁…"
            value={settings.directorPrompt}
            onChange={(e) => onChange({ ...settings, directorPrompt: e.target.value.slice(0, 600) })}
          />
          <span className="set-director-count num">{settings.directorPrompt.length} / 600</span>
        </div>

        <Row label="默认展开思考过程" hint="工作台流式生成时默认展开 AI 思考与工具步骤详情">
          <Checkbox
            checked={settings.autoExpandThinking}
            onCheckedChange={(v) => onChange({ ...settings, autoExpandThinking: v === true })}
            aria-label="默认展开思考过程"
          />
        </Row>
      </SettingsGroup>
    </section>
  )
}
