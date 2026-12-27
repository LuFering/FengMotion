import { useViewIntent } from '@/shared/navigation/viewIntent'
import { useState, type ReactNode } from 'react'
import { NAV, LIBRARY_VIEWS, DEFAULT_EXPANDED, navOwnerOf, type NavNode, type ViewId } from '@/shared/navigation/views'
import { NavChevron, NavGlyph } from '@/shared/icons/NavGlyph'
import { toast } from '@/shared/lib/toast'
import { Button } from '@/shared/ui/button'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { HintTooltip } from '@/shared/ui/tooltip'
import type { Settings } from '@/features/settings/model/settings-model'

/**
 * 侧栏导航：
 * - 紧凑 32px 行高、8px 圆角、13px 清晰字号与 16px 线性图标
 * - 当前项采用高对比实心胶囊（深色反白 / 浅色深墨 / 纸感暖金墨线）
 * - 展开态文字已清晰可见，鼠标悬停不弹出提示；仅 48px 收缩图标轨统一展示精致微浮提示标签
 */

export function SidebarNav({
  current, onNavigate, onOpenLibrary, libraryOpen, projectCount = 0, collapsed = false,
}: {
  current: ViewId
  onNavigate: (id: ViewId) => void
  onOpenLibrary: () => void
  libraryOpen?: boolean
  projectCount?: number
  collapsed?: boolean
}) {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(DEFAULT_EXPANDED))
  const owner = navOwnerOf(current)
  const intent = useViewIntent()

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
              collapsed={collapsed}
              onToggle={() => toggle(node.label)}
              onNavigate={onNavigate}
            />
          )
        }

        if (node.library) {
          const inLibrary = owner === '__library'
          const curLibraryLabel = inLibrary ? LIBRARY_VIEWS.find((v) => v.id === current)?.label : undefined
          return (
            <HintTooltip
              key={node.label}
              enabled={collapsed}
              label={node.label}
              meta={curLibraryLabel}
            >
              <Button
                variant="ghost"
                type="button"
                className="nav-leaf nav-library"
                {...intent('library')}
                aria-current={inLibrary ? 'page' : undefined}
                aria-haspopup={libraryOpen === undefined ? undefined : 'dialog'}
                aria-expanded={libraryOpen}
                aria-label={inLibrary
                  ? `资源库：当前在${curLibraryLabel ?? ''}；${LIBRARY_VIEWS.map((v) => v.label).join('、')}`
                  : `资源库：${LIBRARY_VIEWS.map((v) => v.label).join('、')}`}
                onClick={onOpenLibrary}
              >
                <NavGlyph name={node.icon} active={inLibrary} />
                <span className="hm-nav-text">{node.label}</span>
                {curLibraryLabel && (
                  <span className="nav-library-cur">
                    {curLibraryLabel}
                  </span>
                )}
              </Button>
            </HintTooltip>
          )
        }

        if (node.placeholder) {
          return (
            <HintTooltip
              key={node.label}
              enabled={collapsed}
              label={node.label}
              meta="规划中"
            >
              <button
                type="button"
                className="nav-leaf nav-placeholder"
                data-soon="true"
                aria-label={`${node.label}（规划中）`}
                onClick={() => toast(`${node.label}功能规划中，暂未开放`)}
              >
                <NavGlyph name={node.icon} />
                <span className="hm-nav-text">{node.label}</span>
                <span className="nav-soon-tag" aria-hidden="true">规划中</span>
              </button>
            </HintTooltip>
          )
        }

        const isActive = owner === node.id
        const showCount = node.id === 'conversation' && projectCount > 0
        return (
          <HintTooltip
            key={node.id}
            enabled={collapsed}
            label={node.label}
            meta={showCount ? projectCount : undefined}
          >
            <a
              href={`#${node.id}`}
              {...intent(node.id as ViewId)}
              className="nav-leaf"
              aria-current={isActive ? 'page' : undefined}
              aria-label={showCount ? `${node.label}（${projectCount} 个项目）` : node.label}
              onClick={(e) => { e.preventDefault(); onNavigate(node.id as ViewId) }}
            >
              <NavGlyph name={node.icon} active={isActive} />
              <span className="hm-nav-text">{node.label}</span>
              {showCount && <span className="hm-nav-badge" aria-hidden="true">{projectCount}</span>}
            </a>
          </HintTooltip>
        )
      })}
    </nav>
  )
}

/**
 * 侧栏底部极简固定区（待发送 + 设置）。
 * 展开态无悬停提示，仅 48px 收缩图标轨统一启用微浮提示标签。
 */
export function SidebarFooter({
  onOpenSettings, pendingSlot, returnToCreation, collapsed = false,
}: {
  onOpenSettings: () => void
  pendingSlot?: ReactNode
  returnToCreation?: { label: string; onReturn: () => void }
  collapsed?: boolean
  /** 保留向后兼容的可选参数，主题切换由顶栏统一承载 */
  theme?: Settings['theme']
  onChangeTheme?: (next: Settings['theme']) => void
}) {
  const intent = useViewIntent()
  return (
    <div className="hm-sidebar-bottom">
      {returnToCreation && (
        <HintTooltip label={returnToCreation.label}>
          <Button
            variant="ghost"
            className="hm-rail-footer-btn nav-return"
            onClick={returnToCreation.onReturn}
            aria-label={returnToCreation.label}
          >
            <UiIcon icon={SemIcons.back} size="md" />
            <span className="hm-nav-text">{returnToCreation.label}</span>
          </Button>
        </HintTooltip>
      )}

      {pendingSlot && (
        <div className="hm-rail-foot-row hm-rail-pending-row">
          {pendingSlot}
        </div>
      )}

      <HintTooltip enabled={collapsed} label="设置" kbd={['Ctrl', ',']}>
        <Button
          variant="ghost"
          type="button"
          className="hm-rail-footer-btn hm-rail-settings-btn"
          {...intent('settings')}
          aria-label="设置"
          onClick={onOpenSettings}
        >
          <NavGlyph name="settings" active={false} />
          <span className="hm-nav-text">设置</span>
        </Button>
      </HintTooltip>
    </div>
  )
}

function NavGroup({
  node, current, open, collapsed = false, onToggle, onNavigate,
}: {
  node: NavNode
  current: ViewId
  open: boolean
  collapsed?: boolean
  onToggle: () => void
  onNavigate: (id: ViewId) => void
}) {
  const children = node.children ?? []
  const hasActiveChild = children.some((c) => c.id === current)

  return (
    <div className="nav-group" data-open={open ? 'true' : 'false'}>
      <HintTooltip enabled={collapsed} label={node.label}>
        <Button
          variant="ghost"
          type="button"
          className="nav-parent"
          aria-expanded={open}
          aria-label={node.label}
          data-active={hasActiveChild ? 'true' : undefined}
          onClick={onToggle}
        >
          <NavGlyph name={node.icon} active={hasActiveChild} />
          <span className="hm-nav-text">{node.label}</span>
          <NavChevron />
        </Button>
      </HintTooltip>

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
