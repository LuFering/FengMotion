import React from 'react'
import {FONT_SANS} from './theme'

export type FeatureCardProps = {
  title: string
  description?: string
  /** 图标位：传 emoji / 字符、React 元素（如 <Img/>、<svg/>），不传则显示序号或留空。 */
  icon?: React.ReactNode
  /** 没有 icon 时显示的序号，如 1、2、3。 */
  index?: number
  /** 卡片宽度（px 或 '100%'，放进 CenterGrid 时用 '100%'），默认 440；高度由内容决定（可用 minHeight 统一）。 */
  width?: number | string
  minHeight?: number
  /** 主题：light 浅底深字、dark 深底浅字。默认 light。 */
  tone?: 'light' | 'dark'
  /** 强调色（图标底色、序号色），默认 #2563eb。 */
  accent?: string
  background?: string
  color?: string
  /** 标题字号，默认 44；描述字号默认标题×0.62。 */
  titleSize?: number
  descriptionSize?: number
  radius?: number
  /** 是否带柔和阴影，默认 true。 */
  shadow?: boolean
  style?: React.CSSProperties
}

/**
 * 功能卡片：图标位 + 标题 + 描述。本身不带动画，配合 StaggerIn 依次入场。
 * 文字自动换行，卡片高度随内容增长，不会把文字裁掉。
 *
 * @example <FeatureCard icon="⚡" title="秒速记录" description="打开即写，灵感不丢" accent="#1e3a8a" />
 */
export const FeatureCard: React.FC<FeatureCardProps> = ({
  title, description, icon, index, width = 440, minHeight, tone = 'light', accent = '#2563eb', background, color,
  titleSize = 44, descriptionSize, radius = 28, shadow = true, style,
}) => {
  const dark = tone === 'dark'
  const bg = background ?? (dark ? 'rgba(255,255,255,0.06)' : '#ffffff')
  const fg = color ?? (dark ? '#f3f4f6' : '#111827')
  const ds = descriptionSize ?? Math.round(titleSize * 0.62)
  const iconBox = Math.round(titleSize * 1.9)
  const badge = icon ?? (index !== undefined ? String(index) : null)
  return (
    <div style={{width, minHeight, boxSizing: 'border-box', padding: titleSize * 0.9, borderRadius: radius, background: bg, color: fg,
      fontFamily: FONT_SANS, display: 'flex', flexDirection: 'column', gap: titleSize * 0.45,
      border: dark ? '1px solid rgba(255,255,255,0.12)' : '1px solid rgba(15,23,42,0.06)',
      boxShadow: shadow ? (dark ? '0 20px 60px rgba(0,0,0,0.35)' : '0 24px 60px rgba(15,23,42,0.10), 0 2px 8px rgba(15,23,42,0.05)') : undefined,
      ...style}}>
      {badge !== null ? (
        <div style={{width: iconBox, height: iconBox, borderRadius: iconBox * 0.28, display: 'flex', alignItems: 'center', justifyContent: 'center',
          background: `${accent}1a`, color: accent, fontSize: iconBox * 0.5, fontWeight: 800, lineHeight: 1, flexShrink: 0}}>
          {badge}
        </div>
      ) : null}
      <div style={{fontSize: titleSize, fontWeight: 700, lineHeight: 1.25, letterSpacing: '0.01em'}}>{title}</div>
      {description ? <div style={{fontSize: ds, lineHeight: 1.5, opacity: 0.68}}>{description}</div> : null}
    </div>
  )
}
