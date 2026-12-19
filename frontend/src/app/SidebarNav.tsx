import { useState, type ReactNode } from 'react'
import { NAV, LIBRARY_VIEWS, DEFAULT_EXPANDED, navOwnerOf, type NavNode, type ViewId } from '@/shared/navigation/views'
import { NavChevron, NavGlyph } from '@/shared/icons/NavGlyph'
import { toast } from '@/shared/lib/toast'
import { Button } from '@/shared/ui/button'
import { ArrowLeft, Moon01, Sun, File02 } from '@untitledui/icons'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/shared/ui/tooltip'

/**
 * 侧栏导航 —— 树形，一级项可点击展开/收缩。
 *
 * 与 paba 的差异：paba 是扁平的（一级项 + 一个静态标签）。
 * 这里一级项自带 chevron，点击切换子项显隐。
 *
 * 收起态（68px 图标轨）不显示 chevron 与子项 —— 与 paba 一致。
 */

export function SidebarNav({
  current, onNavigate, onOpenLibrary, libraryOpen = false, projectCount,
}: {
  current: ViewId
  onNavigate: (id: ViewId) => void
  /** 打开「资源库」浮层（三个库的入口） */
  onOpenLibrary: () => void
  /** 「资源库」浮层当前是否展开（读屏用） */
  libraryOpen?: boolean
  /** 「我的创作」项目总数，MailX 风格数字徽标；0 或未传不渲染 */
  projectCount?: number
}) {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(DEFAULT_EXPANDED))
  /* 工作台 / 发布与验收归「我的创作」，三个库归「资源库」 */
  const owner = navOwnerOf(current)

  const toggle = (label: string) =>
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(label)) next.delete(label)
      else next.add(label)
      return next
    })

  return (
    <nav className="hm-nav" id="hm-sidebar-nav" aria-label="主导航">
      {NAV.map((node) => {
        if (node.children) {
          return (
            <NavGroup
              key={node.label}
              node={node}
              current={current}
              open={expanded.has(node.label)}
              onToggle={() => toggle(node.label)}
              onNavigate={onNavigate}
            />
          )
        }

        /* 库入口：不是跳转，点开抽屉选具体哪个库。
           三个库当前所在的页面就在这一项上高亮。 */
        if (node.library) {
          const inLibrary = owner === '__library'
          return (
            <Button variant="ghost"
              key={node.label}
              type="button"
              className="nav-leaf nav-library"
              aria-current={inLibrary ? 'page' : undefined}
              aria-haspopup="dialog"
              aria-expanded={libraryOpen}
              aria-label={inLibrary
                ? `资源库：当前在${LIBRARY_VIEWS.find((v) => v.id === current)?.label ?? ''}；${LIBRARY_VIEWS.map((v) => v.label).join('、')}`
                : `资源库：${LIBRARY_VIEWS.map((v) => v.label).join('、')}`}
              title="资源库"
              onClick={onOpenLibrary}
            >
              <NavGlyph name={node.icon} />
              <span className="hm-nav-text">{node.label}</span>
              {/* 展开导航时补充当前库的名字 */}
              {inLibrary && (
                <span className="nav-library-cur">
                  {LIBRARY_VIEWS.find((v) => v.id === current)?.label}
                </span>
              )}
            </Button>
          )
        }

        /* 占位项：还没开发。渲染成按钮，点了给提示，不跳转到空页面。 */
        if (node.placeholder) {
          return (
            <button
              key={node.label}
              type="button"
              className="nav-leaf nav-placeholder"
              data-soon="true"
              aria-label={`${node.label}（规划中）`}
              title={`${node.label}（规划中）`}
              onClick={() => toast(`${node.label}功能规划中，暂未开放`)}
            >
              <NavGlyph name={node.icon} />
              <span className="hm-nav-text">{node.label}</span>
              <span className="nav-soon-tag" aria-hidden="true">规划中</span>
            </button>
          )
        }

        /* 「我的创作」项右侧对齐展示项目总数（MailX 风格数字徽标）；
           其余叶子项不受影响，0 或未传不渲染，避免空壳占位。 */
        const showCount = node.id === 'conversation' && typeof projectCount === 'number' && projectCount > 0

        return (
          <a
            key={node.id}
            href={`#${node.id}`}
            className="nav-leaf"
            aria-current={owner === node.id ? 'page' : undefined}
            title={node.label}
            onClick={(e) => { e.preventDefault(); onNavigate(node.id as ViewId) }}
          >
            <NavGlyph name={node.icon} />
            <span className="hm-nav-text">{node.label}</span>
            {showCount && <span className="hm-nav-count num" aria-hidden="true">{projectCount}</span>}
          </a>
        )
      })}
    </nav>
  )
}

/** 外观主题三态——与 settings-model 的 ThemeId 同形字面量；这里不跨层引入该类型，
 *  避免 app/ 对 features/settings 产生不必要的强绑定。 */
type AppearanceTheme = 'light' | 'dark' | 'tactile'

const THEME_CYCLE: AppearanceTheme[] = ['light', 'dark', 'tactile']
const THEME_META: Record<AppearanceTheme, { label: string; icon: typeof Sun }> = {
  light: { label: '浅', icon: Sun },
  dark: { label: '深', icon: Moon01 },
  tactile: { label: '纸', icon: File02 },
}

/**
 * 侧栏底部 —— MuseDesk Studio Dock。
 *
 * 紧凑高度预算（整体约 108px，保证 768px 视口仍给「最近创作」留足滚动空间）：
 *   1. 条件行：返回创作（原样保留）
 *   2. 主动作按钮：+ 新建创作
 *   3. 一键三段主题切换胶囊：浅 / 深 / 纸
 *   4. 紧凑工具行：待发送 + ? 快捷键速查 + 设置 + 头像
 *
 * 收缩态（56px）：新建创作退化为居中 + 号圆按钮；主题胶囊退化为单图标按钮，
 * 点击在 light → dark → tactile 间循环（见下方 onClick 的 active 分支）。
 */
export function SidebarFooter({
  onOpenSettings, onOpenShortcuts, pendingSlot, returnToCreation, onNewProject, theme, onThemeChange,
}: {
  onOpenSettings: () => void
  /** 打开全局快捷键速查浮层（? 键同义入口）；不传则不渲染该按钮 */
  onOpenShortcuts?: () => void
  pendingSlot?: ReactNode
  returnToCreation?: { label: string; onReturn: () => void }
  /** 新建创作入口；不传则不渲染主动作按钮（与旧版行为兼容） */
  onNewProject?: () => void
  /** 当前主题；与 onThemeChange 成对出现，缺一不渲染切换胶囊 */
  theme?: AppearanceTheme
  onThemeChange?: (theme: AppearanceTheme) => void
}) {
  return (
    <div className="hm-sidebar-bottom">
      {returnToCreation && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" className="nav-parent nav-return" onClick={returnToCreation.onReturn}
              aria-label={`返回创作：${returnToCreation.label}`}>
              <UiIcon icon={ArrowLeft} size="sm" /><span className="hm-nav-text">返回创作</span>
            </Button>
          </TooltipTrigger>
          <TooltipContent side="right" sideOffset={12}>返回 {returnToCreation.label}</TooltipContent>
        </Tooltip>
      )}

      {onNewProject && (
        <Button
          variant="ghost"
          type="button"
          className="hm-rail-new-project wf-press"
          aria-label="新建创作"
          title="新建创作"
          onClick={onNewProject}
        >
          <UiIcon icon={SemIcons.plus} size="sm" />
          <span className="hm-nav-text">新建创作</span>
        </Button>
      )}

      {theme && onThemeChange && (
        <div className="hm-theme-switch" role="radiogroup" aria-label="外观主题">
          {THEME_CYCLE.map((id, idx) => {
            const active = theme === id
            const meta = THEME_META[id]
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={active}
                data-active={active || undefined}
                title={active ? `${meta.label}（点击切换下一个主题）` : meta.label}
                onClick={() => onThemeChange(active ? THEME_CYCLE[(idx + 1) % THEME_CYCLE.length] : id)}
              >
                <UiIcon icon={meta.icon} size="xs" />
                <span className="hm-theme-label">{meta.label}</span>
              </button>
            )
          })}
        </div>
      )}

      <div className="hm-rail-foot-row">
        {pendingSlot}
        {onOpenShortcuts && (
          <Button
            variant="ghost"
            type="button"
            className="hm-rail-help"
            aria-label="快捷键速查"
            title="快捷键速查 (?)"
            onClick={onOpenShortcuts}
          >
            <UiIcon icon={SemIcons.unknown} size="sm" />
          </Button>
        )}
        <Button
          variant="ghost"
          type="button"
          className="hm-rail-gear"
          aria-label="设置"
          title="设置 (Ctrl ,)"
          onClick={onOpenSettings}
        >
          <NavGlyph name="settings" />
        </Button>
        <Button
          variant="ghost"
          type="button"
          className="hm-rail-avatar"
          aria-label="应用设置与版本信息（v0.2.0）"
          title="FengMotion v0.2.0"
          onClick={onOpenSettings}
        >
          L
        </Button>
      </div>
    </div>
  )
}

function NavGroup({
  node, current, open, onToggle, onNavigate,
}: {
  node: NavNode
  current: ViewId
  open: boolean
  onToggle: () => void
  onNavigate: (id: ViewId) => void
}) {
  const hasActive = node.children!.some((c) => c.id === current)

  return (
    <div className="nav-group" data-open={open || undefined}>
      <button
        type="button"
        className="nav-parent"
        aria-expanded={open}
        data-active={hasActive || undefined}
        onClick={onToggle}
      >
        <NavGlyph name={node.icon} />
        <span className="hm-nav-text">{node.label}</span>
        <NavChevron className="nav-chevron ui-icon" />
      </button>

      {open && (
        <div className="nav-children">
          {node.children!.map((child) => (
            <a
              key={child.id}
              href={`#${child.id}`}
              aria-current={current === child.id ? 'page' : undefined}
              onClick={(e) => { e.preventDefault(); onNavigate(child.id) }}
            >
              <NavGlyph name={child.icon} />
              <span className="hm-nav-text">{child.label}</span>
            </a>
          ))}
        </div>
      )}
    </div>
  )
}
