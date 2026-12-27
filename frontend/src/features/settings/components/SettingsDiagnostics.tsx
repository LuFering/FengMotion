import { useEffect, useState } from 'react'
import {
  CAPABILITY_LABELS,
  DEFAULT_API_BASE_URL,
  clearStoredConfig,
  normalizeBaseUrl,
  resetStudioHttpApi,
  studioHttpApi,
  writeStoredConfig,
  type CapabilityKey,
} from '@/api'
import type { Capabilities, HealthStatus } from '@/api/contracts'
import { errorMessage } from '@/shared/lib/errorMessage'
import { isDesktopShell } from '@/shared/lib/desktopBridge'
import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import { Button } from '@/shared/ui/button'
import { TIMEOUT_OPTIONS } from '../model/settingsOptions'
import { hasLegacyData } from '@/features/assets/services/assetIndexedDb'
import { clearDraftCaches } from '../model/settings-model'
import { Row, Seg, SettingsGroup } from './SettingsParts'

type ServiceSnapshot =
  | { state: 'checking' }
  | { state: 'online'; health: HealthStatus; capabilities: Capabilities | null }
  | { state: 'offline'; error: string }

const PRIMARY_CAPABILITIES: CapabilityKey[] = [
  'agent',
  'remotionEditor',
  'previewVideo',
  'asr',
  'referenceAnalysis',
  'cloudRender',
]

function formatUptime(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return ''
  const sec = Math.floor(ms / 1000)
  if (sec < 60) return `${sec} 秒`
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min} 分钟`
  const hr = Math.floor(min / 60)
  const remMin = min % 60
  return remMin > 0 ? `${hr} 小时 ${remMin} 分` : `${hr} 小时`
}

function nearestTimeoutOption(ms: number): string {
  if (ms >= 50_000) return '60000'
  if (ms >= 25_000) return '30000'
  return '15000'
}

export function SettingsDiagnostics({ onServiceEndpointChanged, notice, setNotice, confirmWipe, setConfirmWipe, onWipeLibrary }: {
  onServiceEndpointChanged: () => void
  notice: string
  setNotice: (message: string) => void
  confirmWipe: boolean
  setConfirmWipe: (value: boolean) => void
  onWipeLibrary: () => Promise<void>
}) {
  const [legacyPresent, setLegacyPresent] = useState(false)
  useEffect(() => {
    let alive = true
    void hasLegacyData().then((exists) => {
      if (alive) setLegacyPresent(exists)
    }).catch(() => {
      if (alive) setLegacyPresent(false)
    })
    return () => { alive = false }
  }, [notice])

  const desktopManaged = isDesktopShell()
  const [editingBase, setEditingBase] = useState(false)
  const [baseDraft, setBaseDraft] = useState(() => studioHttpApi().config.baseUrl)
  const [currentBase, setCurrentBase] = useState(() => studioHttpApi().config.baseUrl)
  const [timeoutMs, setTimeoutMs] = useState(() => nearestTimeoutOption(studioHttpApi().config.timeoutMs))
  const [baseNotice, setBaseNotice] = useState<{ text: string; failed?: boolean } | null>(null)
  const [probeTick, setProbeTick] = useState(0)
  const [service, setService] = useState<ServiceSnapshot>({ state: 'checking' })

  const [paths, setPaths] = useState<{ data: string; log: string } | null>(null)
  useEffect(() => {
    void window.fengmotion?.diagnosticPaths?.().then(setPaths).catch(() => setPaths(null))
  }, [])
  const openPath = async (key: 'data' | 'log') => {
    try {
      const error = await window.fengmotion?.openDiagnostic?.(key)
      if (error) setBaseNotice({ text: error, failed: true })
    } catch { setBaseNotice({ text: '打开失败，请检查路径与文件权限', failed: true }) }
  }
  const copy = async () => {
    const lines = [currentBase.split(/[?#]/)[0].replace(/(https?:\/\/).*@/, '$1'), service.state]
    if (service.state === 'online') {
      lines.push(service.health.version, formatUptime(service.health.uptimeMs ?? 0))
      for (const key of PRIMARY_CAPABILITIES) lines.push(CAPABILITY_LABELS[key] + ' ' + (service.capabilities?.[key]?.status ?? '未知'))
    }
    try {
      await navigator.clipboard.writeText(lines.join('\n'))
      setBaseNotice({ text: '已复制诊断信息' })
    } catch { setBaseNotice({ text: '复制失败，请检查剪贴板权限', failed: true }) }
  }

  const triggerProbe = () => {
    setService({ state: 'checking' })
    setProbeTick((n) => n + 1)
  }

  useEffect(() => {
    let cancelled = false
    const api = studioHttpApi()
    void Promise.all([
      api.system.health(),
      api.system.capabilities().catch(() => null),
    ]).then(([health, capabilities]) => {
      if (!cancelled) setService({ state: 'online', health, capabilities })
    }).catch((cause) => {
      if (!cancelled) {
        setService({ state: 'offline', error: errorMessage(cause, '连不上本地服务，请确认后端已启动。') })
      }
    })
    return () => { cancelled = true }
  }, [probeTick])

  const applyBaseUrl = () => {
    const raw = baseDraft.trim()
    if (!raw) {
      setBaseNotice({ text: '请输入有效的 http(s) 地址', failed: true })
      return
    }
    if (!/^https?:\/\/\S+$/i.test(raw) && !raw.startsWith('/')) {
      setBaseNotice({ text: '地址需以 http://、https:// 或 / 开头', failed: true })
      return
    }
    const normalized = normalizeBaseUrl(raw)
    const saved = writeStoredConfig({ baseUrl: normalized })
    resetStudioHttpApi()
    setCurrentBase(studioHttpApi().config.baseUrl)
    setBaseDraft(studioHttpApi().config.baseUrl)
    setEditingBase(false)
    setBaseNotice(saved ? { text: '已更新服务地址并重新检测' } : { text: '仅在当前会话生效（本机存储不可用）', failed: true })
    triggerProbe()
    onServiceEndpointChanged()
  }

  const restoreDefaultBase = () => {
    clearStoredConfig()
    resetStudioHttpApi()
    const next = studioHttpApi().config.baseUrl
    setCurrentBase(next)
    setBaseDraft(next)
    setTimeoutMs(nearestTimeoutOption(studioHttpApi().config.timeoutMs))
    setEditingBase(false)
    setBaseNotice({ text: '已恢复默认服务地址' })
    triggerProbe()
    onServiceEndpointChanged()
  }

  const changeTimeout = (val: string) => {
    const parsed = Number(val)
    if (!Number.isFinite(parsed) || parsed <= 0) return
    setTimeoutMs(val)
    const saved = writeStoredConfig({ timeoutMs: parsed })
    studioHttpApi().patchConfig({ timeoutMs: parsed })
    if (!saved) setBaseNotice({ text: '超时仅在当前会话生效', failed: true })
  }

  return (
    <section className="set-sec">
      <SettingsGroup title="本地服务">
        <Row
          label="连接状态"
          hint={
            service.state === 'online'
              ? `版本 ${service.health.version}${service.health.uptimeMs ? ` · 已运行 ${formatUptime(service.health.uptimeMs)}` : ''}`
              : service.state === 'offline'
                ? service.error
                : '正在检测本地后端连接…'
          }
        >
          <span className="set-svc-status" role="status">
            <span
              className="fm-dot"
              data-s={service.state === 'online' ? 'done' : service.state === 'checking' ? 'running' : 'failed'}
            />
            <span>{service.state === 'online' ? '已连接' : service.state === 'checking' ? '检测中' : '未连接'}</span>
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={service.state === 'checking'}
            onClick={triggerProbe}
          >
            重新检测
          </Button>
        </Row>

        <Row
          label="服务地址"
          hint={desktopManaged ? '由桌面端随包后端自动分配' : '本地 Java 后端 API 地址'}
        >
          <code className="set-code-val">{currentBase}</code>
          {import.meta.env.DEV && !desktopManaged && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setBaseDraft(currentBase)
                setBaseNotice(null)
                setEditingBase((v) => !v)
              }}
            >
              {editingBase ? '取消' : '更改…'}
            </Button>
          )}
        </Row>

        {editingBase && import.meta.env.DEV && !desktopManaged && (
          <div className="set-base-editor">
            <input
              type="url"
              className="set-endpoint"
              aria-label="自定义本地服务地址"
              value={baseDraft}
              placeholder={DEFAULT_API_BASE_URL}
              onChange={(e) => setBaseDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  applyBaseUrl()
                }
              }}
            />
            <div className="set-base-editor-acts">
              <Button size="sm" onClick={applyBaseUrl}>保存并检测</Button>
              {currentBase !== DEFAULT_API_BASE_URL && (
                <Button variant="ghost" size="sm" onClick={restoreDefaultBase}>恢复默认</Button>
              )}
            </div>
          </div>
        )}

        <Row label="接口请求超时" hint="网络较慢或处理大型工程列表时可适当放宽">
          <Seg
            ariaLabel="接口请求超时"
            value={timeoutMs}
            options={TIMEOUT_OPTIONS}
            onChange={changeTimeout}
          />
        </Row>

        {paths && <>
          <Row label="数据目录" hint={paths.data}><Button variant="outline" size="sm" onClick={() => void openPath('data')}>打开目录</Button></Row>
          <Row label="后端日志" hint={paths.log}><Button variant="outline" size="sm" onClick={() => void openPath('log')}>打开日志</Button></Row>
        </>}
        <Row label="诊断信息" hint="仅含服务地址、版本、运行时长与能力状态">
          <Button variant="outline" size="sm" onClick={() => void copy()}>复制诊断信息</Button>
        </Row>
        {baseNotice && (
          <NoticeBanner
            className="set-notice"
            tone={baseNotice.failed ? 'error' : 'info'}
            title={baseNotice.text}
            dismiss={{ label: '关闭提示', onClick: () => setBaseNotice(null) }}
          />
        )}
      </SettingsGroup>

      {service.state === 'online' && service.capabilities && (
        <SettingsGroup title="本机能力状态">
          <div className="set-cap-list">
            {PRIMARY_CAPABILITIES.map((key) => {
              const cap = service.capabilities?.[key]
              const status = cap?.status ?? 'unavailable'
              const statusText = status === 'available' ? '可用' : status === 'demo' ? '仅演示' : '未就绪'
              const dotState = status === 'available' ? 'done' : status === 'demo' ? 'waiting' : 'idle'
              return (
                <div className="set-cap-row" key={key}>
                  <div className="set-cap-info">
                    <b>{CAPABILITY_LABELS[key]}</b>
                    {cap?.note && <small>{cap.note}</small>}
                  </div>
                  <span className="set-cap-badge" data-s={dotState}>
                    <span className="fm-dot" data-s={dotState} />
                    <span>{statusText}</span>
                  </span>
                </div>
              )
            })}
          </div>
        </SettingsGroup>
      )}
      <SettingsGroup title="故障排查">
        <Row label="清理未发送的对话草稿" hint="清除浏览器中残留的临时草稿缓存，不影响已发送的历史消息">
          <Button
            variant="outline"
            size="sm"
            onClick={async () => {
              try {
                const count = await clearDraftCaches()
                setNotice(count > 0 ? `已清理 ${count} 条未发送草稿缓存` : '当前没有残留的草稿缓存')
              } catch {
                setNotice('草稿或批注截图未能完全清理，请稍后重试。')
              }
            }}
          >
            清理
          </Button>
        </Row>
        {legacyPresent && (
          <>
            <Row
              label="清理旧版浏览器素材索引"
              hint="检测到旧版本遗留的浏览器 IndexedDB 数据；清理不会影响当前素材库文件。"
            >
              {!confirmWipe
                ? <Button variant="outline" size="sm" onClick={() => { setConfirmWipe(true) }}>清理…</Button>
                : <Button variant="outline" size="sm" onClick={() => setConfirmWipe(false)}>取消</Button>}
            </Row>
            {confirmWipe && (
              <div className="set-hint set-confirm" role="alertdialog" aria-label="确认清理旧素材索引">
                <p>这一步仅删除浏览器里的旧版素材缓存，<b>不影响当前素材库与项目文件</b>，但未迁移的旧数据删除后不可恢复。</p>
                <Button variant="destructive" size="sm" onClick={onWipeLibrary}>
                  确认清理旧索引
                </Button>
              </div>
            )}
          </>
        )}

      </SettingsGroup>
    </section>
  )
}
