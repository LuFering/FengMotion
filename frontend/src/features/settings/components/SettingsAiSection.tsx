import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import type * as React from 'react'
import { Popover, PopoverTrigger, PopoverContent } from '@/shared/ui/popover'
import { Icon, Row, SettingsGroup } from '@/features/settings/components/SettingsParts'
import { setHarnessSelection } from '@/features/harness/hooks/useHarnessSelection'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import type { ModelPrefs, Harness } from '@/features/harness/model/harnesses'
import type { Settings } from '@/features/settings/model/settings-model'
import type { HarnessProbe, modelsOf, HarnessAvailability } from '@/features/harness/hooks/useHarnesses'
import { AVAILABILITY_LABEL } from '@/features/harness/hooks/useHarnesses'
import type { StatusKey } from '@/shared/lib/status'
import { toast } from '@/shared/lib/toast'
import { useState } from 'react'

/* 引擎可用性 → 状态点语义（颜色由 .fm-dot[data-s] 决定，旁边一律带文字） */
const STATE_KEY: Record<HarnessAvailability, StatusKey> = {
  available: 'done', checking: 'running', misconfigured: 'failed', unknown: 'waiting', not_connected: 'idle',
}
/* 不可用时的恢复出口：写清下一步去哪做什么，不只报一个状态词 */
const RECOVERY: Record<HarnessAvailability, string> = {
  available: '',
  checking: '',
  not_connected: '在本机安装并登录该引擎后，点「重新检测」。',
  misconfigured: '检查该引擎的账号与模型配置后，点「重新检测」。',
  unknown: '确认本地服务已启动后，点「重新检测」。',
}
/* 原因句与恢复出口拼接时补句号：后端 note 多数不带标点 */
const sentence = (s: string) => (/[。.！!？?]$/.test(s) ? s : `${s}。`)

export interface SettingsAiSectionProps {
  connectedHarnesses: Harness[]
  curPrefs: ModelPrefs
  modelsFor: (harnessId: string) => ReturnType<typeof modelsOf>
  onChange: (next: Settings) => void
  pendingHarnesses: Harness[]
  pickHarness: (id: string) => void
  pickOpen: string | null
  probe: HarnessProbe & { refresh: (force?: boolean) => Promise<void> }
  set: <K extends keyof Settings>(key: K, value: Settings[K]) => void
  setPickOpen: React.Dispatch<React.SetStateAction<string | null>>
  setPref: (patch: Partial<ModelPrefs>) => void
  setShowInstall: React.Dispatch<React.SetStateAction<boolean>>
  settings: Settings
  showInstall: boolean
  stateOf: (id: string) => { state: HarnessAvailability; note: string | null }
}

/** 设置页的 AI 引擎分区：已接入引擎的模型选择与默认引擎、待接入引擎说明、引擎检测与服务端点、默认思考强度和上下文上限。 */
export function SettingsAiSection({ connectedHarnesses, modelsFor, onChange, pendingHarnesses, pickHarness, pickOpen, probe, setPickOpen, setShowInstall, settings, showInstall, stateOf }: SettingsAiSectionProps) {
  const [rechecking, setRechecking] = useState(false)
  /* 结论来自当前快照。上一轮成功提示不能盖住本次失败。 */
  const recheck = () => {
    if (rechecking) return
    setRechecking(true)
    void probe.refresh(true)
      .catch(() => toast('重新检测失败，请稍后再试'))
      .finally(() => setRechecking(false))
  }
  /* 清单还在探测：不对任何引擎下「未接入」的结论 */
  const listChecking = probe.listState === 'loading'
  /* 清单读不到：每个引擎都是「状态未知」，合并成一条带重试的说明，不逐卡重复 */
  const listBroken = probe.listState === 'failed' || probe.listState === 'not_implemented'
  /* 一个可用引擎都没有时，不可用清单直接摊开：原因不该藏在折叠里 */
  const noneReady = connectedHarnesses.length === 0
  const checkedAt = probe.cachedAt ? new Date(probe.cachedAt) : null
  const checkedLabel = checkedAt && !Number.isNaN(checkedAt.getTime())
    ? `上次检测 ${checkedAt.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`
    : undefined
  const probeNotice = (listBroken || probe.stale) && (
    <NoticeBanner tone="warn" className="set-probe-error" title={probe.stale ? '正在显示上次检测结果' : probe.timedOut ? '引擎检测超时' : '暂时无法检测本机引擎'}
      meta={checkedLabel} body={probe.stale ? '本次检测没有完成，已保留之前的引擎与模型。' : RECOVERY.unknown}
      action={{ label: rechecking ? AVAILABILITY_LABEL.checking : '重新检测', disabled: rechecking, onClick: recheck }} />
  )
  if (listBroken && noneReady) return <section className="set-sec">{probeNotice}</section>
  return (
    <section className="set-sec">
      {probeNotice}
      <SettingsGroup title="引擎">
      {listChecking && (
        <p className="set-probe" role="status">
          <span className="fm-dot" data-s="running" />{AVAILABILITY_LABEL.checking}<em>正在读取本机引擎与模型</em>
        </p>
      )}
      {/* 已接入引擎三列等宽排列，只渲染实际接入项。 */}
      {/* 没有可用引擎时不渲染空网格：空格子会在小标题下多画一条分隔线 */}
      {!noneReady && <div className="set-hcards">
        {connectedHarnesses.map((h) => {
          const on = h.id === settings.harness
          /* 模型按钮如实显示：已保存模型不在引擎实际清单里时标出来，不静默改写设置（settings-ui 契约 §2） */
          const { models: list, state: modelState } = modelsFor(h.id)
          const modelWait = modelState === 'loading'
          const modelFailed = modelState === 'failed' && !probe.stale
          const curModel = on ? list.find((m) => m.id === settings.model) : undefined
          const stale = on && !curModel && !!settings.model && list.length > 0
          /* 不在清单时按钮只显示模型名，原因单独一行写全（不挤进按钮被截断） */
          const pickLabel = curModel?.label ?? (stale ? settings.model : list.length ? '选择模型' : modelWait ? '正在读取模型…' : modelFailed ? '模型目录不可用' : '暂无可选模型')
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
                      <em data-ready />{probe.stale ? '上次可用' : AVAILABILITY_LABEL.available}
                    </small>
                  </div>
                  <Popover modal open={pickOpen === h.id}
                           onOpenChange={(o) => setPickOpen(o ? h.id : null)}>
                    <PopoverTrigger asChild>
                      <Button variant="ghost" type="button" className="set-agent-pick" disabled={!list.length} title={pickLabel}
                              data-stale={stale || undefined}
                              aria-label={`${h.name} 的模型：${pickLabel}${stale ? '（不在当前模型列表中）' : ''}`}
                              aria-describedby={stale ? `set-stale-${h.id}` : undefined}>
                        <span className="set-agent-pick-ic" style={{ '--h-color': h.color } as React.CSSProperties}>
                          <i style={{ maskImage: `url(${h.icon})`, WebkitMaskImage: `url(${h.icon})` }} />
                        </span>
                        <span className="v">{pickLabel}</span>
                        <Icon name="chevron-down" className="ui-icon set-agent-pick-chev" />
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent className="set-pick" align="start" sideOffset={6} collisionPadding={12}
                                    aria-label={h.name + ' 的模型'}
                                    onOpenAutoFocus={(event) => {
                                      const el = event.target as HTMLElement
                                      const option = el.querySelector<HTMLElement>('[aria-selected="true"]') ?? el.querySelector<HTMLElement>('[role="option"]')
                                      if (option) { event.preventDefault(); option.focus() }
                                    }}>
                      <div className="set-pick-head">模型 <span className="num">{list.length}</span></div>
                      {/* 已保存模型不在清单：菜单打开会盖住卡片下的原因行，菜单里也要说一句 */}
                      {stale && <p className="set-pick-note">已保存的 {settings.model} 不在列表中，请重新选择</p>}
                      <div className="set-pick-list" role="listbox" aria-label={`${h.name} 的模型`}>
                        {list.map((m) => {
                          const cur = on && settings.model === m.id
                          return (
                            <Button key={m.id} type="button" variant="ghost" role="option" aria-selected={cur}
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
                                    className="set-pick-item" data-on={cur || undefined}
                                    onClick={() => {
                                      setHarnessSelection({ harness: h.id, model: m.id, reasoningEffort: undefined })
                                      onChange({ ...settings, harness: h.id, model: m.id })
                                      setPickOpen(null)
                                    }}>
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
                  {/* 「默认」是状态（实心浅底 + 勾），「设为默认」是动作（文字按钮，悬停才出边框），两者不能长得一样 */}
                  {on ? <span className="set-default-engine" data-current><UiIcon icon={SemIcons.check} size="xs" />默认</span> : <Button variant="ghost" type="button" className="set-default-engine" disabled={!list.length} aria-label={`将 ${h.name} 设为默认引擎`} onClick={() => pickHarness(h.id)}>设为默认</Button>}
                </div>
                {modelFailed && <p role="status" className="set-hcard-stale">
                  {list.length ? '目录更新失败，显示上次结果。' : '请检查本地服务。'}
                  <Button variant="outline" size="xs" disabled={rechecking} onClick={recheck}>重试</Button>
                </p>}
                {stale && <p id={`set-stale-${h.id}`} className="set-hcard-stale">已保存的模型 {settings.model} 不在当前引擎的模型列表中，请重新选择。</p>}
              </div>
            </div>
          )
        })}
      </div>}

      {/* 待安装：未接入的引擎收在这里，展开看它需要什么。
          不是可有可无的装饰 —— 用户要知道「为什么它不在上面」。
          没有待接入引擎时整行不渲染：一个计数为 0 的折叠入口展开后什么也没有。 */}
      {/* 探测中 / 清单读不到时不列「不可用」引擎：那时还下不了结论，上面已有整体状态 */}
      {!listChecking && !listBroken && pendingHarnesses.length > 0 && <div className="set-agent-more">
        {/* 一个可用引擎都没有：清单直接摊开，不让原因藏在折叠里 */}
        {!noneReady && (
          <button type="button" className="set-agent-more-head"
                  aria-expanded={showInstall}
                  onClick={() => setShowInstall((v) => !v)}>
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
      </div>}
      </SettingsGroup>

      {!probe.stale && <SettingsGroup title="连接">
        <Row label="本机引擎与模型" hint={checkedLabel}>
          <Button variant="outline" size="sm" disabled={rechecking || listChecking} onClick={recheck}>
            {rechecking || listChecking ? AVAILABILITY_LABEL.checking : '重新检测'}
          </Button>
        </Row>
      </SettingsGroup>}
    </section>
  )
}
