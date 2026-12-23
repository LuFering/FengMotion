import { HugeiconsIcon, type IconSvgElement } from '@hugeicons/react'
import type { StudioGlyph } from './studioGlyphs'
import { ICON_SIZE, ICON_STROKE, SIZE_CLASS, TONE_CLASS, type IconSize, type IconTone, type IconSource } from './iconRegistry'

export interface UiIconProps {
  icon: IconSource
  size?: IconSize
  tone?: IconTone
  /** 给了就作为读屏可访问名；装饰图标不传，保持 aria-hidden="true" */
  label?: string
  /** 激活态：微增光学线宽并点亮定制图标内部柔和双色微光 */
  active?: boolean
  /** T3 Code 静默态（用于已完成工具步骤等非禁用弱提示） */
  muted?: boolean
  /** 极少数场景覆盖默认光学线宽 */
  strokeWidth?: number
  /** 仅在需要实心/空心切换时传（如收藏星标 fill="currentColor"） */
  fill?: string
  /** 透传给 shadcn Button 的 data-icon="inline-start" | "inline-end" */
  dataIcon?: 'inline-start' | 'inline-end'
  className?: string
}

/**
 * 统一图标组件（严格单根 <svg> 输出）。
 */
export function UiIcon({
  icon,
  size = 'md',
  tone,
  label,
  active = false,
  muted = false,
  strokeWidth,
  fill,
  dataIcon,
  className = '',
}: UiIconProps) {
  const px = ICON_SIZE[size]
  const activeStroke = size === 'md' ? 1.7 : Math.min(1.95, ICON_STROKE[size] + 0.15)
  const resolvedStroke = strokeWidth ?? (active ? activeStroke : ICON_STROKE[size])
  const classes = [
    SIZE_CLASS[size],
    tone ? TONE_CLASS[tone] : '',
    active ? 'ico-active' : '',
    muted ? 'ico-muted' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ')

  const a11yProps = label
    ? ({ role: 'img' as const, 'aria-label': label, 'aria-hidden': false as const })
    : ({ 'aria-hidden': true as const })

  const extraProps = {
    ...(dataIcon ? { 'data-icon': dataIcon } : {}),
    ...(fill ? { fill } : {}),
  }

  if (Array.isArray(icon)) {
    return (
      <HugeiconsIcon
        icon={icon as IconSvgElement}
        size={px}
        strokeWidth={resolvedStroke}
        color="currentColor"
        className={classes}
        focusable="false"
        {...a11yProps}
        {...extraProps}
      />
    )
  }

  const Glyph = icon as StudioGlyph
  return (
    <Glyph
      size={px}
      strokeWidth={resolvedStroke}
      color="currentColor"
      className={classes}
      focusable="false"
      {...a11yProps}
      {...extraProps}
    />
  )
}
