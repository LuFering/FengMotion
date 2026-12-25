import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import type * as React from 'react'
import { useEffect, useState } from 'react'
import { Popover, PopoverTrigger, PopoverContent } from '@/shared/ui/popover'
import { Icon, Row, Seg, SettingsGroup } from '@/features/settings/components/SettingsParts'
import { setHarnessSelection } from '@/features/harness/hooks/useHarnessSelection'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { Checkbox } from '@/shared/ui/checkbox'
import {
  describeHarnessReason,
  formatEffortLabel,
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
  const [modelQuery, setModelQuery] = useState('')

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
  const noneReady = connectedHarnesses.length === 0
  const globalChecked = formatTime(probe.cachedAt)
  const checkedLabel = globalChecked ? `上次检测 ${globalChecked}` : undefined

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

  const efforts = activeResolved.availableEfforts
  const hasDefaultOption = efforts.some((item) => item.toLowerCase() === 'default')
  const effortOptions = efforts.length > 0
    ? [
        ...(hasDefaultOption ? [] : [{ value: '', label: '默认' }]),
        ...efforts.map((id) => ({ value: id, label: formatEffortLabel(id) })),
      ]
    : []
  const effectiveEffort = activeResolved.effectiveEffort ?? (hasDefaultOption ? 'default' : '')

  return (
    <section className="set-sec">
      {probeNotice}

      {!(listBroken && noneReady) && (
        <SettingsGroup title="本机执行引擎">
          {listChecking && (
            <p className="set-probe" role="status">
              <span className="fm-dot" data-s="running" />{AVAILABILITY_LABEL.checking}<em>正在读取本机引擎与模型</em>
            </p>
          )}

          {!noneReady && (
            <div className="set-hcards">
              {connectedHarnesses.map((h) => {
                const on = isSameHarnessId(h.id, settings.harness)
                const desc = matchHarness(probe.harnesses, h.id)
                const targetId = desc?.id ?? h.id
                const normId = normalizeHarnessId(targetId)
                const isProbingOne = Boolean(probe.probingHarnesses?.[normId])
                const { models: list, state: modelState } = modelsFor(targetId)
                const modelWait = modelState === 'loading'
                const modelFailed = modelState === 'failed' && !probe.stale
                const curModel = on && settings.model ? list.find((m) => m.id === settings.model) : undefined
                const defaultModel = list.find((m) => m.default) ?? list[0]
                const stale = on && !curModel && !!settings.model && list.length > 0
                const pickLabel = on
                  ? (curModel?.label ?? (stale ? `${settings.model}（需重选）` : defaultModel?.label ?? (modelWait ? '正在读取模型…' : modelFailed ? '模型目录不可用' : '暂无可选模型')))
                  : (defaultModel?.label ?? (list.length ? '选择模型' : modelWait ? '正在读取模型…' : modelFailed ? '模型目录不可用' : '暂无可选模型'))
                const caps = desc?.capabilities
                const capTags = caps
                  ? [
                      caps.streaming === 'token' ? '流式' : null,
                      caps.reasoning ? '思考' : null,
                      caps.tools ? '工具' : null,
                      caps.resume ? '续接' : null,
                      caps.readOnlyPlan === false ? '不支持只读' : '支持只读',
                    ].filter((v): v is string => Boolean(v))
                  : []
                const cardChecked = formatTime(desc?.checkedAt ?? probe.cachedAt)
                const expanded = expandedId === targetId
                const filteredModels = !modelQuery.trim()
                  ? list
                  : list.filter((m) => {
                      const needle = modelQuery.trim().toLowerCase()
                      return m.id.toLowerCase().includes(needle) || (m.label ?? '').toLowerCase().includes(needle)
                    })

                return (
                  <div key={targetId} className="set-hcard" data-on={on || undefined} title={stateOf(targetId).note ?? undefined}>
                    <span className="set-hcard-side" style={{ '--h-color': h.color } as React.CSSProperties}>
                      <i style={{ maskImage: `url(${h.icon})`, WebkitMaskImage: `url(${h.icon})` }} />
                    </span>
                    <div className="set-hcard-main">
                      <div className="set-hcard-top">
                        <div className="set-agent-who">
                          <b>{h.name}</b>
                          <small>
                            <em data-ready />
                            {desc?.stale || probe.stale ? '目录过期' : AVAILABILITY_LABEL.available}
                            {desc?.version ? ` · ${desc.version}` : ''}
                            {cardChecked ? ` · ${cardChecked}` : ''}
                          </small>
                        </div>
                        <Popover
                          modal
                          open={pickOpen === targetId}
                          onOpenChange={(o) => {
                            setPickOpen(o ? targetId : null)
                            if (!o) setModelQuery('')
                          }}
                        >
                          <PopoverTrigger asChild>
                            <Button
                              variant="ghost"
                              type="button"
                              className="set-agent-pick"
                              disabled={modelState !== 'ready' || !list.length}
                              title={pickLabel}
                              data-stale={stale || undefined}
                              aria-label={`${h.name} 的模型：${pickLabel}${stale ? '（不在当前模型列表中）' : ''}`}
                              aria-describedby={stale ? `set-stale-${targetId}` : undefined}
                            >
                              <span className="set-agent-pick-ic" style={{ '--h-color': h.color } as React.CSSProperties}>
                                <i style={{ maskImage: `url(${h.icon})`, WebkitMaskImage: `url(${h.icon})` }} />
                              </span>
                              <span className="v">{pickLabel}</span>
                              <Icon name="chevron-down" className="ui-icon set-agent-pick-chev" />
                            </Button>
                          </PopoverTrigger>
                          <PopoverContent
                            className="set-pick"
                            align="start"
                            sideOffset={6}
                            collisionPadding={12}
                            aria-label={h.name + ' 的模型'}
                            onOpenAutoFocus={(event) => {
                              const el = event.target as HTMLElement
                              const input = el.querySelector<HTMLInputElement>('.set-pick-search input')
                              if (input) { event.preventDefault(); input.focus(); return }
                              const option = el.querySelector<HTMLElement>('[aria-selected="true"]') ?? el.querySelector<HTMLElement>('[role="option"]')
                              if (option) { event.preventDefault(); option.focus() }
                            }}
                          >
                            <div className="set-pick-head">模型 <span className="num">{filteredModels.length}/{list.length}</span></div>
                            {list.length > 5 && (
                              <div className="set-pick-search">
                                <UiIcon icon={SemIcons.search} size="xs" />
                                <input
                                  type="text"
                                  value={modelQuery}
                                  onChange={(e) => setModelQuery(e.target.value)}
                                  placeholder="搜索模型名或 provider…"
                                  aria-label={`搜索 ${h.name} 模型`}
                                />
                              </div>
                            )}
                            {stale && <p className="set-pick-note">已保存的 {settings.model} 不在当前目录中，请重新选择</p>}
                            <div className="set-pick-list" role="listbox" aria-label={`${h.name} 的模型`}>
                              {filteredModels.map((m) => {
                                const cur = on && settings.model === m.id
                                return (
                                  <Button
                                    key={m.id}
                                    type="button"
                                    variant="ghost"
                                    role="option"
                                    aria-selected={cur}
                                    disabled={modelState !== 'ready'}
                                    tabIndex={cur || (!curModel && m === filteredModels[0]) ? 0 : -1}
                                    onKeyDown={(event) => {
                                      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
                                      event.preventDefault()
                                      const items = Array.from(event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="option"]') ?? [])
                                      const pos = items.indexOf(event.currentTarget)
                                      const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
                                        : (pos + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
                                      items[next]?.focus({ preventScroll: true })
                                      items[next]?.scrollIntoView({ block: 'nearest' })
                                    }}
                                    className="set-pick-item"
                                    data-on={cur || undefined}
                                    onClick={() => {
                                      const nextEffort = m.reasoningEfforts?.includes(settings.reasoningEffort) ? settings.reasoningEffort : ''
                                      setHarnessSelection({ harness: targetId, model: m.id, reasoningEffort: nextEffort || undefined })
                                      onChange({ ...settings, harness: targetId, model: m.id, reasoningEffort: nextEffort })
                                      if (desc?.kind === 'acp') void probe.ensureModelOptions(targetId, m.id)
                                      setPickOpen(null)
                                    }}
                                  >
                                    <span className="set-pick-item-ic" style={{ '--h-color': h.color } as React.CSSProperties}>
                                      <i style={{ maskImage: `url(${h.icon})`, WebkitMaskImage: `url(${h.icon})` }} />
                                    </span>
                                    <span className="set-pick-item-v">{m.label}{m.id !== m.label && <small>{m.id}</small>}</span>
                                    {cur && <Icon name="check" className="ui-icon set-pick-item-ck" />}
                                  </Button>
                                )
                              })}
                              {filteredModels.length === 0 && (
                                <p className="set-pick-note">没有匹配的模型</p>
                              )}
                            </div>
                          </PopoverContent>
                        </Popover>
                        {on
                          ? <span className="set-default-engine" data-current><UiIcon icon={SemIcons.check} size="xs" />默认</span>
                          : <Button variant="ghost" type="button" className="set-default-engine" disabled={modelState !== 'ready' || !list.length} aria-label={`将 ${h.name} 设为默认引擎`} onClick={() => pickHarness(targetId)}>设为默认</Button>}
                      </div>
                      <div className="set-hcard-actions">
                        {capTags.length > 0 && (
                          <div className="set-hcard-caps" aria-label="引擎能力">
                            {capTags.map((tag) => (
                              <span key={tag} className="set-hcard-cap" data-warn={tag === '不支持只读' || undefined}>{tag}</span>
                            ))}
                          </div>
                        )}
                        <div className="set-hcard-tools">
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            disabled={isProbingOne || rechecking}
                            aria-label={`重新检测 ${h.name}`}
                            onClick={() => recheckOne(targetId)}
                          >
                            <UiIcon icon={SemIcons.refresh} size="xs" className={isProbingOne ? 'animate-spin' : undefined} />
                            {isProbingOne ? '检测中…' : '重测'}
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            aria-expanded={expanded}
                            onClick={() => setExpandedId(expanded ? null : targetId)}
                          >
                            {expanded ? '收起' : '详情'}
                          </Button>
                        </div>
                      </div>
                      {expanded && (
                        <dl className="set-hcard-detail">
                          <div><dt>引擎标识</dt><dd className="num">{targetId}</dd></div>
                          {desc?.kind && <div><dt>接入协议</dt><dd>{KIND_LABELS[desc.kind] ?? desc.kind}</dd></div>}
                          {defaultModel && <div><dt>目录默认</dt><dd>{defaultModel.label || defaultModel.id}</dd></div>}
                          {cardChecked && <div><dt>最近检测</dt><dd className="num">{cardChecked}{desc?.stale ? '（缓存已过期）' : ''}</dd></div>}
                          {desc?.note && <div><dt>说明</dt><dd>{desc.note}</dd></div>}
                        </dl>
                      )}
                      {modelFailed && (
                        <p role="status" className="set-hcard-stale">
                          {list.length ? '目录更新失败，显示上次结果。' : '请检查本地服务。'}
                          <Button variant="outline" size="xs" disabled={isProbingOne} onClick={() => recheckOne(targetId)}>重试</Button>
                        </p>
                      )}
                      {stale && <p id={`set-stale-${targetId}`} className="set-hcard-stale">已保存的模型 {settings.model} 不在当前引擎的模型列表中，请重新选择。</p>}
                    </div>
                  </div>
                )
              })}
            </div>
          )}

          {!listChecking && !listBroken && pendingHarnesses.length > 0 && (
            <div className="set-agent-more">
              {!noneReady && (
                <button
                  type="button"
                  className="set-agent-more-head"
                  aria-expanded={showInstall}
                  onClick={() => setShowInstall((v) => !v)}
                >
                  <Icon name="circle-alert" />
                  <span>暂不可用的引擎</span>
                  <small className="num">{pendingHarnesses.length}</small>
                  <Icon name="chevron-down" className="ui-icon set-agent-more-chev" />
                </button>
              )}
              {(showInstall || noneReady) && (
                <div className="set-agent-more-body">
                  <p className="set-hint">
                    {noneReady ? '本机还没有可用的引擎，暂不能发送任务。' : '以下引擎暂不可用。'}
                  </p>
                  <div className="set-hcards set-pending-hcards">
                    {pendingHarnesses.map((h) => {
                      const desc = matchHarness(probe.harnesses, h.id)
                      const targetId = desc?.id ?? h.id
                      const normId = normalizeHarnessId(targetId)
                      const st = stateOf(targetId)
                      const reasonInfo = describeHarnessReason(desc?.reasonCode, desc?.status, st.note)
                      const isProbingOne = Boolean(probe.probingHarnesses?.[normId])
                      const cardChecked = formatTime(desc?.checkedAt ?? probe.cachedAt)
                      const tagLabel = h.placeholderNote ? '暂未开放' : desc?.stale ? '目录过期' : reasonInfo.badge ?? AVAILABILITY_LABEL[st.state]
                      const reason = h.placeholderNote ?? (probe.access === 'demo'
                        ? '当前仅供演示，无法发送真实任务。'
                        : sentence(st.note?.trim() || '本机未接入这个引擎') + (st.note?.includes('重新检测') ? '' : reasonInfo.guidance))
                      return (
                        <div key={targetId} className="set-hcard" data-pending>
                          <span className="set-hcard-side" style={{ '--h-color': h.color } as React.CSSProperties}>
                            <i style={{ maskImage: `url(${h.icon})`, WebkitMaskImage: `url(${h.icon})` }} />
                          </span>
                          <div className="set-agent-who">
                            <b>
                              {h.name}
                              {desc?.version ? <span className="set-agent-ver num"> · {desc.version}</span> : null}
                            </b>
                            <small title={reason}>{reason}</small>
                            {desc?.stale && probe.modelsByHarness[targetId]?.length > 0 && (
                              <details>
                                <summary>上次检测的模型（仅供查看）</summary>
                                <small>{probe.modelsByHarness[targetId].map((m) => m.label || m.id).join('、')}</small>
                              </details>
                            )}
                            {!h.placeholderNote && (
                              <div className="set-hcard-tools">
                                {cardChecked && <span className="set-agent-checked num">检测于 {cardChecked}</span>}
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="xs"
                                  disabled={isProbingOne || rechecking}
                                  aria-label={`重新检测 ${h.name}`}
                                  onClick={() => recheckOne(targetId)}
                                >
                                  <UiIcon icon={SemIcons.refresh} size="xs" className={isProbingOne ? 'animate-spin' : undefined} />
                                  {isProbingOne ? '检测中…' : reasonInfo.action === 'login' ? '登录后重测' : '重新检测'}
                                </Button>
                              </div>
                            )}
                          </div>
                          <span className="set-agent-tag" data-s={STATE_KEY[st.state]}>{tagLabel}</span>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </SettingsGroup>
      )}

      {activeResolved.availability.state === 'available' && activeResolved.catalog.state === 'ready' && !activeResolved.modelInvalid && (
        activeResolved.isAcp && activeResolved.optionState === 'loading' ? (
          <SettingsGroup title="默认思考强度">
            <Row label="思考深度" hint="正在从 ACP 引擎读取当前模型支持的思考强度…">
              <span className="set-hint">读取中…</span>
            </Row>
          </SettingsGroup>
        ) : activeResolved.isAcp && activeResolved.optionState === 'failed' ? (
          <SettingsGroup title="默认思考强度">
            <Row label="思考深度" hint={activeResolved.optionError || '暂时无法读取当前模型的强度选项'}>
              <Button
                variant="outline"
                size="sm"
                onClick={() => activeResolved.modelId && void probe.ensureModelOptions(activeResolved.harnessId, activeResolved.modelId, { force: true })}
              >
                重试读取
              </Button>
            </Row>
          </SettingsGroup>
        ) : effortOptions.length > 0 ? (
          <SettingsGroup title="默认思考强度">
            <Row label="思考深度" hint="新会话默认使用的推理强度，按当前所选模型真实能力展示">
              <Seg
                ariaLabel="默认思考强度"
                value={effectiveEffort}
                options={effortOptions}
                onChange={(v) => {
                  setHarnessSelection({ harness: activeResolved.harnessId, model: activeResolved.requestModel, reasoningEffort: v || undefined })
                  onChange({ ...settings, reasoningEffort: v })
                }}
              />
            </Row>
          </SettingsGroup>
        ) : null
      )}

      <SettingsGroup title="全局导演风格与过程预设">
        <div className="set-director-block">
          <div className="set-director-head">
            <div className="set-row-label">
              <b>全局创作风格说明</b>
              <em>用于统一你偏好的节奏、字幕、配音与视觉习惯，随时可一键套用或清空</em>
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
                <button
                  key={p.id}
                  type="button"
                  className="set-director-chip"
                  data-on={active || undefined}
                  onClick={() => onChange({ ...settings, directorPrompt: p.prompt })}
                >
                  {p.label}
                </button>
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

      {!probe.stale && (
        <SettingsGroup title="连接与探测">
          <Row label="本机引擎与模型目录" hint={checkedLabel}>
            <Button variant="outline" size="sm" disabled={rechecking || listChecking} onClick={recheckAll}>
              {rechecking || listChecking ? AVAILABILITY_LABEL.checking : '重新检测全部'}
            </Button>
          </Row>
        </SettingsGroup>
      )}
    </section>
  )
}
