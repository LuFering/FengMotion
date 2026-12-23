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
import { Checkbox } from '@/shared/ui/checkbox'
import { Row, Seg, SettingsGroup } from '@/features/settings/components/SettingsParts'
import { FOLLOW_UP_OPTIONS, SEND_KEY_OPTIONS, TIMEOUT_OPTIONS } from '@/features/settings/model/settingsOptions'
import type { FollowUpBehavior, SendKeyMode, Settings } from '@/features/settings/model/settings-model'

export interface SettingsGeneralSectionProps {
  settings: Settings
  set: <K extends keyof Settings>(key: K, value: Settings[K]) => void
  onServiceEndpointChanged: () => void
}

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

/** 通用分区：对话输入行为、通知、本地服务连接与本机能力就绪体检。 */
export function SettingsGeneralSection({ settings, set, onServiceEndpointChanged }: SettingsGeneralSectionProps) {
  const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)
  const desktopManaged = isDesktopShell()
  const [editingBase, setEditingBase] = useState(false)
  const [baseDraft, setBaseDraft] = useState(() => studioHttpApi().config.baseUrl)
  const [currentBase, setCurrentBase] = useState(() => studioHttpApi().config.baseUrl)
  const [timeoutMs, setTimeoutMs] = useState(() => nearestTimeoutOption(studioHttpApi().config.timeoutMs))
  const [baseNotice, setBaseNotice] = useState<{ text: string; failed?: boolean } | null>(null)
  const [notifyHint, setNotifyHint] = useState('')
  const [probeTick, setProbeTick] = useState(0)
  const [service, setService] = useState<ServiceSnapshot>({ state: 'checking' })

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

  const sendOptions = SEND_KEY_OPTIONS.map((opt) => ({
    value: opt.value,
    label: opt.value === 'mod-enter' && isMac ? '⌘+Enter' : opt.label,
  }))

  const toggleNotify = async (checked: boolean) => {
    if (!checked) {
      set('notifyOnComplete', false)
      setNotifyHint('')
      return
    }
    if (typeof Notification === 'undefined') {
      set('notifyOnComplete', true)
      setNotifyHint('当前环境不支持系统弹窗，将使用应用内提醒')
      return
    }
    if (Notification.permission === 'denied') {
      set('notifyOnComplete', false)
      setNotifyHint('系统通知权限已被拒绝，请在浏览器或系统设置中放行')
      return
    }
    if (Notification.permission === 'default') {
      try {
        const perm = await Notification.requestPermission()
        if (perm !== 'granted') {
          set('notifyOnComplete', false)
          setNotifyHint('未授予系统通知权限')
          return
        }
      } catch {
        set('notifyOnComplete', false)
        setNotifyHint('无法申请系统通知权限')
        return
      }
    }
    set('notifyOnComplete', true)
    setNotifyHint('')
  }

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
    writeStoredConfig({ timeoutMs: parsed })
    resetStudioHttpApi()
  }

  return (
    <section className="set-sec">
      <SettingsGroup title="对话与输入">
        <Row
          label="发送快捷键"
          hint={settings.sendKey === 'enter'
            ? '按 Enter 直接发送，Shift+Enter 换行'
            : `按 ${isMac ? '⌘' : 'Ctrl'}+Enter 发送，Enter 换行`}
        >
          <Seg
            ariaLabel="发送快捷键"
            value={settings.sendKey}
            options={sendOptions}
            onChange={(v) => set('sendKey', v as SendKeyMode)}
          />
        </Row>
        <Row
          label="生成中发送消息"
          hint={settings.followUpBehavior === 'steer'
            ? '优先向运行中的 Agent 实时插话，未送达时自动排入队列'
            : '先加入追问队列，当前回合结束后自动续发'}
        >
          <Seg
            ariaLabel="生成中发送消息"
            value={settings.followUpBehavior}
            options={FOLLOW_UP_OPTIONS}
            onChange={(v) => set('followUpBehavior', v as FollowUpBehavior)}
          />
        </Row>
        <Row
          label="创作与渲染完成提醒"
          hint={notifyHint || '成片渲染或长回合创作结束后弹出桌面提醒'}
        >
          <Checkbox
            checked={settings.notifyOnComplete}
            onCheckedChange={(v) => { void toggleNotify(v === true) }}
            aria-label="创作与渲染完成提醒"
          />
        </Row>
      </SettingsGroup>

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
          {!desktopManaged && (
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

        {editingBase && !desktopManaged && (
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
    </section>
  )
}
