import React from 'react'
import { Button } from '@/shared/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/shared/ui/tooltip'

/**
 * 统一顶栏按钮组件（28px 高、var(--fm-radius-ctl) 圆角、悬停轻底、开启浅强调色）
 * 内置 Tooltip 与禁用说明，支持在有菜单展开时抑制 Tooltip 避免双层覆盖。
 * 传 `text` 时显示「图标 + 短文字」，否则为纯图标。
 */
export function TopBarIconButton({
  icon,
  label,
  tooltip,
  active,
  disabled,
  disabledReason,
  onClick,
  suppressTooltip,
  className = '',
  text,
}: {
  icon: React.ReactNode
  label: string
  tooltip?: string
  active?: boolean
  disabled?: boolean
  disabledReason?: string
  onClick?: () => void
  suppressTooltip?: boolean
  className?: string
  /** 按钮上直接显示的短文字；不传则只有图标 */
  text?: string
}) {
  const tooltipText = disabled ? disabledReason || tooltip || label : tooltip || label

  const button = (
    <Button
      type="button"
      variant="ghost"
      size={text ? 'sm' : 'icon-sm'}
      className={`wb-topbar-icon-btn ${text ? 'wb-topbar-text-btn' : ''} ${active ? 'wb-topbar-icon-btn-active' : ''} ${className}`.trim()}
      disabled={disabled}
      aria-label={label}
      aria-pressed={active}
      onClick={disabled ? undefined : onClick}
    >
      {icon}
      {text && <span className="wb-topbar-btn-text">{text}</span>}
    </Button>
  )

  if (suppressTooltip) {
    return button
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {disabled ? (
          <span className="inline-flex cursor-not-allowed">{button}</span>
        ) : (
          button
        )}
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={6}>
        {tooltipText}
      </TooltipContent>
    </Tooltip>
  )
}
