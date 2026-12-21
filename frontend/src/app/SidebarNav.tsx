import { useState, type ReactNode } from 'react'
import { NAV, LIBRARY_VIEWS, DEFAULT_EXPANDED, navOwnerOf, type NavNode, type ViewId } from '@/shared/navigation/views'
import { NavChevron, NavGlyph } from '@/shared/icons/NavGlyph'
import { toast } from '@/shared/lib/toast'
import { Button } from '@/shared/ui/button'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/shared/ui/tooltip'
import type { Settings } from '@/features/settings/model/settings-model'

/**
 * 侧栏导航 —— 参照 MailX 深色导航栏：
 * - 紧凑 32px 行高、8px 圆角、13px 清晰字号与 16px 线性图标
 * - 当前项采用高对比实心反白胶囊（Dark 亮白底深墨字 / Light 深墨底白字 / Tactile 深森绿底暖白字）
 * - 行尾纯等宽数字徽标（无多余灰胶囊底）
 * - 收缩态（48px 图标轨）展示光学居中的 32×32 图标钮并附右侧 Tooltip
 */

export function SidebarNav({
  current, onNavigate, onOpenLibrary, libraryOpen = false, projectCount = 0,
}: {
  current: ViewId
  onNavigate: (id: ViewId) => void
  onOpenLibrary: () => void
  libraryOpen?: boolean
  projectCount?: number
}) {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(DEFAULT_EXPANDED))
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

        if (node.library) {
          const inLibrary = owner === '__library'
          return (
            <Button
              variant="ghost"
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
              {inLibrary && (
                <span className="nav-library-cur">
                  {LIBRARY_VIEWS.find((v) => v.id === current)?.label}
                </span>
              )}
            </Button>
          )
        }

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

        const isActive = owner === node.id
        const showCount = node.id === 'conversation' && projectCount > 0
        return (
          <a
            key={node.id}
            href={`#${node.id}`}
            className="nav-leaf"
            aria-current={isActive ? 'page' : undefined}
            aria-label={showCount ? `${node.label}（${projectCount} 个项目）` : node.label}
            title={node.label}
            onClick={(e) => { e.preventDefault(); onNavigate(node.id as ViewId) }}
          >
            <NavGlyph name={node.icon} active={isActive} />
            <span className="hm-nav-text">{node.label}</span>
            {showCount && <span className="hm-nav-badge" aria-hidden="true">{projectCount}</span>}
          </a>
        )
      })}
    </nav>
  )
}

/**
 * 侧栏底部极简固定区（对齐 MailX SidebarFooter 两行节奏：待发送 + 设置）。
 * 主题切换已上移至顶栏右端，侧栏底部保持绝对干净。
 */
export function SidebarFooter({
  onOpenSettings, pendingSlot, returnToCreation,
}: {
  onOpenSettings: () => void
  pendingSlot?: ReactNode
  returnToCreation?: { label: string; onReturn: () => void }
  /** 保留向后兼容的可选参数，主题切换由顶栏统一承载 */
  theme?: Settings['theme']
  onChangeTheme?: (next: Settings['theme']) => void
}) {
  return (
    <div className="hm-sidebar-bottom">
      {returnToCreation && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              className="hm-rail-footer-btn nav-return"
              onClick={returnToCreation.onReturn}
              aria-label={`返回创作：${returnToCreation.label}`}
            >
              <UiIcon icon={SemIcons.back} size="md" />
              <span className="hm-nav-text">返回创作</span>
            </Button>
          </TooltipTrigger>
          <TooltipContent side="right" sideOffset={10}>返回 {returnToCreation.label}</TooltipContent>
        </Tooltip>
      )}

      {pendingSlot && (
        <div className="hm-rail-foot-row hm-rail-pending-row">
          {pendingSlot}
        </div>
      )}

      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            type="button"
            className="hm-rail-footer-btn hm-rail-settings-btn"
            aria-label="设置"
            title="设置"
            onClick={onOpenSettings}
          >
            <NavGlyph name="settings" active={false} />
            <span className="hm-nav-text">设置</span>
          </Button>
        </TooltipTrigger>
        <TooltipContent side="right" sideOffset={10}>设置</TooltipContent>
      </Tooltip>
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
      <Button
        variant="ghost"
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
