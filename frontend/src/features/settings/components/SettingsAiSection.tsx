import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import type * as React from 'react'
import { Popover, PopoverTrigger, PopoverContent } from '@/shared/ui/popover'
import { Icon, Row, Seg, SettingsGroup } from '@/features/settings/components/SettingsParts'
import { setHarnessSelection } from '@/features/harness/hooks/useHarnessSelection'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { Checkbox } from '@/shared/ui/checkbox'
import type { Harness } from '@/features/harness/model/harnesses'
import type { Settings } from '@/features/settings/model/settings-model'
import { DIRECTOR_STYLE_PRESETS } from '@/features/settings/model/settingsOptions'
import { AVAILABILITY_LABEL, matchHarness, type HarnessProbe, type modelsOf, type HarnessAvailability } from '@/features/harness/hooks/useHarnesses'
import type { StatusKey } from '@/shared/lib/status'
import { toast } from '@/shared/lib/toast'
import { useState } from 'react'

const STATE_KEY: Record<HarnessAvailability, StatusKey> = {
  available: 'done', checking: 'running', misconfigured: 'failed', unknown: 'waiting', not_connected: 'idle',
}

const RECOVERY: Record<HarnessAvailability, string> = {
  available: '',
  checking: '',
  not_connected: '在本机安装并登录该引擎后，点「重新检测」。',
  misconfigured: '检查该引擎的账号与模型配置后，点「重新检测」。',
  unknown: '确认本地服务已启动后，点「重新检测」。',
}

const EFFORT_LABELS: Record<string, string> = {
  none: '关闭',
  off: '关闭',
  minimal: '极简',
  low: '轻度',
  medium: '标准',
  standard: '标准',
  high: '深度',
  xhigh: '极深',
  max: '最大',
}

const sentence = (s: string) => (/[。.！!？?]$/.test(s) ? s : `${s}。`)

export interface SettingsAiSectionProps {
  connectedHarnesses: Harness[]
  modelsFor: (harnessId: string) => ReturnType<typeof modelsOf>
  onChange: (next: Settings) => void
  pendingHarnesses: Harness[]
  pickHarness: (id: string) => void
  pickOpen: string | null
  probe: HarnessProbe & { refresh: (force?: boolean) => Promise<void> }
  setPickOpen: React.Dispatch<React.SetStateAction<string | null>>
  setShowInstall: React.Dispatch<React.SetStateAction<boolean>>
  settings: Settings
  showInstall: boolean
  stateOf: (id: string) => { state: HarnessAvailability; note: string | null }
}

/** AI 与模型分区：本机已接入执行引擎、默认模型、默认思考强度、全局导演风格预设与实时重测。 */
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

  const recheck = () => {
    if (rechecking) return
    setRechecking(true)
    void probe.refresh(true)
      .catch(() => toast('重新检测失败，请稍后再试'))
      .finally(() => setRechecking(false))
  }

  const listChecking = probe.listState === 'loading'
  const listBroken = probe.listState === 'failed' || probe.listState === 'not_implemented'
  const noneReady = connectedHarnesses.length === 0
  const checkedAt = probe.cachedAt ? new Date(probe.cachedAt) : null
  const checkedLabel = checkedAt && !Number.isNaN(checkedAt.getTime())
    ? `上次检测 ${checkedAt.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`
    : undefined

  const probeNotice = (listBroken || probe.stale) && (
    <NoticeBanner
      tone="warn"
      className="set-probe-error"
      title={probe.stale ? '正在显示上次检测结果' : probe.timedOut ? '引擎检测超时' : '暂时无法检测本机引擎'}
      meta={checkedLabel}
      body={probe.stale ? '本次检测没有完成，已保留之前的引擎与模型。' : RECOVERY.unknown}
      action={{ label: rechecking ? AVAILABILITY_LABEL.checking : '重新检测', disabled: rechecking, onClick: recheck }}
    />
  )

  const activeModels = modelsFor(settings.harness).models
  const activeModelObj = activeModels.find((m) => m.id === settings.model)
  const efforts = activeModelObj?.reasoningEfforts?.filter(Boolean) ?? []
  const effectiveEffort = efforts.includes(settings.reasoningEffort) ? settings.reasoningEffort : ''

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
                const on = h.id === settings.harness
                const desc = matchHarness(probe.harnesses, h.id)
                const { models: list, state: modelState } = modelsFor(h.id)
                const modelWait = modelState === 'loading'
                const modelFailed = modelState === 'failed' && !probe.stale
                const curModel = on ? list.find((m) => m.id === settings.model) : undefined
                const stale = on && !curModel && !!settings.model && list.length > 0
                const pickLabel = curModel?.label ?? (stale ? settings.model : list.length ? '选择模型' : modelWait ? '正在读取模型…' : modelFailed ? '模型目录不可用' : '暂无可选模型')
                const caps = desc?.capabilities
                const capTags = caps
                  ? [
                      caps.streaming === 'token' ? '流式' : null,
                      caps.reasoning ? '思考' : null,
                      caps.tools ? '工具' : null,
                      caps.resume ? '续接' : null,
                    ].filter((v): v is string => Boolean(v))
                  : []

                return (
                  <div key={h.id} className="set-hcard" data-on={on || undefined} title={stateOf(h.id).note ?? undefined}>
                    <span className="set-hcard-side" style={{ '--h-color': h.color } as React.CSSProperties}>
                      <i style={{ maskImage: `url(${h.icon})`, WebkitMaskImage: `url(${h.icon})` }} />
                    </span>
                    <div className="set-hcard-main">
                      <div className="set-hcard-top">
                        <div className="set-agent-who">
                          <b>{h.name}</b>
                          <small>
                            <em data-ready />
                            {probe.stale ? '上次可用' : AVAILABILITY_LABEL.available}
                            {desc?.version ? ` · ${desc.version}` : ''}
                          </small>
                        </div>
                        <Popover
                          modal
                          open={pickOpen === h.id}
                          onOpenChange={(o) => setPickOpen(o ? h.id : null)}
                        >
                          <PopoverTrigger asChild>
                            <Button
                              variant="ghost"
                              type="button"
                              className="set-agent-pick"
                              disabled={!list.length}
                              title={pickLabel}
                              data-stale={stale || undefined}
                              aria-label={`${h.name} 的模型：${pickLabel}${stale ? '（不在当前模型列表中）' : ''}`}
                              aria-describedby={stale ? `set-stale-${h.id}` : undefined}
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
                              const option = el.querySelector<HTMLElement>('[aria-selected="true"]') ?? el.querySelector<HTMLElement>('[role="option"]')
                              if (option) { event.preventDefault(); option.focus() }
                            }}
                          >
                            <div className="set-pick-head">模型 <span className="num">{list.length}</span></div>
                            {stale && <p className="set-pick-note">已保存的 {settings.model} 不在列表中，请重新选择</p>}
                            <div className="set-pick-list" role="listbox" aria-label={`${h.name} 的模型`}>
                              {list.map((m) => {
                                const cur = on && settings.model === m.id
                                return (
                                  <Button
                                    key={m.id}
                                    type="button"
                                    variant="ghost"
                                    role="option"
                                    aria-selected={cur}
                                    tabIndex={cur || (!curModel && m === list[0]) ? 0 : -1}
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
                                      setHarnessSelection({ harness: h.id, model: m.id, reasoningEffort: nextEffort || undefined })
                                      onChange({ ...settings, harness: h.id, model: m.id, reasoningEffort: nextEffort })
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
                            </div>
                          </PopoverContent>
                        </Popover>
                        {on
                          ? <span className="set-default-engine" data-current><UiIcon icon={SemIcons.check} size="xs" />默认</span>
                          : <Button variant="ghost" type="button" className="set-default-engine" disabled={!list.length} aria-label={`将 ${h.name} 设为默认引擎`} onClick={() => pickHarness(h.id)}>设为默认</Button>}
                      </div>
                      {capTags.length > 0 && (
                        <div className="set-hcard-caps" aria-label="引擎能力">
                          {capTags.map((tag) => <span key={tag} className="set-hcard-cap">{tag}</span>)}
                        </div>
                      )}
                      {modelFailed && (
                        <p role="status" className="set-hcard-stale">
                          {list.length ? '目录更新失败，显示上次结果。' : '请检查本地服务。'}
                          <Button variant="outline" size="xs" disabled={rechecking} onClick={recheck}>重试</Button>
                        </p>
                      )}
                      {stale && <p id={`set-stale-${h.id}`} className="set-hcard-stale">已保存的模型 {settings.model} 不在当前引擎的模型列表中，请重新选择。</p>}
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
                    {noneReady ? '本机还没有可用的引擎，暂不能发送任务。' : '以下引擎暂不可用，不能发送任务。'}
                  </p>
                  <div className="set-hcards set-pending-hcards">
                    {pendingHarnesses.map((h) => {
                      const st = stateOf(h.id)
                      const reason = probe.access === 'demo' ? '当前仅供演示，无法发送真实任务。' : sentence(st.note?.trim() || '本机未接入这个引擎') + RECOVERY[st.state]
                      return (
                        <div key={h.id} className="set-hcard" data-pending>
                          <span className="set-hcard-side" style={{ '--h-color': h.color } as React.CSSProperties}>
                            <i style={{ maskImage: `url(${h.icon})`, WebkitMaskImage: `url(${h.icon})` }} />
                          </span>
                          <div className="set-agent-who">
                            <b>{h.name}</b>
                            <small title={reason}>{reason}</small>
                          </div>
                          <span className="set-agent-tag" data-s={STATE_KEY[st.state]}>{AVAILABILITY_LABEL[st.state]}</span>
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

      {efforts.length > 0 && (
        <SettingsGroup title="默认思考强度">
          <Row label="思考深度" hint="新会话默认使用的推理强度，会话内仍可按需临时切换">
            <Seg
              ariaLabel="默认思考强度"
              value={effectiveEffort}
              options={[
                { value: '', label: '默认' },
                ...efforts.map((id) => ({ value: id, label: EFFORT_LABELS[id.toLowerCase()] ?? id })),
              ]}
              onChange={(v) => {
                setHarnessSelection({ reasoningEffort: v || undefined })
                onChange({ ...settings, reasoningEffort: v })
              }}
            />
          </Row>
        </SettingsGroup>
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
            <Button variant="outline" size="sm" disabled={rechecking || listChecking} onClick={recheck}>
              {rechecking || listChecking ? AVAILABILITY_LABEL.checking : '重新检测'}
            </Button>
          </Row>
        </SettingsGroup>
      )}
    </section>
  )
}
