import { errorMessage } from '@/shared/lib/errorMessage'
import { useIsMobile } from '@/shared/hooks/use-mobile'
import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import { setHarnessSelection } from '@/features/harness/hooks/useHarnessSelection'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import '@/features/settings/styles/settings-refined.css'
import '@/features/settings/styles/settings-page-chrome.css'
import { HARNESSES, DEFAULT_PREFS, prefsKey, loadPrefs, savePrefs, type ModelPrefs } from '@/features/harness/model/harnesses'
import { resetLibrary } from '@/features/assets/services/assetService'
import { type Settings, type ThemeId, type WallpaperId, FEEDBACK } from '@/features/settings/model/settings-model'
import { useHarnesses, availabilityOf, modelsOf } from '@/features/harness/hooks/useHarnesses'
import { Button } from '@/shared/ui/button'
import { EmptyState } from '@/shared/components/fm/EmptyState'
import pkg from '../../../package.json'
import { Row, Seg, SettingsGroup } from '@/features/settings/components/SettingsParts'
import { SettingsDataSection } from '@/features/settings/components/SettingsDataSection'
import { SettingsAiSection } from '@/features/settings/components/SettingsAiSection'
import { SettingsAppearanceSection } from '@/features/settings/components/SettingsAppearanceSection'

const APP_VERSION = pkg.version

/**
 * 设置 —— 大窗弹窗（shadcn Dialog / Radix：Esc、遮罩点击、右上 X 都能关）。
 *
 * 信息架构按《FengMotion设置功能规划》§1 的八分类重排：
 *   通用 / 外观 / AI 与模型 / 创作与预览 / 插件 / 实验室 / 数据与存储 / 关于与反馈。
 *
 * 铁律（规划 §11）：**没有消费方的不放控件**。
 * 判断标准只有一条 —— 改完之后应用是否真的发生用户能理解的变化。
 *   · 通用       启动视图（App 启动读取）+ 快捷键表（照真实键位写）
 *   · 外观       三主题即时切换、壁纸（含自定义图与遮罩）、显示范围、减弱动效
 *   · AI 与模型   默认引擎 / 模型 / 端点 / 思考强度 / 上下文上限
 *   · 创作与预览  偏好已保存但还没有消费方，标「暂未生效」，保留既有偏好数据
 *   · 插件       规划中：目前没有插件机制 —— 如实说明，不放空列表和假开关
 *   · 实验室     规划中：分析开关未被消费，暂不提供无效操作
 *   · 数据与存储  真实素材统计、设置备份、清除偏好、清空本地素材（写明影响）
 *   · 关于与反馈  版本、数据存放、写邮件 / 复制邮箱 / GitHub Issues
 */

export type { Settings, ThemeId } from '@/features/settings/model/settings-model'

type SectionId =
  | 'general' | 'appearance' | 'ai' | 'creation'
  | 'plugins' | 'lab' | 'data' | 'about'

type SectionGroup = '本机偏好' | 'AI 与创作' | '维护' | '规划中'

const SECTION_GROUPS: SectionGroup[] = ['本机偏好', 'AI 与创作', '维护', '规划中']

/* pending：分区状态词，导航里标为「暂未生效」或「规划中」（settings-ui 契约 §2）。
   口径：功能还没做 =「规划中」；偏好已保存但没有地方用到 =「暂未生效」。 */
/* keywords：分区里真实存在的设置项名称。用户搜的是「主题」「备份」，不是分类名 */
const SECTIONS: Array<{ id: SectionId; group: SectionGroup; label: string; icon: string; pending?: '暂未生效' | '规划中'; keywords: string }> = [
  { id: 'general', group: '本机偏好', label: '通用', icon: 'compass', keywords: '启动 启动页 首页 快捷键 按键' },
  { id: 'appearance', group: '本机偏好', label: '外观', icon: 'sun', keywords: '主题 深色 浅色 纸感 壁纸 背景 遮罩 动效 减弱动效 动画' },
  { id: 'ai', group: 'AI 与创作', label: 'AI 与模型', icon: 'boxes', keywords: '引擎 模型 deepseek claude codex 默认引擎 重新检测 端点 思考强度 上下文' },
  { id: 'creation', group: 'AI 与创作', label: '创作与预览', icon: 'clapperboard', pending: '暂未生效', keywords: '画幅 帧率 分辨率 循环 时间显示 渲染提醒' },
  { id: 'data', group: '维护', label: '数据与存储', icon: 'cylinder', keywords: '存储 占用 素材 备份 导出 导入 清除 清空 索引 恢复默认 重置' },
  { id: 'about', group: '维护', label: '关于与反馈', icon: 'circle-help', keywords: '版本 反馈 邮箱 邮件 github issue 仓库' },
  { id: 'plugins', group: '规划中', label: '插件', icon: 'ungroup', pending: '规划中', keywords: '插件 扩展' },
  { id: 'lab', group: '规划中', label: '实验室', icon: 'sparkles', pending: '规划中', keywords: '实验 分析' },
]

/**
 * 快捷键表 —— 必须与真实操作一致（规划 §3），不是一张说明表。
 * 每一条都能在对应界面里按键复现：
 *   · 全局：Ctrl+K 打开快速搜索（AppShell / QuickSearch）、Esc 关闭覆层
 *   · 参考片库：空格播放/暂停、←/→ 切片段（RefLibrary 的 keydown）
 *   · 我的素材：←/→/↑/↓ 在卡片间移动焦点（Assets 的 keydown）
 * 自定义快捷键暂不可改，这里如实标注。
 */
const SHORTCUTS: Array<{ area: string; name: string; keys: string[] }> = [
  { area: '全局', name: '打开快速搜索', keys: ['Ctrl', 'K'] },
  { area: '全局', name: '展开或收起侧栏', keys: ['Ctrl', 'B'] },
  { area: '全局', name: '关闭覆层 / 弹窗 / 选择模式', keys: ['Esc'] },
  { area: '工作台 · 时间线聚焦时', name: '逐帧查看', keys: ['←', '→'] },
  { area: '工作台 · 时间线聚焦时', name: '设置选区起点 / 终点', keys: ['I', 'O'] },
  { area: '工作台 · 时间线聚焦时', name: '上一个 / 下一个切点', keys: ['[', ']'] },
  { area: '参考片库', name: '播放 / 暂停当前片段', keys: ['Space'] },
  { area: '参考片库', name: '上一个 / 下一个片段', keys: ['←', '→'] },
  { area: '我的素材', name: '在卡片间移动焦点', keys: ['←', '↑', '→', '↓'] },
  { area: '我的素材', name: '打开当前卡片的详情', keys: ['Enter'] },
]

const shortcutAreas = [...new Set(SHORTCUTS.map(({ area }) => area))].map((area) => ({
  area, entries: SHORTCUTS.filter((item) => item.area === area),
}))

export function SettingsScreen({
  open, onClose, settings, onChange, onThemeChange, persistenceError = false, onRetrySave,
}: {
  open: boolean
  onClose: () => void
  settings: Settings
  onChange: (next: Settings) => void
  /** 主题走 App 的 changeTheme：带全局过渡类，避免切换闪屏 */
  onThemeChange: (theme: ThemeId) => void
  persistenceError?: boolean
  onRetrySave?: () => void
}) {
  const compact = useIsMobile()
  const [section, setSection] = useState<SectionId>('general')
  const [query, setQuery] = useState('')
  /** 对话默认偏好：与对话选择器同一份 localStorage 数据，打开弹窗时刷新 */
  const [prefs, setPrefs] = useState<Record<string, ModelPrefs>>(() => loadPrefs())
  /** 数据分区的操作回执（导入成功/失败、清理结果），只活在本弹窗内 */
  const [notice, setNotice] = useState('')
  /** 清空素材的二次确认：影响说明展开后才允许执行 */
  const [confirmWipe, setConfirmWipe] = useState(false)
  /** 「待接入的引擎」展开态：默认收起，点开才显示未接入引擎的说明 */
  const [showInstall, setShowInstall] = useState(false)
  /** 哪个引擎的模型下拉开着（同一时间只开一个，magpie 的 picker 也是独占的） */
  const [pickOpen, setPickOpen] = useState<string | null>(null)
  const wallInputRef = useRef<HTMLInputElement>(null)

  /* 弹窗打开时重置本地状态。setState 放进微任务：
     直接在 effect 里同步 setState 会触发级联渲染（react 规则 set-state-in-effect）。 */
  useEffect(() => {
    if (!open) return
    let cancelled = false
    void Promise.resolve().then(() => {
      if (cancelled) return
      setPrefs(loadPrefs())
      /* 重开时保留上次停留的分类，但清掉搜索词：带着旧过滤打开会让人以为分类丢了 */
      setQuery('')
      setNotice('')
      setConfirmWipe(false)
    })
    return () => {
      cancelled = true
    }
  }, [open])

  /**
   * 自定义壁纸：读成 data URL 存进设置。
   * 为什么存 data URL 而不是文件名：设置要能在刷新/重启后恢复，
   * 而浏览器不给页面留文件句柄；图片本身也不大（先压到 1920 以内）。
   */
  const onPickWallpaper = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (!file.type.startsWith('image/')) { setNotice('请选择图片文件'); return }
    try {
      const dataUrl = await downscaleImage(file, 1920)
      onChange({ ...settings, wallpaper: 'custom', wallpaperCustom: dataUrl })
      setNotice('自定义壁纸已应用，并会随设置一起保存')
    } catch (err) {
      setNotice(`读图失败：${errorMessage(err, '未知错误')}`)
    }
  }

  /**
   * 清空**浏览器里的旧素材索引**（IndexedDB）。
   *
   * 注意范围：素材库已迁到服务端，这个操作**不会删除服务端素材**。
   * 界面上必须把这件事说清楚 —— 否则用户点完看到「已清空」，
   * 回到素材页发现文件都还在，会以为清空失效或者删错了地方。
   */
  const onWipeLibrary = async () => {
    setNotice('正在清空浏览器中的旧素材索引…')
    try {
      await resetLibrary()
      setConfirmWipe(false)
      setNotice('已清空浏览器中的旧素材索引；素材库里的文件不受影响')
    } catch (err) {
      setNotice(`清空失败：${errorMessage(err, '未知错误')}`)
    }
  }

  const set = <K extends keyof Settings>(key: K, value: Settings[K]) =>
    onChange({ ...settings, [key]: value })

  const harness = HARNESSES.find((h) => h.id === settings.harness) ?? HARNESSES[0]
  /**
   * 引擎可用性按**真实探测**判定（`/api/capabilities` 的 agent 项 + `/api/harnesses`），
   * 不用本地 `h.ready`（那是演示数据，会把「未接入」说成「已接入」）。
   */
  const probe = useHarnesses()
  const stateOf = (id: string) => availabilityOf(probe, id)
  const connectedHarnesses = HARNESSES.filter((h) => stateOf(h.id).state === 'available')
  const pendingHarnesses = HARNESSES.filter((h) => stateOf(h.id).state !== 'available')
  /**
   * 模型列表以**后端目录**为准（`/api/harnesses/{id}/models`）。
   *
   * 不用本地 `h.models`：本地那份是产品侧写的模型名（deepseek-chat 等），
   * 而 DSH 路由里实际只有 deepseek-v4.1-flash（后端实测）。选一个不存在的模型必然失败。
   */
  const modelsFor = (harnessId: string) => modelsOf(probe, harnessId)

  const pickHarness = (id: string) => {
    const h = HARNESSES.find((x) => x.id === id)
    if (!h) return
    const models = modelsFor(id).models
    const chosen = models.find((m) => m.id === settings.model) ?? models.find((m) => m.default) ?? models[0]
    if (!chosen) return
    setHarnessSelection({ harness: id, model: chosen.id, reasoningEffort: undefined })
    onChange({ ...settings, harness: id, model: chosen.id })
  }

  const prefKey = prefsKey(harness.id, settings.model)
  const curPrefs = prefs[prefKey] ?? DEFAULT_PREFS
  const setPref = (patch: Partial<ModelPrefs>) => {
    const all = { ...prefs, [prefKey]: { ...(prefs[prefKey] ?? DEFAULT_PREFS), ...patch } }
    setPrefs(all)
    savePrefs(all)
  }

  /** 壁纸预览：内置的走 data-wall 配方，自定义的给 inline 图 */
  const wallPreview = (id: WallpaperId) =>
    id === 'custom' && settings.wallpaperCustom
      ? { dataWall: 'custom' as const, style: { backgroundImage: `url(${settings.wallpaperCustom})` } }
      : { dataWall: id, style: undefined }

  /** 写邮件：mailto 预填收件人/主题/版本号；不附带任何对话或密钥（规划 §10） */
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

  /* 全屏弹窗的焦点管理：
     · 打开前记下 document.activeElement，关闭时归还（否则焦点掉回 body，读屏从页面顶部重新开始）
     · 打开期间把 #root 设为 inert（旧内核回落 aria-hidden），背景不再可点、可聚焦、可被读屏读到
     · Tab / Shift+Tab 困在容器内（role="dialog" aria-modal="true" 只是声明，真正拦住要靠这里）
     · Esc 关闭：输入法组合中（isComposing / keyCode 229）不关；Radix 弹层（下拉 / 选择器）开着时交给它先关 */
  const dialogRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const root = document.getElementById('root')
    const origin = document.activeElement instanceof HTMLElement ? document.activeElement : null
    /* inert 是运行时属性：Chromium 109+ / Firefox 112+ 支持，旧内核写上去静默无效，所以再加 aria-hidden 兜底 */
    if (root) {
      root.inert = true
      root.setAttribute('aria-hidden', 'true')
    }
    const raf = window.requestAnimationFrame(() => {
      dialogRef.current?.querySelector<HTMLElement>('.set-nav-item[data-on]')?.focus()
    })
    const focusableIn = (root: HTMLElement) =>
      Array.from(
        root.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => el.offsetParent !== null || el === document.activeElement)
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Tab') {
        if (document.querySelector('[data-radix-popper-content-wrapper] .set-pick')) return
        const container = dialogRef.current
        if (!container) return
        const items = focusableIn(container)
        if (items.length === 0) { e.preventDefault(); return }
        const first = items[0], last = items[items.length - 1]
        const active = document.activeElement as HTMLElement | null
        /* 焦点不在容器里（刚打开 / 被弹层还回来）：按方向送回首 / 尾元素 */
        if (!active || !container.contains(active)) { e.preventDefault(); (e.shiftKey ? last : first).focus(); return }
        if (e.shiftKey && active === first) { e.preventDefault(); last.focus() }
        else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus() }
        return
      }
      if (e.key !== 'Escape' || e.defaultPrevented) return
      /* 中文 / 日文等输入法组合中的 Esc 是取消候选，不是关弹窗 */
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
      /* 焦点归还给打开前的元素；它已被卸载就退回 body，不要抛错 */
      if (origin?.isConnected) origin.focus()
    }
  }, [open, onClose])

  const [fade, setFade] = useState({ top: false, bottom: false })
  const navScrollRef = useRef<HTMLElement>(null)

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
    for (const child of el.children) observer.observe(child)
    return () => observer.disconnect()
  }, [open, query, section, compact])

  if (!open) return null

  const q = query.trim().toLocaleLowerCase()
  const filteredSections = SECTIONS.filter((s) => !q || `${s.label} ${s.keywords}`.toLocaleLowerCase().includes(q))
  // 窄窗没有底部版本卡，搜索时也让「关于」和其他结果在一起。
  const showBrand = !compact && !q
  const navSections = filteredSections.filter((s) => !showBrand || s.id !== 'about')
  const visibleSection = filteredSections.some((item) => item.id === section) ? section : filteredSections[0]?.id
  const activeSection = SECTIONS.find((s) => s.id === visibleSection)
  const selectSection = (id: SectionId) => {
    setSection(id)
    setNotice('')
    setConfirmWipe(false)
    setPickOpen(null)
  }
  const navIcons = { general: SemIcons.sliders, appearance: SemIcons.palette, ai: SemIcons.cpu, creation: SemIcons.creations, plugins: SemIcons.puzzle, lab: SemIcons.sparkles, data: SemIcons.database, about: SemIcons.help }
  const navFadeStyle: CSSProperties | undefined = (!fade.top && !fade.bottom)
    ? undefined
    : (() => {
      const stops = `${fade.top ? 'transparent, black 18px' : 'black, black'}, ${fade.bottom ? 'black calc(100% - 18px), transparent' : 'black, black'}`
      const mask = `linear-gradient(to ${compact ? 'right' : 'bottom'}, ${stops})`
      return { maskImage: mask, WebkitMaskImage: mask }
    })()

  return createPortal(
    <div
      className="set-backdrop"
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
        if (pickOpen) return
        if (!event.ctrlKey && !event.metaKey) return
        // 设置是独占弹窗，不让外层搜索或侧栏响应快捷键。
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
      <div ref={dialogRef} className="set-dlg set-mailx set-refined" role="dialog" aria-modal="true" aria-label="设置">
        <div className="set-mailx-grid">
          <aside className="set-sidebar" onKeyDown={(event) => {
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
                    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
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
              ref={navScrollRef}
              className="set-nav"
              aria-label="设置分区"
              onScroll={updateNavFade}
              style={navFadeStyle}
            >
              <div className="set-nav-inner">
                {(() => {
                  const item = (s: (typeof SECTIONS)[number]) => {
                    const NavIcon = navIcons[s.id]
                    const active = visibleSection === s.id
                    return (
                      <Button
                        variant="ghost"
                        key={s.id}
                        type="button"
                        className="set-nav-item"
                        data-on={active || undefined}
                        data-pending={s.pending || undefined}
                        aria-current={active ? 'true' : undefined}
                        aria-label={s.pending ? `${s.label}（${s.pending}）` : undefined}
                        onClick={() => selectSection(s.id)}
                      >
                        <UiIcon icon={NavIcon} size="md" strokeWidth={active ? 1.7 : 1.5} active={active} />
                        <span className="set-nav-txt">
                          <b>{s.label}</b>
                        </span>
                      </Button>
                    )
                  }
                  return SECTION_GROUPS.flatMap((group) => {
                    const list = navSections.filter((s) => s.group === group)
                    return list.length > 0
                      ? [
                        <div key={`group-${group}`} className="set-nav-group">
                          <p className="set-nav-label" aria-hidden="true">{group}</p>
                          <div className="set-nav-group-items">{list.map(item)}</div>
                        </div>,
                      ]
                      : []
                  })
                })()}
              </div>
            </nav>

            {showBrand && <footer className="set-sidebar-foot">
              <button
                type="button"
                className="set-about-trigger set-nav-item"
                data-on={visibleSection === 'about' || undefined}
                aria-current={visibleSection === 'about' ? 'true' : undefined}
                aria-label="关于与反馈"
                onClick={() => selectSection('about')}
              >
                <span className="set-about-trigger-copy">
                  <b>FengMotion</b>
                  <small className="num">v{APP_VERSION}</small>
                </span>
                <UiIcon icon={SemIcons.chevronRight} size="sm" strokeWidth={1.6} className="set-about-trigger-arrow" />
              </button>
            </footer>}
          </aside>

          <main className="set-main">
            <header className="set-main-head">
              <div className="set-main-head-copy">
                <h2 className="set-main-title">{activeSection?.label ?? '搜索结果'}</h2>
                {activeSection?.pending && <span className="set-sec-badge">{activeSection.pending}</span>}
              </div>
              <div className="set-main-head-tools">
                <span className="set-local-label">仅当前设备</span>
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
                    body="试试「主题」「模型」或「备份」。"
                    action={{ label: '清除搜索', onClick: () => { setQuery(''); document.querySelector<HTMLInputElement>('.set-nav-search input')?.focus() } }}
                  />
                )}

                {/* ── 通用 ─────────────────────────────────────── */}
                {visibleSection === 'general' && (
                  <section className="set-sec">
                    <SettingsGroup title="启动">
                      <Row label="启动时打开" hint="下次打开 FengMotion 时生效">
                        <Seg
                          ariaLabel="启动时打开"
                          value={settings.startView}
                          options={[{ value: 'home', label: '首页' }, { value: 'conversation', label: '我的创作' }]}
                          onChange={(v) => set('startView', v as Settings['startView'])}
                        />
                      </Row>
                    </SettingsGroup>

                    <SettingsGroup title="快捷键" badge="暂不可自定义">
                      <div className="set-keys">
                        {shortcutAreas.map(({ area, entries }) => (
                          <section key={area} className="set-key-group" aria-label={area}>
                            <h3 className="set-key-area">{area}</h3>
                            <div>
                              {entries.map(({ name, keys }) => (
                                <div className="set-key" key={name}>
                                  <span className="set-key-name">{name}</span>
                                  <span className="set-key-keys">{keys.map((key) => (
                                    <kbd key={key}>{key === 'Ctrl' && /Mac/.test(navigator.platform) ? '⌘' : key}</kbd>
                                  ))}</span>
                                </div>
                              ))}
                            </div>
                          </section>
                        ))}
                      </div>
                    </SettingsGroup>
                  </section>
                )}

                {/* ── 外观 ─────────────────────────────────────── */}
                {visibleSection === 'appearance' && (
                  <SettingsAppearanceSection
                    onChange={onChange}
                    onPickWallpaper={onPickWallpaper}
                    onThemeChange={onThemeChange}
                    set={set}
                    settings={settings}
                    wallInputRef={wallInputRef}
                    wallPreview={wallPreview}
                  />
                )}

                {/* ── AI 与模型 ─────────────────────────────────── */}
                {visibleSection === 'ai' && (
                  <SettingsAiSection
                    connectedHarnesses={connectedHarnesses}
                    curPrefs={curPrefs}
                    modelsFor={modelsFor}
                    onChange={onChange}
                    pendingHarnesses={pendingHarnesses}
                    pickHarness={pickHarness}
                    pickOpen={pickOpen}
                    probe={probe}
                    set={set}
                    setPickOpen={setPickOpen}
                    setPref={setPref}
                    setShowInstall={setShowInstall}
                    settings={settings}
                    showInstall={showInstall}
                    stateOf={stateOf}
                  />
                )}

                {/* 默认值还没有消费方，保留已有数据，界面不把它当作已生效能力。 */}
                {visibleSection === 'creation' && (
                  <section className="set-sec">
                    <div className="set-unavailable">
                      <UiIcon icon={SemIcons.film} size="lg" strokeWidth={1.5} />
                      <div className="set-unavailable-copy">
                        <h3>创作默认值暂未生效</h3>
                        <p>视频规格仍在场景编辑器中设置，以下仅保留你此前记录的偏好。</p>
                      </div>
                    </div>
                    <SettingsGroup title="已保留的偏好">
                      <Row label="画幅 / 帧率 / 分辨率"><span className="num">{settings.aspectRatio} · {settings.fps} fps · {settings.resolution}</span></Row>
                      <Row label="循环播放"><span>{settings.previewLoop ? '开启' : '关闭'}</span></Row>
                      <Row label="时间显示"><span>{{ timecode: '时间码', seconds: '秒数', frames: '帧数' }[settings.timeDisplay]}</span></Row>
                      <Row label="渲染完成提醒"><span>{settings.notifyOnRender ? '开启' : '关闭'}</span></Row>
                    </SettingsGroup>
                  </section>
                )}

                {visibleSection === 'plugins' && (
                  <section className="set-sec">
                    <div className="set-unavailable">
                      <UiIcon icon={SemIcons.puzzle} size="lg" strokeWidth={1.5} />
                      <div className="set-unavailable-copy">
                        <h3>插件功能规划中</h3>
                        <p>当前版本暂未开放插件机制，这里不提供空列表或无效开关。</p>
                      </div>
                    </div>
                  </section>
                )}

                {visibleSection === 'lab' && (
                  <section className="set-sec">
                    <div className="set-unavailable">
                      <UiIcon icon={SemIcons.sparkles} size="lg" strokeWidth={1.5} />
                      <div className="set-unavailable-copy">
                        <h3>实验室功能规划中</h3>
                        <p>实验开关只在对应功能真正可用时出现，不提供无效开关。</p>
                      </div>
                    </div>
                  </section>
                )}

                {/* ── 数据与存储 ────────────────────────────────── */}
                {visibleSection === 'data' && (
                  <SettingsDataSection
                    confirmWipe={confirmWipe}
                    notice={notice}
                    onChange={onChange}
                    onThemeChange={onThemeChange}
                    onWipeLibrary={onWipeLibrary}
                    setConfirmWipe={setConfirmWipe}
                    setNotice={setNotice}
                    setPrefs={setPrefs}
                    settings={settings}
                  />
                )}

                {/* ── 关于与反馈（MailX AboutPane 同款 Hero + 整行链接列表）── */}
                {visibleSection === 'about' && (
                  <section className="set-sec">
                    <div className="set-about-hero">
                      <img src="/assets/brand/fengmotion-mark.png" alt="FengMotion" className="set-about-logo" />
                      <div className="set-about-hero-copy">
                        <h3>FengMotion Desktop</h3>
                        <p>版本 <span className="num">v{APP_VERSION}</span> · 本地运行的 AI 视频创作工作台</p>
                      </div>
                    </div>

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
        </div>
      </div>
    </div>,
    document.body,
  )
}

/** 把图片压到长边 ≤ max：自定义壁纸要塞进 localStorage，原图动辄几 MB */
function downscaleImage(file: File, max: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('文件读不出来'))
    reader.onload = () => {
      const img = new Image()
      img.onerror = () => reject(new Error('不是可识别的图片'))
      img.onload = () => {
        const scale = Math.min(1, max / Math.max(img.width, img.height))
        const w = Math.max(1, Math.round(img.width * scale))
        const h = Math.max(1, Math.round(img.height * scale))
        const canvas = document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        const ctx = canvas.getContext('2d')
        if (!ctx) { reject(new Error('画布不可用')); return }
        ctx.drawImage(img, 0, 0, w, h)
        resolve(canvas.toDataURL('image/jpeg', 0.86))
      }
      img.src = String(reader.result)
    }
    reader.readAsDataURL(file)
  })
}
