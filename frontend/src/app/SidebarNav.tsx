import { useState, type ReactNode } from 'react'
import { NAV, LIBRARY_VIEWS, DEFAULT_EXPANDED, navOwnerOf, type NavNode, type ViewId } from '@/shared/navigation/views'
import { NavChevron, NavGlyph } from '@/shared/icons/NavGlyph'
import { toast } from '@/shared/lib/toast'
import { Button } from '@/shared/ui/button'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/shared/ui/tooltip'
import type { Settings } from '@/features/settings/model/settings-model'

/**
 * 侧栏导航 —— 参照 MailX（紧凑 32px 导航行 + 计数微标）与 T3 Code（克制无盒套盒激活态）。
 * 收缩态（56px 图标轨）仅展示光学居中的 32×32 图标钮并附右侧 Tooltip。
 */

export function SidebarNav({
  current, onNavigate, onOpenLibrary, libraryOpen = false, projectCount = 0,
}: {
  current: ViewId
  onNavigate: (id: ViewId) => void
  /** 打开「资源库」浮层（三个库的入口） */
  onOpenLibrary: () => void
  /** 「资源库」浮层当前是否展开（读屏用） */
  libraryOpen?: boolean
  /** 项目总数：在「我的创作」行尾展示轻量计数微标（MailX SidebarMenuBadge 风格） */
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
              <NavGlyph name={node.icon} active={inLibrary} />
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

        /* 占位项：还没开发。渲染成极轻次级项，点开提示不跳转，不抢主导航焦点。 */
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

        const showCount = node.id === 'conversation' && projectCount > 0
        return (
          <a
            key={node.id}
            href={`#${node.id}`}
            className="nav-leaf"
            aria-current={owner === node.id ? 'page' : undefined}
            aria-label={showCount ? `${node.label}（${projectCount} 个项目）` : node.label}
            title={node.label}
            onClick={(e) => { e.preventDefault(); onNavigate(node.id as ViewId) }}
          >
            <NavGlyph name={node.icon} active={owner === node.id} />
            <span className="hm-nav-text">{node.label}</span>
            {showCount && <span className="hm-nav-badge" aria-hidden="true">{projectCount}</span>}
          </a>
        )
      })}
    </nav>
  )
}

const THEME_OPTIONS: readonly {
  id: Settings['theme']
  short: string
  label: string
  icon: typeof SemIcons.sun
}[] = [
  { id: 'light', short: '浅', label: '浅色主题', icon: SemIcons.sun },
  { id: 'dark', short: '深', label: '深色主题', icon: SemIcons.moon },
  { id: 'tactile', short: '纸', label: '纸感主题', icon: SemIcons.fileText },
]

function nextThemeOf(current: Settings['theme']): Settings['theme'] {
  if (current === 'light') return 'dark'
  if (current === 'dark') return 'tactile'
  return 'light'
}

/**
 * 侧栏底部 Studio Dock（参照 MuseDesk Sidebar.tsx 底栏分段胶囊 + MailX 极简工具底栏）：
 * - 可选「返回创作」快捷条
 * - 待发送素材条（保留原拖放接近涟漪与角标）
 * - 三主题一键切换胶囊（浅 / 深 / 纸）+ 设置按钮
 */
export function SidebarFooter({
  onOpenSettings, pendingSlot, returnToCreation, theme = 'light', onChangeTheme,
}: {
  onOpenSettings: () => void
  pendingSlot?: ReactNode
  returnToCreation?: { label: string; onReturn: () => void }
  theme?: Settings['theme']
  onChangeTheme?: (next: Settings['theme']) => void
}) {
  const activeMeta = THEME_OPTIONS.find((item) => item.id === theme) ?? THEME_OPTIONS[0]

  return (
    <div className="hm-sidebar-bottom">
      {returnToCreation && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" className="nav-parent nav-return" onClick={returnToCreation.onReturn}
              aria-label={`返回创作：${returnToCreation.label}`}>
              <UiIcon icon={SemIcons.back} size="sm" /><span className="hm-nav-text">返回创作</span>
            </Button>
          </TooltipTrigger>
          <TooltipContent side="right" sideOffset={12}>返回 {returnToCreation.label}</TooltipContent>
        </Tooltip>
      )}

      {pendingSlot && (
        <div className="hm-rail-foot-row hm-rail-pending-row">
          {pendingSlot}
        </div>
      )}

      <div className="hm-rail-dock-row">
        {onChangeTheme && (
          <>
            <div className="hm-theme-seg" role="group" aria-label="切换界面主题">
              {THEME_OPTIONS.map((item) => {
                const active = theme === item.id
                return (
                  <button
                    key={item.id}
                    type="button"
                    className="hm-theme-seg-btn"
                    data-active={active || undefined}
                    aria-pressed={active}
                    aria-label={item.label}
                    title={item.label}
                    onClick={() => onChangeTheme(item.id)}
                  >
                    <UiIcon icon={item.icon} size="xs" />
                    <span>{item.short}</span>
                  </button>
                )
              })}
            </div>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  type="button"
                  className="hm-rail-theme-cycle"
                  aria-label={`当前${activeMeta.label}，点击切换主题`}
                  title={`切换主题（当前：${activeMeta.label}）`}
                  onClick={() => onChangeTheme(nextThemeOf(theme))}
                >
                  <UiIcon icon={activeMeta.icon} size="md" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="right" sideOffset={10}>
                切换主题（当前：{activeMeta.label}）
              </TooltipContent>
            </Tooltip>
          </>
        )}

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              type="button"
              className="hm-rail-gear"
              aria-label="应用设置"
              title="应用设置"
              onClick={onOpenSettings}
            >
              <NavGlyph name="settings" active={false} />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="right" sideOffset={10}>应用设置</TooltipContent>
        </Tooltip>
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
  const children = node.children ?? []
  const hasActiveChild = children.some((c) => c.id === current)

  return (
    <div className="nav-group" data-open={open ? 'true' : 'false'}>
      <Button variant="ghost"
        type="button"
        className="nav-parent"
        aria-expanded={open}
        aria-label={node.label}
        data-active={hasActiveChild ? 'true' : undefined}
        title={node.label}
        onClick={onToggle}
      >
        <NavGlyph name={node.icon} active={hasActiveChild} />
        <span className="hm-nav-text">{node.label}</span>
        <NavChevron />
      </Button>

      <div className="nav-children" hidden={!open}>
        {children.map((leaf) => (
          <a
            key={leaf.id}
            href={`#${leaf.id}`}
            aria-current={current === leaf.id ? 'page' : undefined}
            onClick={(e) => { e.preventDefault(); onNavigate(leaf.id) }}
          >
            {leaf.label}
          </a>
        ))}
      </div>
    </div>
  )
}
