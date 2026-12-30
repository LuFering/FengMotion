import { DesktopSettings, ServicesSection, UpdatePreference } from './components/DesktopSettings'
import { errorMessage } from '@/shared/lib/errorMessage'
import { useIsMobile } from '@/shared/hooks/use-mobile'
import { useSlidingIndicator } from '@/shared/hooks/useSlidingIndicator'
import { isDesktopShell, type UpdateSnapshot } from '@/shared/lib/desktopBridge'
import { updateSummaryText } from './model/updateModel'
import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import { setHarnessSelection } from '@/features/harness/hooks/useHarnessSelection'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import '@/features/settings/styles/settings-refined.css'
import '@/features/settings/styles/settings-page-chrome.css'
import { isSameHarnessId, mergeHarnessesForDisplay, normalizeHarnessId } from '@/features/harness/model/harnesses'
import { resetLibrary } from '@/features/assets/services/assetService'
import { type Settings, type ThemeId, FEEDBACK } from '@/features/settings/model/settings-model'
import { useHarnesses, availabilityOf, modelsOf } from '@/features/harness/hooks/useHarnesses'
import { Button } from '@/shared/ui/button'
import { EmptyState } from '@/shared/components/fm/EmptyState'
import pkg from '../../../package.json'
import { Row, SettingsGroup } from '@/features/settings/components/SettingsParts'
import { SettingsGeneralSection } from '@/features/settings/components/SettingsGeneralSection'
import { SettingsAppearanceSection } from '@/features/settings/components/SettingsAppearanceSection'
import { SettingsDiagnostics } from './components/SettingsDiagnostics'
import { SettingsBotSection } from './components/SettingsBotSection'
import type { BotSettingsTarget } from '@/features/bots/agents/catalog'
import { SettingsAiSection } from '@/features/settings/components/SettingsAiSection'
import { SettingsDataSection } from '@/features/settings/components/SettingsDataSection'

const APP_VERSION = pkg.version

export type { Settings, ThemeId } from '@/features/settings/model/settings-model'

type SectionId = 'general' | 'appearance' | 'ai' | 'bots' | 'services' | 'data' | 'about'

const SECTIONS: Array<{ id: SectionId; label: string; keywords: string }> = [
  { id: 'general', label: '通用', keywords: '关闭 窗口 托盘 启动 首页 我的创作 上次项目 发送 回车 enter ctrl 插话 排队 队列 通知 提醒 提示音 审片' },
  { id: 'appearance', label: '外观', keywords: '主题 深色 浅色 纸感 跟随系统 字号 字体 大小 紧凑 舒适 动效 动画' },
  { id: 'ai', label: 'AI 引擎', keywords: '节奏 首版 方向 样帧 dsh_home codex_home 超时 CLI 路径 模型 deepseek dsh claude codex opencode acp 默认引擎 思考强度 推理 思考过程 工具 重新检测' },
  { id: 'bots', label: 'Bot 与权限', keywords: 'bot 设置 bot设置 机器人 全局 Bot 助手 子 Bot 专员 授权 审批 绿灯 禁用 Harness 指派 职责 模型 轨道编排 默认方案 环境勘景 素材整理 参考拉片 流程检查 工作流 析木 解读偏好 析境' },
  { id: 'services', label: '能力服务与渲染', keywords: '网络 代理 直连 http socks5 硬件 加速 编码 软件 导出 目录 文件 并发 chrome ffmpeg asr 转写 语音 离线 模型 下载 外部 密钥 github dashscope 语义检索' },
  { id: 'data', label: '存储与数据', keywords: '迁移 目录 路径 工程 缓存 清理 磁盘 占用 素材 偏好 导出 导入 恢复默认 重置' },
  { id: 'about', label: '关于与诊断', keywords: '版本 更新 下载 反馈 github issue 仓库 后端 服务 地址 超时 连接 能力 体检 状态 日志 目录 草稿 清理 索引' },
]

export function SettingsScreen({
  open,
  onClose,
  playback,
  settings,
  onChange,
  onThemeChange,
  persistenceError = false,
  onRetrySave,
  botSettings,
  updates = false,
  updateStatus = null,
  updateSnapshot = null,
  onCheckUpdates,
  onOpenUpdateModal,
}: {
  open: boolean
  onClose: () => void
  playback?: ReactNode
  settings: Settings
  onChange: (next: Settings) => void
  /** 主题走 App 的 changeTheme：带全局过渡类，避免切换闪屏 */
  onThemeChange: (theme: ThemeId) => void
  persistenceError?: boolean
  onRetrySave?: () => void
  botSettings?: BotSettingsTarget
  updates?: boolean
  /** 桌面壳主进程推送的更新状态文案（旧壳兼容） */
  updateStatus?: string | null
  /** 桌面壳结构化更新状态 */
  updateSnapshot?: UpdateSnapshot | null
  onCheckUpdates?: () => void
  onOpenUpdateModal?: () => void
}) {
  const compact = useIsMobile()
  const desktop = isDesktopShell()
  const [section, setSection] = useState<SectionId>(botSettings ? 'bots' : updates ? 'about' : 'general')
  const [botTarget, setBotTarget] = useState<BotSettingsTarget>(botSettings ?? { domain: 'global' })
  const [query, setQuery] = useState('')
  const [notice, setNotice] = useState('')
  const [confirmWipe, setConfirmWipe] = useState(false)
  const [showInstall, setShowInstall] = useState(false)
  const [pickOpen, setPickOpen] = useState<string | null>(null)
  const [downloadingUpdate, setDownloadingUpdate] = useState(false)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    void Promise.resolve().then(() => {
      if (cancelled) return
      if (updates) setSection('about')
      else if (botSettings) setSection('bots')
      setBotTarget(botSettings ?? { domain: 'global' })
      setQuery('')
      setNotice('')
      setConfirmWipe(false)
    })
    return () => {
      cancelled = true
    }
  }, [open, updates, botSettings])

  const onWipeLibrary = async () => {
    setNotice('正在清理旧版浏览器素材索引…')
    try {
      await resetLibrary()
      setConfirmWipe(false)
      setNotice('已清理旧版浏览器素材索引；当前素材库文件不受影响')
    } catch (err) {
      setNotice(`清理失败：${errorMessage(err, '未知错误')}`)
    }
  }

  const set = <K extends keyof Settings>(key: K, value: Settings[K]) =>
    onChange({ ...settings, [key]: value })

  const probe = useHarnesses()
  const stateOf = (id: string) => availabilityOf(probe, id)
  const displayHarnesses = mergeHarnessesForDisplay(probe.harnesses).filter(h => normalizeHarnessId(h.id) !== 'agy')
  const connectedHarnesses = displayHarnesses.filter((h) => stateOf(h.id).state === 'available')
  const pendingHarnesses = displayHarnesses.filter((h) => stateOf(h.id).state !== 'available')
  const modelsFor = (harnessId: string) => modelsOf(probe, harnessId)

  const pickHarness = (id: string) => {
    const normalizedId = normalizeHarnessId(id) || id
    const models = modelsFor(normalizedId).models
    const sameEngine = isSameHarnessId(settings.harness, normalizedId)
    const chosen = (sameEngine && settings.model ? models.find((m) => m.id === settings.model) : undefined)
      ?? models.find((m) => m.default)
      ?? models[0]
    const nextModel = chosen?.id ?? ''
    const nextEffort = chosen?.reasoningEfforts?.includes(settings.reasoningEffort) ? settings.reasoningEffort : ''
    setHarnessSelection({ harness: normalizedId, model: nextModel || undefined, reasoningEffort: nextEffort || undefined })
    onChange({ ...settings, harness: normalizedId, model: nextModel, reasoningEffort: nextEffort })
    if (nextModel) void probe.ensureModelOptions(normalizedId, nextModel)
  }

  const mailto = () => {
    const subject = encodeURIComponent(`FengMotion Desktop 反馈 · v${APP_VERSION}`)
    const body = encodeURIComponent(`\n\n——\n版本：v${APP_VERSION}\n（未附带任何对话、项目或密钥信息）`)
    window.location.href = `mailto:${FEEDBACK.email}?subject=${subject}&body=${body}`
  }

  const copyEmail = async () => {
    try {
      await navigator.clipboard.writeText(FEEDBACK.email)
      setNotice(`已复制 ${FEEDBACK.email}`)
    } catch {
      setNotice(`复制失败，邮箱是 ${FEEDBACK.email}`)
    }
  }

  const triggerDownloadUpdate = async () => {
    const bridge = typeof window === 'undefined' ? undefined : window.fengmotion
    if (!bridge?.downloadUpdate || downloadingUpdate) return
    setDownloadingUpdate(true)
    setNotice('已开始下载更新…')
    try {
      await bridge.downloadUpdate()
    } catch (cause) {
      setNotice(`下载更新失败：${errorMessage(cause, '请稍后重试')}`)
    } finally {
      setDownloadingUpdate(false)
    }
  }

  /* 全屏弹窗的焦点管理：inert + aria-hidden + Tab 陷阱 + Esc 保护 + 归还焦点 */
  const dialogRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const root = document.getElementById('root')
    const origin = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if (root) {
      root.inert = true
      root.setAttribute('aria-hidden', 'true')
    }
    const raf = window.requestAnimationFrame(() => {
      dialogRef.current?.querySelector<HTMLElement>('.set-nav-item[data-on]')?.focus()
    })
    const focusableIn = (el: HTMLElement) =>
      Array.from(
        el.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((item) => item.offsetParent !== null || item === document.activeElement)
    const onKeyDown = (e: KeyboardEvent) => {
      // 内层编辑器及其选择菜单拥有自己的焦点循环，Esc 只关闭最上层。
      if (document.querySelector('.bt-presets[data-state="open"], [data-fm-update-dialog]')) return
      if (e.key === 'Tab') {
        if (document.querySelector('[data-radix-popper-content-wrapper] :is(.set-pick, .wc-model-dialog, [role="menu"])')) return
        const container = dialogRef.current
        if (!container) return
        const items = focusableIn(container)
        if (items.length === 0) { e.preventDefault(); return }
        const first = items[0], last = items[items.length - 1]
        const active = document.activeElement as HTMLElement | null
        if (!active || !container.contains(active)) { e.preventDefault(); (e.shiftKey ? last : first).focus(); return }
        if (e.shiftKey && active === first) { e.preventDefault(); last.focus() }
        else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus() }
        return
      }
      if (e.key !== 'Escape' || e.defaultPrevented) return
      if (e.isComposing || e.keyCode === 229) return
      if (document.querySelector('[data-radix-popper-content-wrapper]')) return
      onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.cancelAnimationFrame(raf)
      window.removeEventListener('keydown', onKeyDown)
      if (root) {
        root.inert = false
        root.removeAttribute('aria-hidden')
      }
      if (origin?.isConnected) origin.focus()
    }
  }, [open, onClose])

  const [fade, setFade] = useState({ top: false, bottom: false })
  const navScrollRef = useRef<HTMLElement>(null)
  const q = query.trim().toLocaleLowerCase()
  const showBrand = !compact && !q
  // 宽屏的分区与底部版本卡共用一条轨道。导航独立滚动时，分区滑块随内容滚动，
  // 版本卡仍留在固定区，不需要监听滚动逐帧修正坐标。
  const scrollTrack = compact || ((fade.top || fade.bottom) && !(showBrand && section === 'about'))
  const indicator = useSlidingIndicator({
    containerRef: scrollTrack ? navScrollRef : undefined,
    activeKey: section,
    selector: '.set-nav-item[data-on]',
    deps: [open, q, compact],
  })

  const updateNavFade = () => {
    const el = navScrollRef.current
    if (!el) return
    const horizontal = el.scrollWidth > el.clientWidth + 1
    const top = horizontal ? el.scrollLeft > 1 : el.scrollTop > 1
    const bottom = horizontal ? el.scrollLeft + el.clientWidth < el.scrollWidth - 1
      : el.scrollTop + el.clientHeight < el.scrollHeight - 1
    setFade((prev) => (prev.top === top && prev.bottom === bottom ? prev : { top, bottom }))
  }

  useEffect(() => {
    if (!open) return
    const el = navScrollRef.current
    if (!el) return
    const revealCurrent = () => {
      el.querySelector<HTMLElement>('.set-nav-item[data-on]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      updateNavFade()
    }
    revealCurrent()
    const observer = new ResizeObserver(revealCurrent)
    observer.observe(el)
    const inner = el.querySelector('.set-nav-inner')
    if (inner) observer.observe(inner)
    return () => observer.disconnect()
  }, [open, query, section, compact])

  if (!open) return null

  const filteredSections = SECTIONS.filter(s => s.id !== 'services' || window.fengmotion?.desktopSettings).filter((s) => !q || `${s.label} ${s.keywords}`.toLocaleLowerCase().includes(q))
  const navSections = filteredSections.filter((s) => !showBrand || s.id !== 'about')
  const visibleSection = filteredSections.some((item) => item.id === section) ? section : filteredSections[0]?.id
  const activeSection = SECTIONS.find((s) => s.id === visibleSection)
  const selectSection = (id: SectionId) => {
    setSection(id)
    setBotTarget(id === 'bots' && ['析木', '解读偏好'].includes(q)
      ? { domain: 'studio', memberId: 'architect' }
      : { domain: 'global' })
    setNotice('')
    setConfirmWipe(false)
    setPickOpen(null)
  }
  const selectBotTarget = (next: BotSettingsTarget) => {
    setBotTarget(next)
    requestAnimationFrame(() => {
      const panel = dialogRef.current?.querySelector<HTMLElement>('.set-panel')
      if (!panel) return
      if (next.domain === 'global') {
        panel.querySelector<HTMLElement>(`[data-bot-target="${botTarget.domain}"]`)?.focus()
      } else {
        panel.scrollTop = 0
        panel.querySelector<HTMLElement>('.set-bot-crumb button')?.focus({ preventScroll: true })
      }
    })
  }
  const navIcons = {
    general: SemIcons.sliders,
    appearance: SemIcons.palette,
    ai: SemIcons.cpu,
    bots: SemIcons.bot,
    services: SemIcons.film,
    data: SemIcons.database,
    about: SemIcons.help,
  }
  const navFadeStyle: CSSProperties | undefined = (!fade.top && !fade.bottom)
    ? undefined
    : (() => {
      const stops = `${fade.top ? 'transparent, black 18px' : 'black, black'}, ${fade.bottom ? 'black calc(100% - 18px), transparent' : 'black, black'}`
      const mask = `linear-gradient(to ${compact ? 'right' : 'bottom'}, ${stops})`
      return { maskImage: mask, WebkitMaskImage: mask }
    })()

  const hasUpdateDialog = Boolean(
    updateSnapshot && ['available', 'downloading', 'downloaded', 'installing', 'error'].includes(updateSnapshot.phase),
  )
  const canCheckUpdates = Boolean(onCheckUpdates && typeof window !== 'undefined' && window.fengmotion?.checkForUpdates)
  const checkingUpdates = updateSnapshot?.phase === 'checking'
  const updateSummary = updateSummaryText(updateSnapshot, updateStatus, APP_VERSION)
  const lastCheckedHint = updateSnapshot?.lastCheckedAt
    ? (() => {
        const ts = Date.parse(updateSnapshot.lastCheckedAt)
        if (!Number.isFinite(ts)) return ''
        const d = new Date(ts)
        return ` · 上次检查 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
      })()
    : ''
  const canDownloadUpdate = Boolean(!updateSnapshot && updateStatus && /发现新版本/.test(updateStatus) && typeof window !== 'undefined' && window.fengmotion?.downloadUpdate)
  const navThumb = <span className="fm-slide-thumb" aria-hidden="true" />

  return createPortal(
    <div
      className="set-backdrop"
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return
        if (pickOpen) return
        if (!event.ctrlKey && !event.metaKey) return
        const key = event.key.toLowerCase()
        if (!['k', 'b', 'f'].includes(key)) return
        event.stopPropagation()
        event.preventDefault()
        if (key !== 'b') dialogRef.current?.querySelector<HTMLInputElement>('.set-nav-search input')?.select()
      }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div ref={dialogRef} className="set-dlg set-modal set-refined" role="dialog" aria-modal="true" aria-label="设置">
        <div className="set-modal-grid">
          <aside ref={scrollTrack ? undefined : indicator} className={scrollTrack ? 'set-sidebar' : 'set-sidebar fm-slide'} onKeyDown={(event) => {
            if (!(event.target instanceof Element) || !event.target.closest('.set-nav-item')) return
            const keys = compact ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown']
            if (![...keys, 'Home', 'End'].includes(event.key)) return
            event.preventDefault()
            const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('.set-nav-item'))
            const index = items.findIndex((item) => item.contains(event.target as Node))
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
              : (index + (event.key === keys[1] ? 1 : -1) + items.length) % items.length
            items[next]?.focus()
            items[next]?.click()
          }}>
            {!scrollTrack && navThumb}
            <div className="set-sidebar-head">
              <h1 className="set-dlg-title">设置</h1>
              <div className="set-nav-search">
                <UiIcon icon={SemIcons.search} size="xs" strokeWidth={1.6} />
                <input
                  aria-label="查找设置分类"
                  placeholder="查找设置…"
                  value={query}
                  onChange={(e) => { setQuery(e.target.value); setNotice(''); setConfirmWipe(false) }}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return
                    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                      e.preventDefault()
                      const matches = navScrollRef.current?.querySelectorAll<HTMLButtonElement>('.set-nav-item')
                      matches?.[e.key === 'ArrowDown' ? 0 : matches.length - 1]?.focus()
                    }
                    if (e.key === 'Escape' && query) { e.stopPropagation(); setQuery('') }
                    if (e.key === 'Enter' && visibleSection) { selectSection(visibleSection); setQuery('') }
                  }}
                />
                {query && (
                  <button type="button" className="set-nav-search-clear" aria-label="清除搜索" onClick={() => setQuery('')}>
                    <UiIcon icon={SemIcons.close} size="xs" strokeWidth={1.6} />
                  </button>
                )}
              </div>
            </div>

            <nav
              ref={scrollTrack ? indicator : navScrollRef}
              className={scrollTrack ? 'set-nav fm-slide' : 'set-nav'}
              aria-label="设置分区"
              onScroll={updateNavFade}
              style={navFadeStyle}
            >
              {scrollTrack && navThumb}
              <div className="set-nav-inner">
                <div className="set-nav-group-items">
                  {navSections.map((s) => {
                    const NavIcon = navIcons[s.id]
                    const active = visibleSection === s.id
                    return (
                      <Button
                        variant="ghost"
                        key={s.id}
                        type="button"
                        className="set-nav-item"
                        data-on={active || undefined}
                        aria-current={active ? 'true' : undefined}
                        onClick={() => selectSection(s.id)}
                      >
                        <UiIcon icon={NavIcon} size="md" strokeWidth={active ? 1.7 : 1.5} active={active} />
                        <span className="set-nav-txt">
                          <b>{s.label}</b>
                        </span>
                      </Button>
                    )
                  })}
                </div>
              </div>
            </nav>

            {showBrand && (
              <footer className="set-sidebar-foot">
                <button
                  type="button"
                  className="set-about-trigger set-nav-item"
                  data-on={visibleSection === 'about' || undefined}
                  aria-current={visibleSection === 'about' ? 'true' : undefined}
                  aria-label="关于与诊断"
                  onClick={() => selectSection('about')}
                >
                  <span className="set-about-trigger-copy">
                    <b>关于与诊断</b>
                    <small className="num">
                      FengMotion v{APP_VERSION}
                      {updateStatus ? ' · 有更新动态' : ''}
                    </small>
                  </span>
                  <UiIcon icon={SemIcons.chevronRight} size="sm" strokeWidth={1.6} className="set-about-trigger-arrow" />
                </button>
              </footer>
            )}
          </aside>

          <DesktopSettings>
          <main className="set-main">
            <header className="set-main-head">
              <div className="set-main-head-copy">
                <h2 className="set-main-title">{activeSection?.label ?? '搜索结果'}</h2>
              </div>
              {playback}
              <div className="set-main-head-tools">
                <button type="button" className="set-close-btn" aria-label="关闭设置" onClick={onClose}>
                  <UiIcon icon={SemIcons.close} size="sm" strokeWidth={1.6} />
                </button>
              </div>
            </header>

            {persistenceError && (
              <div className="set-save-error-wrap">
                <NoticeBanner
                  className="set-save-error"
                  tone="error"
                  title="设置尚未保存到本机"
                  body="更改仅在本次使用中生效。"
                  action={onRetrySave && { label: '重试保存', onClick: onRetrySave }}
                />
              </div>
            )}

            <div className="set-panel" key={visibleSection ?? 'empty'} role="region" aria-label={activeSection?.label ?? '搜索结果'}>
              <div className="set-panel-inner">
                {notice && visibleSection !== 'data' && visibleSection !== 'about' && (
                  <NoticeBanner className="set-notice" tone={/失败/.test(notice) ? 'error' : 'info'} title={notice} />
                )}
                {!visibleSection && (
                  <EmptyState
                    icon="search"
                    title="没有匹配的设置"
                    body="试试「主题」「字号」「模型」或「服务」。"
                    action={{ label: '清除搜索', onClick: () => { setQuery(''); document.querySelector<HTMLInputElement>('.set-nav-search input')?.focus() } }}
                  />
                )}

                {visibleSection === 'general' && (
                  <SettingsGeneralSection
                    settings={settings}
                    set={set}
                  />
                )}

                {visibleSection === 'appearance' && (
                  <SettingsAppearanceSection
                    onThemeChange={onThemeChange}
                    onChange={onChange}
                    set={set}
                    settings={settings}
                  />
                )}

                {visibleSection === 'ai' && (
                  <SettingsAiSection
                    connectedHarnesses={connectedHarnesses}
                    modelsFor={modelsFor}
                    onChange={onChange}
                    pendingHarnesses={pendingHarnesses}
                    pickHarness={pickHarness}
                    pickOpen={pickOpen}
                    probe={probe}
                    setPickOpen={setPickOpen}
                    setShowInstall={setShowInstall}
                    settings={settings}
                    showInstall={showInstall}
                    stateOf={stateOf}
                  />
                )}

                {visibleSection === 'bots' && <SettingsBotSection target={botTarget} select={selectBotTarget} />}

                {visibleSection === 'services' && <ServicesSection />}

                {visibleSection === 'data' && (
                  <SettingsDataSection
                    notice={notice}
                    onChange={onChange}
                    setNotice={setNotice}
                    settings={settings}
                  />
                )}

                {visibleSection === 'about' && (
                  <section className="set-sec">
                    <div className="set-about-hero">
                      <img src="/assets/brand/fengmotion-mark.png" alt="FengMotion" className="set-about-logo" />
                      <div className="set-about-hero-copy">
                        <h3>FengMotion Desktop</h3>
                        <p>版本 <span className="num">v{APP_VERSION}</span> · 本地运行的 AI 视频创作工作台</p>
                      </div>
                    </div>

                    {updates && !desktop && !updateStatus && !updateSnapshot && <p>软件更新由桌面版检查 GitHub Releases。浏览器中仅显示当前版本。</p>}
                    {(desktop || updateStatus || updateSnapshot) && (
                      <SettingsGroup title="软件更新">
                        <UpdatePreference />
                        <Row
                          label="版本状态"
                          hint={`${updateSummary}${lastCheckedHint}`}
                        >
                          {hasUpdateDialog && onOpenUpdateModal ? (
                            <>
                              {canCheckUpdates && updateSnapshot?.phase !== 'downloading' && updateSnapshot?.phase !== 'installing' && (
                                <Button size="sm" variant="ghost" disabled={checkingUpdates} onClick={onCheckUpdates}>
                                  重新检查
                                </Button>
                              )}
                              <Button size="sm" onClick={onOpenUpdateModal}>
                                {updateSnapshot?.phase === 'downloading'
                                  ? '查看进度'
                                  : updateSnapshot?.phase === 'downloaded'
                                    ? (updateSnapshot.channel === 'auto' ? '立即重启安装' : '打开安装包')
                                    : updateSnapshot?.phase === 'error'
                                      ? '查看详情'
                                      : '查看更新'}
                              </Button>
                            </>
                          ) : canCheckUpdates ? (
                            <Button size="sm" variant="outline" disabled={checkingUpdates} onClick={onCheckUpdates}>
                              {checkingUpdates ? '检查中…' : '检查更新'}
                            </Button>
                          ) : canDownloadUpdate ? (
                            <Button
                              size="sm"
                              disabled={downloadingUpdate}
                              onClick={() => void triggerDownloadUpdate()}
                            >
                              {downloadingUpdate ? '下载中…' : '下载更新'}
                            </Button>
                          ) : (
                            <span className="num">v{APP_VERSION}</span>
                          )}
                        </Row>
                      </SettingsGroup>
                    )}

                    <details className="set-diagnostics">
                      <summary>本机诊断</summary>
                      <SettingsDiagnostics
                        onServiceEndpointChanged={() => { void probe.refresh(true).catch(() => {}) }}
                        {...{ confirmWipe, setConfirmWipe, onWipeLibrary, setNotice, notice }}
                      />
                    </details>
                    <SettingsGroup title="项目与反馈" className="set-about-links-group">
                      <ul className="set-about-links">
                        <li>
                          <a href={FEEDBACK.repoUrl} target="_blank" rel="noreferrer" className="set-about-link-row">
                            <UiIcon icon={SemIcons.link} size="md" strokeWidth={1.5} className="set-about-link-ic" />
                            <span className="set-about-link-copy">
                              <b>GitHub 仓库</b>
                              <small>{FEEDBACK.repoUrl.replace('https://', '')}</small>
                            </span>
                            <UiIcon icon={SemIcons.external} size="sm" strokeWidth={1.5} className="set-about-link-end" />
                          </a>
                        </li>
                        <li>
                          <a href={FEEDBACK.issuesUrl} target="_blank" rel="noreferrer" className="set-about-link-row">
                            <UiIcon icon={SemIcons.help} size="md" strokeWidth={1.5} className="set-about-link-ic" />
                            <span className="set-about-link-copy">
                              <b>在 GitHub 提 Issue…</b>
                              <small>反馈问题或提出新功能建议</small>
                            </span>
                            <UiIcon icon={SemIcons.external} size="sm" strokeWidth={1.5} className="set-about-link-end" />
                          </a>
                        </li>
                        <li>
                          <a href={FEEDBACK.issuesListUrl} target="_blank" rel="noreferrer" className="set-about-link-row">
                            <UiIcon icon={SemIcons.search} size="md" strokeWidth={1.5} className="set-about-link-ic" />
                            <span className="set-about-link-copy">
                              <b>查看已有 Issues</b>
                              <small>浏览已知问题与讨论进展</small>
                            </span>
                            <UiIcon icon={SemIcons.external} size="sm" strokeWidth={1.5} className="set-about-link-end" />
                          </a>
                        </li>
                        {FEEDBACK.email && (
                          <>
                            <li>
                              <button type="button" className="set-about-link-row" onClick={mailto}>
                                <UiIcon icon={SemIcons.send} size="md" strokeWidth={1.5} className="set-about-link-ic" />
                                <span className="set-about-link-copy">
                                  <b>写邮件反馈…</b>
                                  <small className="num">{FEEDBACK.email}</small>
                                </span>
                                <UiIcon icon={SemIcons.chevronRight} size="sm" strokeWidth={1.5} className="set-about-link-end" />
                              </button>
                            </li>
                            <li>
                              <button type="button" className="set-about-link-row" onClick={() => void copyEmail()}>
                                <UiIcon icon={SemIcons.copy} size="md" strokeWidth={1.5} className="set-about-link-ic" />
                                <span className="set-about-link-copy">
                                  <b>复制反馈邮箱</b>
                                  <small className="num">{FEEDBACK.email}</small>
                                </span>
                                <UiIcon icon={SemIcons.chevronRight} size="sm" strokeWidth={1.5} className="set-about-link-end" />
                              </button>
                            </li>
                          </>
                        )}
                      </ul>
                    </SettingsGroup>
                    {notice && <NoticeBanner className="set-notice" tone={/失败/.test(notice) ? 'error' : 'info'} title={notice} />}
                  </section>
                )}
              </div>
            </div>
          </main>
          </DesktopSettings>
        </div>
      </div>
    </div>,
    document.body,
  )
}
